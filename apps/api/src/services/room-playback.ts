import type { MediaFormat, RoomMediaState } from '@repo/shared';
import { roomSource } from './discovery';
import { canRelay } from './relay';

export type StoredPlayback = {
  sourceUrl: string; format: string; live: boolean; paused: boolean; position: number; playbackAt: Date;
};

export function playbackState(room: StoredPlayback): RoomMediaState {
  const sourceUrl = room.sourceUrl ? roomSource(room.format, room.sourceUrl) : null;
  const elapsed = Math.max(0, Date.now() - room.playbackAt.getTime()) / 1000;
  const position = room.live
    ? room.position === 0 ? 12 : room.position + (room.paused ? elapsed : 0)
    : room.position + (room.paused ? 0 : elapsed);
  return {
    sourceUrl, format: sourceUrl ? room.format as MediaFormat : null, live: room.live, paused: room.paused,
    position, relay: !!sourceUrl && canRelay(room.format, sourceUrl), revision: room.playbackAt.getTime(),
  };
}
