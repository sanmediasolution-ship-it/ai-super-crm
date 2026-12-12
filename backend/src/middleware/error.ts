import type { Request, Response, NextFunction } from 'express';
import { ApiError } from '../utils/errors.js';
import { sys } from '../db.js';
import { isProd, isTest } from '../config.js';

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction) {
  next(new ApiError(404, 'not_found', 'Route not found'));
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'bad_json', message: 'Invalid JSON body' } });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'too_large', message: 'Request body too large' } });

  if (!isTest) console.error(err);
  void sys.query(`INSERT INTO api_error_logs (tenant_id, method, path, status, message, stack) VALUES ($1,$2,$3,500,$4,$5)`,
    [req.auth?.tenantId ?? null, req.method, req.path, String(err?.message ?? err).slice(0, 500), isProd ? null : String(err?.stack ?? '').slice(0, 4000)])
    .catch(() => undefined);
  res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong on our side. Please try again.' } });
}
