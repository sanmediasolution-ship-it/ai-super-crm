-- Phase 4: WhatsApp Cloud API, Google Calendar, Meta (Facebook/Instagram) lead ads.
-- Secrets (access tokens, refresh tokens) are AES-256-GCM encrypted by the application before they reach this table.
CREATE TABLE integration_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('whatsapp','google_calendar','meta_leads')),
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','error')),
  display_name text,
  -- Public identifier used to route inbound webhooks to the right tenant (WhatsApp phone_number_id, Facebook page id).
  external_ref text,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  secrets_enc text,
  last_error text,
  last_checked_at timestamptz,
  connected_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider)
);
-- One phone number / page can belong to one business only.
CREATE UNIQUE INDEX integration_ref_unique ON integration_connections (provider, external_ref) WHERE external_ref IS NOT NULL;

CREATE TABLE whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  phone text NOT NULL,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  body text,
  template text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','delivered','read','failed','received')),
  provider_message_id text,
  error text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_msg_phone_idx ON whatsapp_messages (tenant_id, phone, created_at DESC);
CREATE UNIQUE INDEX wa_msg_provider_unique ON whatsapp_messages (tenant_id, provider_message_id) WHERE provider_message_id IS NOT NULL;

-- Leads that arrive from Meta lead forms are de-duplicated on the form-submission id.
ALTER TABLE leads ADD COLUMN external_id text;
CREATE UNIQUE INDEX leads_external_unique ON leads (tenant_id, source, external_id) WHERE external_id IS NOT NULL;

ALTER TABLE appointments ADD COLUMN google_event_id text;
ALTER TABLE appointments ADD COLUMN google_synced_at timestamptz;
ALTER TABLE appointments ADD COLUMN google_sync_error text;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['integration_connections','whatsapp_messages'] LOOP
    EXECUTE format('CREATE TRIGGER %I_set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO aisupercrm_app', t);
    EXECUTE format('GRANT ALL ON %I TO aisupercrm_system', t);
  END LOOP;
END $$;
