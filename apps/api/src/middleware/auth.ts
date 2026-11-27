import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '@repo/db';
import { apiError } from '../services/api-log';

const issuer = 'watchalong';
const audience = 'watchalong-api';

export function accessSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw new Error('Set JWT_SECRET to a random secret of at least 32 bytes.');
  return secret;
}

export interface AuthRequest extends Request {
  userId?: string;
  sessionId?: string;
}

export function allowedOrigin(origin: string | undefined) {
  const configured = process.env.APP_ORIGIN;
  return origin !== undefined && (configured ? origin === configured
    : ['http://localhost:3000', 'http://127.0.0.1:3000'].includes(origin));
}

export function verifyAccess(token: string) {
  const decoded = jwt.verify(token, accessSecret(), { algorithms: ['HS256'], issuer, audience });
  if (typeof decoded === 'string' || !decoded.sub || typeof decoded.sid !== 'string' || typeof decoded.exp !== 'number') {
    throw new Error('Invalid access token claims');
  }
  return { userId: decoded.sub, sessionId: decoded.sid, expiresAt: decoded.exp * 1000 };
}

export function requestAccess(req: Request, res: Response) {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) {
    apiError(res, 401, 'ACCESS_TOKEN_REQUIRED', 'Access token required');
    return null;
  }
  try {
    return verifyAccess(token);
  } catch (error) {
    const code = error instanceof jwt.TokenExpiredError ? 'ACCESS_TOKEN_EXPIRED' : 'ACCESS_TOKEN_INVALID';
    apiError(res, 401, code, 'Invalid or expired access token');
    return null;
  }
}

export function isAdmin(userId: string) {
  return (process.env.ADMIN_USER_IDS ?? '').split(',').some(id => id.trim() === userId);
}

export function signAccess(userId: string, sessionId: string) {
  return jwt.sign({ sid: sessionId }, accessSecret(), {
    algorithm: 'HS256', issuer, audience, subject: userId, expiresIn: '10m',
  });
}

export async function authenticateToken(req: AuthRequest, res: Response, next: NextFunction) {
  const claims = requestAccess(req, res);
  if (!claims) return;

  try {
    const session = await prisma.authSession.findFirst({
      where: { id: claims.sessionId, userId: claims.userId, expiresAt: { gt: new Date() } },
      select: { userId: true },
    });
    if (!session) return apiError(res, 401, 'SESSION_EXPIRED', 'Session expired');
    req.userId = session.userId;
    req.sessionId = claims.sessionId;
    return next();
  } catch (error) {
    return next(error);
  }
}
