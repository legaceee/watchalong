import { prisma } from '@repo/db';
import { CHAT_RETENTION_MS, type ChatMessage } from '@repo/shared';
import type { StoredPlayback } from './room-playback';

type MemberRoom = StoredPlayback & { userId: string; validSession: boolean };
export interface ChatStorage {
  authorize(roomId: string, userId: string, sessionId: string, invite: string | null): Promise<MemberRoom | null>;
  loadHistory(roomId: string): Promise<{ payload: ChatMessage }[]>;
  store(roomId: string, payload: ChatMessage, bytes: number): Promise<void>;
  purge(): Promise<void>;
}

export const chatStorage: ChatStorage = {
  async authorize(roomId, userId, sessionId, invite) {
    const [room] = await prisma.$queryRaw<MemberRoom[]>`
      WITH session AS (
        SELECT 1 FROM "AuthSession"
        WHERE "id" = ${sessionId} AND "userId" = ${userId} AND "expiresAt" > CURRENT_TIMESTAMP
      ), allowed AS (
        SELECT "userId", "sourceUrl", "format", "live", "paused", "position", "playbackAt" FROM "Stream"
        WHERE "id" = ${roomId} AND ("userId" = ${userId} OR "invite" = ${invite})
          AND EXISTS (SELECT 1 FROM session)
      )
      SELECT allowed.*, EXISTS (SELECT 1 FROM session) AS "validSession"
      FROM (SELECT 1) AS result LEFT JOIN allowed ON true
    `;
    return room ?? null;
  },
  async loadHistory(roomId) {
    return prisma.$queryRaw<{ payload: ChatMessage }[]>`
      SELECT "payload" FROM (
        SELECT "id", "payload" - 'data' AS "payload", "createdAt" FROM "RoomChatMessage"
        WHERE "roomId" = ${roomId}
          AND "createdAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - ${CHAT_RETENTION_MS} * INTERVAL '1 millisecond'
        ORDER BY "createdAt" DESC, "id" DESC LIMIT 50
      ) recent ORDER BY "createdAt", "id"
    `;
  },
  async store(roomId, payload, bytes) {
    await prisma.$executeRaw`
      INSERT INTO "RoomChatMessage" ("id", "roomId", "payload", "createdAt", "bytes")
      VALUES (${payload.id}, ${roomId}, ${JSON.stringify(payload)}::jsonb,
        to_timestamp(${payload.at}::double precision / 1000) AT TIME ZONE 'UTC', ${bytes})
    `;
  },
  async purge() {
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
  },
};
