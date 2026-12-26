import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAdmin } from '../middleware/auth.js';
import { createRateLimiter } from '../utils/rate-limit.js';
import { isSafeUrl } from '../services/meta-scraper.js';
import {
  encryptAutomationConfig,
  decryptAutomationConfig,
  maskAutomationConfig,
  executeAutomationById,
  MASKED_HEADER_VALUE,
  type AutomationConfig,
} from '../services/automation-service.js';

const MAX_AUTOMATIONS = 50;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const HEX_TOKEN_RE = /^[a-f0-9]{32,128}$/i;

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9a-zA-Z]{1,64}$/;
const FORBIDDEN_WEBHOOK_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'proxy-authorization',
]);

const actionConfigSchema = z.object({
  city: z.string().trim().max(60).optional(),
  includeFx: z.boolean().optional(),
  includeReminders: z.boolean().optional(),
  url: z
    .string()
    .trim()
    .max(1000)
    .refine(
      (v) => !v || (/^https?:\/\//i.test(v) && isSafeUrl(v)),
      'Webhook URL 仅支持合法公网 http:// 或 https:// 地址，禁止内网/环回地址'
    )
    .optional(),
  method: z.enum(['GET', 'POST']).optional(),
  headers: z
    .record(z.string().max(64), z.string().max(512))
    .refine((h) => {
      const entries = Object.entries(h);
      if (entries.length > 20) return false;
      for (const [k, v] of entries) {
        if (!HEADER_NAME_RE.test(k)) return false;
        if (FORBIDDEN_WEBHOOK_HEADERS.has(k.toLowerCase())) return false;
        if (/[\x00-\x1f\x7f]/.test(v)) return false;
      }
      return true;
    }, '自定义请求头包含非法字符、数量超限或受保护的协议头')
    .optional(),
  bodyTemplate: z.string().max(4000).optional(),
  title: z.string().trim().max(120).optional(),
  message: z.string().trim().max(1000).optional(),
  channels: z.array(z.enum(['telegram', 'bark'])).max(2).optional(),
});

const createAutomationSchema = z.object({
  name: z.string().trim().min(1, '请输入任务名称').max(60),
  enabled: z.boolean().optional().default(true),
  trigger_type: z.enum(['schedule', 'webhook']).default('schedule'),
  schedule_time: z.string().regex(HHMM_RE, '时间格式需为 HH:mm').optional().default('08:30'),
  schedule_days: z.enum(['daily', 'weekdays', 'weekly']).optional().default('daily'),
  action_type: z.enum(['daily_briefing', 'auto_backup', 'webhook_call', 'notify_push']),
  action_config: actionConfigSchema.optional().default({}),
});

const updateAutomationSchema = createAutomationSchema.partial();

const inboundHookBodySchema = z.object({
  title: z.string().max(120).optional(),
  message: z.string().max(1000).optional(),
});

function serializeRow(row: any) {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    enabled: Number(row.enabled) === 1,
    trigger_type: String(row.trigger_type || 'schedule'),
    schedule_time: String(row.schedule_time || '08:30'),
    schedule_days: String(row.schedule_days || 'daily'),
    webhook_token: row.webhook_token ? String(row.webhook_token) : null,
    action_type: String(row.action_type || 'daily_briefing'),
    action_config: maskAutomationConfig(row.action_config),
    last_run_at: row.last_run_at || null,
    last_status: row.last_status || null,
    last_message: String(row.last_message || ''),
    run_count: Number(row.run_count || 0),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function mergeMaskedHeaders(
  incoming: AutomationConfig,
  existingRawJson?: string | null
): AutomationConfig {
  if (!incoming.headers || !existingRawJson) return incoming;
  const existingDecrypted = decryptAutomationConfig(existingRawJson);
  const existingHeaders = existingDecrypted.headers || {};
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries(incoming.headers)) {
    merged[k] = v === MASKED_HEADER_VALUE && existingHeaders[k] ? existingHeaders[k] : v;
  }
  return { ...incoming, headers: merged };
}

const inboundHookLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });

export default async function automationsRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get('/api/automations', { preHandler: [requireAdmin] }, async () => {
    const rows = dbHelper.all('SELECT * FROM automations ORDER BY created_at DESC LIMIT 100');
    return { automations: rows.map(serializeRow) };
  });

  fastify.post('/api/automations', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = createAutomationSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
    }
    const cnt = dbHelper.get('SELECT COUNT(*) AS cnt FROM automations') as { cnt?: number } | undefined;
    if (Number(cnt?.cnt || 0) >= MAX_AUTOMATIONS) {
      return reply.status(400).send({ error: `最多支持创建 ${MAX_AUTOMATIONS} 个自动化任务` });
    }

    const d = parsed.data;
    if (d.action_type === 'webhook_call' && !d.action_config.url) {
      return reply.status(400).send({ error: 'Webhook 调用任务必须填写目标 URL' });
    }

    const id = crypto.randomUUID();
    const webhookToken = d.trigger_type === 'webhook' ? crypto.randomBytes(24).toString('hex') : null;
    dbHelper.run(
      `INSERT INTO automations (id, name, enabled, trigger_type, schedule_time, schedule_days, webhook_token, action_type, action_config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        d.name,
        d.enabled ? 1 : 0,
        d.trigger_type,
        d.schedule_time,
        d.schedule_days,
        webhookToken,
        d.action_type,
        encryptAutomationConfig(d.action_config),
      ]
    );
    saveDatabase();

    const created = dbHelper.get('SELECT * FROM automations WHERE id = ?', [id]);
    return reply.status(201).send({ automation: serializeRow(created) });
  });

  fastify.put('/api/automations/:id', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as { id?: string }).id || '');
    const existing = dbHelper.get('SELECT * FROM automations WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '自动化任务不存在' });
    }
    const parsed = updateAutomationSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
    }
    const d = parsed.data;
    const nextTrigger = d.trigger_type ?? existing.trigger_type;
    const nextAction = d.action_type ?? existing.action_type;
    const existingDecrypted = decryptAutomationConfig(existing.action_config);
    if (d.action_config?.headers && d.action_config?.url && existingDecrypted.url) {
      const hasMaskedHeader = Object.values(d.action_config.headers).some((v) => v === MASKED_HEADER_VALUE);
      if (hasMaskedHeader) {
        try {
          const prevOrigin = new URL(existingDecrypted.url).origin;
          const nextOrigin = new URL(d.action_config.url).origin;
          if (prevOrigin !== nextOrigin) {
            return reply.status(400).send({ error: '修改目标域名时禁止复用已脱敏的敏感请求头，请重新填写完整凭证' });
          }
        } catch {
          return reply.status(400).send({ error: '目标 URL 格式无效' });
        }
      }
    }
    const nextConfigObj = d.action_config
      ? mergeMaskedHeaders(d.action_config, existing.action_config)
      : existingDecrypted;

    if (nextAction === 'webhook_call' && !nextConfigObj.url) {
      return reply.status(400).send({ error: 'Webhook 调用任务必须填写目标 URL' });
    }

    const nextWebhookToken =
      nextTrigger === 'webhook'
        ? existing.webhook_token || crypto.randomBytes(24).toString('hex')
        : null;

    dbHelper.run(
      `UPDATE automations
          SET name = ?, enabled = ?, trigger_type = ?, schedule_time = ?, schedule_days = ?,
              webhook_token = ?, action_type = ?, action_config = ?, updated_at = datetime('now')
        WHERE id = ?`,
      [
        d.name ?? existing.name,
        d.enabled !== undefined ? (d.enabled ? 1 : 0) : existing.enabled,
        nextTrigger,
        d.schedule_time ?? existing.schedule_time,
        d.schedule_days ?? existing.schedule_days,
        nextWebhookToken,
        nextAction,
        encryptAutomationConfig(nextConfigObj),
        id,
      ]
    );
    saveDatabase();

    const updated = dbHelper.get('SELECT * FROM automations WHERE id = ?', [id]);
    return { automation: serializeRow(updated) };
  });

  fastify.delete('/api/automations/:id', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as { id?: string }).id || '');
    const res = dbHelper.run('DELETE FROM automations WHERE id = ?', [id]);
    if (res.changes === 0) {
      return reply.status(404).send({ error: '自动化任务不存在' });
    }
    saveDatabase();
    return { success: true };
  });

  fastify.post('/api/automations/:id/run', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as { id?: string }).id || '');
    const exists = dbHelper.get('SELECT id FROM automations WHERE id = ?', [id]);
    if (!exists) {
      return reply.status(404).send({ error: '自动化任务不存在' });
    }
    const result = await executeAutomationById(id);
    return reply.send(result);
  });

  fastify.post('/api/automations/:id/rotate-token', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as { id?: string }).id || '');
    const existing = dbHelper.get('SELECT id FROM automations WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '自动化任务不存在' });
    }
    const nextToken = crypto.randomBytes(24).toString('hex');
    dbHelper.run(
      `UPDATE automations SET webhook_token = ?, updated_at = datetime('now') WHERE id = ?`,
      [nextToken, id]
    );
    saveDatabase();
    return { webhook_token: nextToken };
  });

  // 公开入站 Webhook 触发端点（恒定时间比对 Token + IP 限流）
  fastify.post('/api/automations/hook/:token', async (request: FastifyRequest, reply: FastifyReply) => {
    const rate = inboundHookLimiter.consume(String(request.ip || 'unknown'), 30, 60_000);
    if (!rate.allowed) {
      return reply.status(429).send({ error: '触发过于频繁，请稍后再试' });
    }
    const rawToken = String((request.params as { token?: string }).token || '').trim();
    if (!HEX_TOKEN_RE.test(rawToken)) {
      return reply.status(404).send({ error: '无效的 Webhook 触发器' });
    }
    const candidates = dbHelper.all(
      `SELECT id, webhook_token FROM automations WHERE enabled = 1 AND trigger_type = 'webhook' AND webhook_token IS NOT NULL`
    ) as Array<{ id: string; webhook_token: string }>;

    const targetBuf = Buffer.from(rawToken, 'utf8');
    let matchedId: string | null = null;
    for (const c of candidates) {
      const cBuf = Buffer.from(String(c.webhook_token), 'utf8');
      if (cBuf.length === targetBuf.length && crypto.timingSafeEqual(cBuf, targetBuf)) {
        matchedId = c.id;
        break;
      }
    }
    if (!matchedId) {
      return reply.status(404).send({ error: 'Webhook 触发器不存在或已禁用' });
    }

    const bodyParsed = inboundHookBodySchema.safeParse(request.body || {});
    const runtimePayload = bodyParsed.success ? bodyParsed.data : undefined;
    const result = await executeAutomationById(matchedId, runtimePayload);
    return reply.status(result.success ? 200 : 502).send(result);
  });
}
