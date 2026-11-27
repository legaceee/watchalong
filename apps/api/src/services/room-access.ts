import { prisma } from '@repo/db';

export function roomAccessWhere(id: string, userId: string, invite: unknown) {
  return {
    id,
    OR: [
      { userId },
      ...(typeof invite === 'string' && /^[0-9a-f]{64}$/.test(invite) ? [{ invite }] : []),
    ],
  };
}

export async function findRoomAccess(id: string, userId: string, invite: unknown) {
  return prisma.stream.findFirst({
    where: roomAccessWhere(id, userId, invite),
    select: { userId: true, sourceUrl: true, format: true, live: true, paused: true, position: true, playbackAt: true },
  });
}
