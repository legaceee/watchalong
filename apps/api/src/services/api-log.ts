import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { RequestHandler, Response } from 'express';
import { live } from './metrics';

type Level = 'info' | 'warn' | 'error';
type LogDetails = { level: Level; code: string; message: string; method?: string; endpoint?: string;
  status?: number; durationMs?: number; requestId?: string };

const logFile = path.resolve(process.env.API_LOG_FILE || path.join(__dirname, '../../logs/api.log'));
const previousFile = `${logFile}.1`;
const maxBytes = 1_048_576;
const maxEntries = 200;
let writes: Promise<void> = Promise.resolve();
let fileHealthy = true;
let pendingLogs = 0;

export function writeLog(details: LogDetails) {
  if (pendingLogs >= 256) {
    live.droppedLogs++;
    return Promise.resolve();
  }
  pendingLogs++;
  const line = JSON.stringify({ timestamp: new Date().toISOString(), ...details });
  writes = writes.then(async () => {
    await mkdir(path.dirname(logFile), { recursive: true, mode: 0o700 });
    const size = await stat(logFile).then(result => result.size, error => {
      if (error.code === 'ENOENT') return 0;
      throw error;
    });
    if (size + Buffer.byteLength(line) + 1 > maxBytes) await rename(logFile, previousFile);
    await appendFile(logFile, line + '\n', { encoding: 'utf8', mode: 0o600 });
    fileHealthy = true;
  }).catch(() => {
    if (fileHealthy) console.error('[API] Could not write the API log file. Check the log directory permissions.');
    fileHealthy = false;
    console.error(line);
  }).finally(() => { pendingLogs--; });
  return writes;
}

export async function readLog(failuresOnly: boolean) {
  await writes;
  if (!fileHealthy) throw new Error('API log is not writable');
  const entries = [];
  for (const file of [logFile, previousFile]) {
    const content = await readFile(file, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    for (const line of content.trimEnd().split('\n').reverse()) {
      if (!line) continue;
      try {
        const record = JSON.parse(line) as LogDetails & { timestamp: string };
        if (!failuresOnly || record.level !== 'info') entries.push(record);
      } catch {
        // A partially written final line can be skipped.
      }
      if (entries.length === maxEntries) return entries;
    }
  }
  return entries;
}

export function apiError(res: Response, status: number, code: string, message: string, logMessage = message) {
  res.locals.failure = { code, message: logMessage };
  return res.status(status).json({ error: message, code, requestId: res.locals.requestId });
}

function endpointName(url: string) {
  const pathname = url.split('?')[0].toLowerCase().replace(/\/$/, '');
  if (/^\/api\/(auth\/(register|login|refresh|logout)|admin\/(logs|overview)|streams|discovery)$/.test(pathname)) return pathname;
  if (/^\/api\/relay\/[^/]+\/[^/]+$/.test(pathname)) return '/api/relay/:grant/:asset';
  if (/^\/api\/streams\/[^/]+\/chat\/[^/]+$/.test(pathname)) return '/api/streams/:id/chat/:message';
  const room = pathname.match(/^\/api\/streams\/[^/]+(?:\/(invite|playback|media|relay|chat-attachment))?$/);
  return room ? `/api/streams/:id${room[1] ? '/' + room[1] : ''}` : '/api/*';
}

export const logRequest: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  const start = performance.now();
  const endpoint = endpointName(req.originalUrl);
  res.locals.requestId = requestId;
  res.set('X-Request-ID', requestId);
  res.once('finish', () => {
    if (res.locals.skipRequestLog) return;
    const status = res.statusCode;
    const successfulAuth = req.method === 'POST' && ['/api/auth/register', '/api/auth/login', '/api/auth/logout'].includes(endpoint);
    if (status < 400 && !successfulAuth) return;
    const failure = res.locals.failure;
    void writeLog({
      level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
      code: failure?.code ?? (status < 400 ? 'AUTH_SUCCESS' : status === 429 ? 'RATE_LIMITED' : `HTTP_${status}`),
      message: failure?.message ?? STATUS_CODES[status] ?? 'Request finished',
      method: req.method, endpoint, status, requestId, durationMs: Math.round(performance.now() - start),
    });
  });
  next();
};

export function databaseIssue(error: unknown) {
  if (!(error instanceof Error)) return undefined;
  const e = error as Error & { code?: string; errorCode?: string; meta?: { code?: string } };
  const code = e.meta?.code ?? e.code ?? e.errorCode;
  if (code && ['P2021', 'P2022', '42P01', '42703'].includes(code)) {
    return { code: 'DB_SCHEMA_MISSING', message: `Required database table or column is missing (${code}). Apply Prisma migrations.` };
  }
  if (code && ['P1000', 'P1010', '28P01', '28000', '42501'].includes(code)) {
    return { code: 'DB_ACCESS_DENIED', message: `Database authentication or permissions failed (${code}). Check database credentials and grants.` };
  }
  if (e.name === 'NeonDbError' || (code && ['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2037', '08001', '08006', '57P01'].includes(code))) {
    return { code: 'DB_UNAVAILABLE', message: 'The API could not complete a request to Neon. Check connectivity and database availability.' };
  }
  return undefined;
}

export function failureDetails(error: unknown) {
  if (error instanceof Error) {
    if (error.message.includes('Transactions are not supported in HTTP mode')) {
      return 'The database operation requested a transaction the Neon HTTP adapter cannot run.';
    }
    if (error.name === 'PrismaClientValidationError') {
      return 'The database query failed Prisma validation. Check the query and generated client.';
    }
    const code = (error as Error & { code?: string }).code;
    if (error.name === 'PrismaClientKnownRequestError' && typeof code === 'string' && /^(?:P\d{4}|[0-9][0-9A-Z]{4})$/.test(code)) {
      return `Prisma rejected the database operation (${code}).`;
    }
    const location = error.stack?.split('\n').slice(1).join('\n')
      .match(/apps[\\/]api[\\/]src[\\/]([\w./\\-]+\.ts:\d+)/)?.[1];
    if (location) return `An unexpected server error occurred in ${location.replaceAll('\\', '/')}.`;
  }
  return 'An unexpected server error occurred while handling this endpoint.';
}
