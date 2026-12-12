# Environment variables (backend/.env)

| Var | Purpose |
|---|---|
| NODE_ENV, PORT, APP_URL | runtime, port, public frontend URL (used in email links) |
| DATABASE_URL | `aisupercrm_app` connection (RLS) |
| SYSTEM_DATABASE_URL | `aisupercrm_system` connection (BYPASSRLS) |
| MIGRATION_DATABASE_URL | `aisupercrm_owner` connection |
| REDIS_URL | optional; enables BullMQ jobs |
| JWT_SECRET, ADMIN_JWT_SECRET | distinct random 48+ char secrets |
| BCRYPT_COST | password hashing cost |
| SMTP_HOST/PORT/USER/PASS, MAIL_FROM, SUPER_ADMIN_NOTIFY_EMAIL | email; unset = "awaiting configuration" |
| RAZORPAY_KEY_ID / KEY_SECRET / WEBHOOK_SECRET | payments; unset = "awaiting configuration". Never put in the frontend |
| ACCOUNT_RETENTION_DAYS | soft-delete retention (default 30) |
| SEED_SUPERADMIN_EMAIL / PASSWORD / NAME | used only by `npm run seed:superadmin` |

| INTEGRATION_ENCRYPTION_KEY | 32 bytes (64 hex chars or base64). Encrypts stored WhatsApp/Google tokens (AES-256-GCM). Required before anyone can connect an integration; generate with `openssl rand -hex 32`, and never change it without reconnecting. |
| META_APP_ID, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN, META_GRAPH_VERSION | Meta app for WhatsApp + lead webhooks. Secret verifies webhook signatures. Unset = "awaiting configuration" |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI | Google Calendar OAuth. Redirect URI is exactly `https://<api-domain>/api/integrations/google/callback` |
| ANTHROPIC_API_KEY | AI assistant + Voice-to-CRM. Server-side only. Unset = "awaiting configuration" |
| AI_MODEL, AI_DAILY_LIMIT, AI_BASE_URL | model id (default `claude-sonnet-5-5`), requests per business per day (default 200), optional gateway URL |

Razorpay webhook URL: `https://<domain>/api/webhooks/razorpay` (events: payment.captured, payment.failed, order.paid).

Meta webhook URL: `https://<domain>/api/webhooks/meta` (subscribe to `messages` for WhatsApp and `leadgen` for Pages). Verify token = META_WEBHOOK_VERIFY_TOKEN.
