import { z } from 'zod';

export type ContentCategory = 'youtube' | 'sports' | 'movies';
export type MediaFormat = 'youtube' | 'external' | 'hls' | 'mp4';

export const CHAT_FILE_BYTES = 2 * 1024 * 1024;
export const CHAT_RETENTION_MS = 6 * 60 * 60 * 1000;
export const CHAT_STICKERS = ['🔥', '🙌', '🏆', '🍿', '😂', '👀', '💚', '💥'] as const;
export const CHAT_FILE_TYPES = ['image/gif', 'image/png', 'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg'] as const;

export type ChatContent =
  | { kind: 'text'; text: string }
  | { kind: 'sticker'; sticker: string }
  | { kind: 'image' | 'audio'; mime: string; data: string };
export type ChatMessage = (ChatContent | { kind: 'image' | 'audio'; mime: string }) &
  { id: string; author: string; userId: string; at: number };

export interface RoomState {
  name: string;
  sourceUrl: string | null;
  format: MediaFormat | null;
  live: boolean;
  host: boolean;
  invite?: string;
  paused: boolean;
  position: number;
  relay?: boolean;
  revision?: number;
}

export type RoomMediaState = Pick<RoomState, 'sourceUrl' | 'format' | 'live' | 'paused' | 'position' | 'relay' | 'revision'>;

export interface DiscoveryResult {
  title: string;
  provider: string;
  url: string;
  format: MediaFormat;
  description?: string;
  image?: string;
  directory?: boolean;
}

export interface DiscoveryResponse {
  results: DiscoveryResult[];
  providers: DiscoveryResult[];
  limited: boolean;
  unavailable: boolean;
}

export enum StreamStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
  EXPIRED = 'EXPIRED',
}

export const registerSchema = z.object({
  email: z.string().max(254).email('Invalid email address'),
  password: z.string().min(12, 'Password must be at least 12 characters').refine(value => new TextEncoder().encode(value).length <= 72, 'Password is too long'),
});

export const loginSchema = z.object({
  email: z.string().max(254).email('Invalid email address'),
  password: z.string().min(1, 'Password is required').max(1024),
});
