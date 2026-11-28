import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { RequestHandler } from 'express';

const eventLoop = monitorEventLoopDelay({ resolution: 20 });
eventLoop.enable();

const WINDOW = 60_000;
const latencyBounds = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000];
type Counts = { total: number; errors: number; limited: number; busy: number; latency: number[] };
type Bucket = { slot: number; counts: Counts; errors: Record<string, number> };
const buckets = new Map<number, Bucket>();
const empty = (): Counts => ({ total: 0, errors: 0, limited: 0, busy: 0, latency: Array(latencyBounds.length + 1).fill(0) });

export const limits = { httpInFlight: 160, sockets: 2400, room: 80, pendingJoins: 256, dbJoins: 32, chatWrites: 32,
  outboundBytes: 64 * 1024 * 1024, attachmentTransfers: 12 };
export const live = { http: 0, socketConnections: 0, pendingJoins: 0, dbJoins: 0, roomCount: 0, members: 0,
  chatWrites: 0, outboundBytes: 0, rejectedUpgrades: 0, rejectedRoomJoins: 0, slowSockets: 0,
  chatWriteRejected: 0, chatWriteErrors: 0, relayActive: 0, relayLimit: 64, droppedLogs: 0,
  attachmentUploads: 0, attachmentDownloads: 0,
};

export function recordApi(ms: number, status: number, code?: string) {
  const slot = Math.floor(Date.now() / 5000);
  let bucket = buckets.get(slot);
  if (!bucket) {
    bucket = { slot, counts: empty(), errors: {} };
    buckets.set(slot, bucket);
    for (const prior of buckets.keys()) if (prior < slot - 12) buckets.delete(prior);
  }
  const stats = bucket.counts;
  stats.total++;
  if (status >= 500) stats.errors++;
  if (status === 429) stats.limited++;
  if (status === 503) stats.busy++;
  const bin = latencyBounds.findIndex(bound => ms <= bound);
  stats.latency[bin < 0 ? latencyBounds.length : bin]++;
  if (code) bucket.errors[code] = (bucket.errors[code] ?? 0) + 1;
}

export const trackApi: RequestHandler = (req, res, next) => {
  const started = performance.now();
  const counted = !req.path.startsWith('/relay/') && !req.path.startsWith('/admin/');
  if (counted && live.http >= limits.httpInFlight) {
    recordApi(performance.now() - started, 503, 'API_BUSY');
    res.locals.failure = { code: 'API_BUSY', message: 'The API reached its in-flight request limit.' };
    res.set('Retry-After', '2');
    res.status(503).json({ code: 'API_BUSY', error: 'The API is busy. Try again shortly.', requestId: res.locals.requestId });
    return;
  }
  if (counted) live.http++;
  res.once('close', () => {
    if (counted) live.http--;
    if (res.writableFinished) recordApi(performance.now() - started, res.statusCode, res.locals.failure?.code);
  });
  next();
};

export function metricsSnapshot() {
  const stats = empty();
  const errorCodes: Record<string, number> = {};
  const first = Date.now() - WINDOW;
  for (const { slot, counts, errors } of buckets.values()) {
    if ((slot + 1) * 5000 < first) continue;
    stats.total += counts.total;
    stats.errors += counts.errors;
    stats.limited += counts.limited;
    stats.busy += counts.busy;
    counts.latency.forEach((count, index) => { stats.latency[index] += count; });
    for (const [code, count] of Object.entries(errors)) errorCodes[code] = (errorCodes[code] ?? 0) + count;
  }
  let rank = Math.ceil(stats.total * 0.95);
  const bin = stats.latency.findIndex(count => (rank -= count) <= 0);
  return {
    live: { ...live }, limits, process: { uptimeSeconds: Math.floor(process.uptime()),
      rssMiB: Math.round(process.memoryUsage().rss / 1024 ** 2), eventLoopP95Ms: Math.round(eventLoop.percentile(95) / 1e6) },
    lastMinute: { requests: stats.total, serverErrors: stats.errors, rateLimited: stats.limited, unavailable: stats.busy,
      p95BucketMs: stats.total ? latencyBounds[bin] ?? null : null,
      errorCodes: Object.entries(errorCodes).sort((a, b) => b[1] - a[1]).slice(0, 10),
    },
  };
}
