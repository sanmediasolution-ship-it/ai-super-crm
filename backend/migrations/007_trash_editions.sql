-- Phase 7: editions (cloud vs offline/on-device), plan choice per edition, and trash/purge support.
ALTER TABLE tenants ADD COLUMN edition text NOT NULL DEFAULT 'cloud' CHECK (edition IN ('cloud','offline'));
ALTER TABLE tenants ADD COLUMN deleted_by text CHECK (deleted_by IN ('owner','admin'));
ALTER TABLE plans ADD COLUMN edition text NOT NULL DEFAULT 'cloud' CHECK (edition IN ('cloud','offline'));

UPDATE plans SET name='AI SUPER CRM – Cloud Monthly',
  features='["Data saved securely in the cloud, on every device","Leads, customers and appointments","Billing, invoicing and inventory","Staff, branches, reports","AI assistant, WhatsApp, Calendar and Meta integrations","30-day trash bin with restore"]'
 WHERE code='professional';

INSERT INTO plans (code, name, price_paise, period_months, trial_days, edition, features) VALUES
 ('cloud_yearly','AI SUPER CRM – Cloud Yearly', 999000, 12, 14, 'cloud',
  '["Everything in Cloud Monthly","Two months free (pay for 10, get 12)","Data saved securely in the cloud, on every device","30-day trash bin with restore"]'),
 ('offline_yearly','AI SUPER CRM – Offline Yearly', 349900, 12, 14, 'offline',
  '["Your data stays on your own phone or computer (no cloud copy)","Works with no internet after install","Customers, leads, appointments and services","Backup and restore file you control","30-day trash bin with restore"]');

-- Trash lookups for purge jobs.
CREATE INDEX IF NOT EXISTS customers_deleted_idx ON customers (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_deleted_idx ON leads (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS appointments_deleted_idx ON appointments (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS services_deleted_idx ON services (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_deleted_idx ON users (deleted_at) WHERE deleted_at IS NOT NULL;

INSERT INTO email_templates (key, name, subject, body_html) VALUES
('account_deletion','Account deletion requested','Your AI SUPER CRM account is scheduled for deletion',
 '<p>Hi {{name}},</p><p>Your workspace <b>{{business}}</b> has been closed and will be permanently erased in {{days}} days.</p><p>Changed your mind? Sign in within {{days}} days and choose <b>Restore my account</b>: <a href="{{link}}">{{link}}</a></p>'),
('account_restored','Account restored','Your AI SUPER CRM account is restored',
 '<p>Hi {{name}},</p><p>Your workspace <b>{{business}}</b> has been restored. <a href="{{link}}">Open your workspace</a></p>')
ON CONFLICT (key) DO NOTHING;
