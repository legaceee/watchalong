import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { prisma } from '@repo/db';
import { CHAT_FILE_BYTES, CHAT_RETENTION_MS, CHAT_STICKERS, type ChatContent, type ChatMessage, type RoomMediaState } from '@repo/shared';
import { allowedOrigin, verifyAccess } from '../middleware/auth';
import { findRoomAccess } from './room-access';
import { playbackState } from './room-playback';
import { writeLog } from './api-log';

interface Member {
  socket: WebSocket;
  userId: string;
  sessionId: string;
  host: boolean;
  expiresAt: number;
  sends: number[];
}
interface RoomChat { members: Set<Member>; playback?: RoomMediaState }

const rooms = new Map<string, RoomChat>();
const maxPacket = Math.ceil(CHAT_FILE_BYTES / 3) * 4 + 4096;
let pendingWrites = 0;

async function loadHistory(roomId: string) {
  return prisma.$queryRaw<{ payload: ChatMessage }[]>`
    SELECT "payload" FROM (
      SELECT *, SUM("bytes") OVER (ORDER BY "createdAt" DESC, "id" DESC) AS used
      FROM (
        SELECT "id", "payload", "bytes", "createdAt" FROM "RoomChatMessage"
        WHERE "roomId" = ${roomId}
          AND "createdAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - ${CHAT_RETENTION_MS} * INTERVAL '1 millisecond'
        ORDER BY "createdAt" DESC, "id" DESC LIMIT 50
      ) recent
    ) bounded
    WHERE used <= ${5 * 1024 * 1024}
    ORDER BY "createdAt", "id"
  `;
}

async function purgeExpiredChat() {
  for (let batch = 0; batch < 20; batch++) {
    const count = await prisma.$executeRaw`
      DELETE FROM "RoomChatMessage" WHERE "id" IN (
        SELECT "id" FROM "RoomChatMessage"
        WHERE "createdAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - ${CHAT_RETENTION_MS} * INTERVAL '1 millisecond'
        ORDER BY "createdAt" LIMIT 500
      )
    `;
    if (count < 500) break;
  }
}
function validatedContent(value: Record<string, unknown>): ChatContent | null {
  if (value.kind === 'text' && typeof value.text === 'string') {
    const text = value.text.trim();
    return text && text.length <= 800 ? { kind: 'text', text } : null;
  }
  if (value.kind === 'sticker' && CHAT_STICKERS.some(item => item === value.sticker)) {
    return { kind: 'sticker', sticker: value.sticker as string };
  }
  if ((value.kind !== 'image' && value.kind !== 'audio') || typeof value.mime !== 'string' ||
      typeof value.data !== 'string' || value.data.length > maxPacket || !value.mime.startsWith(value.kind + '/')) return null;
  const bytes = Buffer.from(value.data, 'base64');
  if (bytes.length < 12 || bytes.length > CHAT_FILE_BYTES || bytes.toString('base64') !== value.data) return null;
  const header = bytes.toString('ascii', 0, 12);
  const valid = value.mime === 'image/gif' ? /^GIF8[79]a/.test(header)
    : value.mime === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    : value.mime === 'image/webp' ? header.startsWith('RIFF') && header.endsWith('WEBP')
    : value.mime === 'audio/wav' ? header.startsWith('RIFF') && header.endsWith('WAVE')
    : value.mime === 'audio/ogg' ? header.startsWith('OggS')
    : value.mime === 'audio/mp4' ? header.slice(4, 8) === 'ftyp'
    : value.mime === 'audio/mpeg' && (header.startsWith('ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));
  return valid ? { kind: value.kind, mime: value.mime, data: value.data } : null;
}

function send(socket: WebSocket, packet: string) {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount + Buffer.byteLength(packet) > 7 * 1024 * 1024) socket.terminate();
  else socket.send(packet);
}

export function broadcastPlayback(id: string, state: RoomMediaState) {
  const room = rooms.get(id);
  if (!room) return;
  if ((state.revision ?? 0) < (room.playback?.revision ?? 0)) return;
  room.playback = state;
  const packet = JSON.stringify({ type: 'playback', state });
  for (const member of room.members) {
    if (member.expiresAt > Date.now()) send(member.socket, packet);
  }
}


export function revokeChatSession(sessionId: string) {
  for (const room of rooms.values()) {
    for (const member of room.members) if (member.sessionId === sessionId) member.socket.close(4401, 'Session expired');
  }
}

export function invalidateRoomChat(id: string, deleted = false) {
  const room = rooms.get(id);
  if (!room) return;
  for (const member of room.members) {
    if (deleted || !member.host) member.socket.close(4403, 'Room access changed');
  }
  if (deleted) rooms.delete(id);
}

export function attachChat(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxPacket, perMessageDeflate: false });
  const pending = new Set<WebSocket>();
  let cleaning = false;
  function cleanup() {
    if (cleaning) return;
    cleaning = true;
    void purgeExpiredChat().catch(() => writeLog({
      level: 'error', code: 'CHAT_CLEANUP_FAILED', message: 'Expired chat could not be purged. Check the database and migrations.', endpoint: '/api/chat',
    })).finally(() => { cleaning = false; });
  }
  const retentionTimer = setInterval(cleanup, 60_000);
  retentionTimer.unref();
  if (server.listening) cleanup();
  else server.once('listening', cleanup);
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/api/chat' || !allowedOrigin(request.headers.origin) || wss.clients.size >= 128 || pending.size >= 24) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, client => wss.emit('connection', client));
  });

  const alive = new WeakSet<WebSocket>();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const socket of wss.clients) {
      if (!alive.delete(socket)) socket.terminate();
      else if (socket.readyState === WebSocket.OPEN) socket.ping();
    }
    for (const room of rooms.values()) {
      for (const member of room.members) if (member.expiresAt <= now) member.socket.close(4401, 'Session expired');
    }
  }, 20_000);
  timer.unref();
  server.once('close', () => { clearInterval(timer); clearInterval(retentionTimer); wss.close(); });

  wss.on('connection', socket => {
    pending.add(socket);
    alive.add(socket);
    socket.on('pong', () => alive.add(socket));
    socket.on('error', () => socket.terminate());
    const deadline = setTimeout(() => socket.close(4401, 'Authentication required'), 8000);
    let author: string;
    let joined: RoomChat | undefined;
    let joinedId: string;
    let member: Member | undefined;
    let authenticating = false;
    socket.on('close', () => {
      pending.delete(socket);
      clearTimeout(deadline);
      if (member && joined) {
        joined.members.delete(member);
        if (!joined.members.size && rooms.get(joinedId) === joined) rooms.delete(joinedId);
      }
    });

    socket.on('message', async (message, binary) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (binary || (!member && (authenticating || message.toString().length > 4096))) {
        socket.close(4400, 'Invalid message');
        return;
      }
      let value: Record<string, unknown>;
      try {
        value = JSON.parse(message.toString());
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      } catch {
        socket.close(4400, 'Invalid message');
        return;
      }
      if (!member) {
        authenticating = true;
        if (value.type !== 'join' || typeof value.token !== 'string' || typeof value.roomId !== 'string' ||
            !/^[0-9a-f-]{36}$/i.test(value.roomId)) {
          socket.close(4401, 'Authentication required');
          return;
        }
        let claims;
        try { claims = verifyAccess(value.token); }
        catch { socket.close(4401, 'Session expired'); return; }
        try {
          const id = value.roomId;
          const [session, room] = await Promise.all([
            prisma.authSession.findFirst({ where: { id: claims.sessionId, userId: claims.userId, expiresAt: { gt: new Date() } }, select: { id: true } }),
            findRoomAccess(id, claims.userId, value.invite),
          ]);
          if (socket.readyState !== WebSocket.OPEN) return;
          if (!session || claims.expiresAt <= Date.now()) { socket.close(4401, 'Session expired'); return; }
          if (!room) { socket.close(4403, 'Room unavailable'); return; }
          joined = rooms.get(id);
          if (!joined) {
            joined = { members: new Set() };
            rooms.set(id, joined);
          }
          if ([...joined.members].filter(item => item.userId === claims.userId).length >= 5) {
            socket.close(1013, 'Too many active tabs');
            return;
          }
          const host = room.userId === claims.userId;
          author = host ? 'Host' : 'Guest ' + claims.userId.slice(0, 4).toUpperCase();
          member = { socket, host, sends: [], ...claims };
          joinedId = id;
          joined.members.add(member);
          const snapshot = playbackState(room);
          const recent = joined.playback;
          const state = recent && (recent.revision ?? 0) > (snapshot.revision ?? 0) ? recent : snapshot;
          send(socket, JSON.stringify({ type: 'playback', state }));
          const history = await loadHistory(id);
          if (socket.readyState !== WebSocket.OPEN) return;
          for (const { payload } of history) {
            if (payload.at > Date.now() - CHAT_RETENTION_MS) send(socket, JSON.stringify({ type: 'message', message: payload }));
          }
          pending.delete(socket);
          clearTimeout(deadline);
          send(socket, JSON.stringify({ type: 'ready', userId: claims.userId }));
        } catch {
          void writeLog({ level: 'error', code: 'CHAT_JOIN_FAILED', message: 'The chat server could not check room access.', endpoint: '/api/chat' });
          socket.close(1011, 'Could not join chat');
        }
        return;
      }
      const now = Date.now();
      if (member.expiresAt <= now) { socket.close(4401, 'Session expired'); return; }
      if (member.sends.length && now - member.sends[0] >= 10_000) member.sends = member.sends.filter(time => now - time < 10_000);
      if (member.sends.length >= 10 || ((value.kind === 'image' || value.kind === 'audio') && member.sends.length >= 4)) {
        send(socket, JSON.stringify({ type: 'error', message: 'You’re sending messages quickly. Try again shortly.' }));
        return;
      }
      member.sends.push(now);
      const content = validatedContent(value);
      if (!content || !joined) {
        send(socket, JSON.stringify({ type: 'error', message: 'Send up to 800 characters or a supported attachment up to 2 MB.' }));
        return;
      }
      if (pending.has(socket) || pendingWrites >= 24) {
        send(socket, JSON.stringify({ type: 'error', message: 'Chat storage is busy. Try again shortly.' }));
        return;
      }
      const payload = { ...content, id: randomUUID(), at: now, author, userId: member.userId };
      const packet = JSON.stringify({ type: 'message', message: payload });
      pendingWrites++;
      try {
        await prisma.$executeRaw`
          INSERT INTO "RoomChatMessage" ("id", "roomId", "payload", "createdAt", "bytes")
          VALUES (${payload.id}, ${joinedId}, ${JSON.stringify(payload)}::jsonb,
            to_timestamp(${now}::double precision / 1000) AT TIME ZONE 'UTC', ${Buffer.byteLength(packet)})
        `;
        const currentRoom = rooms.get(joinedId);
        if (currentRoom) for (const peer of currentRoom.members) send(peer.socket, packet);
      } catch {
        void writeLog({ level: 'error', code: 'CHAT_WRITE_FAILED', message: 'A chat message could not be saved.', endpoint: '/api/chat' });
        send(socket, JSON.stringify({ type: 'error', message: 'Could not save your message. Try again.' }));
      } finally {
        pendingWrites--;
      }
    });
  });
}
