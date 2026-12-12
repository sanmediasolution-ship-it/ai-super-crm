# Architecture

- **Frontend:** Vite + React 19 + TypeScript + Tailwind (CSS-variable tokens, dark glass-black + lime default, light mode). SPA, served statically; `/api` proxied (dev) or routed by the reverse proxy (prod).
- **Backend:** Express 5 + TypeScript. Zod validation, helmet, CORS, rate limiting, CSRF header guard (`X-Requested-By: ai-super-crm`; webhooks exempt and signature-verified).
- **Database:** PostgreSQL. Every tenant table has `tenant_id` + FORCE ROW LEVEL SECURITY (`tenant_id = app_tenant_id()`).
- **Three DB roles:** `aisupercrm_owner` (migrations), `aisupercrm_app` (subject to RLS; all tenant requests via `withTenant`), `aisupercrm_system` (BYPASSRLS; auth, super admin, webhooks, jobs).
- **Auth:** JWT in httpOnly cookies. Tenant users `asc_session` (JWT_SECRET); super admins `asc_admin` (separate ADMIN_JWT_SECRET). Super admins are only created by the seed script, never by a public endpoint.
- **Subscriptions:** statuses trial/active/payment_pending/expired/cancelled/suspended; `resolveAccess` computes effective status. Paid routes use `requireActiveSubscription` (402). Trial starts after email verification.
- **Payments:** Razorpay order created server-side with the server's plan amount; checkout signature and webhook HMAC verified server-side; idempotent via `webhook_events`; amount-mismatch guard. Frontend never sees secrets.
- **Integrations:** all outbound HTTP goes through one injectable `net.fetch`. Tokens are AES-256-GCM encrypted and never returned by the API. Meta webhooks verify the HMAC signature, dedupe via `webhook_events`, and return 500 on a processing failure so Meta retries. Google sync is best-effort and records `google_sync_error` instead of blocking the appointment.
- **AI:** the model gets read-only tools scoped to the tenant (RLS) and *propose* tools that only create a pending `ai_proposals` row. Apply is a separate human action that re-checks permission and re-validates input. Tool results are treated as data (prompt-injection defence). Per-business daily quota.
- **Automations:** fixed rule kinds, off by default, need a WhatsApp template. Each (rule, target, occasion) is claimed with a unique `automation_runs` row *before* sending, so workers never double-message; failures are logged, not retried. Respects `customers.whatsapp_opt_out`.
- **Money:** integer paise everywhere; invoice paid/status recomputed from payment rows under row locks; overpayment and negative stock refused.
- **Jobs:** BullMQ (if `REDIS_URL`) else in-process hourly timer (+ 15-minute automations): expiry, 3-day warnings, 30-day purge of soft-deleted accounts.
- **Profession engine:** `backend/src/domain/professions.ts` — modules, labels, dashboard widgets, default roles/permissions per profession.
- **Email:** DB-stored templates, logged to `email_logs`; `not_configured` when SMTP absent.

Layout: `backend/{migrations,src/{routes,services,middleware,domain,jobs},tests}`, `frontend/src/{pages,admin,components,lib}`.
