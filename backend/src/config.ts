import 'dotenv/config';
import { z } from 'zod';

const empty = (v: unknown) => (v === '' ? undefined : v);
const opt = z.preprocess(empty, z.string().optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  APP_URL: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  SYSTEM_DATABASE_URL: z.string().min(1),
  MIGRATION_DATABASE_URL: opt,
  REDIS_URL: opt,
  JWT_SECRET: z.string().min(32),
  ADMIN_JWT_SECRET: z.string().min(32),
  BCRYPT_COST: z.coerce.number().min(4).max(15).default(12),
  SMTP_HOST: opt,
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: opt,
  SMTP_PASS: opt,
  SALES_EMAIL: z.string().default('sanmediasolution@gmail.com'),
  MAIL_FROM: z.string().default('AI SUPER CRM <no-reply@example.com>'),
  SUPER_ADMIN_NOTIFY_EMAIL: opt,
  RAZORPAY_KEY_ID: opt,
  RAZORPAY_KEY_SECRET: opt,
  RAZORPAY_WEBHOOK_SECRET: opt,
  // Integrations (all optional: a feature without its credentials shows "awaiting configuration" and never pretends to work)
  INTEGRATION_ENCRYPTION_KEY: opt, // 32 bytes as 64 hex chars or base64; encrypts stored access/refresh tokens
  META_APP_ID: opt,
  META_APP_SECRET: opt,            // verifies X-Hub-Signature-256 on Meta webhooks
  META_WEBHOOK_VERIFY_TOKEN: opt,  // the string you type into the Meta webhook setup screen
  META_GRAPH_VERSION: z.string().default('v21.0'),
  GOOGLE_CLIENT_ID: opt,
  GOOGLE_CLIENT_SECRET: opt,
  GOOGLE_REDIRECT_URI: opt,        // e.g. https://api.yourdomain.com/api/integrations/google/callback
  ANTHROPIC_API_KEY: opt,          // AI assistant + Voice-to-CRM (Claude Messages API)
  SERVE_FRONTEND: z.enum(['true','false']).default('false').transform((v) => v === 'true'),
  AI_BASE_URL: z.string().default('https://api.anthropic.com'),
  AI_MODEL: z.string().default('claude-sonnet-5-5'),
  AI_DAILY_LIMIT: z.coerce.number().int().min(1).default(200), // AI requests per business per day (cost control)
  ACCOUNT_RETENTION_DAYS: z.coerce.number().default(30),
  TRASH_RETENTION_DAYS: z.coerce.number().int().min(1).default(30), // deleted records stay restorable this long
  SEED_SUPERADMIN_EMAIL: opt,
  SEED_SUPERADMIN_PASSWORD: opt,
  SEED_SUPERADMIN_NAME: z.string().default('Platform Owner'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
if (parsed.data.NODE_ENV === 'production' && parsed.data.JWT_SECRET === parsed.data.ADMIN_JWT_SECRET) {
  console.error('JWT_SECRET and ADMIN_JWT_SECRET must differ in production');
  process.exit(1);
}

export const config = parsed.data;
export const isProd = config.NODE_ENV === 'production';
export const isTest = config.NODE_ENV === 'test';
export const razorpayConfigured = () => Boolean(config.RAZORPAY_KEY_ID && config.RAZORPAY_KEY_SECRET);
export const smtpConfigured = () => Boolean(config.SMTP_HOST);
export const integrationKeyOk = () => {
  const k = config.INTEGRATION_ENCRYPTION_KEY;
  return Boolean(k && (/^[0-9a-fA-F]{64}$/.test(k) || Buffer.from(k, 'base64').length === 32));
};
export const metaWebhookConfigured = () => Boolean(config.META_APP_SECRET && config.META_WEBHOOK_VERIFY_TOKEN);
export const googleConfigured = () => Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET && config.GOOGLE_REDIRECT_URI);
export const aiConfigured = () => Boolean(config.ANTHROPIC_API_KEY);
