# Database

Source of truth: `backend/migrations/001`–`006`.

| Group | Tables |
|---|---|
| Platform-only (app role cannot read) | super_admins, auth_tokens, email_logs, webhook_events, app_settings, email_templates, api_error_logs (plans: app role read-only) |
| Tenant (RLS) | tenants, business_profiles, branches, roles, users, subscriptions, subscription_payments, audit_logs, support_tickets, support_ticket_replies |

Seed: plan `professional` ₹999 (99900 paise, 14 trial days), default email templates. Invoice numbers `ASC-YYYY-NNNNNN` via sequence. Soft delete via `deleted_at`; purge after `ACCOUNT_RETENTION_DAYS` (30). Tenant isolation tests: `backend/tests/isolation.test.ts`.

| Migration | Adds (all tenant tables have FORCE RLS) |
|---|---|
| 002 | customers, leads (+activities), services, appointments, staff links |
| 003 | tenant_counters, invoices (+items), payments, inventory_items, stock_movements, membership_plans, memberships, loyalty_ledger |
| 004 | integration_connections (encrypted secrets), whatsapp_messages, `leads.external_id`, appointment Google fields |
| 005 | ai_proposals, ai_usage |
| 006 | automation_rules, automation_runs, `customers.whatsapp_opt_out`, performance indexes |

Postgres foreign-key checks bypass RLS, so every referenced id from a request is re-validated under RLS (`assertOwn`).
