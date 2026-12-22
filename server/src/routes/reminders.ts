import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { safeFetch, getBoundedResponseText } from '../services/meta-scraper.js';
import {
  createReminderRecord,
  serializeReminderRow,
  normalizeIsoDate,
  computeRemindAt,
  advanceDateByCycle,
  getMaskedNotifySettings,
  saveNotifySettings,
  sendTelegramPush,
  sendBarkPush,
  dispatchReminderPush,
  dispatchReminderDigest,
  verifyReminderActionCode,
  completeOrRenewReminderById,
  getOrCreateIcsToken,
  resetIcsToken,
  verifyIcsToken,
  generateRemindersIcs,
  parseReminderFromNaturalText,
  type BillingCycle,
} from '../services/reminder-service.js';

function escapeHtmlSafe(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderActionHtmlPage(ok: boolean, heading: string, detail: string): string {
  const accent = ok ? '#10b981' : '#ef4444';
  const badge = ok ? '✓' : '!';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
<title>${escapeHtmlSafe(heading)} - ZenLink</title>
<style>
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:20px; background:#09090b; color:#fafafa; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  .card { width:100%; max-width:380px; background:#18181b; border:1px solid #27272a; border-radius:16px; padding:28px 24px; text-align:center; box-shadow:0 12px 32px rgba(0,0,0,.4); }
  .badge { width:48px; height:48px; margin:0 auto 14px; border-radius:999px; display:flex; align-items:center; justify-content:center; font-size:22px; font-weight:700; color:#fff; background:${accent}; }
  h1 { margin:0 0 8px; font-size:18px; font-weight:600; }
  p { margin:0 0 20px; font-size:13px; color:#a1a1aa; line-height:1.5; word-break:break-word; }
  a { display:inline-block; padding:9px 18px; border-radius:10px; background:#fafafa; color:#18181b; font-size:13px; font-weight:600; text-decoration:none; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">${badge}</div>
    <h1>${escapeHtmlSafe(heading)}</h1>
    <p>${escapeHtmlSafe(detail)}</p>
    <a href="/reminders">打开 ZenLink 待办</a>
  </div>
</body>
</html>`;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 常用币种参考折算汇率（用于多币种订阅月度/年度总支出估算，单位：1 外币 ≈ X CNY）
const CURRENCY_TO_CNY_RATE: Record<string, number> = {
  CNY: 1,
  USD: 7.25,
  EUR: 7.85,
  HKD: 0.93,
  GBP: 9.15,
  JPY: 0.048,
  TWD: 0.225,
  SGD: 5.4,
  KRW: 0.0052,
  CAD: 5.25,
  AUD: 4.75,
  CHF: 8.2,
  MOP: 0.9,
  MYR: 1.63,
  THB: 0.21,
  VND: 0.00029,
  PHP: 0.125,
  IDR: 0.00045,
  INR: 0.086,
  RUB: 0.075,
  TRY: 0.21,
  AED: 1.97,
  SAR: 1.93,
  NZD: 4.3,
  SEK: 0.67,
  NOK: 0.66,
  DKK: 1.05,
  PLN: 1.82,
  BRL: 1.25,
  MXN: 0.36,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getMonthlyEquivalent(price: number, cycle: BillingCycle): number {
  if (cycle === 'monthly') return price;
  if (cycle === 'yearly') return price / 12;
  if (cycle === 'quarterly') return price / 3;
  if (cycle === 'weekly') return (price * 52) / 12;
  return 0;
}

function convertToCny(amount: number, currency: string, rateMap: Record<string, number> = CURRENCY_TO_CNY_RATE): number | null {
  const code = String(currency || 'CNY').toUpperCase();
  const rate = rateMap[code];
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
  return amount * rate;
}

let cachedFxVersion = -1;
let cachedFxResult: {
  rates: Record<string, number>;
  overrides: Record<string, number>;
  updatedAt: string | null;
} | null = null;

function getEffectiveFxRates(): {
  rates: Record<string, number>;
  overrides: Record<string, number>;
  updatedAt: string | null;
} {
  const settingsVer = getCacheVersion('settings');
  if (cachedFxResult && cachedFxVersion === settingsVer) {
    return cachedFxResult;
  }
  const rows = dbHelper.all(
    "SELECT key, value FROM system_settings WHERE key IN ('reminder_fx_rates', 'reminder_fx_updated_at')"
  ) as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;

  const overrides: Record<string, number> = {};
  if (map.reminder_fx_rates) {
    try {
      const parsed = JSON.parse(map.reminder_fx_rates);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          const code = String(k).toUpperCase().trim();
          const num = Number(v);
          if (/^[A-Z]{3,5}$/.test(code) && code !== 'CNY' && Number.isFinite(num) && num >= 0.00001 && num <= 100000) {
            overrides[code] = Math.round(num * 100000) / 100000;
          }
        }
      }
    } catch {}
  }

  cachedFxResult = {
    rates: { ...CURRENCY_TO_CNY_RATE, ...overrides, CNY: 1 },
    overrides,
    updatedAt: map.reminder_fx_updated_at || null,
  };
  cachedFxVersion = settingsVer;
  return cachedFxResult;
}

const createReminderSchema = z.object({
  type: z.enum(['todo', 'subscription']).optional().default('todo'),
  title: z.string().trim().min(1, '请输入标题').max(120, '标题最多 120 字'),
  notes: z.string().max(1000).optional().default(''),
  priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
  due_at: z.string().max(64).nullable().optional(),
  remind_at: z.string().max(64).nullable().optional(),
  advance_days: z.number().int().min(0).max(365).optional(),
  billing_cycle: z.enum(['weekly', 'monthly', 'quarterly', 'yearly', 'once']).optional().default('monthly'),
  price: z.number().finite().min(0).max(10000000).nullable().optional(),
  currency: z.string().trim().min(1).max(8).optional().default('CNY'),
  auto_renew: z.boolean().optional().default(true),
  notify_channels: z.array(z.enum(['telegram', 'bark'])).max(4).optional().default(['telegram', 'bark']),
});

const updateReminderSchema = createReminderSchema.partial().extend({
  status: z.enum(['pending', 'completed']).optional(),
});

const notifySettingsSchema = z.object({
  tg_enabled: z.boolean().optional(),
  tg_bot_token: z.string().max(300).optional(),
  tg_chat_id: z.string().max(120).optional(),
  tg_api_base: z.string().max(500).optional(),
  bark_enabled: z.boolean().optional(),
  bark_url: z.string().max(500).optional(),
  bark_group: z.string().max(60).optional(),
  bark_sound: z.string().max(60).optional(),
  public_base_url: z.string().max(500).optional(),
  daily_digest_enabled: z.boolean().optional(),
  daily_digest_time: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, '每日晨报时间格式应为 HH:mm').optional(),
  weekly_digest_enabled: z.boolean().optional(),
  weekly_digest_day: z.number().int().min(0).max(6).optional(),
  weekly_digest_time: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, '每周简报时间格式应为 HH:mm').optional(),
});

const digestTestSchema = z.object({
  mode: z.enum(['daily', 'weekly']).optional().default('daily'),
  previewOnly: z.boolean().optional().default(false),
});

const testNotifySchema = z.object({
  channel: z.enum(['telegram', 'bark']),
});

export default async function reminderRoutes(fastify: FastifyInstance) {
  // 1. 获取待办与订阅列表及统计（支持版本化 ETag 304 协商缓存）
  fastify.get('/api/reminders', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const q = (request.query || {}) as {
      type?: string;
      status?: string;
      filter?: string;
      search?: string;
    };
    const timeBucket = Math.floor(Date.now() / 300_000);
    const scope = `${q.type || ''}:${q.status || ''}:${q.filter || ''}:${q.search || ''}:s${getCacheVersion('settings')}:t${timeBucket}`;
    const etag = buildWeakEtag('reminders', scope);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    const allRows = dbHelper.all(
      `SELECT * FROM reminders ORDER BY
         CASE WHEN status = 'completed' THEN 1 ELSE 0 END ASC,
         CASE WHEN due_at IS NULL THEN 1 ELSE 0 END ASC,
         due_at ASC,
         created_at DESC`
    );
    const allItems = allRows.map(serializeReminderRow);

    const nowMs = Date.now();
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    const { rates: activeFxRates } = getEffectiveFxRates();

    let pendingTodos = 0;
    let completedCount = 0;
    let activeSubscriptions = 0;
    let pricedSubscriptions = 0;
    let upcomingCount = 0;
    let monthlySpendCny = 0;
    let monthlySpendTotalCny = 0;
    let upcoming30dCount = 0;
    let upcoming30dSpendCny = 0;
    let hasForeignCurrency = false;

    const currencyMap = new Map<string, { currency: string; count: number; monthly: number; yearly: number; monthlyCny: number | null }>();
    const topSubscriptions: Array<{
      id: string;
      title: string;
      price: number;
      currency: string;
      billing_cycle: BillingCycle;
      monthlyCny: number | null;
      due_at: string | null;
    }> = [];

    for (const item of allItems) {
      if (item.status === 'completed') {
        completedCount++;
        continue;
      }
      if (item.type === 'subscription') {
        activeSubscriptions++;
        const code = String(item.currency || 'CNY').toUpperCase();
        if (item.price !== null && item.price > 0) {
          pricedSubscriptions++;
          if (code !== 'CNY') hasForeignCurrency = true;
          const monthlyOrig = getMonthlyEquivalent(item.price, item.billing_cycle);
          const yearlyOrig = monthlyOrig * 12;
          const monthlyAsCny = convertToCny(monthlyOrig, code, activeFxRates);

          if (code === 'CNY') {
            monthlySpendCny += monthlyOrig;
          }
          if (monthlyAsCny !== null) {
            monthlySpendTotalCny += monthlyAsCny;
          }

          if (monthlyOrig > 0) {
            const existing = currencyMap.get(code) || {
              currency: code,
              count: 0,
              monthly: 0,
              yearly: 0,
              monthlyCny: activeFxRates[code] !== undefined ? 0 : null,
            };
            existing.count += 1;
            existing.monthly += monthlyOrig;
            existing.yearly += yearlyOrig;
            if (existing.monthlyCny !== null && monthlyAsCny !== null) {
              existing.monthlyCny += monthlyAsCny;
            }
            currencyMap.set(code, existing);

            topSubscriptions.push({
              id: item.id,
              title: item.title,
              price: item.price,
              currency: code,
              billing_cycle: item.billing_cycle,
              monthlyCny: monthlyAsCny !== null ? round2(monthlyAsCny) : null,
              due_at: item.due_at,
            });
          }
        }
        if (item.due_at) {
          const dueMs = new Date(item.due_at).getTime();
          if (!Number.isNaN(dueMs) && dueMs <= nowMs + thirtyDaysMs) {
            upcoming30dCount++;
            if (item.price !== null && item.price > 0) {
              const dueCny = convertToCny(item.price, code, activeFxRates);
              if (dueCny !== null) {
                upcoming30dSpendCny += dueCny;
              }
            }
          }
        }
      } else {
        pendingTodos++;
      }
      if (item.due_at) {
        const dueMs = new Date(item.due_at).getTime();
        if (!Number.isNaN(dueMs) && dueMs <= nowMs + fourteenDaysMs) {
          upcomingCount++;
        }
      }
    }

    const spendByCurrency = Array.from(currencyMap.values())
      .map((entry) => ({
        currency: entry.currency,
        count: entry.count,
        monthly: round2(entry.monthly),
        yearly: round2(entry.yearly),
        monthlyCny: entry.monthlyCny !== null ? round2(entry.monthlyCny) : null,
      }))
      .sort((a, b) => (b.monthlyCny ?? -1) - (a.monthlyCny ?? -1));

    topSubscriptions.sort((a, b) => (b.monthlyCny ?? -1) - (a.monthlyCny ?? -1));
    const top5Subscriptions = topSubscriptions.slice(0, 5);

    const search = (q.search || '').trim().toLowerCase();
    const filtered = allItems.filter((item) => {
      if (q.filter === 'upcoming') {
        if (item.status !== 'pending' || !item.due_at) return false;
        const dueMs = new Date(item.due_at).getTime();
        if (Number.isNaN(dueMs) || dueMs > nowMs + fourteenDaysMs) return false;
      } else if (q.filter === 'completed') {
        if (item.status !== 'completed') return false;
      } else if (q.filter === 'todo') {
        if (item.type !== 'todo' || item.status !== 'pending') return false;
      } else if (q.filter === 'subscription') {
        if (item.type !== 'subscription' || item.status !== 'pending') return false;
      } else {
        if (q.type && (q.type === 'todo' || q.type === 'subscription') && item.type !== q.type) return false;
        if (q.status && (q.status === 'pending' || q.status === 'completed') && item.status !== q.status) return false;
      }
      if (search) {
        const hit =
          item.title.toLowerCase().includes(search) ||
          item.notes.toLowerCase().includes(search);
        if (!hit) return false;
      }
      return true;
    });

    const monthlyTotalRounded = round2(monthlySpendTotalCny);
    const yearlyTotalRounded = round2(monthlySpendTotalCny * 12);

    return {
      reminders: filtered,
      stats: {
        totalPending: pendingTodos + activeSubscriptions,
        pendingTodos,
        activeSubscriptions,
        pricedSubscriptions,
        upcomingCount,
        completedCount,
        monthlySpendCny: round2(monthlySpendCny),
        monthlySpendTotalCny: monthlyTotalRounded,
        yearlySpendTotalCny: yearlyTotalRounded,
        upcoming30dCount,
        upcoming30dSpendCny: round2(upcoming30dSpendCny),
        hasForeignCurrency,
        spendByCurrency,
        topSubscriptions: top5Subscriptions,
      },
    };
  });

  // 1.5 自然语言快速新建待办/订阅（供命令面板与 PWA 快捷分享使用）
  const quickReminderSchema = z.object({
    text: z.string().trim().min(1, '请输入待办或订阅内容').max(300, '内容最多 300 字'),
    type: z.enum(['todo', 'subscription']).optional(),
  });

  fastify.post('/api/reminders/quick', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = quickReminderSchema.safeParse(request.body || {});
    if (!parsedBody.success) {
      return reply.status(400).send({ error: parsedBody.error.issues[0]?.message || '请求参数无效' });
    }
    const { text, type } = parsedBody.data;
    const prefix = type === 'subscription' ? '/sub ' : '/todo ';
    const nlParsed = parseReminderFromNaturalText(`${prefix}${text}`);
    try {
      const reminder = createReminderRecord({
        ...(nlParsed || { title: text.slice(0, 120) }),
        type: type || nlParsed?.type || 'todo',
        source: 'manual',
      });
      return reply.status(201).send({ reminder });
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || '快速创建提醒失败' });
    }
  });

  // 1.6 订阅账单汇率查询、自定义覆盖与一键同步参考汇率
  fastify.get('/api/reminders/fx-rates', { preHandler: requireAuth }, async () => {
    const info = getEffectiveFxRates();
    return {
      rates: info.rates,
      defaults: CURRENCY_TO_CNY_RATE,
      overrides: info.overrides,
      updatedAt: info.updatedAt,
    };
  });

  const fxRatesUpdateSchema = z.object({
    overrides: z.record(z.string(), z.number().finite().min(0.00001).max(100000)),
  });

  fastify.put('/api/reminders/fx-rates', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = fxRatesUpdateSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '汇率数值格式不合法（需为正数）' });
    }
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed.data.overrides)) {
      const code = k.trim().toUpperCase();
      if (/^[A-Z]{3,5}$/.test(code) && code !== 'CNY') {
        clean[code] = Math.round(v * 100000) / 100000;
      }
    }
    const nowIso = new Date().toISOString();
    dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('reminder_fx_rates', ?)", [JSON.stringify(clean)]);
    dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('reminder_fx_updated_at', ?)", [nowIso]);
    saveDatabase();

    const info = getEffectiveFxRates();
    return {
      success: true,
      rates: info.rates,
      defaults: CURRENCY_TO_CNY_RATE,
      overrides: info.overrides,
      updatedAt: info.updatedAt,
    };
  });

  fastify.post('/api/reminders/fx-rates/refresh', { preHandler: requireAuth }, async (_request: FastifyRequest, reply: FastifyReply) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await safeFetch(
        'https://open.er-api.com/v6/latest/CNY',
        {
          method: 'GET',
          headers: { 'User-Agent': 'ZenLink/1.0', Accept: 'application/json' },
          signal: ctrl.signal,
        },
        1
      );
      if (!res.ok) {
        return reply.status(400).send({ error: `同步汇率失败 (HTTP ${res.status})` });
      }
      const rawFxText = await getBoundedResponseText(res, 256 * 1024);
      const data = JSON.parse(rawFxText) as { result?: string; rates?: Record<string, number> };
      if (!data || !data.rates || typeof data.rates !== 'object') {
        return reply.status(400).send({ error: '汇率数据源返回格式异常' });
      }
      const synced: Record<string, number> = {};
      for (const code of Object.keys(CURRENCY_TO_CNY_RATE)) {
        if (code === 'CNY') continue;
        const perCny = Number(data.rates[code]);
        if (Number.isFinite(perCny) && perCny > 0) {
          synced[code] = Math.round((1 / perCny) * 100000) / 100000;
        }
      }
      if (Object.keys(synced).length === 0) {
        return reply.status(400).send({ error: '未获取到可用币种汇率' });
      }
      const nowIso = new Date().toISOString();
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('reminder_fx_rates', ?)", [JSON.stringify(synced)]);
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('reminder_fx_updated_at', ?)", [nowIso]);
      saveDatabase();

      const info = getEffectiveFxRates();
      return {
        success: true,
        rates: info.rates,
        defaults: CURRENCY_TO_CNY_RATE,
        overrides: info.overrides,
        updatedAt: info.updatedAt,
      };
    } catch (err: any) {
      return reply.status(400).send({
        error: err?.name === 'AbortError' ? '同步汇率请求超时，可手动填写汇率' : '同步汇率失败，可手动填写汇率',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // 2. 新建待办或订阅续费
  fastify.post('/api/reminders', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = createReminderSchema.parse(request.body || {});
    try {
      const reminder = createReminderRecord({
        ...body,
        source: 'manual',
      });
      return reply.status(201).send({ reminder });
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || '创建提醒失败' });
    }
  });

  // 3. 更新待办/订阅（含完成切换）
  fastify.put('/api/reminders/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的提醒 ID' });
    }
    const existingRow = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
    if (!existingRow) {
      return reply.status(404).send({ error: '提醒事项不存在' });
    }
    const existing = serializeReminderRow(existingRow);
    const body = updateReminderSchema.parse(request.body || {});

    const nextType = body.type ?? existing.type;
    const nextTitle = body.title ?? existing.title;
    const nextNotes = body.notes !== undefined ? body.notes : existing.notes;
    const nextStatus = body.status ?? existing.status;
    const nextPriority = body.priority ?? existing.priority;
    const nextDue = body.due_at !== undefined ? normalizeIsoDate(body.due_at) : existing.due_at;
    const nextAdvance = body.advance_days !== undefined ? body.advance_days : existing.advance_days;
    const dueChanged = body.due_at !== undefined || body.advance_days !== undefined;
    const nextRemind =
      body.remind_at !== undefined
        ? normalizeIsoDate(body.remind_at)
        : dueChanged
          ? computeRemindAt(nextDue, null, nextAdvance)
          : existing.remind_at;
    const nextCycle = (body.billing_cycle ?? existing.billing_cycle) as BillingCycle;
    const nextPrice = body.price !== undefined ? body.price : existing.price;
    const nextCurrency = body.currency ?? existing.currency;
    const nextAutoRenew = body.auto_renew !== undefined ? (body.auto_renew ? 1 : 0) : (existing.auto_renew ? 1 : 0);
    const nextChannels = body.notify_channels ?? existing.notify_channels;
    const nextLastNotified = dueChanged ? null : existing.last_notified_at;

    dbHelper.run(
      `UPDATE reminders
       SET type = ?, title = ?, notes = ?, status = ?, priority = ?, due_at = ?, remind_at = ?,
           advance_days = ?, billing_cycle = ?, price = ?, currency = ?, auto_renew = ?,
           notify_channels = ?, last_notified_at = ?, updated_at = datetime('now')
       WHERE id = ?`,
      [
        nextType,
        nextTitle,
        nextNotes,
        nextStatus,
        nextPriority,
        nextDue,
        nextRemind,
        nextAdvance,
        nextCycle,
        nextPrice,
        nextCurrency,
        nextAutoRenew,
        JSON.stringify(nextChannels),
        nextLastNotified,
        id,
      ]
    );
    saveDatabase();

    const updated = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
    return { reminder: serializeReminderRow(updated) };
  });

  // 4. 订阅一键续费：顺延至下一周期
  fastify.post('/api/reminders/:id/renew', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的提醒 ID' });
    }
    const existingRow = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
    if (!existingRow) {
      return reply.status(404).send({ error: '订阅记录不存在' });
    }
    const existing = serializeReminderRow(existingRow);
    const baseDue = existing.due_at || new Date().toISOString();
    const cycle: BillingCycle = existing.billing_cycle === 'once' ? 'monthly' : existing.billing_cycle;
    const nextDue = advanceDateByCycle(baseDue, cycle);
    const nextRemind = computeRemindAt(nextDue, null, existing.advance_days);

    dbHelper.run(
      `UPDATE reminders
       SET status = 'pending', due_at = ?, remind_at = ?, last_notified_at = NULL, updated_at = datetime('now')
       WHERE id = ?`,
      [nextDue, nextRemind, id]
    );
    saveDatabase();

    const updated = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
    return { reminder: serializeReminderRow(updated) };
  });

  // 5. 手动立即推送某条提醒（测试或即时提醒）
  fastify.post('/api/reminders/:id/notify', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的提醒 ID' });
    }
    const row = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
    if (!row) {
      return reply.status(404).send({ error: '提醒事项不存在' });
    }
    const item = serializeReminderRow(row);
    const originHeader = typeof request.headers.origin === 'string' ? request.headers.origin : '';
    const result = await dispatchReminderPush(item, originHeader || undefined);
    if (result.sent.length === 0) {
      return reply.status(400).send({
        error: result.errors[0] || '未启用任何通知渠道，请先前往「系统设置 → 通知提醒」配置 TG 或 Bark',
      });
    }
    return { success: true, sent: result.sent, warnings: result.errors };
  });

const QUICK_ACTION_WINDOW_MS = 60_000;
const QUICK_ACTION_MAX_PER_MIN = 30;
const quickActionRateMap = new Map<string, number[]>();

function isQuickActionRateLimited(ip: string): boolean {
  const now = Date.now();
  if (quickActionRateMap.size > 500) {
    for (const [k, tsList] of quickActionRateMap.entries()) {
      if (!tsList.length || now - tsList[tsList.length - 1] > QUICK_ACTION_WINDOW_MS) {
        quickActionRateMap.delete(k);
      }
    }
    if (quickActionRateMap.size > 1000) {
      quickActionRateMap.clear();
    }
  }
  const list = (quickActionRateMap.get(ip) || []).filter((ts) => now - ts < QUICK_ACTION_WINDOW_MS);
  if (list.length >= QUICK_ACTION_MAX_PER_MIN) {
    quickActionRateMap.set(ip, list);
    return true;
  }
  list.push(now);
  quickActionRateMap.set(ip, list);
  return false;
}

  // 5.5 通知快捷确认接口（供 Bark 推送点击直达：签名短链自动标记已完成待办 / 已完成续费）
  fastify.get('/api/reminders/quick-action/:code', async (request: FastifyRequest, reply: FastifyReply) => {
    const clientIp = request.ip || 'unknown';
    if (isQuickActionRateLimited(clientIp)) {
      return reply
        .status(429)
        .type('text/html; charset=utf-8')
        .send(renderActionHtmlPage(false, '请求过于频繁', '请稍后再试或直接登录 ZenLink 操作。'));
    }

    const { code } = request.params as { code: string };
    const ua = String(request.headers['user-agent'] || '');
    if (/(?:TelegramBot|WhatsApp|Slackbot|Discordbot|Twitterbot|facebookexternalhit|LinkedInBot)/i.test(ua)) {
      return reply
        .status(200)
        .type('text/html; charset=utf-8')
        .send(renderActionHtmlPage(true, 'ZenLink 提醒快捷确认', '请点击打开浏览器以完成状态更新。'));
    }

    const verified = verifyReminderActionCode(code);
    if (!verified) {
      return reply
        .status(400)
        .type('text/html; charset=utf-8')
        .send(renderActionHtmlPage(false, '确认链接无效或已过期', '请直接在 ZenLink 中操作该待办或订阅事项。'));
    }

    const result = completeOrRenewReminderById(verified.reminderId, verified.action, verified.expectedDueStamp);
    if (!result) {
      return reply
        .status(404)
        .type('text/html; charset=utf-8')
        .send(renderActionHtmlPage(false, '提醒事项不存在', '该提醒可能已被删除。'));
    }

    return reply
      .status(200)
      .type('text/html; charset=utf-8')
      .send(renderActionHtmlPage(true, `${result.reminder.title}`, result.statusLabel));
  });

  // 6. 删除待办/订阅
  fastify.delete('/api/reminders/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的提醒 ID' });
    }
    const existing = dbHelper.get('SELECT id FROM reminders WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '提醒事项不存在' });
    }
    dbHelper.run('DELETE FROM reminders WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  // 7. 读取通知渠道设置（Telegram / Bark，敏感字段严格脱敏）
  fastify.get('/api/reminders/notify-settings', { preHandler: requireAuth }, async () => {
    return { settings: getMaskedNotifySettings() };
  });

  // 8. 保存通知渠道设置
  fastify.post('/api/reminders/notify-settings', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = notifySettingsSchema.parse(request.body || {});
    try {
      saveNotifySettings(body);
      return { settings: getMaskedNotifySettings() };
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || '保存通知配置失败' });
    }
  });

  // 9. 发送测试通知（验证 Telegram / Bark 是否连通）
  fastify.post('/api/reminders/notify-settings/test', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { channel } = testNotifySchema.parse(request.body || {});
    try {
      if (channel === 'telegram') {
        await sendTelegramPush('ZenLink 通知测试', '恭喜！Telegram 提醒渠道已连通，待办与订阅到期将自动通知你。');
      } else {
        await sendBarkPush('ZenLink 通知测试', '恭喜！Bark 提醒渠道已连通，待办与订阅到期将自动通知你。');
      }
      return { success: true };
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || '测试推送失败' });
    }
  });

  // 9.5 预览或立即测试发送每日晨报 / 每周订阅简报
  fastify.post('/api/reminders/digest/test', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { mode, previewOnly } = digestTestSchema.parse(request.body || {});
    const res = await dispatchReminderDigest(mode, { previewOnly });
    if (!previewOnly && res.sent.length === 0) {
      return reply.status(400).send({
        error: res.warnings.join('；') || '简报推送失败',
        summary: res.summary,
        warnings: res.warnings,
      });
    }
    return {
      success: true,
      sent: res.sent,
      warnings: res.warnings,
      summary: res.summary,
    };
  });

  // 10. 获取 / 重置 iCalendar (.ics) 私密日历订阅链接
  fastify.get('/api/reminders/ics-token', { preHandler: requireAuth }, async () => {
    const token = getOrCreateIcsToken();
    return { token, path: `/api/reminders/calendar/${token}.ics` };
  });

  fastify.post('/api/reminders/ics-token/reset', { preHandler: requireAuth }, async () => {
    const token = resetIcsToken();
    return { token, path: `/api/reminders/calendar/${token}.ics` };
  });

  // 11. 公开只读 iCalendar (.ics) 订阅源（通过高熵私密 Token 鉴权 + 有界频控 + ETag 304，适配 Apple 日历 / Google Calendar）
  const icsRateMap = new Map<string, number[]>();
  const reminderRateCleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const store of [quickActionRateMap, icsRateMap]) {
      for (const [k, tsList] of store.entries()) {
        if (!tsList.length || now - tsList[tsList.length - 1] >= QUICK_ACTION_WINDOW_MS) {
          store.delete(k);
        }
      }
    }
  }, 60_000);
  reminderRateCleanupTimer.unref();
  fastify.get('/api/reminders/calendar/:token', async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = request.ip || 'unknown';
    const now = Date.now();
    if (icsRateMap.size > 500) {
      for (const [k, tsList] of icsRateMap.entries()) {
        if (!tsList.length || now - tsList[tsList.length - 1] >= 60_000) {
          icsRateMap.delete(k);
        }
      }
      if (icsRateMap.size > 1000) {
        icsRateMap.clear();
      }
    }
    const list = (icsRateMap.get(ip) || []).filter((ts) => now - ts < 60_000);
    if (list.length >= 30) {
      icsRateMap.set(ip, list);
      return reply.status(429).send({ error: '日历订阅请求过于频繁，请稍后再试' });
    }
    list.push(now);
    icsRateMap.set(ip, list);

    const { token } = request.params as { token: string };
    if (!verifyIcsToken(token)) {
      return reply.status(404).send({ error: '无效的日历订阅链接' });
    }

    const icsText = generateRemindersIcs();
    const stableBody = icsText.replace(/^DTSTAMP:[^\r\n]*/gm, '');
    const etag = `W/"${crypto.createHash('sha1').update(stableBody).digest('hex').slice(0, 16)}"`;
    reply
      .header('ETag', etag)
      .header('Cache-Control', 'private, no-cache')
      .header('X-Content-Type-Options', 'nosniff');

    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    return reply
      .status(200)
      .header('Content-Type', 'text/calendar; charset=utf-8')
      .header('Content-Disposition', 'inline; filename="zenlink-reminders.ics"')
      .send(icsText);
  });
}
