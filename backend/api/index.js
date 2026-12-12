// Vercel serverless entry: the Express app, with migrations applied once per cold start.
import { createApp } from '../dist/src/app.js';
import { runMigrations } from '../dist/src/migrate.js';

const app = createApp();
let ready = null;
export default async function handler(req, res) {
  ready ??= runMigrations(false).catch((e) => { ready = null; throw e; });
  try { await ready; } catch (e) { console.error('migration failed', e); res.statusCode = 503; res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ error: { code: 'db_unavailable', message: 'The service is starting up. Please retry.' } })); }
  return app(req, res);
}
