import nodemailer, { type Transporter } from 'nodemailer';
import { config, smtpConfigured, isProd } from '../config.js';
import { sys } from '../db.js';
import { escapeHtml } from '../utils/format.js';

let transport: Transporter | null = null;
function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_PORT === 465,
      auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

export function renderTemplate(tpl: string, vars: Record<string, string | number | undefined>, escape = true) {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => {
    const v = vars[k] === undefined ? '' : String(vars[k]);
    return escape ? escapeHtml(v) : v;
  });
}

export type MailResult = { status: 'sent' | 'failed' | 'not_configured' };

/** Sends a stored template. Never throws: failures are logged to email_logs so business flows are not blocked. */
export async function sendTemplate(
  key: string, to: string, vars: Record<string, string | number | undefined>, tenantId?: string | null,
): Promise<MailResult> {
  let subject = key;
  try {
    const { rows } = await sys.query('SELECT subject, body_html FROM email_templates WHERE key=$1', [key]);
    if (!rows[0]) throw new Error(`Unknown email template ${key}`);
    subject = renderTemplate(rows[0].subject, vars, false);
    const html = renderTemplate(rows[0].body_html, vars);
    if (!smtpConfigured()) {
      await sys.query(`INSERT INTO email_logs (tenant_id,to_email,template_key,subject,status,error) VALUES ($1,$2,$3,$4,'not_configured','SMTP not configured')`, [tenantId ?? null, to, key, subject]);
      if (!isProd && process.env.NODE_ENV !== 'test') console.log(`[email:not_configured] to=${to} subject="${subject}"`);
      return { status: 'not_configured' };
    }
    await getTransport().sendMail({ from: config.MAIL_FROM, to, subject, html });
    await sys.query(`INSERT INTO email_logs (tenant_id,to_email,template_key,subject,status) VALUES ($1,$2,$3,$4,'sent')`, [tenantId ?? null, to, key, subject]);
    return { status: 'sent' };
  } catch (e) {
    await sys.query(`INSERT INTO email_logs (tenant_id,to_email,template_key,subject,status,error) VALUES ($1,$2,$3,$4,'failed',$5)`, [tenantId ?? null, to, key, subject, (e as Error).message]).catch(() => undefined);
    return { status: 'failed' };
  }
}

export async function superAdminNotifyEmail(): Promise<string | null> {
  const { rows } = await sys.query(`SELECT value FROM app_settings WHERE key='super_admin_notify_email'`);
  const v = rows[0]?.value;
  return (typeof v === 'string' && v) || config.SUPER_ADMIN_NOTIFY_EMAIL || null;
}
