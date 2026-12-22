import crypto from 'crypto';
import dbHelper, { saveDatabase } from '../db/index.js';
import { isSafeUrl, safeFetch, getBoundedResponseText } from './meta-scraper.js';
import { recordSystemLog } from './system-log-service.js';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';

export type ReminderType = 'todo' | 'subscription';
export type ReminderStatus = 'pending' | 'completed';
export type ReminderPriority = 'low' | 'medium' | 'high';
export type BillingCycle = 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'once';
export type NotifyChannel = 'telegram' | 'bark';

export interface ReminderItem {
  id: string;
  type: ReminderType;
  title: string;
  notes: string;
  status: ReminderStatus;
  priority: ReminderPriority;
  due_at: string | null;
  remind_at: string | null;
  advance_days: number;
  billing_cycle: BillingCycle;
  price: number | null;
  currency: string;
  auto_renew: boolean;
  notify_channels: NotifyChannel[];
  last_notified_at: string | null;
  source: 'manual' | 'ai';
  created_at: string;
  updated_at: string;
}

export interface NotifySettings {
  tg_enabled: boolean;
  tg_bot_token: string;
  tg_chat_id: string;
  tg_api_base: string;
  bark_enabled: boolean;
  bark_url: string;
  bark_group: string;
  bark_sound: string;
  public_base_url: string;
  daily_digest_enabled: boolean;
  daily_digest_time: string;
  weekly_digest_enabled: boolean;
  weekly_digest_day: number;
  weekly_digest_time: string;
}

export interface CreateReminderInput {
  type?: ReminderType;
  title: string;
  notes?: string;
  priority?: ReminderPriority;
  due_at?: string | null;
  remind_at?: string | null;
  advance_days?: number;
  billing_cycle?: BillingCycle;
  price?: number | null;
  currency?: string;
  auto_renew?: boolean;
  notify_channels?: NotifyChannel[];
  source?: 'manual' | 'ai';
}

export const SECRET_MASK = '••••••••••••••••';

export function isMaskedSecret(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  return s === '' || s === SECRET_MASK || s.includes('••••');
}

function getOriginSafe(urlStr: string): string {
  try {
    return new URL(urlStr.trim()).origin.toLowerCase();
  } catch {
    return '';
  }
}

export function maskBarkUrl(rawUrl: string): string {
  const s = (rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    const segs = u.pathname.split('/').filter(Boolean);
    if (segs.length >= 1) {
      const key = segs[0];
      const maskedKey = key.length > 6 ? `${key.slice(0, 3)}••••${key.slice(-2)}` : SECRET_MASK;
      return `${u.origin}/${maskedKey}${segs.length > 1 ? '/' + segs.slice(1).join('/') : ''}`;
    }
    return u.origin;
  } catch {
    return SECRET_MASK;
  }
}

function normalizeDigestTime(raw: unknown, fallback = '09:00'): string {
  const s = String(raw || '').trim();
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(s) ? s : fallback;
}

function normalizeDigestDay(raw: unknown, fallback = 1): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : fallback;
}

export function getRawNotifySettings(): NotifySettings {
  const rows = dbHelper.all('SELECT key, value FROM reminder_notify_settings') as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return {
    tg_enabled: map.tg_enabled === 'true',
    tg_bot_token: decryptAtRest(map.tg_bot_token || ''),
    tg_chat_id: map.tg_chat_id || '',
    tg_api_base: map.tg_api_base || 'https://api.telegram.org',
    bark_enabled: map.bark_enabled === 'true',
    bark_url: decryptAtRest(map.bark_url || ''),
    bark_group: map.bark_group || 'ZenLink',
    bark_sound: map.bark_sound || '',
    public_base_url: map.public_base_url || '',
    daily_digest_enabled: map.daily_digest_enabled === 'true',
    daily_digest_time: normalizeDigestTime(map.daily_digest_time, '09:00'),
    weekly_digest_enabled: map.weekly_digest_enabled === 'true',
    weekly_digest_day: normalizeDigestDay(map.weekly_digest_day, 1),
    weekly_digest_time: normalizeDigestTime(map.weekly_digest_time, '09:00'),
  };
}

export function getMaskedNotifySettings(): NotifySettings & {
  has_tg_token: boolean;
  has_bark_url: boolean;
} {
  const raw = getRawNotifySettings();
  return {
    ...raw,
    tg_bot_token: raw.tg_bot_token ? SECRET_MASK : '',
    bark_url: raw.bark_url ? maskBarkUrl(raw.bark_url) : '',
    has_tg_token: !!raw.tg_bot_token,
    has_bark_url: !!raw.bark_url,
  };
}

export function saveNotifySettings(input: Partial<NotifySettings>): NotifySettings {
  const prev = getRawNotifySettings();

  const nextTgEnabled = input.tg_enabled !== undefined ? Boolean(input.tg_enabled) : prev.tg_enabled;
  const nextTgApiBase = (input.tg_api_base !== undefined ? String(input.tg_api_base) : prev.tg_api_base)
    .trim()
    .replace(/\/+$/, '') || 'https://api.telegram.org';
  if (!isSafeUrl(nextTgApiBase)) {
    throw new Error('Telegram API 地址不合法或指向受保护的内网/环回地址');
  }

  let nextTgToken = prev.tg_bot_token;
  if (input.tg_bot_token !== undefined) {
    const incoming = String(input.tg_bot_token).trim();
    if (incoming === '') {
      nextTgToken = '';
    } else if (isMaskedSecret(incoming)) {
      if (getOriginSafe(prev.tg_api_base) !== getOriginSafe(nextTgApiBase)) {
        throw new Error('修改 Telegram API 地址时请重新填写 Bot Token，防止凭据跨源外发');
      }
      nextTgToken = prev.tg_bot_token;
    } else {
      nextTgToken = incoming;
    }
  }

  const nextTgChatId = input.tg_chat_id !== undefined ? String(input.tg_chat_id).trim() : prev.tg_chat_id;

  const nextBarkEnabled = input.bark_enabled !== undefined ? Boolean(input.bark_enabled) : prev.bark_enabled;
  let nextBarkUrl = prev.bark_url;
  if (input.bark_url !== undefined) {
    const incoming = String(input.bark_url).trim().replace(/\/+$/, '');
    if (incoming === '') {
      nextBarkUrl = '';
    } else if (isMaskedSecret(incoming)) {
      if (getOriginSafe(prev.bark_url) !== getOriginSafe(incoming)) {
        throw new Error('修改 Bark 服务器域名时请重新填写完整推送地址，防止凭据跨源外发');
      }
      nextBarkUrl = prev.bark_url;
    } else {
      if (!isSafeUrl(incoming)) {
        throw new Error('Bark 推送地址不合法或指向受保护的内网/环回地址');
      }
      nextBarkUrl = incoming;
    }
  }

  const nextBarkGroup = (input.bark_group !== undefined ? String(input.bark_group) : prev.bark_group).trim() || 'ZenLink';
  const nextBarkSound = (input.bark_sound !== undefined ? String(input.bark_sound) : prev.bark_sound).trim();

  let nextPublicBaseUrl = prev.public_base_url;
  if (input.public_base_url !== undefined) {
    const rawPublic = String(input.public_base_url).trim().replace(/\/+$/, '');
    if (rawPublic === '') {
      nextPublicBaseUrl = '';
    } else {
      let parsed: URL | null = null;
      try {
        parsed = new URL(rawPublic);
      } catch {
        parsed = null;
      }
      if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || /[<>"'\s]/.test(rawPublic)) {
        throw new Error('站点访问地址格式不合法，仅支持 http:// 或 https:// 协议');
      }
      nextPublicBaseUrl = parsed.origin;
    }
  }

  const nextDailyDigestEnabled =
    input.daily_digest_enabled !== undefined ? Boolean(input.daily_digest_enabled) : prev.daily_digest_enabled;
  const nextDailyDigestTime =
    input.daily_digest_time !== undefined
      ? normalizeDigestTime(input.daily_digest_time, prev.daily_digest_time)
      : prev.daily_digest_time;
  const nextWeeklyDigestEnabled =
    input.weekly_digest_enabled !== undefined ? Boolean(input.weekly_digest_enabled) : prev.weekly_digest_enabled;
  const nextWeeklyDigestDay =
    input.weekly_digest_day !== undefined
      ? normalizeDigestDay(input.weekly_digest_day, prev.weekly_digest_day)
      : prev.weekly_digest_day;
  const nextWeeklyDigestTime =
    input.weekly_digest_time !== undefined
      ? normalizeDigestTime(input.weekly_digest_time, prev.weekly_digest_time)
      : prev.weekly_digest_time;

  const entries: Array<[string, string]> = [
    ['tg_enabled', nextTgEnabled ? 'true' : 'false'],
    ['tg_bot_token', encryptAtRest(nextTgToken)],
    ['tg_chat_id', nextTgChatId],
    ['tg_api_base', nextTgApiBase],
    ['bark_enabled', nextBarkEnabled ? 'true' : 'false'],
    ['bark_url', encryptAtRest(nextBarkUrl)],
    ['bark_group', nextBarkGroup],
    ['bark_sound', nextBarkSound],
    ['public_base_url', nextPublicBaseUrl],
    ['daily_digest_enabled', nextDailyDigestEnabled ? 'true' : 'false'],
    ['daily_digest_time', nextDailyDigestTime],
    ['weekly_digest_enabled', nextWeeklyDigestEnabled ? 'true' : 'false'],
    ['weekly_digest_day', String(nextWeeklyDigestDay)],
    ['weekly_digest_time', nextWeeklyDigestTime],
  ];

  dbHelper.transaction(() => {
    for (const [k, v] of entries) {
      dbHelper.run(
        `INSERT OR REPLACE INTO reminder_notify_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`,
        [k, v]
      );
    }
  });
  saveDatabase();

  return getRawNotifySettings();
}

export function normalizeIsoDate(raw: unknown): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  // 若仅传 YYYY-MM-DD，默认取当天上午 09:00 本地时间
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T09:00:00`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function computeRemindAt(
  dueAtIso: string | null,
  explicitRemindAtIso: string | null,
  advanceDays: number
): string | null {
  if (explicitRemindAtIso) return explicitRemindAtIso;
  if (!dueAtIso) return null;
  const dueMs = new Date(dueAtIso).getTime();
  if (Number.isNaN(dueMs)) return null;
  const days = Math.max(0, Math.min(365, Math.floor(advanceDays || 0)));
  if (days === 0) return dueAtIso;
  return new Date(dueMs - days * 24 * 60 * 60 * 1000).toISOString();
}

export function advanceDateByCycle(isoStr: string, cycle: BillingCycle): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  const next = new Date(d.getTime());
  if (cycle === 'weekly') {
    next.setDate(next.getDate() + 7);
  } else if (cycle === 'monthly') {
    next.setMonth(next.getMonth() + 1);
  } else if (cycle === 'quarterly') {
    next.setMonth(next.getMonth() + 3);
  } else if (cycle === 'yearly') {
    next.setFullYear(next.getFullYear() + 1);
  }
  return next.toISOString();
}

export function serializeReminderRow(row: any): ReminderItem {
  let channels: NotifyChannel[] = ['telegram', 'bark'];
  try {
    const parsed = JSON.parse(row.notify_channels || '[]');
    if (Array.isArray(parsed)) {
      channels = parsed.filter((c): c is NotifyChannel => c === 'telegram' || c === 'bark');
    }
  } catch {}
  return {
    id: String(row.id),
    type: row.type === 'subscription' ? 'subscription' : 'todo',
    title: String(row.title || ''),
    notes: String(row.notes || ''),
    status: row.status === 'completed' ? 'completed' : 'pending',
    priority: row.priority === 'high' || row.priority === 'low' ? row.priority : 'medium',
    due_at: row.due_at || null,
    remind_at: row.remind_at || null,
    advance_days: Number(row.advance_days) || 0,
    billing_cycle: (['weekly', 'monthly', 'quarterly', 'yearly', 'once'].includes(row.billing_cycle)
      ? row.billing_cycle
      : 'monthly') as BillingCycle,
    price: row.price !== null && row.price !== undefined && row.price !== '' ? Number(row.price) : null,
    currency: String(row.currency || 'CNY'),
    auto_renew: row.auto_renew !== 0,
    notify_channels: channels,
    last_notified_at: row.last_notified_at || null,
    source: row.source === 'ai' ? 'ai' : 'manual',
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

export function createReminderRecord(input: CreateReminderInput): ReminderItem {
  const id = crypto.randomUUID();
  const type: ReminderType = input.type === 'subscription' ? 'subscription' : 'todo';
  const title = String(input.title || '').trim().slice(0, 120);
  if (!title) {
    throw new Error('标题不能为空');
  }
  const notes = String(input.notes || '').trim().slice(0, 1000);
  const priority: ReminderPriority =
    input.priority === 'high' || input.priority === 'low' ? input.priority : 'medium';
  const dueAt = normalizeIsoDate(input.due_at);
  const advanceDays =
    input.advance_days !== undefined && Number.isFinite(Number(input.advance_days))
      ? Math.max(0, Math.min(365, Math.floor(Number(input.advance_days))))
      : type === 'subscription'
        ? 3
        : 0;
  const explicitRemind = normalizeIsoDate(input.remind_at);
  const remindAt = computeRemindAt(dueAt, explicitRemind, advanceDays);
  const billingCycle: BillingCycle =
    input.billing_cycle && ['weekly', 'monthly', 'quarterly', 'yearly', 'once'].includes(input.billing_cycle)
      ? input.billing_cycle
      : 'monthly';
  const price =
    input.price !== undefined && input.price !== null && Number.isFinite(Number(input.price)) && Number(input.price) >= 0
      ? Number(input.price)
      : null;
  const currency = String(input.currency || 'CNY').trim().toUpperCase().slice(0, 8) || 'CNY';
  const autoRenew = input.auto_renew !== false ? 1 : 0;
  const channels: NotifyChannel[] = Array.isArray(input.notify_channels)
    ? input.notify_channels.filter((c): c is NotifyChannel => c === 'telegram' || c === 'bark')
    : ['telegram', 'bark'];
  const source = input.source === 'ai' ? 'ai' : 'manual';

  dbHelper.run(
    `INSERT INTO reminders (
      id, type, title, notes, status, priority, due_at, remind_at, advance_days,
      billing_cycle, price, currency, auto_renew, notify_channels, source
    ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      type,
      title,
      notes,
      priority,
      dueAt,
      remindAt,
      advanceDays,
      billingCycle,
      price,
      currency,
      autoRenew,
      JSON.stringify(channels),
      source,
    ]
  );
  saveDatabase();

  const row = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
  return serializeReminderRow(row);
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getOrCreateActionSecret(): string {
  const row = dbHelper.get(
    `SELECT value FROM reminder_notify_settings WHERE key = 'internal_action_secret'`
  ) as { value?: string } | undefined;
  if (row && row.value && row.value.length >= 32) {
    return row.value;
  }
  const secret = crypto.randomBytes(32).toString('hex');
  dbHelper.run(
    `INSERT OR REPLACE INTO reminder_notify_settings (key, value, updated_at) VALUES ('internal_action_secret', ?, datetime('now'))`,
    [secret]
  );
  saveDatabase();
  return secret;
}

export type QuickActionKind = 'done' | 'renew';

export function createReminderActionCode(
  reminderId: string,
  action: QuickActionKind,
  ttlSeconds = 30 * 86400,
  expectedDueStamp = 0
): string {
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, ttlSeconds);
  const stamp = Number.isFinite(expectedDueStamp) && expectedDueStamp > 0 ? Math.floor(expectedDueStamp) : 0;
  const payload = `${reminderId}.${action}.${exp}.${stamp}`;
  const sig = crypto
    .createHmac('sha256', getOrCreateActionSecret())
    .update(payload)
    .digest('hex')
    .slice(0, 32);
  return `${payload}.${sig}`;
}

export function verifyReminderActionCode(
  code: string
): { reminderId: string; action: QuickActionKind; expectedDueStamp: number } | null {
  const parts = String(code || '').trim().split('.');
  if (parts.length !== 5) return null;
  const [reminderId, action, expStr, stampStr, sigHex] = parts;
  if (!/^[0-9a-f-]{36}$/i.test(reminderId)) return null;
  if (action !== 'done' && action !== 'renew') return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const expectedDueStamp = Number(stampStr);
  if (!Number.isFinite(expectedDueStamp) || expectedDueStamp < 0) return null;
  if (!/^[0-9a-f]{32}$/i.test(sigHex)) return null;

  const expectedHex = crypto
    .createHmac('sha256', getOrCreateActionSecret())
    .update(`${reminderId}.${action}.${expStr}.${stampStr}`)
    .digest('hex')
    .slice(0, 32);

  try {
    const a = Buffer.from(sigHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
  } catch {
    return null;
  }
  return { reminderId, action, expectedDueStamp };
}

export function completeOrRenewReminderById(
  id: string,
  action: QuickActionKind,
  expectedDueStamp = 0
): { reminder: ReminderItem; statusLabel: string } | null {
  return dbHelper.transaction(() => {
    const row = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
    if (!row) return null;
    const existing = serializeReminderRow(row);

    if (action === 'done' || existing.type !== 'subscription' || existing.billing_cycle === 'once') {
      dbHelper.run(
        `UPDATE reminders SET status = 'completed', updated_at = datetime('now') WHERE id = ?`,
        [id]
      );
      saveDatabase();
      const updated = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
      const serialized = serializeReminderRow(updated);
      return {
        reminder: serialized,
        statusLabel: existing.type === 'subscription' ? '已完成续费（不再提醒）' : '已完成待办',
      };
    }

    // 幂等防重放：若该周期的 due_at 已经顺延，重复刷新确认页不会再次推进周期
    if (expectedDueStamp > 0) {
      const curStamp = existing.due_at ? Math.floor(new Date(existing.due_at).getTime() / 1000) : 0;
      if (curStamp !== expectedDueStamp) {
        return {
          reminder: existing,
          statusLabel: `已完成续费，下期到期：${formatReminderTimeCn(existing.due_at)}`,
        };
      }
    }

    const baseDue = existing.due_at || new Date().toISOString();
    const nextDue = advanceDateByCycle(baseDue, existing.billing_cycle);
    const nextRemind = computeRemindAt(nextDue, null, existing.advance_days);
    dbHelper.run(
      `UPDATE reminders
       SET status = 'pending', due_at = ?, remind_at = ?, last_notified_at = NULL, updated_at = datetime('now')
       WHERE id = ? AND COALESCE(due_at, '') = ?`,
      [nextDue, nextRemind, id, existing.due_at || '']
    );
    saveDatabase();
    const updated = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [id]);
    const serialized = serializeReminderRow(updated);
    return {
      reminder: serialized,
      statusLabel: `已完成续费，下期到期：${formatReminderTimeCn(serialized.due_at)}`,
    };
  });
}

export function formatTelegramErrorMessage(rawDesc: string): string {
  const raw = String(rawDesc || '').trim();
  const lower = raw.toLowerCase();
  if (lower.includes("bot can't initiate conversation with a user")) {
    return `Telegram 推送失败：Bot 无法主动向未对话过的用户发起私聊（请先在 Telegram 中打开该 Bot 并点击「Start / 发送 /start」，然后再重试；若推送到群组/频道请填 -100 开头的 ID 并将 Bot 设为成员/管理员） [原始错误: ${raw}]`;
  }
  if (lower.includes('chat not found')) {
    return `Telegram 推送失败：找不到目标会话（请核对 Chat ID 是否正确，并确认已给 Bot 发送过 /start 或已将 Bot 加入目标群组/频道） [原始错误: ${raw}]`;
  }
  if (lower.includes('bot was blocked by the user')) {
    return `Telegram 推送失败：Bot 已被用户在 Telegram 中停用/屏蔽，请先解除屏蔽并发送 /start [原始错误: ${raw}]`;
  }
  if (lower.includes('unauthorized')) {
    return `Telegram 推送失败：Bot Token 无效或已被吊销，请核对 @BotFather 生成的 Token [原始错误: ${raw}]`;
  }
  if (lower.includes('not enough rights') || lower.includes('need administrator rights')) {
    return `Telegram 推送失败：Bot 在目标群组/频道没有发言权限，请将 Bot 设为管理员并授予发消息权限 [原始错误: ${raw}]`;
  }
  return `Telegram 推送失败: ${raw || '未知错误'}`;
}

export async function sendTelegramPush(
  title: string,
  body: string,
  settings?: NotifySettings,
  item?: ReminderItem
): Promise<void> {
  const cfg = settings || getRawNotifySettings();
  if (!cfg.tg_bot_token || !cfg.tg_chat_id) {
    const msg = '请先配置 Telegram Bot Token 与 Chat ID';
    recordSystemLog({ category: 'push', level: 'warn', action: 'tg_push', title, detail: msg });
    throw new Error(msg);
  }
  const apiBase = (cfg.tg_api_base || 'https://api.telegram.org').replace(/\/+$/, '');
  if (!isSafeUrl(apiBase)) {
    const msg = 'Telegram API 地址不合法';
    recordSystemLog({ category: 'push', level: 'error', action: 'tg_push', title, detail: msg });
    throw new Error(msg);
  }
  const text = `<b>${escapeHtml(title)}</b>\n${escapeHtml(body)}`;
  const reqBody: Record<string, any> = {
    chat_id: cfg.tg_chat_id,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };

  if (item) {
    const isSub = item.type === 'subscription';
    const action: QuickActionKind = isSub ? 'renew' : 'done';
    const btnText = isSub ? '✅ 已完成续费' : '✅ 已完成待办';
    reqBody.reply_markup = {
      inline_keyboard: [[{ text: btnText, callback_data: `zr:${action}:${item.id}` }]],
    };
  }

  try {
    const res = await safeFetch(
      `${apiBase}/bot${cfg.tg_bot_token}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
        signal: AbortSignal.timeout(15000),
      },
      0
    );
    const respText = await getBoundedResponseText(res, 64 * 1024);
    let json: any = null;
    try {
      json = JSON.parse(respText);
    } catch {}
    if (!res.ok || !json?.ok) {
      const friendly = formatTelegramErrorMessage(json?.description || `HTTP ${res.status}`);
      recordSystemLog({
        category: 'push',
        level: 'error',
        action: 'tg_push',
        title,
        detail: `Chat ID: ${cfg.tg_chat_id} | ${friendly}`,
      });
      throw new Error(friendly);
    }
    recordSystemLog({
      category: 'push',
      level: 'info',
      action: 'tg_push',
      title,
      detail: `Telegram 推送成功 (Chat ID: ${cfg.tg_chat_id})`,
    });
  } catch (err: any) {
    const msg = err?.message || 'Telegram 网络请求异常';
    if (!msg.startsWith('Telegram 推送失败')) {
      recordSystemLog({
        category: 'push',
        level: 'error',
        action: 'tg_push',
        title,
        detail: `Chat ID: ${cfg.tg_chat_id} | ${msg}`,
      });
    }
    throw err;
  }
}

export async function sendBarkPush(
  title: string,
  body: string,
  settings?: NotifySettings,
  actionUrl?: string
): Promise<void> {
  const cfg = settings || getRawNotifySettings();
  if (!cfg.bark_url) {
    const msg = '请先配置 Bark 推送地址';
    recordSystemLog({ category: 'push', level: 'warn', action: 'bark_push', title, detail: msg });
    throw new Error(msg);
  }
  const barkUrl = cfg.bark_url.trim().replace(/\/+$/, '');
  if (!isSafeUrl(barkUrl)) {
    const msg = 'Bark 推送地址不合法';
    recordSystemLog({ category: 'push', level: 'error', action: 'bark_push', title, detail: msg });
    throw new Error(msg);
  }

  const payload: Record<string, string> = {
    title,
    body,
    group: cfg.bark_group || 'ZenLink',
  };
  if (cfg.bark_sound) {
    payload.sound = cfg.bark_sound;
  }
  if (actionUrl && /^https?:\/\//i.test(actionUrl)) {
    payload.url = actionUrl;
  }

  try {
    const res = await safeFetch(
      barkUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      },
      1
    );
    const respText = await getBoundedResponseText(res, 32 * 1024);
    if (!res.ok) {
      const msg = `Bark 推送失败 (HTTP ${res.status}): ${respText.slice(0, 120)}`;
      recordSystemLog({ category: 'push', level: 'error', action: 'bark_push', title, detail: msg });
      throw new Error(msg);
    }
    recordSystemLog({
      category: 'push',
      level: 'info',
      action: 'bark_push',
      title,
      detail: `Bark 推送成功 (分组: ${cfg.bark_group || 'ZenLink'})`,
    });
  } catch (err: any) {
    const msg = err?.message || 'Bark 网络请求异常';
    if (!msg.startsWith('Bark 推送失败')) {
      recordSystemLog({ category: 'push', level: 'error', action: 'bark_push', title, detail: msg });
    }
    throw err;
  }
}

export function formatReminderTimeCn(isoStr: string | null): string {
  if (!isoStr) return '未设置时间';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export async function dispatchReminderPush(
  item: ReminderItem,
  originFallback?: string
): Promise<{ sent: NotifyChannel[]; errors: string[] }> {
  const cfg = getRawNotifySettings();
  const sent: NotifyChannel[] = [];
  const errors: string[] = [];

  const isSub = item.type === 'subscription';
  const pushTitle = isSub ? `🔔 订阅续费提醒：${item.title}` : `✅ 待办提醒：${item.title}`;
  const lines: string[] = [];
  if (item.due_at) {
    lines.push(`${isSub ? '到期时间' : '截止时间'}：${formatReminderTimeCn(item.due_at)}`);
  }
  if (isSub && item.price !== null) {
    const cycleMap: Record<string, string> = {
      weekly: '每周',
      monthly: '每月',
      quarterly: '每季',
      yearly: '每年',
      once: '一次性',
    };
    lines.push(`费用：${item.currency} ${item.price} (${cycleMap[item.billing_cycle] || item.billing_cycle})`);
  }
  if (item.notes) {
    lines.push(`备注：${item.notes}`);
  }
  const actionKind: QuickActionKind = isSub ? 'renew' : 'done';
  const actionLabel = isSub ? '已完成续费' : '已完成待办';
  const baseUrl = (cfg.public_base_url || originFallback || '').trim().replace(/\/+$/, '');
  const dueStamp = isSub && item.due_at ? Math.floor(new Date(item.due_at).getTime() / 1000) : 0;
  const actionUrl =
    baseUrl && /^https?:\/\//i.test(baseUrl)
      ? `${baseUrl}/api/reminders/quick-action/${createReminderActionCode(item.id, actionKind, 30 * 86400, dueStamp)}`
      : undefined;

  const baseBody = lines.join('\n') || '来自 ZenLink 智能提醒';
  const tgBody = baseBody;
  const barkBody = actionUrl ? `${baseBody}\n👉 点击通知自动标记「${actionLabel}」` : baseBody;

  if (cfg.tg_enabled && item.notify_channels.includes('telegram')) {
    try {
      await sendTelegramPush(pushTitle, tgBody, cfg, item);
      sent.push('telegram');
    } catch (e: any) {
      errors.push(e?.message || 'Telegram 推送失败');
    }
  }
  if (cfg.bark_enabled && item.notify_channels.includes('bark')) {
    try {
      await sendBarkPush(pushTitle, barkBody, cfg, actionUrl);
      sent.push('bark');
    } catch (e: any) {
      errors.push(e?.message || 'Bark 推送失败');
    }
  }

  return { sent, errors };
}

export function handleTelegramCallbackData(callbackData: string): {
  ok: boolean;
  message: string;
  reminder?: ReminderItem;
} {
  const m = String(callbackData || '').trim().match(/^zr:(done|renew):([0-9a-f-]{36})$/i);
  if (!m) {
    return { ok: false, message: '无效的操作指令' };
  }
  const action = m[1].toLowerCase() as QuickActionKind;
  const id = m[2];
  const res = completeOrRenewReminderById(id, action);
  if (!res) {
    return { ok: false, message: '该提醒已删除或不存在' };
  }
  return {
    ok: true,
    message: `✅ ${res.statusLabel}`,
    reminder: res.reminder,
  };
}

type TgLoginCallbackResult = {
  handled: boolean;
  ok: boolean;
  statusText: string;
  buttonLabel: string;
};
type TgLoginCallbackHandler = (callbackData: string) => TgLoginCallbackResult;
type TgInboundMessageHandler = (msg: any) => Promise<string | null>;

let tgLoginCallbackHandler: TgLoginCallbackHandler | null = null;
let tgInboundMessageHandler: TgInboundMessageHandler | null = null;
export function registerTelegramLoginCallbackHandler(handler: TgLoginCallbackHandler): void {
  tgLoginCallbackHandler = handler;
}
export function registerTelegramInboundMessageHandler(handler: TgInboundMessageHandler): void {
  tgInboundMessageHandler = handler;
}

let tgPollTimer: NodeJS.Timeout | null = null;
let isPollingTg = false;
let lastTgPollAt = 0;

export async function pollTelegramCallbacksOnce(forceMinIntervalMs = 0): Promise<void> {
  if (isPollingTg) return;
  if (forceMinIntervalMs > 0 && Date.now() - lastTgPollAt < forceMinIntervalMs) return;
  const cfg = getRawNotifySettings();
  if (!cfg.tg_enabled || !cfg.tg_bot_token) return;
  const apiBase = (cfg.tg_api_base || 'https://api.telegram.org').replace(/\/+$/, '');
  if (!isSafeUrl(apiBase)) return;

  isPollingTg = true;
  lastTgPollAt = Date.now();
  try {
    const offsetRow = dbHelper.get(
      `SELECT value FROM reminder_notify_settings WHERE key = 'internal_tg_offset'`
    ) as { value?: string } | undefined;
    let offset = Number(offsetRow?.value || 0);
    if (!Number.isFinite(offset) || offset < 0) offset = 0;

    const params = new URLSearchParams({
      timeout: '0',
      limit: '20',
      allowed_updates: JSON.stringify(['callback_query', 'message']),
    });
    if (offset > 0) params.set('offset', String(offset));

    const res = await safeFetch(
      `${apiBase}/bot${cfg.tg_bot_token}/getUpdates?${params.toString()}`,
      { method: 'GET', signal: AbortSignal.timeout(10000) },
      0
    );
    const respText = await getBoundedResponseText(res, 256 * 1024);
    if (!res.ok) return;
    let json: any = null;
    try {
      json = JSON.parse(respText);
    } catch {
      return;
    }
    if (!json?.ok || !Array.isArray(json.result) || json.result.length === 0) return;

    let maxUpdateId = offset - 1;
    for (const upd of json.result) {
      if (typeof upd.update_id === 'number' && upd.update_id > maxUpdateId) {
        maxUpdateId = upd.update_id;
      }

      // 处理来自已绑定私密 Chat ID 的双向随手记/存书签/传剪贴板消息
      if (upd.message && tgInboundMessageHandler) {
        const msgChatId = String(upd.message.chat?.id ?? '');
        const configuredChatId = cfg.tg_chat_id.trim();
        if (configuredChatId && msgChatId === configuredChatId) {
          const replyText = await tgInboundMessageHandler(upd.message).catch(() => null);
          if (replyText) {
            await safeFetch(
              `${apiBase}/bot${cfg.tg_bot_token}/sendMessage`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  chat_id: configuredChatId,
                  text: replyText,
                  reply_to_message_id: upd.message.message_id,
                  disable_web_page_preview: true,
                }),
                signal: AbortSignal.timeout(8000),
              },
              0
            ).catch(() => {});
          }
        }
        continue;
      }

      const cq = upd.callback_query;
      if (!cq || typeof cq.data !== 'string') continue;

      const isReminderCb = cq.data.startsWith('zr:');
      const isLoginCb = cq.data.startsWith('zl:');
      if (!isReminderCb && !isLoginCb) continue;

      const msgChatId = String(cq.message?.chat?.id ?? '');
      const fromId = String(cq.from?.id ?? '');
      const configuredChatId = cfg.tg_chat_id.trim();

      // 登录审批严格绑定配置的 Chat ID（不允许空配置或其它会话伪造回调）
      const authorized = isLoginCb
        ? Boolean(configuredChatId && msgChatId === configuredChatId)
        : !configuredChatId || msgChatId === configuredChatId || fromId === configuredChatId;

      if (!authorized) {
        await safeFetch(
          `${apiBase}/bot${cfg.tg_bot_token}/answerCallbackQuery`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              callback_query_id: cq.id,
              text: isLoginCb ? '无权审批该登录请求' : '无权操作该提醒',
              show_alert: true,
            }),
            signal: AbortSignal.timeout(8000),
          },
          0
        ).catch(() => {});
        continue;
      }

      if (isLoginCb) {
        if (!tgLoginCallbackHandler) continue;
        const loginResult = tgLoginCallbackHandler(cq.data);
        await safeFetch(
          `${apiBase}/bot${cfg.tg_bot_token}/answerCallbackQuery`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ callback_query_id: cq.id, text: loginResult.statusText }),
            signal: AbortSignal.timeout(8000),
          },
          0
        ).catch(() => {});

        if (loginResult.handled && cq.message?.chat?.id && cq.message?.message_id) {
          await safeFetch(
            `${apiBase}/bot${cfg.tg_bot_token}/editMessageReplyMarkup`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: cq.message.chat.id,
                message_id: cq.message.message_id,
                reply_markup: { inline_keyboard: [[{ text: loginResult.buttonLabel, callback_data: 'noop' }]] },
              }),
              signal: AbortSignal.timeout(8000),
            },
            0
          ).catch(() => {});
        }
        continue;
      }

      const result = handleTelegramCallbackData(cq.data);

      await safeFetch(
        `${apiBase}/bot${cfg.tg_bot_token}/answerCallbackQuery`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callback_query_id: cq.id, text: result.message }),
          signal: AbortSignal.timeout(8000),
        },
        0
      ).catch(() => {});

      if (result.ok && cq.message?.chat?.id && cq.message?.message_id) {
        await safeFetch(
          `${apiBase}/bot${cfg.tg_bot_token}/editMessageReplyMarkup`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: cq.message.chat.id,
              message_id: cq.message.message_id,
              reply_markup: { inline_keyboard: [[{ text: result.message, callback_data: 'noop' }]] },
            }),
            signal: AbortSignal.timeout(8000),
          },
          0
        ).catch(() => {});
      }
    }

    if (maxUpdateId >= offset) {
      dbHelper.run(
        `INSERT OR REPLACE INTO reminder_notify_settings (key, value, updated_at) VALUES ('internal_tg_offset', ?, datetime('now'))`,
        [String(maxUpdateId + 1)]
      );
      saveDatabase();
    }
  } catch {
  } finally {
    isPollingTg = false;
  }
}

// ==================== 后台定时巡检调度器 ====================

let schedulerTimer: NodeJS.Timeout | null = null;
let isScanning = false;

export async function runReminderScanOnce(): Promise<number> {
  if (isScanning) return 0;
  isScanning = true;
  let notifiedCount = 0;
  try {
    const now = new Date();
    const nowIso = now.toISOString();
    const rows = dbHelper.all(
      `SELECT * FROM reminders
       WHERE status = 'pending'
         AND (last_notified_at IS NULL OR (type = 'subscription' AND auto_renew = 1))
         AND (
           (remind_at IS NOT NULL AND remind_at <= ?)
           OR (remind_at IS NULL AND due_at IS NOT NULL AND due_at <= ?)
         )`,
      [nowIso, nowIso]
    );

    const cfg = getRawNotifySettings();
    const hasAnyPush = cfg.tg_enabled || cfg.bark_enabled;
    let mutated = false;

    for (const row of rows) {
      const item = serializeReminderRow(row);

      // 1. 若尚未推送过当前周期，且启用了通知渠道，执行推送
      if (!item.last_notified_at && hasAnyPush && item.notify_channels.length > 0) {
        const result = await dispatchReminderPush(item);
        if (result.sent.length > 0) {
          // 乐观条件更新：若推送期间用户已修改到期时间/完成/删除，不覆盖新状态
          const upd = dbHelper.run(
            `UPDATE reminders
             SET last_notified_at = ?, updated_at = datetime('now')
             WHERE id = ?
               AND status = 'pending'
               AND COALESCE(due_at, '') = ?
               AND COALESCE(remind_at, '') = ?`,
            [nowIso, item.id, item.due_at || '', item.remind_at || '']
          );
          if (upd.changes > 0) {
            notifiedCount++;
            mutated = true;
          }
        }
      }

      // 2. 订阅续费：重新读取当前 DB 行，避免推送 await 期间用户手动续费后发生双重顺延
      if (item.type === 'subscription' && item.auto_renew && item.billing_cycle !== 'once') {
        const freshRow = dbHelper.get('SELECT * FROM reminders WHERE id = ?', [item.id]);
        if (freshRow) {
          const fresh = serializeReminderRow(freshRow);
          if (
            fresh.status === 'pending' &&
            fresh.type === 'subscription' &&
            fresh.auto_renew &&
            fresh.billing_cycle !== 'once' &&
            fresh.due_at &&
            new Date(fresh.due_at).getTime() <= now.getTime()
          ) {
            let nextDue = fresh.due_at;
            let guard = 0;
            while (new Date(nextDue).getTime() <= now.getTime() && guard < 24) {
              nextDue = advanceDateByCycle(nextDue, fresh.billing_cycle);
              guard++;
            }
            const nextRemind = computeRemindAt(nextDue, null, fresh.advance_days);
            const renewUpd = dbHelper.run(
              `UPDATE reminders
               SET due_at = ?, remind_at = ?, last_notified_at = NULL, updated_at = datetime('now')
               WHERE id = ? AND status = 'pending' AND COALESCE(due_at, '') = ?`,
              [nextDue, nextRemind, fresh.id, fresh.due_at]
            );
            if (renewUpd.changes > 0) {
              mutated = true;
            }
          }
        }
      }
    }

    if (mutated) {
      saveDatabase();
    }
    } catch (err: any) {
    console.error('[ReminderScheduler] 巡检异常:', err);
    recordSystemLog({
      category: 'runtime',
      level: 'error',
      action: 'reminder_scan',
      title: '待办定时巡检异常',
      detail: err?.message || String(err),
    });
  } finally {
    isScanning = false;
  }
  return notifiedCount;
}

export interface ReminderDigestSummary {
  mode: 'daily' | 'weekly';
  title: string;
  body: string;
  hasItems: boolean;
  stats: {
    overdueCount: number;
    dueTodosCount: number;
    upcomingSubsCount: number;
  };
}

function getLocalDateParts(now = new Date()): { dateStr: string; hhmm: string; dayOfWeek: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  }).formatToParts(now);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hh = pick('hour') === '24' ? '00' : pick('hour');
  return {
    dateStr: `${pick('year')}-${pick('month')}-${pick('day')}`,
    hhmm: `${hh}:${pick('minute')}`,
    dayOfWeek: wdMap[pick('weekday')] ?? now.getDay(),
  };
}

export function buildReminderDigestSummary(mode: 'daily' | 'weekly'): ReminderDigestSummary {
  const rows = dbHelper.all(
    `SELECT * FROM reminders WHERE status = 'pending' ORDER BY due_at IS NULL ASC, due_at ASC`
  );
  const items = rows.map(serializeReminderRow);
  const nowMs = Date.now();
  const { dateStr } = getLocalDateParts(new Date(nowMs));
  const todoHorizonDays = mode === 'daily' ? 1 : 7;
  const subHorizonDays = mode === 'daily' ? 7 : 30;
  const todoHorizonMs = nowMs + todoHorizonDays * 86400_000;
  const subHorizonMs = nowMs + subHorizonDays * 86400_000;

  const overdueTodos: ReminderItem[] = [];
  const upcomingTodos: ReminderItem[] = [];
  const upcomingSubs: ReminderItem[] = [];

  for (const item of items) {
    const dueMs = item.due_at ? new Date(item.due_at).getTime() : NaN;
    if (item.type === 'todo') {
      if (Number.isFinite(dueMs)) {
        if (dueMs < nowMs) overdueTodos.push(item);
        else if (dueMs <= todoHorizonMs) upcomingTodos.push(item);
      }
    } else if (item.type === 'subscription') {
      if (Number.isFinite(dueMs) && dueMs <= subHorizonMs) {
        upcomingSubs.push(item);
      }
    }
  }

  const lines: string[] = [];
  if (overdueTodos.length > 0) {
    lines.push(`⚠️ 已逾期未完成（${overdueTodos.length}）`);
    for (const t of overdueTodos.slice(0, 6)) {
      lines.push(`• ${t.title}（${formatReminderTimeCn(t.due_at)}）`);
    }
  }
  if (upcomingTodos.length > 0) {
    lines.push(mode === 'daily' ? `📌 今日待办（${upcomingTodos.length}）` : `📌 近 7 天待办（${upcomingTodos.length}）`);
    for (const t of upcomingTodos.slice(0, 8)) {
      lines.push(`• ${t.title}（${formatReminderTimeCn(t.due_at)}）`);
    }
  }
  if (upcomingSubs.length > 0) {
    const currencyTotals = new Map<string, number>();
    for (const s of upcomingSubs) {
      if (typeof s.price === 'number' && Number.isFinite(s.price) && s.price > 0) {
        const cur = String(s.currency || 'CNY').toUpperCase();
        currencyTotals.set(cur, (currencyTotals.get(cur) || 0) + s.price);
      }
    }
    const costStr = Array.from(currencyTotals.entries())
      .map(([c, sum]) => `${c} ${Math.round(sum * 100) / 100}`)
      .join(' + ');
    lines.push(
      `💳 近 ${subHorizonDays} 天待续费订阅（${upcomingSubs.length}${costStr ? `，合计约 ${costStr}` : ''}）`
    );
    for (const s of upcomingSubs.slice(0, 8)) {
      const priceTag = typeof s.price === 'number' ? ` · ${s.currency} ${s.price}` : '';
      lines.push(`• ${s.title}${priceTag}（${formatReminderTimeCn(s.due_at)}）`);
    }
  }

  const hasItems = overdueTodos.length + upcomingTodos.length + upcomingSubs.length > 0;
  if (!hasItems) {
    lines.push(
      mode === 'daily'
        ? '今日暂无到期或逾期待办，近 7 天暂无待续费订阅，祝今天一切顺利！'
        : '本周暂无待办与近 30 天待续费订阅，账单与日程均已清空。'
    );
  }

  const title =
    mode === 'daily'
      ? `ZenLink 每日晨报（${dateStr}）`
      : `ZenLink 每周待办与订阅简报（${dateStr}）`;

  return {
    mode,
    title,
    body: lines.join('\n'),
    hasItems,
    stats: {
      overdueCount: overdueTodos.length,
      dueTodosCount: upcomingTodos.length,
      upcomingSubsCount: upcomingSubs.length,
    },
  };
}

export async function dispatchReminderDigest(
  mode: 'daily' | 'weekly',
  options: { previewOnly?: boolean } = {}
): Promise<{
  summary: ReminderDigestSummary;
  sent: NotifyChannel[];
  warnings: string[];
}> {
  const summary = buildReminderDigestSummary(mode);
  if (options.previewOnly) {
    return { summary, sent: [], warnings: [] };
  }

  const cfg = getRawNotifySettings();
  const sent: NotifyChannel[] = [];
  const warnings: string[] = [];

  if (cfg.tg_enabled) {
    try {
      await sendTelegramPush(summary.title, summary.body);
      sent.push('telegram');
    } catch (err: any) {
      warnings.push(`Telegram: ${err?.message || '推送失败'}`);
    }
  }
  if (cfg.bark_enabled) {
    try {
      await sendBarkPush(summary.title, summary.body);
      sent.push('bark');
    } catch (err: any) {
      warnings.push(`Bark: ${err?.message || '推送失败'}`);
    }
  }
  if (!cfg.tg_enabled && !cfg.bark_enabled) {
    warnings.push('尚未启用任何推送渠道（请先开启 Telegram 或 Bark）');
  }

  recordSystemLog({
    category: 'push',
    level: sent.length > 0 ? 'info' : 'warn',
    action: mode === 'daily' ? 'daily_digest' : 'weekly_digest',
    title: summary.title,
    detail: sent.length > 0 ? `已推送至: ${sent.join(', ')}` : warnings.join('；'),
  });

  return { summary, sent, warnings };
}

let isCheckingDigests = false;

async function checkAndDispatchScheduledDigests(): Promise<void> {
  if (isCheckingDigests) return;
  isCheckingDigests = true;
  try {
    const cfg = getRawNotifySettings();
    if (!cfg.tg_enabled && !cfg.bark_enabled) return;
    if (!cfg.daily_digest_enabled && !cfg.weekly_digest_enabled) return;

    const { dateStr, hhmm, dayOfWeek } = getLocalDateParts(new Date());

    const getInternalVal = (k: string): string => {
      const r = dbHelper.get('SELECT value FROM reminder_notify_settings WHERE key = ?', [k]) as
        | { value?: string }
        | undefined;
      return String(r?.value || '');
    };
    const setInternalVal = (k: string, v: string) => {
      dbHelper.run(
        `INSERT OR REPLACE INTO reminder_notify_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))`,
        [k, v]
      );
      saveDatabase();
    };

    if (cfg.daily_digest_enabled && hhmm >= cfg.daily_digest_time) {
      const lastDate = getInternalVal('internal_daily_digest_last_date');
      if (lastDate !== dateStr) {
        setInternalVal('internal_daily_digest_last_date', dateStr);
        await dispatchReminderDigest('daily').catch(() => {});
      }
    }

    if (cfg.weekly_digest_enabled && dayOfWeek === cfg.weekly_digest_day && hhmm >= cfg.weekly_digest_time) {
      const lastWeekDate = getInternalVal('internal_weekly_digest_last_date');
      if (lastWeekDate !== dateStr) {
        setInternalVal('internal_weekly_digest_last_date', dateStr);
        await dispatchReminderDigest('weekly').catch(() => {});
      }
    }
  } finally {
    isCheckingDigests = false;
  }
}

let schedulerInitTimer: ReturnType<typeof setTimeout> | null = null;

export function startReminderScheduler(): void {
  if (schedulerTimer || process.env.NODE_ENV === 'test') return;
  // 服务启动 10 秒后首次巡检，之后每 60 秒检查一次到期提醒与每日/每周简报
  schedulerInitTimer = setTimeout(() => {
    schedulerInitTimer = null;
    runReminderScanOnce().catch(() => {});
    checkAndDispatchScheduledDigests().catch(() => {});
  }, 10_000);
  if (schedulerInitTimer.unref) schedulerInitTimer.unref();
  schedulerTimer = setInterval(() => {
    runReminderScanOnce().catch(() => {});
    checkAndDispatchScheduledDigests().catch(() => {});
  }, 60_000);
  if (schedulerTimer.unref) schedulerTimer.unref();

  // 每 6 秒轻量检查 Telegram 通知底部「已完成待办 / 已完成续费」按钮回调
  if (!tgPollTimer) {
    tgPollTimer = setInterval(() => {
      pollTelegramCallbacksOnce().catch(() => {});
    }, 6_000);
    if (tgPollTimer.unref) tgPollTimer.unref();
  }
}

export function stopReminderScheduler(): void {
  if (schedulerInitTimer) {
    clearTimeout(schedulerInitTimer);
    schedulerInitTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
  if (tgPollTimer) {
    clearInterval(tgPollTimer);
    tgPollTimer = null;
  }
}

// ==================== AI 对话快速新建待办/提醒意图识别 ====================

const REMINDER_INTENT_PREFIX_RE =
  /^(?:\/(?:todo|remind|reminder|sub)\s+|(?:请|帮我|给我|麻烦)?(?:设置|添加|新建|创建|记一下|记个|定个|定一个|加个|加一个)(?:[^？?\n]{0,80}?(?:待办|提醒|日程|任务|订阅|续费提醒|续费))|(?:请|帮我)?提醒我|(?:待办|提醒|续费提醒|订阅提醒)[:：\s])/i;

const REMINDER_LEAD_STRIP_RE =
  /^(?:\/(?:todo|remind|reminder|sub)\s+|(?:请|帮我|给我|麻烦)?(?:设置|添加|新建|创建|记一下|记个|定个|定一个|加个|加一个)(?:一个|条)?(?:待办|提醒|日程|任务|订阅|续费提醒)?|(?:请|帮我)?提醒我|(?:待办|提醒|续费提醒|订阅提醒)[:：\s])/i;

const QUESTION_EXCLUDE_RE = /(?:怎么|如何|什么是|为什么|怎样|吗[？?]?$|[？?]$)/;

export function hasExplicitReminderIntent(rawMsg: string): boolean {
  const msg = rawMsg.trim();
  if (!msg || msg.length > 300) return false;
  if (/^\/(?:todo|remind|reminder|sub)\s+/i.test(msg)) return true;
  if (QUESTION_EXCLUDE_RE.test(msg) && !/^(?:请|帮我)?(?:提醒我|设置|添加|新建)/.test(msg)) {
    return false;
  }
  return REMINDER_INTENT_PREFIX_RE.test(msg);
}

/**
 * 本地确定性自然语言解析兜底（支持常见中文/英文相对时间、具体日期、订阅周期与价格）
 */
export function parseReminderFromNaturalText(rawMsg: string, now = new Date()): CreateReminderInput | null {
  const msg = rawMsg.trim();
  if (!hasExplicitReminderIntent(msg)) return null;

  const isSub =
    /^\/sub\s+/i.test(msg) ||
    /(?:订阅|续费|会员|VPS|域名|云服务|每月|每年|每季|包月|包年)/.test(msg);

  // 1. 解析相对时间 / 具体日期时间
  let dueDate: Date | null = null;
  const base = new Date(now.getTime());

  // N 分钟/小时/天后
  const relMin = msg.match(/(\d+)\s*(?:分钟|分)\s*后/);
  const relHour = msg.match(/(\d+)\s*(?:小时|钟头)\s*后/);
  const relDay = msg.match(/(\d+)\s*天\s*后/);
  if (relMin) {
    dueDate = new Date(base.getTime() + Number(relMin[1]) * 60_000);
  } else if (relHour) {
    dueDate = new Date(base.getTime() + Number(relHour[1]) * 3600_000);
  } else if (relDay) {
    dueDate = new Date(base.getTime() + Number(relDay[1]) * 86400_000);
    dueDate.setHours(9, 0, 0, 0);
  }

  // YYYY-MM-DD / YYYY年M月D日 / M月D日 / 每月D号
  if (!dueDate) {
    const fullDateMatch = msg.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/);
    const mdMatch = msg.match(/(?<!\d)(\d{1,2})月(\d{1,2})[日号]/);
    const monthlyDayMatch = msg.match(/每月\s*(\d{1,2})\s*[日号]/);
    if (fullDateMatch) {
      dueDate = new Date(Number(fullDateMatch[1]), Number(fullDateMatch[2]) - 1, Number(fullDateMatch[3]), 9, 0, 0, 0);
    } else if (mdMatch) {
      dueDate = new Date(base.getFullYear(), Number(mdMatch[1]) - 1, Number(mdMatch[2]), 9, 0, 0, 0);
      if (dueDate.getTime() < base.getTime() - 3600_000) {
        dueDate.setFullYear(dueDate.getFullYear() + 1);
      }
    } else if (monthlyDayMatch) {
      const day = Math.min(28, Math.max(1, Number(monthlyDayMatch[1])));
      dueDate = new Date(base.getFullYear(), base.getMonth(), day, 9, 0, 0, 0);
      if (dueDate.getTime() <= base.getTime()) {
        dueDate.setMonth(dueDate.getMonth() + 1);
      }
    } else if (/后天/.test(msg)) {
      dueDate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 2, 9, 0, 0, 0);
    } else if (/明天/.test(msg)) {
      dueDate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 9, 0, 0, 0);
    } else if (/今天|今晚|今早/.test(msg)) {
      dueDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), /今晚/.test(msg) ? 20 : 18, 0, 0, 0);
    }
  }

  // 解析时刻 (下午3点半 / 15:30 / 晚上8点 / 上午10点)
  const timeMatch = msg.match(/(上午|早上|中午|下午|晚上|今晚)?\s*(\d{1,2})\s*(?::|：|点)\s*(\d{1,2}|半)?/);
  if (timeMatch) {
    const period = timeMatch[1] || '';
    let hour = Number(timeMatch[2]);
    const minRaw = timeMatch[3];
    const minute = minRaw === '半' ? 30 : minRaw ? Number(minRaw) : 0;
    if ((period === '下午' || period === '晚上' || period === '今晚') && hour < 12) {
      hour += 12;
    } else if (period === '中午' && hour < 11) {
      hour += 12;
    }
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      if (!dueDate) {
        dueDate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0);
        if (dueDate.getTime() <= base.getTime()) {
          dueDate.setDate(dueDate.getDate() + 1);
        }
      } else {
        dueDate.setHours(hour, minute, 0, 0);
      }
    }
  }

  // 2. 订阅周期与价格解析
  let billingCycle: BillingCycle = 'monthly';
  if (/每年|年付|包年/.test(msg)) billingCycle = 'yearly';
  else if (/每季|季付/.test(msg)) billingCycle = 'quarterly';
  else if (/每周|周付/.test(msg)) billingCycle = 'weekly';

  let price: number | null = null;
  let currency = 'CNY';
  const priceMatch = msg.match(/(?:([$€£¥￥])\s*(\d+(?:\.\d{1,2})?))|(?:(\d+(?:\.\d{1,2})?)\s*(元|块|人民币|美元|刀|USD|CNY|EUR|HKD))/i);
  if (priceMatch) {
    if (priceMatch[1] && priceMatch[2]) {
      price = Number(priceMatch[2]);
      if (priceMatch[1] === '$') currency = 'USD';
      else if (priceMatch[1] === '€') currency = 'EUR';
    } else if (priceMatch[3]) {
      price = Number(priceMatch[3]);
      const unit = (priceMatch[4] || '').toUpperCase();
      if (unit === '美元' || unit === '刀' || unit === 'USD') currency = 'USD';
      else if (unit === 'EUR') currency = 'EUR';
      else if (unit === 'HKD') currency = 'HKD';
    }
  }

  const advMatch = msg.match(/提前\s*(\d+)\s*天/);
  const advanceDays = advMatch ? Number(advMatch[1]) : isSub ? 3 : 0;

  // 3. 提炼干净标题
  let cleanTitle = msg
    .replace(REMINDER_LEAD_STRIP_RE, '')
    .replace(/^[：:，,\s]+/, '')
    .replace(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?/g, '')
    .replace(/(?<!\d)(\d{1,2})月(\d{1,2})[日号]/g, '')
    .replace(/每月\s*\d{1,2}\s*[日号]/g, '')
    .replace(/(?:今天|明天|后天|今晚|今早)/g, '')
    .replace(/\d+\s*(?:分钟|分|小时|钟头|天)\s*后/g, '')
    .replace(/(?:上午|早上|中午|下午|晚上)?\s*\d{1,2}\s*(?::|：|点)\s*(?:\d{1,2}|半)?/g, '')
    .replace(/提前\s*\d+\s*天(?:提醒)?/g, '')
    .replace(/(?:[$€£¥￥]\s*\d+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?\s*(?:元|块|人民币|美元|刀|USD|CNY|EUR|HKD))/gi, '')
    .replace(/(?:的)?(?:续费提醒|订阅提醒|待办提醒|提醒|待办)\s*$/g, '')
    .replace(/^[：:，,、\s]+|[：:，,、。\s]+$/g, '')
    .trim();

  if (!cleanTitle) {
    cleanTitle = msg.replace(REMINDER_LEAD_STRIP_RE, '').trim() || msg;
  }

  return {
    type: isSub ? 'subscription' : 'todo',
    title: cleanTitle.slice(0, 100),
    due_at: dueDate ? dueDate.toISOString() : null,
    advance_days: advanceDays,
    billing_cycle: billingCycle,
    price,
    currency,
    priority: /紧急|重要|务必|千万/.test(msg) ? 'high' : 'medium',
    source: 'ai',
  };
}

export function buildAiReminderSystemPrompt(): string {
  const now = new Date();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const pad = (n: number) => String(n).padStart(2, '0');
  const localNowStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())} (${weekdays[now.getDay()]})`;

  return `\n\n[ZenLink 待办与订阅提醒能力]
当前系统时间：${localNowStr}。
当且仅当用户明确要求创建、添加或设置待办事项、日程提醒或订阅续费提醒时（例如「提醒我明天下午3点开会」「加个待办：提交周报」「设置 Netflix 每月15号 68元续费提醒」），请正常简短回复确认，并在回复末尾附带一行标准标记（用户不会看到该标记，系统会自动入库并触发 TG/Bark 通知）：
<!--ZENLINK_REMINDER:{"type":"todo","title":"简洁事项标题","due_at":"2026-12-01T15:00:00","advance_days":0,"billing_cycle":"monthly","price":null,"currency":"CNY","priority":"medium","notes":""}-->
规则：
- 若为订阅续费，type 设为 "subscription"，advance_days 默认 3，按需填 billing_cycle (weekly/monthly/quarterly/yearly/once)、price、currency；
- due_at 使用当前本地时区的 ISO 格式（如 YYYY-MM-DDTHH:mm:ss），未指定时间时填 null；
- 若用户只是普通聊天或咨询问题，切勿输出该标记。`;
}

export function extractAndStripAiReminderTag(fullText: string): {
  cleanText: string;
  parsedInput: CreateReminderInput | null;
} {
  const tagRe = /<!--\s*ZENLINK_REMINDER\s*:\s*(\{[\s\S]*?\})\s*-->/i;
  const match = fullText.match(tagRe);
  if (!match) {
    return { cleanText: fullText, parsedInput: null };
  }
  const cleanText = fullText.replace(tagRe, '').trimEnd();
  try {
    const obj = JSON.parse(match[1]);
    if (obj && typeof obj.title === 'string' && obj.title.trim()) {
      return {
        cleanText,
        parsedInput: {
          type: obj.type === 'subscription' ? 'subscription' : 'todo',
          title: obj.title.trim(),
          notes: typeof obj.notes === 'string' ? obj.notes : '',
          priority: obj.priority === 'high' || obj.priority === 'low' ? obj.priority : 'medium',
          due_at: typeof obj.due_at === 'string' ? obj.due_at : null,
          remind_at: typeof obj.remind_at === 'string' ? obj.remind_at : null,
          advance_days: Number.isFinite(Number(obj.advance_days)) ? Number(obj.advance_days) : undefined,
          billing_cycle: obj.billing_cycle,
          price: obj.price !== null && obj.price !== undefined && Number.isFinite(Number(obj.price)) ? Number(obj.price) : null,
          currency: typeof obj.currency === 'string' ? obj.currency : 'CNY',
          auto_renew: obj.auto_renew !== false,
          source: 'ai',
        },
      };
    }
  } catch {}
  return { cleanText, parsedInput: null };
}

// ==================== iCalendar (.ics) 日历订阅导出 ====================

export function getOrCreateIcsToken(): string {
  const row = dbHelper.get(
    `SELECT value FROM reminder_notify_settings WHERE key = 'internal_ics_token'`
  ) as { value?: string } | undefined;
  const existing = (row?.value || '').trim();
  if (/^[0-9a-f]{48,64}$/i.test(existing)) {
    return existing;
  }
  const fresh = crypto.randomBytes(28).toString('hex');
  dbHelper.run(
    `INSERT OR REPLACE INTO reminder_notify_settings (key, value, updated_at) VALUES ('internal_ics_token', ?, datetime('now'))`,
    [fresh]
  );
  saveDatabase();
  return fresh;
}

export function resetIcsToken(): string {
  const fresh = crypto.randomBytes(28).toString('hex');
  dbHelper.run(
    `INSERT OR REPLACE INTO reminder_notify_settings (key, value, updated_at) VALUES ('internal_ics_token', ?, datetime('now'))`,
    [fresh]
  );
  saveDatabase();
  return fresh;
}

export function verifyIcsToken(rawToken: string): boolean {
  const clean = String(rawToken || '')
    .trim()
    .replace(/\.ics$/i, '');
  if (!/^[0-9a-f]{48,64}$/i.test(clean)) return false;
  const row = dbHelper.get(
    `SELECT value FROM reminder_notify_settings WHERE key = 'internal_ics_token'`
  ) as { value?: string } | undefined;
  const expected = (row?.value || '').trim();
  if (!expected || clean.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(clean, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

function escapeIcsText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatIcsUtc(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

export function generateRemindersIcs(): string {
  const rows = dbHelper.all(
    `SELECT * FROM reminders WHERE status = 'pending' AND due_at IS NOT NULL ORDER BY due_at ASC`
  );
  const items = rows.map(serializeReminderRow);
  const nowStamp = formatIcsUtc(new Date());

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ZenLink//Reminders & Subscriptions//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:ZenLink 待办与订阅',
    'X-WR-TIMEZONE:Asia/Shanghai',
  ];

  for (const item of items) {
    if (!item.due_at) continue;
    const start = new Date(item.due_at);
    if (Number.isNaN(start.getTime())) continue;
    const end = new Date(start.getTime() + 30 * 60 * 1000);

    const prefix = item.type === 'subscription' ? '[订阅续费] ' : '[待办] ';
    const priceInfo =
      item.type === 'subscription' && item.price !== null ? ` (${item.currency} ${item.price})` : '';
    const summary = escapeIcsText(`${prefix}${item.title}${priceInfo}`);
    const descParts: string[] = [];
    if (item.notes) descParts.push(item.notes);
    if (item.type === 'subscription') {
      const cycleMap: Record<string, string> = {
        weekly: '每周',
        monthly: '每月',
        quarterly: '每季',
        yearly: '每年',
        once: '一次性',
      };
      descParts.push(`周期：${cycleMap[item.billing_cycle] || item.billing_cycle}`);
      if (item.price !== null) descParts.push(`费用：${item.currency} ${item.price}`);
    }
    const description = escapeIcsText(descParts.join('\n') || 'ZenLink 提醒事项');

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${item.id}@zenlink`);
    lines.push(`DTSTAMP:${nowStamp}`);
    lines.push(`DTSTART:${formatIcsUtc(start)}`);
    lines.push(`DTEND:${formatIcsUtc(end)}`);
    lines.push(`SUMMARY:${summary}`);
    lines.push(`DESCRIPTION:${description}`);

    if (item.type === 'subscription' && item.auto_renew) {
      if (item.billing_cycle === 'weekly') lines.push('RRULE:FREQ=WEEKLY');
      else if (item.billing_cycle === 'monthly') lines.push('RRULE:FREQ=MONTHLY');
      else if (item.billing_cycle === 'quarterly') lines.push('RRULE:FREQ=MONTHLY;INTERVAL=3');
      else if (item.billing_cycle === 'yearly') lines.push('RRULE:FREQ=YEARLY');
    }

    lines.push('BEGIN:VALARM');
    lines.push('ACTION:DISPLAY');
    lines.push(`DESCRIPTION:${summary}`);
    lines.push(item.advance_days > 0 ? `TRIGGER:-P${item.advance_days}D` : 'TRIGGER:-PT30M');
    lines.push('END:VALARM');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
