import type { Request, Response, NextFunction } from 'express';
import { rateLimit } from 'express-rate-limit';
import { isTest } from '../config.js';
import { ApiError } from '../utils/errors.js';

export const CSRF_HEADER = 'x-requested-by';
export const CSRF_VALUE = 'ai-super-crm';

/**
 * Cookie auth + SameSite=Lax already blocks cross-site form posts. This adds a custom-header
 * requirement on state-changing requests: browsers cannot send it cross-origin without a CORS preflight,
 * which our CORS policy only allows for the configured app origin.
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path.startsWith('/api/webhooks/')) return next(); // signature-verified instead
  if (req.header(CSRF_HEADER) !== CSRF_VALUE) return next(new ApiError(403, 'csrf', 'Missing or invalid request header'));
  next();
}

const limiter = (windowMs: number, limit: number, message: string) =>
  rateLimit({
    windowMs, limit, standardHeaders: true, legacyHeaders: false, skip: () => isTest,
    handler: (_req, res) => { res.status(429).json({ error: { code: 'rate_limited', message } }); },
  });

export const globalLimiter = limiter(60_000, 300, 'Too many requests. Please slow down.');
export const loginLimiter = limiter(15 * 60_000, 20, 'Too many login attempts. Try again in a few minutes.');
export const registerLimiter = limiter(60 * 60_000, 20, 'Too many sign-up attempts. Try again later.');
export const sensitiveLimiter = limiter(15 * 60_000, 10, 'Too many requests. Try again later.');
