import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '../db.js';
import { requireFeature, requirePermission } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { KINDS, runTenantAutomations, type Kind } from '../services/automation.js';
import { getConnection } from '../services/integrations.js';
import { ApiError, badRequest, parse } from '../utils/errors.js';

export const automationsRouter = Router();
automationsRouter.use('/automations', requireFeature('integrations'));
const A = (req: any) => req.auth!;

const INFO: Record<Kind, { title: string; description: string; leadLabel: string | null; defaultLead: number; params: string[] }> = {
  appointment_reminder: { title: 'Appointment reminder', description: 'Reminds a customer before a scheduled or confirmed appointment.', leadLabel: 'Hours before the appointment', defaultLead: 24, params: ['customer name', 'service', 'date', 'time'] },
  birthday: { title: 'Birthday wish', description: 'Wishes a customer on their birthday (needs a date of birth on the customer).', leadLabel: null, defaultLead: 1, params: ['customer name'] },
  membership_expiry: { title: 'Membership expiry notice', description: 'Tells a customer their active membership is about to expire.', leadLabel: 'Days before expiry', defaultLead: 7, params: ['customer name', 'plan name', 'expiry date'] },
};
const kindParam = (v: unknown): Kind => { if (!KINDS.includes(v as Kind)) throw badRequest('Unknown automation'); return v as Kind; };

automationsRouter.get('/automations', requirePermission('automations.view'), async (req, res) => {
  const data = await withTenant(A(req).tenantId, async (c) => {
    const rules = (await c.query('SELECT * FROM automation_rules')).rows;
    const runs = (await c.query(`SELECT r.id, r.kind, r.status, r.error, r.created_at AS "createdAt", cu.name AS customer FROM automation_runs r LEFT JOIN customers cu ON cu.id=r.customer_id ORDER BY r.created_at DESC LIMIT 50`)).rows;
    const wa = await getConnection(c, 'whatsapp');
    return { rules, runs, whatsappConnected: !!wa };
  });
  res.json({
    whatsappConnected: data.whatsappConnected, runs: data.runs,
    rules: KINDS.map((kind) => { const r = data.rules.find((x) => x.kind === kind); return { kind, ...INFO[kind], enabled: r?.enabled ?? false, leadValue: r?.lead_value ?? INFO[kind].defaultLead, sendHour: r?.send_hour ?? 9, templateName: r?.template_name ?? '', templateLanguage: r?.template_language ?? 'en' }; }),
  });
});

const ruleBody = z.object({
  enabled: z.boolean(), leadValue: z.number().int().min(1).max(720), sendHour: z.number().int().min(0).max(23),
  templateName: z.string().trim().max(120).regex(/^[a-z0-9_]*$/, 'Template names use lowercase letters, numbers and underscores').default(''),
  templateLanguage: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'Use a language code such as en, ta or en_US').default('en'),
});
automationsRouter.put('/automations/:kind', requirePermission('automations.manage'), async (req, res) => {
  const kind = kindParam(req.params.kind); const d = parse(ruleBody, req.body);
  if (d.enabled && !d.templateName) throw new ApiError(422, 'template_required', 'Enter the name of an approved WhatsApp template before turning this on.');
  await withTenant(A(req).tenantId, async (c) => {
    await c.query(`INSERT INTO automation_rules (tenant_id,kind,enabled,lead_value,send_hour,template_name,template_language,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (tenant_id,kind) DO UPDATE SET enabled=EXCLUDED.enabled, lead_value=EXCLUDED.lead_value, send_hour=EXCLUDED.send_hour, template_name=EXCLUDED.template_name, template_language=EXCLUDED.template_language, updated_by=EXCLUDED.updated_by, updated_at=now()`,
      [A(req).tenantId, kind, d.enabled, d.leadValue, d.sendHour, d.templateName || null, d.templateLanguage, A(req).userId]);
    await audit(c, { tenantId: A(req).tenantId, actorType: 'user', actorId: A(req).userId, action: 'automation.updated', entityType: 'automation', meta: { kind, enabled: d.enabled }, ip: req.ip });
  });
  res.json({ ok: true });
});

automationsRouter.post('/automations/run', requirePermission('automations.manage'), async (req, res) => {
  const r = await runTenantAutomations(A(req).tenantId);
  if (r.skipped) throw new ApiError(409, 'whatsapp_not_connected', 'Connect your WhatsApp Business number in Integrations first.');
  res.json(r);
});
