-- Phase 5: AI assistant + Voice-to-CRM. The model can only READ business data and PROPOSE changes;
-- a person must press Apply before anything is written, so a manipulated prompt can never change records by itself.
CREATE TABLE ai_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('create_lead','create_customer','create_appointment')),
  params jsonb NOT NULL,
  summary text NOT NULL,
  source text NOT NULL DEFAULT 'assistant' CHECK (source IN ('assistant','voice')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','dismissed','failed')),
  result_id uuid,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX ai_proposals_pending_idx ON ai_proposals (tenant_id, user_id, created_at DESC);

CREATE TABLE ai_usage (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  day date NOT NULL,
  requests int NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, day)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_proposals','ai_usage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO aisupercrm_app', t);
    EXECUTE format('GRANT ALL ON %I TO aisupercrm_system', t);
  END LOOP;
END $$;
