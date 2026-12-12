-- Phase 6: automation engine. Three fixed, safe rule kinds that message customers over the business's own WhatsApp number.
-- Rules are OFF until the owner enables them, and need an approved WhatsApp template (free-form text is refused by Meta outside the 24h window).
CREATE TABLE automation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('appointment_reminder','birthday','membership_expiry')),
  enabled boolean NOT NULL DEFAULT false,
  lead_value int NOT NULL DEFAULT 24 CHECK (lead_value BETWEEN 1 AND 720),   -- hours before appointment / days before expiry (ignored for birthday)
  send_hour int NOT NULL DEFAULT 9 CHECK (send_hour BETWEEN 0 AND 23),       -- IST hour after which birthday / expiry messages go out
  template_name text,
  template_language text NOT NULL DEFAULT 'en',
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind),
  CHECK (NOT enabled OR template_name IS NOT NULL)
);

-- One row per (rule, target, occasion) claims the send before it happens, so concurrent workers can never double-message a customer.
CREATE TABLE automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind text NOT NULL,
  run_key text NOT NULL,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','failed')),
  error text,
  message_id uuid REFERENCES whatsapp_messages(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, run_key)
);
CREATE INDEX automation_runs_recent_idx ON automation_runs (tenant_id, created_at DESC);

ALTER TABLE customers ADD COLUMN whatsapp_opt_out boolean NOT NULL DEFAULT false;

-- Analytics / optimisation: indexes for the hot list and report paths.
CREATE INDEX IF NOT EXISTS appointments_status_time_idx ON appointments (tenant_id, status, starts_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS customers_birthday_idx ON customers (tenant_id, (EXTRACT(month FROM date_of_birth)), (EXTRACT(day FROM date_of_birth))) WHERE deleted_at IS NULL AND date_of_birth IS NOT NULL;
CREATE INDEX IF NOT EXISTS memberships_expiry_idx ON memberships (tenant_id, expires_on) WHERE status='active';
CREATE INDEX IF NOT EXISTS whatsapp_messages_customer_idx ON whatsapp_messages (tenant_id, customer_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['automation_rules','automation_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO aisupercrm_app', t);
    EXECUTE format('GRANT ALL ON %I TO aisupercrm_system', t);
  END LOOP;
END $$;
