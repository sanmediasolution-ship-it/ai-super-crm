import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { csrfGuard, globalLimiter, CSRF_HEADER } from './middleware/security.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { authRouter } from './routes/auth.js';
import { tenantRouter } from './routes/tenant.js';
import { crmRouter } from './routes/crm.js';
import { trashRouter } from './routes/trash.js';
import { billingRouter } from './routes/billing.js';
import { integrationsRouter } from './routes/integrations.js';
import { aiRouter } from './routes/ai.js';
import { automationsRouter } from './routes/automations.js';
import { subscriptionRouter } from './routes/subscription.js';
import { webhookRouter } from './routes/webhooks.js';
import { adminRouter } from './routes/admin/index.js';
import crypto from 'node:crypto';
import { sys } from './db.js';
import { runMaintenance } from './jobs/sweep.js';
import { runAllAutomations } from './services/automation.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'], imgSrc: ["'self'", 'data:', 'blob:'], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"] } } }));
  app.use(cors({ origin: config.APP_URL, credentials: true, allowedHeaders: ['Content-Type', CSRF_HEADER] }));
  app.use(globalLimiter);

  // Webhooks need the raw body for signature verification, so they are mounted before JSON parsing.
  app.use('/api/webhooks', webhookRouter);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(csrfGuard);

  app.get('/api/health', async (_req, res) => {
    try { await sys.query('SELECT 1'); res.json({ status: 'ok' }); } catch { res.status(503).json({ status: 'db_down' }); }
  });
  // Scheduled work when there is no long-running process (Vercel Cron sends `Authorization: Bearer $CRON_SECRET`).
  app.get('/api/cron/run', async (req, res) => {
    const want = Buffer.from(`Bearer ${process.env.CRON_SECRET ?? ''}`); const got = Buffer.from(String(req.headers.authorization ?? ''));
    if (!process.env.CRON_SECRET || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.status(401).json({ error: { code: 'unauthorized', message: 'Unauthorized' } });
    res.json({ maintenance: await runMaintenance(), automations: await runAllAutomations() });
  });
  app.use('/api/auth', authRouter);
  app.use('/api/subscription', subscriptionRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', tenantRouter);
  app.use('/api', trashRouter);
  app.use('/api', crmRouter);
  app.use('/api', billingRouter);
  app.use('/api', integrationsRouter);
  app.use('/api', aiRouter);
  app.use('/api', automationsRouter);

  // Production single-service hosting: serve the built SPA from the same origin (so cookies and CSRF need no cross-site setup).
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dist = [path.resolve(here, '../../frontend/dist'), path.resolve(here, '../../../frontend/dist')].find((d) => fs.existsSync(path.join(d, 'index.html')));
  if (dist && config.SERVE_FRONTEND) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
