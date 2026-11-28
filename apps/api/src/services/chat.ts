import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { CHAT_FILE_BYTES, CHAT_RETENTION_MS, CHAT_STICKERS, type ChatContent, type ChatMessage, type RoomMediaState } from '@repo/shared';
import { allowedOrigin, verifyAccess } from '../middleware/auth';
import { chatStorage, type ChatStorage } from './chat-storage';
import { limits, live } from './metrics';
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
interface RoomChat { members: Set<Member>; playback?: RoomMediaState; sampledAt?: number }

const rooms = new Map<string, RoomChat>();
const maxPacket = Math.ceil(CHAT_FILE_BYTES / 3) * 4 + 4096;
export function validatedContent(value: Record<string, unknown>): ChatContent | null {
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
  const bytes = Buffer.byteLength(packet);
  if (socket.bufferedAmount + bytes > 512 * 1024 || live.outboundBytes + bytes > limits.outboundBytes) {
    live.slowSockets++;
    socket.terminate();
    return;
  }
  live.outboundBytes += bytes;
  socket.send(packet, () => { live.outboundBytes -= bytes; });
}

function projectPlayback(room: RoomChat) {
  const state = room.playback!;
  const elapsed = Math.max(0, Date.now() - (room.sampledAt ?? Date.now())) / 1000;
  return { ...state, position: state.position + (state.live === state.paused ? elapsed : 0) };
}

function publicMessage(message: ChatMessage) {
  if (!('data' in message)) return message;
  const { data: _data, ...metadata } = message;
  return metadata;
}

export async function saveChatMessage(roomId: string, content: ChatContent, userId: string, host: boolean, storage = chatStorage) {
  if (live.chatWrites >= limits.chatWrites) {
    live.chatWriteRejected++;
    return false;
  }
  const author = host ? 'Host' : 'Guest ' + userId.slice(0, 4).toUpperCase();
  const payload = { ...content, id: randomUUID(), at: Date.now(), author, userId };
  live.chatWrites++;
  try {
    await storage.store(roomId, payload, Buffer.byteLength(JSON.stringify(payload)));
    const packet = JSON.stringify({ type: 'message', message: publicMessage(payload) });
    const currentRoom = rooms.get(roomId);
    if (currentRoom) for (const peer of currentRoom.members) {
      if (peer.expiresAt > Date.now()) send(peer.socket, packet);
    }
    return true;
  } catch (error) {
    live.chatWriteErrors++;
    throw error;
  } finally {
    live.chatWrites--;
  }
}

export function broadcastPlayback(id: string, state: RoomMediaState) {
  const room = rooms.get(id);
  if (!room) return;
  if ((state.revision ?? 0) < (room.playback?.revision ?? 0)) return;
  room.playback = state;
  room.sampledAt = Date.now();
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
  if (deleted) { rooms.delete(id); live.roomCount--; }
}

export function attachChat(server: Server, storage: ChatStorage = chatStorage) {
  const waiting: (() => void)[] = [];
  async function withJoinSlot(action: () => Promise<void>) {
    if (live.dbJoins >= limits.dbJoins) await new Promise<void>(resolve => waiting.push(resolve));
    else live.dbJoins++;
    try { await action(); }
    finally {
      const next = waiting.shift();
      if (next) next();
      else live.dbJoins--;
    }
  }
  const histories = new Map<string, Promise<{ payload: ChatMessage }[]>>();
  function historyFor(id: string) {
    const pendingHistory = histories.get(id);
    if (pendingHistory) return pendingHistory;
    const load = storage.loadHistory(id).finally(() => histories.delete(id));
    histories.set(id, load);
    return load;
  }
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
  const pending = new Set<WebSocket>();
  let cleaning = false;
  function cleanup() {
    if (cleaning) return;
    cleaning = true;
    void storage.purge().catch(() => writeLog({
      level: 'error', code: 'CHAT_CLEANUP_FAILED', message: 'Expired chat could not be purged. Check the database and migrations.', endpoint: '/api/chat',
    })).finally(() => { cleaning = false; });
  }
  const retentionTimer = setInterval(cleanup, 60_000);
  retentionTimer.unref();
  if (server.listening) cleanup();
  else server.once('listening', cleanup);
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/api/chat' || !allowedOrigin(request.headers.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (wss.clients.size >= limits.sockets || pending.size >= limits.pendingJoins || waiting.length >= limits.pendingJoins) {
      live.rejectedUpgrades++;
      socket.end('HTTP/1.1 503 Service Unavailable\r\nRetry-After: 2\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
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
      if (room.playback) {
        const packet = JSON.stringify({ type: 'playback', state: projectPlayback(room) });
        for (const member of room.members) if (member.expiresAt > now) send(member.socket, packet);
      }
    }
  }, 20_000);
  timer.unref();
  server.once('close', () => { clearInterval(timer); clearInterval(retentionTimer); wss.close(); });

  wss.on('connection', socket => {
    pending.add(socket);
    live.socketConnections++;
    live.pendingJoins++;
    alive.add(socket);
    socket.on('pong', () => alive.add(socket));
    socket.on('error', () => socket.terminate());
    const deadline = setTimeout(() => socket.close(1013, 'Chat join timed out'), 15_000);
    let joined: RoomChat | undefined;
    let joinedId: string;
    let member: Member | undefined;
    let authenticating = false;
    socket.on('close', () => {
      live.socketConnections--;
      if (pending.delete(socket)) live.pendingJoins--;
      clearTimeout(deadline);
      if (member && joined) {
        joined.members.delete(member);
        live.members--;
        if (!joined.members.size && rooms.get(joinedId) === joined) { rooms.delete(joinedId); live.roomCount--; }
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
          const invite = typeof value.invite === 'string' && /^[0-9a-f]{64}$/.test(value.invite) ? value.invite : null;
          await withJoinSlot(async () => {
            if (socket.readyState !== WebSocket.OPEN) return;
            const room = await storage.authorize(id, claims.userId, claims.sessionId, invite);
            if (socket.readyState !== WebSocket.OPEN) return;
            if (!room?.validSession || claims.expiresAt <= Date.now()) { socket.close(4401, 'Session expired'); return; }
            if (!room.userId) { socket.close(4403, 'Room unavailable'); return; }
            const existing = rooms.get(id);
            if (existing && (existing.members.size >= limits.room ||
                [...existing.members].filter(item => item.userId === claims.userId).length >= 5)) {
              live.rejectedRoomJoins++;
              socket.close(1013, 'Room or account tab limit reached');
              return;
            }
            if (!existing) {
              rooms.set(id, { members: new Set() });
              live.roomCount++;
            }
            const current = rooms.get(id)!;
            joined = current;
            joinedId = id;
            const host = room.userId === claims.userId;
            member = { socket, host, sends: [], ...claims };
            current.members.add(member);
            live.members++;
            const snapshot = playbackState(room);
            if (!current.playback || (snapshot.revision ?? 0) >= (current.playback.revision ?? 0)) {
              current.playback = snapshot;
              current.sampledAt = Date.now();
            }
            const history = await historyFor(id);
            if (socket.readyState !== WebSocket.OPEN) return;
            for (const { payload } of history) {
              if (payload.at > Date.now() - CHAT_RETENTION_MS) send(socket, JSON.stringify({ type: 'message', message: publicMessage(payload) }));
            }
            send(socket, JSON.stringify({ type: 'playback', state: projectPlayback(current) }));
            if (pending.delete(socket)) live.pendingJoins--;
            clearTimeout(deadline);
            send(socket, JSON.stringify({ type: 'ready', userId: claims.userId }));
          });
        } catch {
          void writeLog({ level: 'error', code: 'CHAT_JOIN_FAILED', message: 'The chat server could not check room access.', endpoint: '/api/chat' });
          socket.close(1011, 'Could not join chat');
        }
        return;
      }
      const now = Date.now();
      if (member.expiresAt <= now) { socket.close(4401, 'Session expired'); return; }
      if (member.sends.length && now - member.sends[0] >= 10_000) member.sends = member.sends.filter(time => now - time < 10_000);
      if (member.sends.length >= 10) {
        send(socket, JSON.stringify({ type: 'error', message: 'You’re sending messages quickly. Try again shortly.' }));
        return;
      }
      member.sends.push(now);
      const content = validatedContent(value);
      if (!content || !joined || content.kind === 'image' || content.kind === 'audio') {
        send(socket, JSON.stringify({ type: 'error', message: 'Send up to 800 characters or a sticker.' }));
        return;
      }
      try {
        if (pending.has(socket) || !await saveChatMessage(joinedId, content, member.userId, member.host, storage)) {
          send(socket, JSON.stringify({ type: 'error', message: 'Chat storage is busy. Try again shortly.' }));
        }
      } catch {
        void writeLog({ level: 'error', code: 'CHAT_WRITE_FAILED', message: 'A chat message could not be saved.', endpoint: '/api/chat' });
        send(socket, JSON.stringify({ type: 'error', message: 'Could not save your message. Try again.' }));
      }
    });
  });
}
