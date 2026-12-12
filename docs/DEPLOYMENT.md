# Deployment

1. **Postgres roles** (as superuser):
```sql
CREATE ROLE aisupercrm_owner LOGIN PASSWORD '...';
CREATE ROLE aisupercrm_app LOGIN PASSWORD '...' NOBYPASSRLS;
CREATE ROLE aisupercrm_system LOGIN PASSWORD '...' BYPASSRLS;
CREATE DATABASE aisupercrm OWNER aisupercrm_owner;
```
2. Set `.env` (see ENV.md). Use strong unique secrets and `NODE_ENV=production`.
3. `cd backend && npm ci && npm run build && npm run migrate` then `SEED_SUPERADMIN_EMAIL=... SEED_SUPERADMIN_PASSWORD=... npm run seed:superadmin`.
4. Start `node dist/server.js` behind HTTPS reverse proxy (route `/api` to backend). Frontend: `cd frontend && npm ci && npm run build`, serve `dist/` (SPA fallback to index.html).
5. Configure SMTP and Razorpay keys + webhook; confirm in Super Admin → System that both show configured.
6. **Integrations (optional, each independent):** set `INTEGRATION_ENCRYPTION_KEY` first. Meta: create an app, add WhatsApp + Webhooks, set callback `https://<domain>/api/webhooks/meta` and your verify token. Google: OAuth client with redirect `https://<api-domain>/api/integrations/google/callback`. AI: set `ANTHROPIC_API_KEY`. Each business then connects its own WhatsApp number / Google account from Integrations. Test each with a real account before launch.
7. **Automations** need WhatsApp connected and an approved message template per rule. They run every 15 minutes (BullMQ if `REDIS_URL`, else in-process). Run a single API instance per timer, or set `REDIS_URL` so only one worker fires; sends are de-duplicated in the database either way.
8. Tests need a separate `aisupercrm_test` DB with the same roles.
