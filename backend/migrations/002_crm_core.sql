-- Phase 2: services, customers, leads, appointments. All tenant tables use FORCE RLS.
CREATE TABLE services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  category text,
  duration_min int NOT NULL DEFAULT 30 CHECK (duration_min BETWEEN 5 AND 1440),
  price_paise bigint NOT NULL DEFAULT 0 CHECK (price_paise >= 0),
  is_active boolean NOT NULL DEFAULT true,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX services_tenant_idx ON services (tenant_id) WHERE deleted_at IS NULL;

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  mobile text NOT NULL,
  email text,
  gender text CHECK (gender IN ('female','male','other')),
  date_of_birth date,
  address text,
  city text,
  source text,
  tags text[] NOT NULL DEFAULT '{}',
  notes text,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_tenant_idx ON customers (tenant_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX customers_mobile_uq ON customers (tenant_id, mobile) WHERE deleted_at IS NULL;

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  mobile text NOT NULL,
  email text,
  source text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','follow_up','appointment_booked','converted','lost')),
  service_id uuid REFERENCES services(id) ON DELETE SET NULL,
  assigned_to uuid REFERENCES users(id) ON DELETE SET NULL,
  next_follow_up_at timestamptz,
  notes text,
  lost_reason text,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leads_tenant_idx ON leads (tenant_id, status, created_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE lead_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('note','call','status','follow_up')),
  body text NOT NULL,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  user_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_activities_idx ON lead_activities (lead_id, created_at DESC);

CREATE TABLE appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  service_id uuid REFERENCES services(id) ON DELETE SET NULL,
  staff_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','confirmed','completed','cancelled','no_show')),
  notes text,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX appointments_tenant_time_idx ON appointments (tenant_id, starts_at) WHERE deleted_at IS NULL;
CREATE INDEX appointments_staff_idx ON appointments (staff_user_id, starts_at) WHERE deleted_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['services','customers','leads','appointments'] LOOP
    EXECUTE format('CREATE TRIGGER %I_set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['services','customers','leads','lead_activities','appointments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON services, customers, leads, lead_activities, appointments TO aisupercrm_app;
GRANT ALL ON services, customers, leads, lead_activities, appointments TO aisupercrm_system;

INSERT INTO email_templates (key, name, subject, body_html) VALUES
('staff_invite','Staff invitation','You have been added to {{business}} on AI SUPER CRM',
 '<p>Hi {{name}},</p><p>{{inviter}} added you to <b>{{business}}</b> as {{role}}.</p><p><a href="{{link}}">Set your password</a> to sign in. This link expires in 7 days.</p>');
