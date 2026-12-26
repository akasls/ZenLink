import crypto from 'crypto';
import dbHelper, { saveDatabase } from '../db/index.js';
import { getRawNotifySettings, sendTelegramPush, sendBarkPush, formatTelegramErrorMessage } from './reminder-service.js';
import { recordSystemLog } from './system-log-service.js';
import { isSafeUrl, safeFetch, getBoundedResponseText } from './meta-scraper.js';
import { recordAuditLog } from './audit-service.js';
import { bumpCacheVersion } from '../utils/cache.js';

export type PreferredLoginMethod = 'password' | 'passkey' | 'telegram';

export const DEFAULT_TEMP_SESSION_MINUTES = 120;
export const MIN_TEMP_SESSION_MINUTES = 5;
export const MAX_TEMP_SESSION_MINUTES = 10080; // 7 天
export const TG_LOGIN_TTL_MS = 120_000; // 120 秒

const MAX_PENDING_TG_REQUESTS = 500;
const USER_REJECT_COOLDOWN_MS = 60_000;
const IP_RATE_LIMIT_MAX = 5;
const IP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export interface AuthSecuritySettings {
  tg_login_enabled: boolean;
  tg_bot_commands_enabled: boolean;
  login_alert_enabled: boolean;
  temp_session_minutes: number;
  preferred_login_method: PreferredLoginMethod;
  tg_bot_configured: boolean;
  notify_any_configured: boolean;
}

export interface TgLoginRequestRecord {
  requestId: string;
  pollSecret: string;
  userId: number | null; // null 表示防枚举占位票据（不会推送、永不通过）
  username: string;
  correctCode: string;
  options: string[];
  temporary: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  ip: string;
  deviceName: string;
  userAgent: string;
  createdAt: number;
  expiresAt: number;
  consumed: boolean;
}

const tgLoginRequests = new Map<string, TgLoginRequestRecord>();
const userRejectCooldown = new Map<number, number>();
const ipRequestHistory = new Map<string, number[]>();

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, rec] of tgLoginRequests.entries()) {
    if (rec.expiresAt + 30_000 < now) {
      tgLoginRequests.delete(id);
    }
  }
  for (const [uid, until] of userRejectCooldown.entries()) {
    if (until < now) userRejectCooldown.delete(uid);
  }
  for (const [ip, list] of ipRequestHistory.entries()) {
    const fresh = list.filter((ts) => now - ts < IP_RATE_LIMIT_WINDOW_MS);
    if (fresh.length === 0) ipRequestHistory.delete(ip);
    else ipRequestHistory.set(ip, fresh);
  }
}, 60_000);
if (cleanupTimer.unref) cleanupTimer.unref();

export function parseDeviceName(uaRaw: string | undefined): string {
  const ua = String(uaRaw || '').trim();
  if (!ua) return '未知设备';

  let browser = '浏览器';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/curl\//i.test(ua)) browser = 'cURL';

  let os = '';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return os ? `${browser} · ${os}` : browser;
}

export function clampTempSessionMinutes(raw: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return DEFAULT_TEMP_SESSION_MINUTES;
  return Math.min(MAX_TEMP_SESSION_MINUTES, Math.max(MIN_TEMP_SESSION_MINUTES, n));
}

export function isTelegramBotConfigured(): boolean {
  const cfg = getRawNotifySettings();
  return Boolean(cfg.tg_enabled && cfg.tg_bot_token.trim() && cfg.tg_chat_id.trim());
}

export function isAnyNotifyChannelConfigured(): boolean {
  const cfg = getRawNotifySettings();
  const tgOk = Boolean(cfg.tg_enabled && cfg.tg_bot_token.trim() && cfg.tg_chat_id.trim());
  const barkOk = Boolean(cfg.bark_enabled && cfg.bark_url.trim());
  return tgOk || barkOk;
}

function normalizePreferredLoginMethod(raw: unknown): PreferredLoginMethod {
  return raw === 'passkey' || raw === 'telegram' ? raw : 'password';
}

export function getAuthSecuritySettings(): AuthSecuritySettings {
  const rows = dbHelper.all(
    `SELECT key, value FROM system_settings WHERE key IN ('tg_login_enabled', 'tg_bot_commands_enabled', 'login_alert_enabled', 'temp_session_minutes', 'preferred_login_method')`
  ) as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;

  const tgEnabled = map.tg_login_enabled === 'true';
  let preferred = normalizePreferredLoginMethod(map.preferred_login_method);
  if (preferred === 'telegram' && !tgEnabled) {
    preferred = 'password';
  }

  const notifyCfg = getRawNotifySettings();
  const tgConfigured = Boolean(notifyCfg.tg_enabled && notifyCfg.tg_bot_token.trim() && notifyCfg.tg_chat_id.trim());
  const barkConfigured = Boolean(notifyCfg.bark_enabled && notifyCfg.bark_url.trim());

  return {
    tg_login_enabled: tgEnabled,
    tg_bot_commands_enabled: map.tg_bot_commands_enabled === 'true',
    login_alert_enabled: map.login_alert_enabled === 'true',
    temp_session_minutes: clampTempSessionMinutes(map.temp_session_minutes ?? DEFAULT_TEMP_SESSION_MINUTES),
    preferred_login_method: preferred,
    tg_bot_configured: tgConfigured,
    notify_any_configured: tgConfigured || barkConfigured,
  };
}

export function saveAuthSecuritySettings(input: {
  tg_login_enabled?: boolean;
  tg_bot_commands_enabled?: boolean;
  login_alert_enabled?: boolean;
  temp_session_minutes?: number;
  preferred_login_method?: PreferredLoginMethod;
}): AuthSecuritySettings {
  const current = getAuthSecuritySettings();
  const nextTgEnabled = input.tg_login_enabled !== undefined ? Boolean(input.tg_login_enabled) : current.tg_login_enabled;
  const nextTgBotCmds =
    input.tg_bot_commands_enabled !== undefined ? Boolean(input.tg_bot_commands_enabled) : current.tg_bot_commands_enabled;
  const nextLoginAlert =
    input.login_alert_enabled !== undefined ? Boolean(input.login_alert_enabled) : current.login_alert_enabled;
  const nextTempMinutes =
    input.temp_session_minutes !== undefined
      ? clampTempSessionMinutes(input.temp_session_minutes)
      : current.temp_session_minutes;
  let nextPreferred: PreferredLoginMethod =
    input.preferred_login_method !== undefined
      ? normalizePreferredLoginMethod(input.preferred_login_method)
      : current.preferred_login_method;

  if ((nextTgEnabled || nextTgBotCmds) && !isTelegramBotConfigured()) {
    throw new Error('请先在「通知提醒」中启用并配置 Telegram Bot Token 与 Chat ID');
  }
  if (nextLoginAlert && !isAnyNotifyChannelConfigured()) {
    throw new Error('请先在「通知提醒」中启用并配置 Telegram 或 Bark 推送渠道');
  }
  if (input.preferred_login_method === 'telegram' && !nextTgEnabled) {
    throw new Error('请先开启「Telegram 数字匹配审批登录」再将其设为优先登录方式');
  }
  if (!nextTgEnabled && nextPreferred === 'telegram') {
    nextPreferred = 'password';
  }

  dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
    'tg_login_enabled',
    nextTgEnabled ? 'true' : 'false',
  ]);
  dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
    'tg_bot_commands_enabled',
    nextTgBotCmds ? 'true' : 'false',
  ]);
  dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
    'login_alert_enabled',
    nextLoginAlert ? 'true' : 'false',
  ]);
  dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
    'temp_session_minutes',
    String(nextTempMinutes),
  ]);
  dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
    'preferred_login_method',
    nextPreferred,
  ]);
  bumpCacheVersion('settings');
  saveDatabase();

  return getAuthSecuritySettings();
}

export async function dispatchNewDeviceLoginAlert(params: {
  username: string;
  deviceName: string;
  ipAddress: string;
  loginMethod: 'password' | 'passkey' | 'telegram';
  isTemporary: boolean;
  tempMinutes: number;
}): Promise<void> {
  if (process.env.NODE_ENV === 'test') return;
  const sec = getAuthSecuritySettings();
  if (!sec.login_alert_enabled) return;

  const cfg = getRawNotifySettings();
  const methodLabel =
    params.loginMethod === 'telegram' ? 'Telegram 数字审批' : params.loginMethod === 'passkey' ? 'Passkey 硬件密钥' : '账号密码';
  const modeLabel = params.isTemporary ? `临时会话 (${params.tempMinutes} 分钟)` : '标准会话 (7 天)';
  const title = '🛡️ ZenLink 新设备登录提醒';
  const body = [
    `账号：${params.username}`,
    `设备：${params.deviceName}`,
    `来源 IP：${params.ipAddress}`,
    `登录方式：${methodLabel}`,
    `会话类型：${modeLabel}`,
    `登录时间：${formatNowLocal()}`,
    '如非本人操作，请立即前往「系统设置 → 安全中心」强制踢下线并修改密码。',
  ].join('\n');

  if (cfg.tg_enabled && cfg.tg_bot_token.trim() && cfg.tg_chat_id.trim()) {
    sendTelegramPush(title, body, cfg).catch(() => {});
  }
  if (cfg.bark_enabled && cfg.bark_url.trim()) {
    sendBarkPush(title, body, cfg).catch(() => {});
  }
}

function generateNumberMatchingOptions(): { correctCode: string; options: string[] } {
  const set = new Set<string>();
  while (set.size < 3) {
    set.add(String(crypto.randomInt(10, 100)));
  }
  const arr = Array.from(set);
  const correctCode = arr[0];
  // Fisher-Yates 洗牌
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return { correctCode, options: arr };
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

const IP_HISTORY_MAX_ENTRIES = 5000;

function checkAndRecordIpRate(ip: string): { allowed: boolean; waitSeconds: number } {
  const now = Date.now();
  if (ipRequestHistory.size >= IP_HISTORY_MAX_ENTRIES && !ipRequestHistory.has(ip)) {
    for (const [k, v] of ipRequestHistory.entries()) {
      const fresh = v.filter((ts) => now - ts < IP_RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) ipRequestHistory.delete(k);
    }
    if (ipRequestHistory.size >= IP_HISTORY_MAX_ENTRIES) {
      const oldest = ipRequestHistory.keys().next().value;
      if (oldest) ipRequestHistory.delete(oldest);
    }
  }
  const list = (ipRequestHistory.get(ip) || []).filter((ts) => now - ts < IP_RATE_LIMIT_WINDOW_MS);
  if (list.length >= IP_RATE_LIMIT_MAX) {
    const oldest = list[0];
    const waitSeconds = Math.max(1, Math.ceil((IP_RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    ipRequestHistory.set(ip, list);
    return { allowed: false, waitSeconds };
  }
  list.push(now);
  ipRequestHistory.set(ip, list);
  return { allowed: true, waitSeconds: 0 };
}

const MAX_USER_REJECT_COOLDOWNS = 2000;

function recordUserRejectCooldown(userId: number, now: number): void {
  if (!userRejectCooldown.has(userId) && userRejectCooldown.size >= MAX_USER_REJECT_COOLDOWNS) {
    for (const [uid, until] of userRejectCooldown.entries()) {
      if (until <= now) userRejectCooldown.delete(uid);
    }
    while (userRejectCooldown.size >= MAX_USER_REJECT_COOLDOWNS) {
      const oldest = userRejectCooldown.keys().next().value;
      if (oldest === undefined) break;
      userRejectCooldown.delete(oldest);
    }
  }
  userRejectCooldown.set(userId, now + USER_REJECT_COOLDOWN_MS);
}

function hasActivePendingForUser(userId: number, now: number): boolean {
  for (const rec of tgLoginRequests.values()) {
    if (rec.userId === userId && rec.status === 'pending' && rec.expiresAt > now) {
      return true;
    }
  }
  return false;
}

function formatNowLocal(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function sendTelegramApprovalPrompt(rec: TgLoginRequestRecord, tempMinutes: number): Promise<void> {
  if (process.env.NODE_ENV === 'test') return;
  const cfg = getRawNotifySettings();
  if (!cfg.tg_enabled || !cfg.tg_bot_token.trim() || !cfg.tg_chat_id.trim()) return;
  const apiBase = (cfg.tg_api_base || 'https://api.telegram.org').replace(/\/+$/, '');
  if (!isSafeUrl(apiBase)) return;

  const sessionLabel = rec.temporary ? `临时会话（${tempMinutes} 分钟后自动失效）` : '标准会话（7 天）';
  const text = [
    '🔐 ZenLink 新设备登录审批',
    `账号：${rec.username}`,
    `设备：${rec.deviceName}`,
    `来源 IP：${rec.ip}`,
    `会话模式：${sessionLabel}`,
    `请求时间：${formatNowLocal()}`,
    '',
    '请核对新设备屏幕显示的 2 位数字，点击对应按钮放行（120 秒内有效）：',
  ].join('\n');

  const inlineKeyboard = [
    rec.options.map((code) => ({
      text: code,
      callback_data: `zl:${rec.requestId}:${code}`,
    })),
    [
      {
        text: '❌ 拒绝本次登录',
        callback_data: `zl:${rec.requestId}:deny`,
      },
    ],
  ];

  try {
    const res = await safeFetch(
      `${apiBase}/bot${cfg.tg_bot_token.trim()}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: cfg.tg_chat_id.trim(),
          text,
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: inlineKeyboard },
        }),
        signal: AbortSignal.timeout(12000),
      },
      0
    );
    const respText = await getBoundedResponseText(res, 64 * 1024).catch(() => '');
    let json: any = null;
    try {
      json = JSON.parse(respText);
    } catch {}
    if (!res.ok || !json?.ok) {
      recordSystemLog({
        category: 'push',
        level: 'error',
        action: 'tg_login_approval',
        title: `TG 登录审批推送失败 (${rec.username})`,
        detail: formatTelegramErrorMessage(json?.description || `HTTP ${res.status}`),
      });
    } else {
      recordSystemLog({
        category: 'push',
        level: 'info',
        action: 'tg_login_approval',
        title: `TG 登录审批推送已发送 (${rec.username})`,
        detail: `来源 IP: ${rec.ip} | 设备: ${rec.deviceName}`,
      });
    }
  } catch (err: any) {
    recordSystemLog({
      category: 'push',
      level: 'error',
      action: 'tg_login_approval',
      title: `TG 登录审批推送异常 (${rec.username})`,
      detail: err?.message || '网络请求异常',
    });
  }
}

export async function createTelegramLoginRequest(params: {
  username: string;
  ip: string;
  userAgent: string;
  temporary: boolean;
}): Promise<{
  rateLimited?: boolean;
  waitSeconds?: number;
  requestId?: string;
  pollSecret?: string;
  verifyCode?: string;
  expiresIn?: number;
}> {
  const rate = checkAndRecordIpRate(params.ip || 'unknown');
  if (!rate.allowed) {
    return { rateLimited: true, waitSeconds: rate.waitSeconds };
  }

  // 控制内存表容量防止 DoS
  if (tgLoginRequests.size >= MAX_PENDING_TG_REQUESTS) {
    const oldestKey = tgLoginRequests.keys().next().value;
    if (oldestKey) tgLoginRequests.delete(oldestKey);
  }

  const now = Date.now();
  const requestId = crypto.randomBytes(16).toString('hex');
  const pollSecret = crypto.randomBytes(32).toString('hex');
  const { correctCode, options } = generateNumberMatchingOptions();
  const deviceName = parseDeviceName(params.userAgent);

  const secSettings = getAuthSecuritySettings();
  const user = dbHelper.get('SELECT id, username, role, disabled FROM users WHERE username = ?', [params.username.trim()]) as
    | { id: number; username: string; role?: string; disabled?: number }
    | undefined;

  const canSendReal =
    Boolean(user) &&
    Number(user?.disabled || 0) !== 1 &&
    user?.role !== 'member' &&
    secSettings.tg_login_enabled &&
    secSettings.tg_bot_configured &&
    !hasActivePendingForUser(user!.id, now) &&
    (userRejectCooldown.get(user!.id) || 0) <= now;

  const rec: TgLoginRequestRecord = {
    requestId,
    pollSecret,
    userId: canSendReal ? user!.id : null,
    username: canSendReal ? user!.username : params.username.trim(),
    correctCode,
    options,
    temporary: Boolean(params.temporary),
    status: 'pending',
    ip: String(params.ip || 'unknown').slice(0, 64),
    deviceName,
    userAgent: String(params.userAgent || '').slice(0, 240),
    createdAt: now,
    expiresAt: now + TG_LOGIN_TTL_MS,
    consumed: false,
  };

  tgLoginRequests.set(requestId, rec);

  if (canSendReal) {
    // 异步容错推送：不因推送失败向未鉴权调用方泄露用户存在性
    await sendTelegramApprovalPrompt(rec, secSettings.temp_session_minutes);
  }

  return {
    requestId,
    pollSecret,
    verifyCode: correctCode,
    expiresIn: Math.floor(TG_LOGIN_TTL_MS / 1000),
  };
}

export function handleTelegramLoginCallback(callbackData: string): {
  handled: boolean;
  ok: boolean;
  statusText: string;
  buttonLabel: string;
} {
  const m = String(callbackData || '').trim().match(/^zl:([0-9a-f]{32}):(\d{2}|deny)$/i);
  if (!m) {
    return { handled: false, ok: false, statusText: '无效的登录审批指令', buttonLabel: '⚠️ 无效指令' };
  }

  const requestId = m[1].toLowerCase();
  const action = m[2].toLowerCase();
  const rec = tgLoginRequests.get(requestId);

  if (!rec || rec.userId === null) {
    return { handled: true, ok: false, statusText: '该登录请求已过期或不存在', buttonLabel: '⌛ 请求已失效' };
  }

  const now = Date.now();
  if (rec.expiresAt <= now) {
    rec.status = 'expired';
    return { handled: true, ok: false, statusText: '该登录请求已超时失效', buttonLabel: '⌛ 已超时失效' };
  }

  if (rec.status !== 'pending' || rec.consumed) {
    return { handled: true, ok: false, statusText: '该登录请求已被处理', buttonLabel: 'ℹ️ 已处理' };
  }

  if (action === 'deny') {
    rec.status = 'rejected';
    recordUserRejectCooldown(rec.userId, now);
    recordAuditLog({
      action: 'tg_auth_rejected',
      status: 'blocked',
      actor: rec.username,
      ip: rec.ip,
      deviceName: rec.deviceName,
      detail: '用户在 Telegram 中手动拒绝登录审批',
    });
    return { handled: true, ok: true, statusText: '已拒绝本次登录请求', buttonLabel: '❌ 已拒绝登录' };
  }

  if (action === rec.correctCode) {
    rec.status = 'approved';
    recordAuditLog({
      action: 'tg_auth_approved',
      status: 'success',
      actor: rec.username,
      ip: rec.ip,
      deviceName: rec.deviceName,
      detail: rec.temporary ? 'Telegram 数字匹配通过（临时会话）' : 'Telegram 数字匹配通过（标准会话）',
    });
    return { handled: true, ok: true, statusText: '✅ 验证通过，新设备正在登录', buttonLabel: '✅ 已授权登录' };
  }

  // 点错数字：立即作废并触发 60 秒冷却，严防误触与暴力猜数
  rec.status = 'rejected';
  recordUserRejectCooldown(rec.userId, now);
  recordAuditLog({
    action: 'tg_auth_rejected',
    status: 'blocked',
    actor: rec.username,
    ip: rec.ip,
    deviceName: rec.deviceName,
    detail: 'Telegram 审批点击错误数字，已自动拦截',
  });
  return { handled: true, ok: true, statusText: '❌ 数字不匹配，本次登录已作废', buttonLabel: '❌ 数字错误，已拦截' };
}

export function pollTelegramLoginRequest(
  requestId: string,
  pollSecret: string
): {
  valid: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  remainingSeconds: number;
  userId?: number;
  temporary?: boolean;
  isReal?: boolean;
} {
  const rec = tgLoginRequests.get(String(requestId || '').toLowerCase());
  if (!rec || !timingSafeEqualStr(rec.pollSecret, String(pollSecret || ''))) {
    return { valid: false, status: 'expired', remainingSeconds: 0 };
  }

  const now = Date.now();
  if (rec.expiresAt <= now) {
    rec.status = 'expired';
    tgLoginRequests.delete(rec.requestId);
    return { valid: true, status: 'expired', remainingSeconds: 0 };
  }

  if (rec.status === 'rejected') {
    tgLoginRequests.delete(rec.requestId);
    return { valid: true, status: 'rejected', remainingSeconds: 0 };
  }

  if (rec.status === 'approved' && !rec.consumed && rec.userId !== null) {
    rec.consumed = true;
    const { userId, temporary } = rec;
    tgLoginRequests.delete(rec.requestId);
    return {
      valid: true,
      status: 'approved',
      remainingSeconds: 0,
      userId,
      temporary,
      isReal: true,
    };
  }

  return {
    valid: true,
    status: 'pending',
    remainingSeconds: Math.max(1, Math.ceil((rec.expiresAt - now) / 1000)),
    isReal: rec.userId !== null,
  };
}

export function cancelTelegramLoginRequest(requestId: string, pollSecret: string): boolean {
  const rec = tgLoginRequests.get(String(requestId || '').toLowerCase());
  if (!rec || !timingSafeEqualStr(rec.pollSecret, String(pollSecret || ''))) {
    return false;
  }
  tgLoginRequests.delete(rec.requestId);
  return true;
}

export function resetTgLoginTestState(): void {
  if (process.env.NODE_ENV !== 'test') return;
  tgLoginRequests.clear();
  userRejectCooldown.clear();
  ipRequestHistory.clear();
}
