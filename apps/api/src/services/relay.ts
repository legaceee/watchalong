import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { Router } from 'express';
import { accessSecret } from '../middleware/auth';
import { apiError } from './api-log';
import { live } from './metrics';

interface Grant { room: string; session: string; host: boolean; url: string; expires: number }
class RelayError extends Error {}
const grants = new Map<string, Grant>();
const maxManifest = 2 * 1024 * 1024;
const maxMedia = 1024 * 1024 * 1024;
const reserved = new BlockList();
const embedHosts = ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com'];
for (const [ip, cidr] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) reserved.addSubnet(ip, cidr, 'ipv4');

function relayUrl(value: string) {
  try {
    if (value.length > 2048) return null;
    const url = new URL(value);
    const origins = (process.env.RELAY_ORIGINS ?? '').split(',').map(origin => origin.trim());
    if (url.protocol !== 'https:' || url.port || url.username || url.password || isIP(url.hostname) ||
        embedHosts.some(host => url.hostname.replace(/\.$/, '') === host || url.hostname.replace(/\.$/, '').endsWith('.' + host)) ||
        !url.hostname.includes('.') || !origins.includes(url.origin)) return null;
    url.hash = '';
    return url;
  } catch { return null; }
}

export function canRelay(format: unknown, value: string) {
  const url = relayUrl(value);
  return !!url && ((format === 'hls' && /\.m3u8$/i.test(url.pathname)) ||
    (format === 'mp4' && /\.mp4$/i.test(url.pathname)));
}

export function grantRelay(room: string, session: string, host: boolean, url: string) {
  for (const [key, grant] of grants) {
    if (grant.expires <= Date.now()) grants.delete(key);
    else if (grant.room === room && grant.session === session && grant.url === url) return '/api/relay/' + key + '/main';
  }
  if (grants.size >= 600) return null;
  const key = randomBytes(24).toString('base64url');
  grants.set(key, { room, session, host, url, expires: Date.now() + 4 * 60 * 60_000 });
  return '/api/relay/' + key + '/main';
}

export function revokeRoomRelay(room: string, guestsOnly = false) {
  for (const [key, grant] of grants) if (grant.room === room && (!guestsOnly || !grant.host)) grants.delete(key);
}

export function revokeRelaySession(session: string) {
  for (const [key, grant] of grants) if (grant.session === session) grants.delete(key);
}

function cipherKey(grant: string) {
  return createHash('sha256').update('watchalong-relay:' + grant + ':' + accessSecret()).digest();
}

function encodeAsset(grant: string, url: string) {
  const key = cipherKey(grant);
  // Keep a segment's relay URL stable across successive live playlist downloads.
  const nonce = createHmac('sha256', key).update('asset-nonce:').update(url).digest().subarray(0, 12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(url, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url');
}

function decodeAsset(grant: string, asset: string) {
  if (!/^[\w-]{39,2800}$/.test(asset)) return null;
  try {
    const data = Buffer.from(asset, 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', cipherKey(grant), data.subarray(0, 12));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
  } catch { return null; }
}

async function fetchMedia(url: URL, signal: AbortSignal, range?: string) {
  const { address } = await lookup(url.hostname, { family: 4 });
  if (reserved.check(address, 'ipv4')) throw new RelayError('The media host resolved to a private or reserved address.');
  return new Promise<IncomingMessage>((resolve, reject) => {
    const options = {
      family: 4, autoSelectFamily: false, agent: false as const, signal, timeout: 8000,
      lookup: (_host: string, _options: unknown, callback: (error: null, address: string, family: number) => void) => callback(null, address, 4),
      headers: range ? { Range: range } : {},
    };
    const upstream = request(url, options, resolve);
    upstream.on('error', reject);
    upstream.on('timeout', () => upstream.destroy(new Error('Upstream timed out')));
    upstream.end();
  });
}

function rewritePlaylist(body: string, base: URL, grant: string) {
  if (!/^#EXTM3U(?:\r?\n|$)/.test(body)) throw new RelayError('The origin did not return an HLS playlist.');
  const asset = (reference: string) => {
    const url = relayUrl(new URL(reference, base).href);
    if (!url || !/\.(?:m3u8|ts|m4s|mp4|aac|mp3|vtt|webvtt|m4a)$/i.test(url.pathname)) {
      throw new RelayError('The HLS playlist contains an unapproved resource.');
    }
    return '/api/relay/' + grant + '/' + encodeAsset(grant, url.href);
  };
  return body.split(/\r?\n/).map(line => {
    const value = line.trim();
    if (!value) return line;
    if (!value.startsWith('#')) return asset(value);
    if (/^#EXT-X-(?:DEFINE|SESSION-KEY|CONTENT-STEERING):/i.test(value) ||
        /^#EXT-X-KEY:(?!METHOD=NONE(?:$|,))/i.test(value)) throw new RelayError('The playlist uses unsupported encryption or HLS extensions.');
    return value.replace(/\bURI="([^"]+)"/g, (_match, reference: string) => 'URI="' + asset(reference) + '"');
  }).join('\n');
}

function streamType(url: URL, contentType: string) {
  if (/\.mp4$/i.test(url.pathname) && contentType === 'application/mp4') return 'video/mp4';
  if (/\.(?:vtt|webvtt)$/i.test(url.pathname) && contentType === 'text/vtt') return 'text/vtt';
  if (/^(?:video|audio)\/[a-z0-9.+-]+$/.test(contentType)) return contentType;
  if (contentType === 'application/octet-stream' || contentType === 'binary/octet-stream') {
    if (/\.mp4$/i.test(url.pathname)) return 'video/mp4';
    if (/\.m4s$/i.test(url.pathname)) return 'video/iso.segment';
    if (/\.ts$/i.test(url.pathname)) return 'video/mp2t';
    if (/\.aac$/i.test(url.pathname)) return 'audio/aac';
    if (/\.mp3$/i.test(url.pathname)) return 'audio/mpeg';
    if (/\.m4a$/i.test(url.pathname)) return 'audio/mp4';
  }
  return null;
}

export const relay = Router();
relay.get('/:grant/:asset', (req, res) => {
  void serve().catch(error => {
    if (res.headersSent) res.destroy();
    else if (!res.destroyed) apiError(res, 502, 'RELAY_UPSTREAM_REJECTED',
      'The media relay could not load this source.', error instanceof RelayError ? error.message : 'The upstream media request failed.');
  });

  async function serve() {
    const key = req.params.grant;
    const grant = grants.get(key);
    if (!grant || grant.expires <= Date.now()) {
      grants.delete(key);
      return apiError(res, 403, 'RELAY_TICKET_EXPIRED', 'Playback access expired. Reopen the room.');
    }
    const raw = req.params.asset === 'main' ? grant.url : decodeAsset(key, req.params.asset);
    const url = raw && relayUrl(raw);
    if (!url) return apiError(res, 403, 'RELAY_ASSET_REJECTED', 'This media resource is unavailable.');
    if (live.relayActive >= live.relayLimit) return apiError(res, 503, 'RELAY_BUSY', 'The media relay is busy. Try again shortly.');

    const range = req.get('range');
    if (range && !/^bytes=(?:\d{1,14}-\d{0,14}|-\d{1,14})$/.test(range)) {
      return apiError(res, 416, 'RELAY_RANGE_INVALID', 'Unsupported media range.');
    }
    const manifest = /\.m3u8$/i.test(url.pathname);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once('close', cancel);
    live.relayActive++;
    let upstream: IncomingMessage | undefined;
    try {
      const signal = manifest ? AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) : controller.signal;
      upstream = await fetchMedia(url, signal, manifest ? undefined : range);
      if (upstream.statusCode === 416) {
        res.status(416).end();
        return;
      }
      if (upstream.statusCode !== 200 && upstream.statusCode !== 206) {
        throw new RelayError(`The origin returned HTTP ${upstream.statusCode ?? 502}. Relay requests do not follow redirects.`);
      }
      if (upstream.headers['content-encoding'] && upstream.headers['content-encoding'] !== 'identity') {
        throw new RelayError('The origin returned an unsupported content encoding.');
      }

      res.set('Content-Security-Policy', "default-src 'none'; sandbox");
      if (manifest) {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of upstream) {
          size += chunk.length;
          if (size > maxManifest) throw new RelayError('The HLS playlist exceeds the size limit.');
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
        res.type('application/vnd.apple.mpegurl').send(rewritePlaylist(body, url, key));
        return;
      }

      const mime = streamType(url, (upstream.headers['content-type'] ?? '').split(';')[0].toLowerCase().trim());
      const length = Number(upstream.headers['content-length']);
      if (!mime || (Number.isFinite(length) && length > maxMedia)) throw new RelayError('The origin returned an unsupported media type or size.');

      res.status(upstream.statusCode).type(mime);
      for (const header of ['content-range', 'accept-ranges', 'content-length']) {
        const value = upstream.headers[header];
        if (typeof value === 'string') res.set(header, value);
      }
      let size = 0;
      await pipeline(upstream, new Transform({
        transform(chunk, _encoding, done) {
          size += chunk.length;
          if (size > maxMedia) done(new Error('Media too large'));
          else done(null, chunk);
        },
      }), res);
    } finally {
      upstream?.destroy();
      live.relayActive--;
      res.off('close', cancel);
    }
  }
});
