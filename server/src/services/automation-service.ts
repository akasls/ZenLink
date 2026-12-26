import dbHelper, { saveDatabase } from '../db/index.js';
import { safeFetch, getBoundedResponseBuffer } from './meta-scraper.js';
import { fetchCityWeather } from './weather-service.js';
import {
  buildReminderDigestSummary,
  getRawNotifySettings,
  sendTelegramPush,
  sendBarkPush,
} from './reminder-service.js';
import { executeAutoBackup } from './backup-service.js';
import { recordSystemLog } from './system-log-service.js';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';

export interface AutomationConfig {
  // daily_briefing
  city?: string;
  includeFx?: boolean;
  includeReminders?: boolean;
  // webhook_call
  url?: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  bodyTemplate?: string;
  // notify_push
  title?: string;
  message?: string;
  channels?: Array<'telegram' | 'bark'>;
}

export interface AutomationRunResult {
  success: boolean;
  status: 'success' | 'error';
  message: string;
  preview?: string;
}

const SECRET_HEADER_RE = /^(authorization|x-api-key|x-auth-token|cookie|token|secret)$/i;
export const MASKED_HEADER_VALUE = '••••••••';

export function encryptAutomationConfig(raw: AutomationConfig): string {
  const out: AutomationConfig = { ...raw };
  if (raw.headers && typeof raw.headers === 'object') {
    const nextHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.headers)) {
      const cleanK = String(k).trim();
      const cleanV = String(v ?? '').trim();
      if (!cleanK || !cleanV) continue;
      nextHeaders[cleanK] = SECRET_HEADER_RE.test(cleanK) && !cleanV.startsWith('enc:')
        ? encryptAtRest(cleanV)
        : cleanV;
    }
    out.headers = nextHeaders;
  }
  return JSON.stringify(out);
}

export function decryptAutomationConfig(rawJson: string | null | undefined): AutomationConfig {
  try {
    const parsed = JSON.parse(rawJson || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cfg = parsed as AutomationConfig;
    if (cfg.headers && typeof cfg.headers === 'object') {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(cfg.headers)) {
        next[k] = typeof v === 'string' && v.startsWith('enc:') ? decryptAtRest(v) : String(v ?? '');
      }
      cfg.headers = next;
    }
    return cfg;
  } catch {
    return {};
  }
}

export function maskAutomationConfig(rawJson: string | null | undefined): AutomationConfig {
  try {
    const parsed = JSON.parse(rawJson || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cfg = { ...(parsed as AutomationConfig) };
    if (cfg.headers && typeof cfg.headers === 'object') {
      const masked: Record<string, string> = {};
      for (const [k, v] of Object.entries(cfg.headers)) {
        masked[k] = SECRET_HEADER_RE.test(k) && v ? MASKED_HEADER_VALUE : String(v ?? '');
      }
      cfg.headers = masked;
    }
    return cfg;
  } catch {
    return {};
  }
}

async function fetchUsdFxSummary(): Promise<string> {
  const res = await safeFetch('https://open.er-api.com/v6/latest/USD', {
    headers: { 'User-Agent': 'ZenLink/1.0' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return '';
  const buf = await getBoundedResponseBuffer(res, 128 * 1024);
  const data = JSON.parse(buf.toString('utf-8'));
  const rates = data?.rates;
  if (!rates) return '';
  const parts: string[] = [];
  if (Number.isFinite(Number(rates.CNY))) parts.push(`USD/CNY ${Number(rates.CNY).toFixed(4)}`);
  if (Number.isFinite(Number(rates.EUR)) && Number(rates.EUR) > 0) {
    parts.push(`EUR/CNY ${(Number(rates.CNY) / Number(rates.EUR)).toFixed(4)}`);
  }
  if (Number.isFinite(Number(rates.JPY))) parts.push(`USD/JPY ${Number(rates.JPY).toFixed(2)}`);
  return parts.join(' · ');
}

async function pushToConfiguredChannels(
  title: string,
  body: string,
  channels?: Array<'telegram' | 'bark'>
): Promise<{ sentCount: number; errors: string[] }> {
  const notify = getRawNotifySettings();
  const wanted = channels && channels.length > 0 ? new Set(channels) : new Set<'telegram' | 'bark'>(['telegram', 'bark']);
  let sentCount = 0;
  const errors: string[] = [];

  if (wanted.has('telegram') && notify.tg_enabled && notify.tg_bot_token && notify.tg_chat_id) {
    try {
      await sendTelegramPush(title, body, notify);
      sentCount++;
    } catch (err: any) {
      errors.push(`Telegram: ${err?.message || '发送失败'}`);
    }
  }
  if (wanted.has('bark') && notify.bark_enabled && notify.bark_url) {
    try {
      await sendBarkPush(title, body, notify);
      sentCount++;
    } catch (err: any) {
      errors.push(`Bark: ${err?.message || '发送失败'}`);
    }
  }
  return { sentCount, errors };
}

function getLocalClockKey(d = new Date()): { hhmm: string; dayKey: string; weekday: number } {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return { hhmm: `${hh}:${mm}`, dayKey: `${y}-${m}-${day}`, weekday: d.getDay() };
}

export async function executeAutomationById(
  id: string,
  runtimePayload?: { title?: string; message?: string }
): Promise<AutomationRunResult> {
  const row = dbHelper.get('SELECT * FROM automations WHERE id = ?', [id]);
  if (!row) {
    return { success: false, status: 'error', message: '自动化任务不存在' };
  }

  const cfg = decryptAutomationConfig(row.action_config);
  const actionType = String(row.action_type || 'daily_briefing');
  let result: AutomationRunResult;

  try {
    if (actionType === 'daily_briefing') {
      const lines: string[] = [];
      if (cfg.city && cfg.city.trim()) {
        try {
          const w = await fetchCityWeather(cfg.city.trim());
          lines.push(`天气（${w.city}）：${w.current.text} ${w.current.temp}°C（体感 ${w.current.feelsLike}°C，湿度 ${w.current.humidity}%）`);
        } catch (err: any) {
          lines.push(`天气（${cfg.city.trim()}）：暂不可用`);
        }
      }
      if (cfg.includeFx !== false) {
        try {
          const fx = await fetchUsdFxSummary();
          if (fx) lines.push(`汇率参考：${fx}`);
        } catch {}
      }
      if (cfg.includeReminders !== false) {
        const digest = buildReminderDigestSummary('daily');
        const total =
          digest.stats.overdueCount +
          digest.stats.dueTodosCount +
          digest.stats.upcomingSubsCount;
        lines.push(`待办/订阅：${digest.title}（${total} 项）`);
        if (digest.body) {
          lines.push(digest.body.split('\n').slice(0, 8).join('\n'));
        }
      }
      const title = runtimePayload?.title?.trim() || `${row.name || 'ZenLink 每日简报'}`;
      const text = lines.join('\n') || '今日暂无待办或额外摘要。';
      const pushed = await pushToConfiguredChannels(title, text, cfg.channels);
      if (pushed.sentCount > 0) {
        result = {
          success: true,
          status: 'success',
          message: `已推送至 ${pushed.sentCount} 个通知渠道`,
          preview: text,
        };
      } else if (pushed.errors.length > 0) {
        result = { success: false, status: 'error', message: pushed.errors.join('；'), preview: text };
      } else {
        result = {
          success: true,
          status: 'success',
          message: '简报已生成（未配置通知推送渠道，已记录预览）',
          preview: text,
        };
      }
    } else if (actionType === 'auto_backup') {
      const b = await executeAutoBackup({ actor: 'automation' });
      result = {
        success: true,
        status: 'success',
        message: `备份完成：${b.filename}（${Math.round(b.size / 1024)} KB）`,
      };
    } else if (actionType === 'webhook_call') {
      const targetUrl = String(cfg.url || '').trim();
      if (!/^https?:\/\//i.test(targetUrl)) {
        throw new Error('Webhook 地址必须为 http:// 或 https://');
      }
      const method = cfg.method === 'GET' ? 'GET' : 'POST';
      const FORBIDDEN_HDRS = new Set([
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
      const reqHeaders: Record<string, string> = {
        'User-Agent': 'ZenLink-Automation/1.0',
      };
      for (const [k, v] of Object.entries(cfg.headers || {})) {
        if (!/^[!#$%&'*+\-.^_`|~0-9a-zA-Z]{1,64}$/.test(k)) continue;
        if (FORBIDDEN_HDRS.has(k.toLowerCase())) continue;
        if (/[\x00-\x1f\x7f]/.test(String(v))) continue;
        reqHeaders[k] = String(v);
      }
      let body: string | undefined;
      if (method === 'POST') {
        if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type')) {
          reqHeaders['Content-Type'] = 'application/json';
        }
        body = cfg.bodyTemplate && cfg.bodyTemplate.trim()
          ? cfg.bodyTemplate.trim()
          : JSON.stringify({
              event: 'zenlink.automation',
              name: row.name,
              title: runtimePayload?.title || row.name,
              message: runtimePayload?.message || '',
              timestamp: new Date().toISOString(),
            });
      }
      // 禁止 Webhook 自动跟随重定向（maxRedirects = 0），严防通过 302 将自定义凭证头泄露或转向非预期目标
      const res = await safeFetch(
        targetUrl,
        {
          method,
          headers: reqHeaders,
          body,
          signal: AbortSignal.timeout(10000),
        },
        0
      );
      const buf = await getBoundedResponseBuffer(res, 16 * 1024);
      const snippet = buf.toString('utf-8').replace(/\s+/g, ' ').slice(0, 120);
      result = {
        success: res.ok,
        status: res.ok ? 'success' : 'error',
        message: `HTTP ${res.status}${snippet ? ` · ${snippet}` : ''}`,
      };
    } else if (actionType === 'notify_push') {
      const title = runtimePayload?.title?.trim() || cfg.title?.trim() || String(row.name || 'ZenLink 通知');
      const body = runtimePayload?.message?.trim() || cfg.message?.trim() || '自动化任务已触发';
      const pushed = await pushToConfiguredChannels(title, body, cfg.channels);
      if (pushed.sentCount > 0) {
        result = { success: true, status: 'success', message: `已推送至 ${pushed.sentCount} 个渠道`, preview: body };
      } else if (pushed.errors.length > 0) {
        result = { success: false, status: 'error', message: pushed.errors.join('；'), preview: body };
      } else {
        result = { success: false, status: 'error', message: '未启用或未配置 Telegram/Bark 通知渠道' };
      }
    } else {
      result = { success: false, status: 'error', message: `不支持的任务类型: ${actionType}` };
    }
  } catch (err: any) {
    result = {
      success: false,
      status: 'error',
      message: String(err?.message || '任务执行异常').slice(0, 240),
    };
  }

  dbHelper.run(
    `UPDATE automations
        SET last_run_at = datetime('now'),
            last_status = ?,
            last_message = ?,
            run_count = COALESCE(run_count, 0) + 1,
            updated_at = datetime('now')
      WHERE id = ?`,
    [result.status, result.message.slice(0, 300), id]
  );
  saveDatabase();

  recordSystemLog({
    category: 'push',
    level: result.success ? 'info' : 'warn',
    action: `automation_${actionType}`,
    title: `自动化「${row.name}」${result.success ? '执行成功' : '执行失败'}`,
    detail: result.message,
  });

  return result;
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
const lastTriggeredDayMap = new Map<string, string>();
let tickRunning = false;

async function checkScheduledAutomations(): Promise<void> {
  if (tickRunning) return;
  tickRunning = true;
  try {
    const { hhmm, dayKey, weekday } = getLocalClockKey();
    const rows = dbHelper.all(
      `SELECT id, schedule_time, schedule_days FROM automations WHERE enabled = 1 AND trigger_type = 'schedule'`
    ) as Array<{ id: string; schedule_time: string; schedule_days: string }>;

    for (const row of rows) {
      if (String(row.schedule_time || '').trim() !== hhmm) continue;
      const days = String(row.schedule_days || 'daily');
      if (days === 'weekdays' && (weekday === 0 || weekday === 6)) continue;
      if (days === 'weekly' && weekday !== 1) continue;
      if (lastTriggeredDayMap.get(row.id) === dayKey) continue;
      lastTriggeredDayMap.set(row.id, dayKey);
      if (lastTriggeredDayMap.size > 200) {
        const oldest = lastTriggeredDayMap.keys().next().value;
        if (oldest) lastTriggeredDayMap.delete(oldest);
      }
      await executeAutomationById(row.id).catch(() => {});
    }
  } finally {
    tickRunning = false;
  }
}

export function startAutomationScheduler(): void {
  if (schedulerTimer || process.env.NODE_ENV === 'test') return;
  schedulerTimer = setInterval(() => {
    void checkScheduledAutomations();
  }, 60_000);
  if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();
}

export function stopAutomationScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
