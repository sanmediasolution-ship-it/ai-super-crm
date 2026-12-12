# API (all under `/api`, JSON; mutating calls need header `X-Requested-By: ai-super-crm`)

Errors: `{ error: { code, message, details } }`. Unpaid/expired trial → 402 `subscription_required`; missing permission → 403; provider not set up → 503 `awaiting_configuration`. Permissions are `module.view` / `module.manage`.

**Auth** — GET `/auth/categories`; POST `/auth/register`, `/auth/verify-email`, `/auth/resend-verification`, `/auth/login`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/change-password`; GET `/auth/me`.
**Tenant** — GET `/dashboard`; POST `/onboarding/complete`; GET/PUT `/settings/business`; PUT `/settings/profile`; GET/POST `/support/tickets` (+replies).
**Subscription** — GET `/subscription`, `/subscription/payments`; POST `/subscription/checkout`, `/subscription/verify`, `/subscription/cancel`; PUT `/subscription/billing`; invoice PDF.
**CRM** — `/leads` (+`/:id/activities`, `/:id/convert`), `/customers`, `/appointments`, `/services`, `/branches`, `/staff` (+`/:id/resend-invite`), GET `/roles`, `/professionals`. Customers accept `whatsappOptOut`.
**Billing** — `/invoices` (+`/:id/void`, `/:id/pdf`), `/payments` (+`/:id/attach`, `/:id/void`), GET `/customers/:id/billing`, POST `/customers/:id/loyalty`, `/inventory` (+`/:id/stock`, `/:id/movements`), `/membership-plans`, `/memberships` (+`/sell`, `/:id/redeem`, `/:id/cancel`), GET `/reports/summary`, `/reports/export/:type`, `/notifications`.
**Integrations** — GET `/integrations`; PUT `/integrations/whatsapp`, `/integrations/meta-leads` (verified against the real Graph API before saving); GET `/integrations/google/connect` and `/google/callback`; POST `/integrations/:provider/check`; DELETE `/integrations/:provider`; POST `/appointments/:id/sync-calendar`; GET `/whatsapp/messages`, `/whatsapp/inbox`; POST `/whatsapp/send` (text or template).
**AI** — GET `/ai/status`; POST `/ai/chat` `{message, history, mode:'chat'|'voice'}` → `{reply, proposals}`; GET `/ai/proposals`; POST `/ai/proposals/:id/apply` | `/dismiss`. Needs `ai_assistant.view` (owner/admin by default). 429 `ai_limit` at the daily cap.
**Automations** — GET `/automations` (rules, WhatsApp state, last 50 runs); PUT `/automations/:kind` (`appointment_reminder` | `birthday` | `membership_expiry`; 422 `template_required`); POST `/automations/run` (409 `whatsapp_not_connected`).
**Webhooks** (raw body, signature verified, deduplicated) — POST `/webhooks/razorpay`; GET/POST `/webhooks/meta` (handshake + `X-Hub-Signature-256`).
**Super Admin** (`/admin/...`, separate cookie) — auth; dashboard; businesses (list/detail/create/suspend/activate/extend-trial/delete/restore); plans; payments; users; support; audit-logs; system/health; email-templates; settings.
