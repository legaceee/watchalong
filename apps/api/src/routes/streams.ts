import { Router, Response } from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { prisma, Prisma } from '@repo/db';
import { authenticateToken, requestAccess, AuthRequest } from '../middleware/auth';
import { apiError } from '../services/api-log';
import { roomSource } from '../services/discovery';
import { findRoomAccess, roomAccessWhere } from '../services/room-access';
import { broadcastPlayback, invalidateRoomChat } from '../services/chat';
import { saveChatMessage, validatedContent } from '../services/chat';
import { limits, live } from '../services/metrics';
import rateLimit from 'express-rate-limit';
import { canRelay, grantRelay, revokeRoomRelay } from '../services/relay';
import type { RoomState } from '@repo/shared';
import { CHAT_FILE_TYPES, CHAT_RETENTION_MS } from '@repo/shared';
import { playbackState, type StoredPlayback } from '../services/room-playback';

const router = Router();

const run = (handler: (req: AuthRequest, res: Response) => Promise<unknown>) =>
  (req: AuthRequest, res: Response, next: (error: unknown) => void) => {
    void handler(req, res).catch(next);
  };

async function updateOwnedRoom(req: AuthRequest, data: Prisma.StreamUpdateInput) {
  try {
    return await prisma.stream.update({
      where: { id: req.params.id, userId: req.userId! }, data,
      select: { id: true },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return null;
    throw error;
  }
}

router.post('/', run(async (req, res) => {
  const claims = requestAccess(req, res);
  if (!claims) return;
  const { name, sourceUrl, format, live } = req.body ?? {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
    return apiError(res, 400, 'ROOM_INPUT_INVALID', 'Enter a room name between 1 and 100 characters.');
  }
  const draft = sourceUrl === undefined && format === undefined && live === undefined;
  const url = draft ? '' : roomSource(format, sourceUrl);
  if (!draft && (!url || typeof live !== 'boolean' || (live && format !== 'hls'))) {
    return apiError(res, 400, 'MEDIA_INPUT_INVALID', 'Select an approved media source and a valid format.');
  }
  const [room] = await prisma.$queryRaw<{ id: string; playbackAt: Date }[]>`
    INSERT INTO "Stream" ("id", "name", "sourceUrl", "userId", "format", "live", "updatedAt")
    SELECT ${randomUUID()}, ${name.trim()}, ${url ?? ''}, "userId", ${draft ? 'hls' : format},
      ${draft ? false : live}, CURRENT_TIMESTAMP
    FROM "AuthSession"
    WHERE "id" = ${claims.sessionId} AND "userId" = ${claims.userId} AND "expiresAt" > CURRENT_TIMESTAMP
    RETURNING "id", "playbackAt"
  `;
  if (!room) return apiError(res, 401, 'SESSION_EXPIRED', 'Session expired');
  const state: RoomState = {
    name: name.trim(), sourceUrl: url || null, format: draft ? null : format,
    live: !draft && live, host: true, paused: true, position: !draft && live ? 12 : 0,
    relay: !!url && canRelay(format, url), revision: room.playbackAt.getTime(),
  };
  return res.status(201).json({ id: room.id, room: state });
}));

router.put('/:id/playback', run(async (req, res) => {
  const claims = requestAccess(req, res);
  if (!claims) return;
  const { paused, position, sourceUrl } = req.body ?? {};
  if (typeof paused !== 'boolean' || !Number.isFinite(position) || position < 0 || position > 1e7 ||
    (sourceUrl !== undefined && (typeof sourceUrl !== 'string' || sourceUrl.length > 2048))) {
    return apiError(res, 400, 'PLAYBACK_STATE_INVALID', 'Invalid playback state');
  }
  const header = req.get('x-room-invite');
  const invite = header && /^[0-9a-f]{64}$/.test(header) ? header : null;
  const [updated] = await prisma.$queryRaw<(StoredPlayback & { validSession: boolean })[]>`
    WITH active_session AS (
      SELECT "id" FROM "AuthSession"
      WHERE "id" = ${claims.sessionId} AND "userId" = ${claims.userId}
        AND "expiresAt" > CURRENT_TIMESTAMP
    ), changed AS (
      UPDATE "Stream"
      SET "paused" = ${paused}, "position" = ${position},
        "playbackAt" = GREATEST("playbackAt" + INTERVAL '1 millisecond', CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
        "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      WHERE "id" = ${req.params.id} AND ("userId" = ${claims.userId} OR "invite" = ${invite})
        AND "sourceUrl" <> '' AND (${sourceUrl ?? null}::text IS NULL OR "sourceUrl" = ${sourceUrl ?? null})
        AND "format" IN ('hls', 'mp4', 'youtube') AND EXISTS (SELECT 1 FROM active_session)
      RETURNING "sourceUrl", "format", "live", "paused", "position", "playbackAt"
    )
    SELECT changed.*, EXISTS(SELECT 1 FROM active_session) AS "validSession"
    FROM (SELECT 1) AS result LEFT JOIN changed ON true
  `;
  if (!updated?.validSession) return apiError(res, 401, 'SESSION_EXPIRED', 'Session expired');
  if (!updated.sourceUrl) return apiError(res, 404, 'ROOM_UNAVAILABLE', 'The room or playback source changed.');
  const state = playbackState(updated);
  broadcastPlayback(req.params.id, state);
  return req.query.state === '1' ? res.json(state) : res.sendStatus(204);
}));

router.use(authenticateToken);

router.post('/:id/chat-attachment', rateLimit({
  windowMs: 60_000, max: 8, keyGenerator: (req: AuthRequest) => req.userId!,
  standardHeaders: true, legacyHeaders: false,
}), run(async (req, res) => {
  const content = validatedContent(req.body ?? {});
  if (!content || (content.kind !== 'image' && content.kind !== 'audio')) {
    return apiError(res, 400, 'ATTACHMENT_INVALID', 'Select a supported attachment up to 2 MiB.');
  }
  const room = await findRoomAccess(req.params.id, req.userId!, req.get('x-room-invite'));
  if (!room) return apiError(res, 404, 'ROOM_UNAVAILABLE', 'Room unavailable.');
  if (!await saveChatMessage(req.params.id, content, req.userId!, room.userId === req.userId)) {
    res.set('Retry-After', '2');
    return apiError(res, 503, 'CHAT_BUSY', 'Chat storage is busy. Try again shortly.');
  }
  return res.sendStatus(204);
}));

router.get('/:id/chat/:message', run(async (req, res) => {
  if (live.attachmentDownloads >= limits.attachmentTransfers) {
    res.set('Retry-After', '2');
    return apiError(res, 503, 'ATTACHMENT_BUSY', 'Downloads are busy. Try again shortly.');
  }
  live.attachmentDownloads++;
  res.once('close', () => { live.attachmentDownloads--; });
  const header = req.get('x-room-invite');
  const invite = header && /^[0-9a-f]{64}$/.test(header) ? header : null;
  const [attachment] = await prisma.$queryRaw<{ mime: string | null; data: string | null }[]>`
    SELECT m."payload"->>'mime' AS mime, m."payload"->>'data' AS data
    FROM "RoomChatMessage" m INNER JOIN "Stream" s ON s."id" = m."roomId"
    WHERE m."id" = ${req.params.message} AND m."roomId" = ${req.params.id}
      AND (s."userId" = ${req.userId!} OR s."invite" = ${invite})
      AND m."createdAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - ${CHAT_RETENTION_MS} * INTERVAL '1 millisecond'
  `;
  if (!attachment?.data || !CHAT_FILE_TYPES.some(type => type === attachment.mime)) {
    return apiError(res, 404, 'ATTACHMENT_UNAVAILABLE', 'This chat attachment is unavailable.');
  }
  res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  return res.type(attachment.mime!).send(Buffer.from(attachment.data, 'base64'));
}));

router.get('/', run(async (req, res) => {
  const streams = await prisma.stream.findMany({
    where: { userId: req.userId! },
    select: { id: true, name: true, sourceUrl: true, format: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
  return res.json(streams.map(({ sourceUrl, format, ...room }) => ({ ...room, format: sourceUrl ? format : null })));
}));

router.get('/:id', run(async (req, res) => {
  const room = await prisma.stream.findFirst({
    where: roomAccessWhere(req.params.id, req.userId!, req.get('x-room-invite')),
  });
  if (!room) return apiError(res, 404, 'ROOM_UNAVAILABLE', 'Room unavailable. Check your invite link.');
  const host = room.userId === req.userId;
  const state = playbackState(room);
  if (room.sourceUrl && !state.sourceUrl && !host) {
    return apiError(res, 409, 'MEDIA_ORIGIN_UNAPPROVED', 'The room’s source is unavailable. Ask the host to choose another source.');
  }
  return res.json({ ...state, name: room.name, host, invite: host ? room.invite : undefined });
}));

router.put('/:id/media', run(async (req, res) => {
  const { sourceUrl, format, live = false, manual = false } = req.body ?? {};
  const url = roomSource(format, sourceUrl);
  if (!url || typeof live !== 'boolean' || typeof manual !== 'boolean' || (live && format !== 'hls') ||
    (manual && (format === 'external' || (format === 'hls' && !/\.m3u8$/i.test(new URL(url).pathname)) ||
      (format === 'mp4' && !/\.mp4$/i.test(new URL(url).pathname))))) {
    return apiError(res, 400, 'MEDIA_INPUT_INVALID', 'Select an approved media source and a valid format.');
  }
  if (manual && (format === 'hls' || format === 'mp4') && !canRelay(format, url)) {
    return apiError(res, 400, 'MEDIA_RELAY_REQUIRED', 'Manual HLS and MP4 links must come from a relay-enabled media host.');
  }
  const [updated] = await prisma.$queryRaw<StoredPlayback[]>`
    UPDATE "Stream"
    SET "sourceUrl" = ${url}, "format" = ${format}, "live" = ${live}, "paused" = true, "position" = 0,
      "playbackAt" = GREATEST("playbackAt" + INTERVAL '1 millisecond', CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
      "updatedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
    WHERE "id" = ${req.params.id} AND "userId" = ${req.userId!}
    RETURNING "sourceUrl", "format", "live", "paused", "position", "playbackAt"
  `;
  if (!updated) return apiError(res, 404, 'ROOM_NOT_OWNED', 'Room unavailable.');
  revokeRoomRelay(req.params.id);
  const state = playbackState(updated);
  broadcastPlayback(req.params.id, state);
  if (req.query.state === '1') {
    return res.json(state);
  }
  return res.sendStatus(204);
}));

router.post('/:id/relay', run(async (req, res) => {
  const room = await findRoomAccess(req.params.id, req.userId!, req.get('x-room-invite'));
  if (!room || !canRelay(room.format, room.sourceUrl)) {
    return apiError(res, 404, 'RELAY_NOT_AVAILABLE', 'Relay playback is unavailable for this source.');
  }
  const url = grantRelay(req.params.id, req.sessionId!, room.userId === req.userId, room.sourceUrl);
  return url ? res.json({ url }) : apiError(res, 503, 'RELAY_BUSY', 'The media relay is busy. Try again shortly.');
}));

router.post('/:id/invite', run(async (req, res) => {
  const invite = randomBytes(32).toString('hex');
  const updated = await updateOwnedRoom(req, { invite });
  if (!updated) return apiError(res, 404, 'ROOM_NOT_OWNED', 'Room unavailable.');
  invalidateRoomChat(req.params.id);
  revokeRoomRelay(req.params.id, true);
  return res.json({ invite });
}));

router.delete('/:id', run(async (req, res) => {
  const result = await prisma.stream.deleteMany({ where: { id: req.params.id, userId: req.userId! } });
  if (!result.count) return apiError(res, 404, 'ROOM_NOT_OWNED', 'Room unavailable.');
  invalidateRoomChat(req.params.id, true);
  revokeRoomRelay(req.params.id);
  return res.sendStatus(204);
}));

export default router;
