-- Phase 3: customer invoices, payments, memberships/packages, loyalty, inventory.
-- This is the business's OWN customer billing and is completely separate from the CRM subscription tables.
CREATE TABLE tenant_counters (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key text NOT NULL,
  value bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, key)
);

ALTER TABLE business_profiles ADD COLUMN loyalty_points_per_100 int NOT NULL DEFAULT 1 CHECK (loyalty_points_per_100 BETWEEN 0 AND 100);
ALTER TABLE business_profiles ADD COLUMN default_tax_bps int NOT NULL DEFAULT 0 CHECK (default_tax_bps BETWEEN 0 AND 10000);

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  number text NOT NULL,
  customer_id uuid NOT NULL REFERENCES customers(id),
  appointment_id uuid REFERENCES appointments(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','partially_paid','paid','void')),
  issue_date date NOT NULL DEFAULT CURRENT_DATE,
  due_date date,
  subtotal_paise bigint NOT NULL DEFAULT 0 CHECK (subtotal_paise >= 0),
  discount_paise bigint NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  tax_bps int NOT NULL DEFAULT 0 CHECK (tax_bps BETWEEN 0 AND 10000),
  tax_paise bigint NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  total_paise bigint NOT NULL DEFAULT 0 CHECK (total_paise >= 0),
  paid_paise bigint NOT NULL DEFAULT 0 CHECK (paid_paise >= 0),
  notes text,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  voided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number)
);
CREATE INDEX invoices_tenant_idx ON invoices (tenant_id, created_at DESC);
CREATE INDEX invoices_customer_idx ON invoices (customer_id);

CREATE TABLE inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  sku text,
  unit text NOT NULL DEFAULT 'pcs',
  quantity int NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  reorder_level int NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  cost_paise bigint NOT NULL DEFAULT 0 CHECK (cost_paise >= 0),
  price_paise bigint NOT NULL DEFAULT 0 CHECK (price_paise >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX inventory_sku_uq ON inventory_items (tenant_id, lower(sku)) WHERE sku IS NOT NULL;

CREATE TABLE invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description text NOT NULL,
  service_id uuid REFERENCES services(id) ON DELETE SET NULL,
  inventory_item_id uuid REFERENCES inventory_items(id) ON DELETE SET NULL,
  staff_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  quantity int NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 10000),
  unit_price_paise bigint NOT NULL CHECK (unit_price_paise >= 0),
  line_total_paise bigint NOT NULL CHECK (line_total_paise >= 0)
);
CREATE INDEX invoice_items_invoice_idx ON invoice_items (invoice_id);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment','advance','refund')),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  method text NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','upi','card','bank','other')),
  reference text,
  notes text,
  paid_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  voided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_tenant_idx ON payments (tenant_id, paid_at DESC);
CREATE INDEX payments_invoice_idx ON payments (invoice_id);

CREATE TABLE stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  delta int NOT NULL CHECK (delta <> 0),
  reason text NOT NULL CHECK (reason IN ('opening','purchase','sale','usage','adjustment','return')),
  invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
  note text,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_item_idx ON stock_movements (item_id, created_at DESC);

CREATE TABLE membership_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'package' CHECK (kind IN ('membership','package')),
  price_paise bigint NOT NULL CHECK (price_paise >= 0),
  validity_days int NOT NULL DEFAULT 365 CHECK (validity_days BETWEEN 1 AND 3650),
  visits_included int CHECK (visits_included IS NULL OR visits_included > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  plan_id uuid NOT NULL REFERENCES membership_plans(id),
  plan_name text NOT NULL,
  starts_on date NOT NULL DEFAULT CURRENT_DATE,
  expires_on date NOT NULL,
  visits_total int CHECK (visits_total IS NULL OR visits_total > 0),
  visits_used int NOT NULL DEFAULT 0 CHECK (visits_used >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  invoice_id uuid REFERENCES invoices(id) ON DELETE SET NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (visits_total IS NULL OR visits_used <= visits_total)
);
CREATE INDEX memberships_customer_idx ON memberships (customer_id);

CREATE TABLE loyalty_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  points int NOT NULL CHECK (points <> 0),
  reason text NOT NULL,
  payment_id uuid REFERENCES payments(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX loyalty_customer_idx ON loyalty_ledger (customer_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoices','inventory_items','membership_plans'] LOOP
    EXECUTE format('CREATE TRIGGER %I_set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['tenant_counters','invoices','invoice_items','payments','inventory_items','stock_movements','membership_plans','memberships','loyalty_ledger'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO aisupercrm_app', t);
    EXECUTE format('GRANT ALL ON %I TO aisupercrm_system', t);
  END LOOP;
END $$;
