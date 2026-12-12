-- AI SUPER CRM — Phase 1 core schema
-- Multi-tenant isolation: every tenant-owned table carries tenant_id and has
-- FORCE ROW LEVEL SECURITY. The tenant (app) DB role is subject to RLS and can only
-- see rows where tenant_id = app.tenant_id (set per transaction by the API).
-- The system DB role has BYPASSRLS and is used only for auth, super admin,
-- webhooks and background jobs.

CREATE OR REPLACE FUNCTION app_tenant_id() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

-- ---------------------------------------------------------------- platform tables (system role only)
CREATE TABLE super_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  failed_login_count int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX super_admins_email_uq ON super_admins (lower(email));

CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  price_paise integer NOT NULL CHECK (price_paise >= 0),
  currency text NOT NULL DEFAULT 'INR',
  period_months integer NOT NULL DEFAULT 1 CHECK (period_months > 0),
  trial_days integer NOT NULL DEFAULT 14 CHECK (trial_days >= 0),
  is_active boolean NOT NULL DEFAULT true,
  features jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE email_templates (
  key text PRIMARY KEY,
  name text NOT NULL,
  subject text NOT NULL,
  body_html text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE email_logs (
  id bigserial PRIMARY KEY,
  tenant_id uuid,
  to_email text NOT NULL,
  template_key text,
  subject text NOT NULL,
  status text NOT NULL CHECK (status IN ('sent','failed','not_configured')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_logs_created_idx ON email_logs (created_at DESC);

CREATE TABLE webhook_events (
  id text PRIMARY KEY,
  provider text NOT NULL,
  event text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE api_error_logs (
  id bigserial PRIMARY KEY,
  tenant_id uuid,
  method text,
  path text,
  status int,
  message text,
  stack text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_error_logs_created_idx ON api_error_logs (created_at DESC);

-- ---------------------------------------------------------------- tenants
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('doctor','pmu','mehendi','makeup','salon')),
  status text NOT NULL DEFAULT 'pending_verification'
    CHECK (status IN ('pending_verification','active','suspended')),
  created_by text NOT NULL DEFAULT 'self' CHECK (created_by IN ('self','super_admin')),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tenants_category_idx ON tenants (category);
CREATE INDEX tenants_deleted_idx ON tenants (deleted_at);

CREATE TABLE business_profiles (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  address text,
  city text,
  state text,
  country text,
  employee_count int,
  branch_count int,
  website text,
  instagram text,
  facebook text,
  manage_goals text[] NOT NULL DEFAULT '{}',
  gstin text,
  logo_url text,
  currency text NOT NULL DEFAULT 'INR',
  invoice_prefix text NOT NULL DEFAULT 'INV',
  working_hours jsonb NOT NULL DEFAULT '{}',
  onboarding_completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text,
  phone text,
  manager_user_id uuid,
  is_main boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX branches_tenant_idx ON branches (tenant_id);
CREATE UNIQUE INDEX branches_one_main_uq ON branches (tenant_id) WHERE is_main AND deleted_at IS NULL;

CREATE TABLE roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  permissions text[] NOT NULL DEFAULT '{}',
  is_system boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key)
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email text NOT NULL,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  mobile text,
  role_id uuid NOT NULL REFERENCES roles(id),
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  is_owner boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deactivated','suspended')),
  email_verified_at timestamptz,
  last_login_at timestamptz,
  failed_login_count int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE INDEX users_tenant_idx ON users (tenant_id);
CREATE UNIQUE INDEX users_one_owner_uq ON users (tenant_id) WHERE is_owner AND deleted_at IS NULL;

CREATE TABLE auth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens (user_id, purpose);

-- ---------------------------------------------------------------- subscriptions
CREATE TABLE subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES plans(id),
  status text NOT NULL DEFAULT 'trial'
    CHECK (status IN ('trial','active','payment_pending','expired','cancelled','suspended')),
  trial_start timestamptz,
  trial_end timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  last_payment_at timestamptz,
  cancelled_at timestamptz,
  billing_name text,
  billing_email text,
  billing_gstin text,
  billing_address text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE subscription_invoice_seq START 1;

CREATE TABLE subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES plans(id),
  kind text NOT NULL DEFAULT 'initial' CHECK (kind IN ('initial','renewal')),
  razorpay_order_id text NOT NULL UNIQUE,
  razorpay_payment_id text UNIQUE,
  amount_paise integer NOT NULL CHECK (amount_paise >= 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created','paid','failed','refunded')),
  method text,
  failure_reason text,
  invoice_number text UNIQUE,
  period_start timestamptz,
  period_end timestamptz,
  paid_at timestamptz,
  raw jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscription_payments_tenant_idx ON subscription_payments (tenant_id, created_at DESC);
CREATE INDEX subscription_payments_status_idx ON subscription_payments (status, created_at DESC);

-- ---------------------------------------------------------------- audit + support
CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  actor_type text NOT NULL CHECK (actor_type IN ('super_admin','user','system')),
  actor_id uuid,
  actor_label text,
  action text NOT NULL,
  entity_type text,
  entity_id text,
  meta jsonb NOT NULL DEFAULT '{}',
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_tenant_idx ON audit_logs (tenant_id, created_at DESC);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);

CREATE TABLE support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','resolved','closed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  assigned_admin_id uuid REFERENCES super_admins(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_tickets_tenant_idx ON support_tickets (tenant_id, created_at DESC);
CREATE INDEX support_tickets_status_idx ON support_tickets (status, created_at DESC);

CREATE TABLE support_ticket_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  author_type text NOT NULL CHECK (author_type IN ('user','super_admin')),
  author_id uuid,
  author_name text,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_ticket_replies_ticket_idx ON support_ticket_replies (ticket_id, created_at);

-- ---------------------------------------------------------------- updated_at triggers
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['super_admins','plans','tenants','business_profiles','branches','roles','users',
                           'subscriptions','subscription_payments','support_tickets']
  LOOP
    EXECUTE format('CREATE TRIGGER %I_set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- row level security
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['business_profiles','branches','roles','users','subscriptions',
                           'subscription_payments','audit_logs','support_tickets','support_ticket_replies']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
  END LOOP;
END $$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants USING (id = app_tenant_id()) WITH CHECK (id = app_tenant_id());

-- ---------------------------------------------------------------- grants
-- Roles are created outside migrations (see docs/DATABASE.md). They are referenced by name.
GRANT USAGE ON SCHEMA public TO aisupercrm_app, aisupercrm_system;
GRANT ALL ON ALL TABLES IN SCHEMA public TO aisupercrm_system;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO aisupercrm_system;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  tenants, business_profiles, branches, roles, users, subscriptions, subscription_payments,
  audit_logs, support_tickets, support_ticket_replies TO aisupercrm_app;
GRANT SELECT ON plans TO aisupercrm_app;
GRANT USAGE ON SEQUENCE audit_logs_id_seq TO aisupercrm_app;

-- ---------------------------------------------------------------- seed data
INSERT INTO plans (code, name, price_paise, trial_days, features)
VALUES ('professional', 'AI SUPER CRM – Professional Plan', 99900, 14,
  '["Leads, customers and appointments","Billing and invoicing","Staff and branches","Reports and analytics","WhatsApp, Calendar and Meta integrations (usage billed separately)"]');

INSERT INTO app_settings (key, value) VALUES
  ('super_admin_notify_email', '""'::jsonb);

INSERT INTO email_templates (key, name, subject, body_html) VALUES
('verify_email','Verify email','Verify your email for AI SUPER CRM',
 '<p>Hi {{name}},</p><p>Welcome to AI SUPER CRM. Please confirm your email to start your {{trial_days}}-day free trial.</p><p><a href="{{link}}">Verify my email</a></p><p>This link expires in 24 hours.</p>'),
('welcome','Welcome','Welcome to AI SUPER CRM, {{name}}',
 '<p>Hi {{name}},</p><p>Your workspace <b>{{business}}</b> is ready. Your free trial is active until <b>{{trial_end}}</b>.</p><p><a href="{{link}}">Open your workspace</a></p>'),
('trial_started','Trial started','Your {{trial_days}}-day free trial has started',
 '<p>Hi {{name}},</p><p>Your free trial for <b>{{business}}</b> runs until <b>{{trial_end}}</b>.</p>'),
('subscription_activated','Subscription activated','Your AI SUPER CRM subscription is active',
 '<p>Hi {{name}},</p><p>Your subscription for <b>{{business}}</b> is active until <b>{{period_end}}</b>.</p>'),
('payment_successful','Payment successful','Payment received – invoice {{invoice_number}}',
 '<p>Hi {{name}},</p><p>We received your payment of <b>{{amount}}</b>. Invoice number: {{invoice_number}}.</p>'),
('payment_failed','Payment failed','Your AI SUPER CRM payment failed',
 '<p>Hi {{name}},</p><p>Your recent payment of {{amount}} did not go through. Please retry from the Subscription page: <a href="{{link}}">{{link}}</a></p>'),
('subscription_expiring','Subscription expiring','Your AI SUPER CRM access ends on {{end_date}}',
 '<p>Hi {{name}},</p><p>Your access for <b>{{business}}</b> ends on <b>{{end_date}}</b>. Subscribe to keep using the CRM: <a href="{{link}}">{{link}}</a></p>'),
('subscription_expired','Subscription expired','Your AI SUPER CRM access has expired',
 '<p>Hi {{name}},</p><p>Access for <b>{{business}}</b> has expired. Your data is safe. Subscribe to restore access: <a href="{{link}}">{{link}}</a></p>'),
('subscription_cancelled','Subscription cancelled','Your AI SUPER CRM subscription was cancelled',
 '<p>Hi {{name}},</p><p>Your subscription for <b>{{business}}</b> is cancelled. You keep access until <b>{{end_date}}</b>.</p>'),
('support_ticket_update','Support ticket update','Update on your support ticket: {{subject}}',
 '<p>Hi {{name}},</p><p>There is an update on your ticket <b>{{subject}}</b>.</p><blockquote>{{message}}</blockquote>'),
('reset_password','Reset password','Reset your AI SUPER CRM password',
 '<p>Hi {{name}},</p><p>Use this link to reset your password (valid for 1 hour): <a href="{{link}}">Reset password</a></p>'),
('super_admin_new_registration','Admin: new registration','New business registered: {{business}}',
 '<p>A new business registered.</p><ul><li>Business: {{business}}</li><li>Category: {{category}}</li><li>Owner: {{name}} ({{email}})</li><li>Mobile: {{mobile}}</li><li>City: {{city}}</li></ul>');
