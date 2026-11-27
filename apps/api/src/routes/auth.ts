import { Router, Request, Response, NextFunction } from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { prisma } from '@repo/db';
import { registerSchema, loginSchema } from '@repo/shared';
import { allowedOrigin, isAdmin, signAccess } from '../middleware/auth';
import { apiError } from '../services/api-log';
import { revokeChatSession } from '../services/chat';
import { revokeRelaySession } from '../services/relay';

const router = Router();
const cookie = 'watchalong_refresh';
const lifetime = 7 * 24 * 60 * 60 * 1000;
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  path: '/api/auth',
};

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function refreshCookie(req: Request) {
  return req.headers.cookie?.match(/(?:^|;\s*)watchalong_refresh=([\da-f-]{36}\.[\da-f]{64})(?:;|$)/)?.[1];
}

function respond(res: Response, user: { id: string; email: string }, id: string, secret: string, expiresAt: Date) {
  res.cookie(cookie, `${id}.${secret}`, { ...cookieOptions, expires: expiresAt });
  return res.json({
    user: { id: user.id, email: user.email, isAdmin: isAdmin(user.id) },
    accessToken: signAccess(user.id, id),
  });
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method === 'POST' && !allowedOrigin(req.get('origin'))) {
    return apiError(res, 403, 'ORIGIN_MISMATCH', 'Request origin is not allowed.',
      'The browser origin was missing or did not match APP_ORIGIN.');
  }
  return next();
});

const credentialsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 15, standardHeaders: true, legacyHeaders: false,
  handler: (_req, res) => apiError(res, 429, 'AUTH_RATE_LIMITED', 'Too many sign-in attempts. Try again later.'),
});
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);

async function registerUser(email: string, password: string, sessionId: string, refreshHash: string, expiresAt: Date) {
  const user = { id: randomUUID(), email };
  const passwordHash = await bcrypt.hash(password, 12);
  // Neon HTTP supports a single atomic statement here, including both inserts.
  await prisma.$executeRaw`
    WITH account AS (
      INSERT INTO "User" ("id", "email", "passwordHash", "updatedAt")
      VALUES (${user.id}, ${email}, ${passwordHash}, CURRENT_TIMESTAMP)
      RETURNING "id"
    )
    INSERT INTO "AuthSession" ("id", "userId", "refreshHash", "expiresAt")
    SELECT ${sessionId}, "id", ${refreshHash}, ${expiresAt} FROM account
  `;
  return user;
}

for (const action of ['register', 'login'] as const) {
  router.post(`/${action}`, credentialsLimiter, async (req: Request, res: Response, next: NextFunction) => {
    const parsed = (action === 'register' ? registerSchema : loginSchema).safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.errors[0];
      const field = issue.path[0] === 'email' ? 'email' : issue.path[0] === 'password' ? 'password' : 'request body';
      return apiError(res, 400, 'AUTH_VALIDATION_FAILED', issue.message, `Authentication validation failed for ${field}.`);
    }
    const { email, password } = parsed.data;

    try {
      const id = randomUUID();
      const secret = randomBytes(32).toString('hex');
      const refreshHash = hash(secret);
      const expiresAt = new Date(Date.now() + lifetime);
      const previous = refreshCookie(req);
      let user: { id: string; email: string };
      if (action === 'login') {
        const account = await prisma.user.findUnique({ where: { email } });
        const valid = await bcrypt.compare(password, account?.passwordHash ?? dummyHash);
        if (!account || !valid) return apiError(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
        user = account;
        await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        await prisma.authSession.create({ data: { id, userId: user.id, refreshHash, expiresAt } });
      } else {
        user = await registerUser(email, password, id, refreshHash, expiresAt);
      }

      if (previous) {
        const [previousId, previousSecret] = previous.split('.');
        const removed = await prisma.authSession.deleteMany({ where: { id: previousId, refreshHash: hash(previousSecret) } });
        if (removed.count) {
          revokeChatSession(previousId);
          revokeRelaySession(previousId);
        }
      }
      return respond(res, user, id, secret, expiresAt);
    } catch (error) {
      const dbError = error as { code?: string; meta?: { code?: string } };
      if (action === 'register' && (dbError.code === 'P2002' || dbError.code === '23505' || dbError.meta?.code === '23505')) {
        return apiError(res, 409, 'EMAIL_ALREADY_REGISTERED', 'Email is already registered. Sign in with that account.');
      }
      return next(error);
    }
  });
}

router.post('/refresh', async (req, res, next) => {
  const value = refreshCookie(req);
  if (!value) {
    res.locals.skipRequestLog = true; // Expected when opening the app signed out.
    return apiError(res, 401, 'REFRESH_COOKIE_MISSING', 'Session expired');
  }
  const [id, secret] = value.split('.');
  try {
    const replacement = randomBytes(32).toString('hex');
    const [user] = await prisma.$queryRaw<{ id: string; email: string; expiresAt: Date }[]>`
      WITH rotated AS (
        UPDATE "AuthSession" SET "refreshHash" = ${hash(replacement)}
        WHERE "id" = ${id} AND "refreshHash" = ${hash(secret)} AND "expiresAt" > CURRENT_TIMESTAMP
        RETURNING "userId", "expiresAt"
      )
      SELECT "User"."id", "User"."email", rotated."expiresAt"
      FROM rotated JOIN "User" ON "User"."id" = rotated."userId"
    `;
    if (!user) return apiError(res, 401, 'REFRESH_TOKEN_REJECTED', 'Session expired');
    return respond(res, user, id, replacement, user.expiresAt);
  } catch (error) {
    return next(error);
  }
});

router.post('/logout', async (req, res, next) => {
  const value = refreshCookie(req);
  try {
    if (value) {
      const [id, secret] = value.split('.');
      const removed = await prisma.authSession.deleteMany({ where: { id, refreshHash: hash(secret) } });
      if (removed.count) {
        revokeChatSession(id);
        revokeRelaySession(id);
      }
    }
    res.clearCookie(cookie, cookieOptions);
    return res.sendStatus(204);
  } catch (error) {
    return next(error);
  }
});

export default router;
