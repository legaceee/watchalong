import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { ContentCategory } from '@repo/shared';
import { authenticateToken, AuthRequest } from '../middleware/auth';
import { apiError } from '../services/api-log';
import { discover } from '../services/discovery';

const router = Router();
router.get('/', authenticateToken, rateLimit({
  windowMs: 60_000, max: 18, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req: AuthRequest) => req.userId!,
  handler: (_req, res) => apiError(res, 429, 'DISCOVERY_RATE_LIMITED', 'Too many searches. Try again shortly.'),
}), async (req, res, next) => {
  const { category, q } = req.query;
  if (typeof q !== 'string' || q.trim().length < 2 || q.trim().length > 120 ||
    typeof category !== 'string' || !['youtube', 'sports', 'movies'].includes(category)) {
    return apiError(res, 400, 'DISCOVERY_QUERY_INVALID', 'Enter a search between 2 and 120 characters.');
  }
  try {
    const data = await discover(category as ContentCategory, q.trim());
    if (data.unavailable && data.providers.length === 0) {
      return apiError(res, 502, 'DISCOVERY_UPSTREAM_FAILED', 'The search provider is unavailable. Try again shortly.',
        'Configured discovery providers could not complete the search. Check API credentials, network access, and provider quota.');
    }
    return res.json(data);
  } catch (error) {
    return next(error);
  }
});
export default router;
