-- Phase 8: offer pricing, plan tiers with seat limits and feature flags, custom-quote requests.
ALTER TABLE plans ADD COLUMN list_price_paise integer;
ALTER TABLE plans ADD COLUMN tier text NOT NULL DEFAULT 'pro' CHECK (tier IN ('offline','basic','pro'));
ALTER TABLE plans ADD COLUMN max_users integer CHECK (max_users IS NULL OR max_users > 0);
ALTER TABLE plans ADD COLUMN max_professionals integer CHECK (max_professionals IS NULL OR max_professionals > 0);
ALTER TABLE plans ADD COLUMN ai_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE plans ADD COLUMN integrations_enabled boolean NOT NULL DEFAULT true;

UPDATE plans SET name='Online Pro – Monthly', tier='pro', list_price_paise=169900, max_users=10, max_professionals=10,
  features='["AI assistant, WhatsApp, Calendar and Meta integrations","Up to 10 users and 10 doctors/professionals","Leads, customers, appointments, billing and inventory","Staff, branches and reports","Data saved securely in the cloud","30-day trash bin with restore"]'
 WHERE code='professional';
UPDATE plans SET name='Online Pro – Yearly', tier='pro', list_price_paise=1699000, max_users=10, max_professionals=10,
  features='["Everything in Online Pro Monthly","Pay for 10 months, get 12","AI assistant, WhatsApp, Calendar and Meta integrations","Up to 10 users and 10 doctors/professionals"]'
 WHERE code='cloud_yearly';
UPDATE plans SET name='Offline – Yearly', tier='offline', ai_enabled=false, integrations_enabled=false, price_paise=499000, list_price_paise=999000,
  features='["Your data stays on your own phone or computer (no cloud copy)","Works with no internet after install","Customers, leads, appointments and services","Backup and restore file you control","Pay for 10 months, get 12"]'
 WHERE code='offline_yearly';

INSERT INTO plans (code, name, price_paise, list_price_paise, period_months, trial_days, edition, tier, max_users, max_professionals, ai_enabled, integrations_enabled, features) VALUES
 ('cloud_basic_monthly','Online Basic – Monthly', 69900, 100000, 1, 14, 'cloud', 'basic', 3, 3, false, false,
  '["Leads, customers, appointments, billing and inventory","Up to 3 users and 3 doctors/professionals","No AI assistant or third-party integrations","Data saved securely in the cloud","30-day trash bin with restore"]'),
 ('cloud_basic_yearly','Online Basic – Yearly', 699000, 1000000, 12, 14, 'cloud', 'basic', 3, 3, false, false,
  '["Everything in Online Basic Monthly","Pay for 10 months, get 12","Up to 3 users and 3 doctors/professionals"]'),
 ('offline_monthly','Offline – Monthly', 49900, 99900, 1, 14, 'offline', 'offline', NULL, NULL, false, false,
  '["Your data stays on your own phone or computer (no cloud copy)","Works with no internet after install","Customers, leads, appointments and services","Backup and restore file you control"]');

CREATE TABLE custom_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, email text NOT NULL, phone text, business text,
  users_needed integer, requirements text NOT NULL,
  emailed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON custom_requests TO aisupercrm_system;
INSERT INTO email_templates (key, name, subject, body_html) VALUES
('custom_request','Custom plan request','Custom plan request from {{name}}',
 '<p><b>Name:</b> {{name}}<br><b>Email:</b> {{email}}<br><b>Phone:</b> {{phone}}<br><b>Business:</b> {{business}}<br><b>Users needed:</b> {{users}}</p><p><b>Requirements:</b></p><p>{{requirements}}</p>')
ON CONFLICT (key) DO NOTHING;
