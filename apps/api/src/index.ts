import 'dotenv/config';
import express, { ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { createServer } from 'node:http';
import { apiError, databaseIssue, failureDetails, logRequest, writeLog } from './services/api-log';
import { live, limits, trackApi } from './services/metrics';

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
    return apiError(res, error.status, 'INVALID_BODY', 'Invalid request body');
  }
  const issue = databaseIssue(error);
  if (issue) {
    return apiError(res, 503, issue.code, 'The database is temporarily unavailable. Share the request ID with an administrator.', issue.message);
  }
  return apiError(res, 500, 'UNEXPECTED_ERROR', 'Request failed. Try again shortly.', failureDetails(error));
};

async function start() {
  const port = Number(process.env.PORT || 4000);
  const production = process.env.NODE_ENV === 'production';
  const { accessSecret, verifyAccess } = await import('./middleware/auth');
  accessSecret();
  if (production) {
    const origin = process.env.APP_ORIGIN;
    if (!origin || !origin.startsWith('https://') || !URL.canParse(origin) || new URL(origin).origin !== origin) {
      throw new Error('Set APP_ORIGIN to the exact public HTTPS origin without a trailing slash.');
    }
  }

  const [auth, streams, admin, discovery, chat, media] = await Promise.all([
    import('./routes/auth'), import('./routes/streams'), import('./routes/admin'), import('./routes/discovery'),
    import('./services/chat'), import('./services/relay'),
  ]);
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'loopback') app.set('trust proxy', 'loopback');
  app.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  app.use('/api', logRequest, trackApi);
  app.use('/api/streams/:roomId/chat-attachment', (_req, res, next) => {
    if (live.attachmentUploads >= limits.attachmentTransfers) {
      res.set('Retry-After', '2');
      return apiError(res, 503, 'ATTACHMENT_BUSY', 'Uploads are busy. Try again shortly.');
    }
    live.attachmentUploads++;
    res.once('close', () => { live.attachmentUploads--; });
    return next();
  }, express.json({ limit: '3mb' }));
  app.use('/api', express.json({ limit: '8kb' }));
  const refreshLimiter = rateLimit({
    windowMs: 60_000, max: 2400, standardHeaders: true, legacyHeaders: false,
    handler: (_req, res) => apiError(res, 429, 'REFRESH_RATE_LIMITED', 'Too many session refreshes. Try again shortly.'),
  });
  app.post('/api/auth/refresh', refreshLimiter);
  app.use('/api/auth', rateLimit({
    windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false,
    skip: req => req.path.toLowerCase().replace(/\/$/, '') === '/refresh',
    handler: (_req, res) => apiError(res, 429, 'SESSION_RATE_LIMITED', 'Too many session requests. Try again shortly.'),
  }), auth.default);
  app.use('/api/streams', rateLimit({
    windowMs: 60_000, max: 240, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => {
      const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
      if (token && token.length < 2048) {
        try { return 'account:' + verifyAccess(token).userId; } catch { /* unauthenticated request */ }
      }
      return 'ip:' + req.ip;
    },
    handler: (_req, res) => apiError(res, 429, 'ROOM_RATE_LIMITED', 'Too many room requests. Try again shortly.'),
  }), streams.default);
  app.use('/api/admin', admin.default);
  app.use('/api/discovery', discovery.default);
  app.use('/api/relay', media.relay);
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api', (_req, res) => apiError(res, 404, 'ENDPOINT_NOT_FOUND', 'Endpoint not found'));
  if (production) {
    const web = path.resolve(__dirname, '../../web/dist');
    app.use(express.static(web));
    app.get('*', (_req, res) => res.sendFile(path.join(web, 'index.html')));
  }
  app.use(handleError);

  const server = createServer(app);
  chat.attachChat(server);
  await new Promise<void>((resolve, reject) => {
    server.listen(port, process.env.BIND_HOST || '127.0.0.1', resolve).once('error', reject);
  });
  const message = `Listening on port ${port}.`;
  console.log(`[API] ${message}`);
  await writeLog({ level: 'info', code: 'API_STARTED', message });
}

const settings = [
  'Set JWT_SECRET to a random secret of at least 32 bytes.',
  'Set APP_ORIGIN to the exact public HTTPS origin without a trailing slash.',
  'Set DATABASE_URL to your Neon PostgreSQL connection string.',
];
void start().catch(async (error: Error & { code?: string }) => {
  const message = error.code === 'EADDRINUSE'
    ? 'The API port is already in use. Stop the other process or change PORT and the frontend proxy target.'
    : settings.includes(error.message) ? error.message : 'API startup failed. Check the application configuration.';
  console.error(`[API] ${message}`);
  await writeLog({ level: 'error', code: error.code === 'EADDRINUSE' ? 'API_PORT_IN_USE' : 'API_START_FAILED', message });
  process.exitCode = 1;
});
