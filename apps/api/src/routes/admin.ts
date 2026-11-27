import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticateToken, AuthRequest, isAdmin } from '../middleware/auth';
import { apiError, readLog } from '../services/api-log';

const router = Router();
router.use(rateLimit({ windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false,
  handler: (_req, res) => apiError(res, 429, 'ADMIN_RATE_LIMITED', 'Too many log requests. Try again shortly.'),
}));
router.get('/logs', authenticateToken, async (req: AuthRequest, res) => {
  if (!isAdmin(req.userId!)) return apiError(res, 403, 'ADMIN_REQUIRED', 'Administrator access is required.');
  try {
    return res.json({ entries: await readLog(req.query.level !== 'all') });
  } catch {
    return apiError(res, 503, 'LOG_READ_FAILED', 'Could not read the API log file. Check its path and permissions.');
  }
});
export default router;
