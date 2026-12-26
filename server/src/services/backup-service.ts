import { z } from 'zod';
import { createReadStream, promises as fsPromises } from 'fs';
import { resolve, sep } from 'path';
import dbHelper, { saveDatabase, DATA_DIR, getDatabaseTableStats } from '../db/index.js';
import {
  scanStorageUsage,
  executeStorageCleanup,
  runScheduledStorageCleanup,
  startStorageCleanupScheduler,
  stopStorageCleanupScheduler,
} from './storage-maintenance.js';

export {
  executeStorageCleanup,
  runScheduledStorageCleanup,
  startStorageCleanupScheduler,
  stopStorageCleanupScheduler,
};
import { bumpCacheVersion } from '../utils/cache.js';
import { isSafeUrl, safeFetch, getBoundedResponseText } from './meta-scraper.js';
import { isSafeSvgDataUrl } from './settings-sanitizers.js';
import { validateR2Settings, uploadBackupSnapshotToR2 } from '../utils/s3.js';
import { recordAuditLog } from './audit-service.js';
import { recordSystemLog } from './system-log-service.js';
import { getRawNotifySettings, sendTelegramPush, sendBarkPush } from './reminder-service.js';
import {
  encryptAtRest,
  decryptAtRest,
  encryptBackupPayload,
  decryptBackupPayload,
  type EncryptedBackupEnvelope,
} from '../utils/crypto-at-rest.js';

export const UPLOADS_DIR = resolve(DATA_DIR, 'uploads');
export const IMGBED_DIR = resolve(DATA_DIR, 'imgbed');
export const CLIPBOARD_DIR = resolve(DATA_DIR, 'clipboard');
export const BACKUPS_DIR = resolve(DATA_DIR, 'backups');
export const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]{1,180}$/;
export const AUTO_SNAPSHOT_FILENAME_RE = /^zenlink-auto-\d{8}-\d{6}(?:-[0-9a-f]{4})?\.json$/;
export const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
export const FORBIDDEN_RESTORE_EXTS = new Set(['html', 'htm', 'xhtml', 'mhtml', 'js', 'mjs', 'cjs']);
export const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const ALLOWED_SYSTEM_KEYS = new Set([
  'site_name',
  'site_desc',
  'site_logo',
  'default_engine',
  'search_engines',
  'search_bg_mode',
  'search_bg_image',
  'theme_primary_color',
  'enable_ai',
  'enable_notes',
  'enable_snippets',
  'enable_imgbed',
  'enable_openlist',
  'enable_reminders',
  'enable_clipboard',
  'nexterm_source_enabled',
  'public_imgbed_enabled',
  'public_imgbed_profile_ids',
  'public_imgbed_max_size_mb',
  'public_imgbed_rate_per_hour',
  'openlist_base_url',
  'openlist_auth_mode',
  'openlist_username',
  'openlist_root_path',
  'openlist_public_enabled',
  'ytmusic_public_enabled',
  'cinema_public_enabled',
  'sidebar_module_order',
  'trash_retention_days',
  'bookmark_view_mode',
  'imgbed_webp_enabled',
  'imgbed_webp_quality',
  'imgbed_webp_max_dimension',
  'tg_login_enabled',
  'tg_bot_commands_enabled',
  'login_alert_enabled',
  'temp_session_minutes',
  'preferred_login_method',
  'deadlink_check_enabled',
  'deadlink_check_interval_days',
  'auto_backup_enabled',
  'auto_backup_interval_days',
  'auto_backup_keep_count',
  'auto_backup_target',
]);
export const ALLOWED_STORAGE_KEYS = new Set([
  'storage_type',
  'r2_account_id',
  'r2_access_key_id',
  'r2_secret_access_key',
  'r2_bucket_name',
  'r2_public_domain',
]);
export const ALLOWED_AI_KEYS = new Set([
  'api_key',
  'base_url',
  'model',
  'writing_model',
  'bookmark_model',
  'extension_model',
  'system_prompt',
  'available_models',
  'all_models',
  'temperature',
  'top_p',
  'max_tokens',
  'reasoning_mode',
]);
export const ALLOWED_NOTIFY_KEYS = new Set([
  'tg_enabled',
  'tg_bot_token',
  'tg_chat_id',
  'tg_api_base',
  'bark_enabled',
  'bark_url',
  'bark_group',
  'bark_sound',
  'public_base_url',
  'daily_digest_enabled',
  'daily_digest_time',
  'weekly_digest_enabled',
  'weekly_digest_day',
  'weekly_digest_time',
]);
export const ALLOWED_IMGBED_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'application/octet-stream',
]);

export const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_TOTAL_FILES_BYTES = 42 * 1024 * 1024;

export function isSafeRestoreFilename(name: string, disallowSvg = false): boolean {
  if (!name || name === '.gitkeep' || name.includes('..')) return false;
  if (!SAFE_FILENAME_REGEX.test(name) || WINDOWS_RESERVED.test(name)) return false;
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  if (FORBIDDEN_RESTORE_EXTS.has(ext)) return false;
  if (disallowSvg && (ext === 'svg' || ext === 'svgz')) return false;
  return true;
}

export function isMaskedPlaceholder(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  return val.includes('••••');
}

export function isSafeHttpUrl(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  if (!s || /[\r\n"')]/.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeFaviconUrl(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const v = val.trim();
  if (!v) return true;
  if (/[\r\n"')]/.test(v)) return false;
  if (v.startsWith('/') && !v.startsWith('//') && !v.includes('..')) return true;
  if (/^https?:\/\//i.test(v)) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=]+$/i.test(v)) {
    return true;
  }
  if (/^data:image\/svg\+xml;base64,[a-z0-9+/=]+$/i.test(v)) {
    return isSafeSvgDataUrl(v);
  }
  return false;
}

export function isSafeImgbedUrl(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const v = val.trim();
  if (!v || /[\r\n"'<>]/.test(v)) return false;
  if (v.startsWith('/api/imgbed/') && !v.includes('..')) return true;
  return isSafeUrl(v);
}

export function sanitizeImgbedProfileConfig(rawConfig: unknown, profileName: string): string {
  let obj: Record<string, any> = {};
  if (typeof rawConfig === 'string') {
    const parsed = JSON.parse(rawConfig || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed;
  } else if (rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)) {
    obj = rawConfig as Record<string, any>;
  }

  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_JSON_KEYS.has(k)) continue;
    clean[k] = v;
  }

  const urlFields = ['local_public_base', 'r2_public_domain', 'tg_api_base', 'tg_proxy_url', 'custom_endpoint', 'custom_public_prefix'];
  for (const uf of urlFields) {
    if (typeof clean[uf] === 'string' && clean[uf].trim() !== '') {
      if (!isSafeUrl(clean[uf].trim())) {
        throw new Error(`图床渠道「${profileName}」的 ${uf} 指向了非法或受保护的内网地址`);
      }
    }
  }
  if (clean.r2_account_id || clean.r2_bucket_name || clean.r2_public_domain) {
    const r2Check = validateR2Settings({
      r2_account_id: typeof clean.r2_account_id === 'string' ? clean.r2_account_id : undefined,
      r2_bucket_name: typeof clean.r2_bucket_name === 'string' ? clean.r2_bucket_name : undefined,
      r2_public_domain: typeof clean.r2_public_domain === 'string' ? clean.r2_public_domain : undefined,
    });
    if (!r2Check.valid) {
      throw new Error(`图床渠道「${profileName}」R2 配置不合法: ${r2Check.error}`);
    }
  }
  return JSON.stringify(clean);
}

export async function collectDirectoryFiles(
  dir: string,
  remainingBudget: { bytes: number },
  warnings: string[],
  label: string
): Promise<Array<{ filename: string; base64: string }>> {
  const result: Array<{ filename: string; base64: string }> = [];
  let names: string[];
  try {
    names = await fsPromises.readdir(dir);
  } catch {
    return result;
  }

  for (const name of names) {
    if (!isSafeRestoreFilename(name)) continue;
    const full = resolve(dir, name);
    if (!full.startsWith(dir + sep)) continue;
    try {
      const st = await fsPromises.stat(full);
      if (!st.isFile()) continue;
      if (st.size > MAX_SINGLE_FILE_BYTES) {
        warnings.push(`${label}/${name} 超过 15MB 已跳过嵌入备份`);
        continue;
      }
      if (st.size > remainingBudget.bytes) {
        warnings.push(`${label}/${name} 超出单次备份文件总量上限已跳过`);
        continue;
      }
      const buf = await fsPromises.readFile(full);
      remainingBudget.bytes -= buf.length;
      result.push({ filename: name, base64: buf.toString('base64') });
    } catch {}
  }
  return result;
}

export async function restoreDirectoryFiles(
  dir: string,
  entries: Array<{ filename: string; base64: string }>,
  warnings: string[],
  label: string,
  disallowSvg = false
): Promise<number> {
  if (!entries.length) return 0;
  await fsPromises.mkdir(dir, { recursive: true });
  let count = 0;
  for (const entry of entries) {
    if (!isSafeRestoreFilename(entry.filename, disallowSvg)) {
      warnings.push(`已拒绝非法文件名: ${label}/${entry.filename}`);
      continue;
    }
    const target = resolve(dir, entry.filename);
    if (!target.startsWith(dir + sep)) {
      warnings.push(`已拒绝越界路径: ${label}/${entry.filename}`);
      continue;
    }
    const tmpTarget = `${target}.${process.pid}.${Math.random().toString(16).slice(2, 8)}.tmp`;
    try {
      const buf = Buffer.from(entry.base64, 'base64');
      if (buf.length > 20 * 1024 * 1024) {
        warnings.push(`文件过大已跳过: ${label}/${entry.filename}`);
        continue;
      }
      await fsPromises.writeFile(tmpTarget, buf, { mode: 0o644 });
      await fsPromises.rename(tmpTarget, target);
      count++;
    } catch {
      await fsPromises.unlink(tmpTarget).catch(() => {});
      warnings.push(`写入文件失败: ${label}/${entry.filename}`);
    }
  }
  return count;
}

export const kvRowSchema = z.object({
  key: z.string().min(1).max(200),
  value: z.string().max(200000),
  updated_at: z.string().max(64).optional(),
});

export const fileEntrySchema = z.object({
  filename: z.string().min(1).max(180),
  base64: z.string().max(30 * 1024 * 1024),
});

export const fullBackupImportSchema = z.object({
  format: z.literal('zenlink-full-backup'),
  version: z.number().int().min(1).max(10).optional().default(1),
  data: z.object({
    system_settings: z.array(kvRowSchema).max(200).optional().default([]),
    storage_settings: z.array(kvRowSchema).max(100).optional().default([]),
    categories: z.array(z.record(z.string(), z.any())).max(2000).optional().default([]),
    bookmarks: z.array(z.record(z.string(), z.any())).max(20000).optional().default([]),
    note_categories: z.array(z.record(z.string(), z.any())).max(1000).optional().default([]),
    notes: z.array(z.record(z.string(), z.any())).max(10000).optional().default([]),
    note_shares: z.array(z.record(z.string(), z.any())).max(10000).optional().default([]),
    ai_projects: z.array(z.record(z.string(), z.any())).max(1000).optional().default([]),
    ai_conversations: z.array(z.record(z.string(), z.any())).max(5000).optional().default([]),
    ai_messages: z.array(z.record(z.string(), z.any())).max(100000).optional().default([]),
    ai_settings: z.array(kvRowSchema).max(200).optional().default([]),
    image_host_profiles: z.array(z.record(z.string(), z.any())).max(200).optional().default([]),
    image_host_categories: z.array(z.record(z.string(), z.any())).max(500).optional().default([]),
    image_host_items: z.array(z.record(z.string(), z.any())).max(20000).optional().default([]),
    reminders: z.array(z.record(z.string(), z.any())).max(10000).optional().default([]),
    reminder_notify_settings: z.array(kvRowSchema).max(100).optional().default([]),
    clipboard_items: z.array(z.record(z.string(), z.any())).max(2000).optional().default([]),
    snippets: z.array(z.record(z.string(), z.any())).max(2000).optional().default([]),
    custom_plugins: z.array(z.record(z.string(), z.any())).max(100).optional().default([]),
    custom_plugin_storage: z.array(z.record(z.string(), z.any())).max(5000).optional().default([]),
  }),
  files: z
    .object({
      uploads: z.array(fileEntrySchema).max(2000).optional().default([]),
      imgbed: z.array(fileEntrySchema).max(2000).optional().default([]),
      clipboard: z.array(fileEntrySchema).max(2000).optional().default([]),
    })
    .optional()
    .default({ uploads: [], imgbed: [], clipboard: [] }),
});

export async function buildFullBackupPayload() {
  const warnings: string[] = [];
  const budget = { bytes: MAX_TOTAL_FILES_BYTES };

  const notifyRows = (
    dbHelper.all('SELECT key, value, updated_at FROM reminder_notify_settings') as Array<{
      key: string;
      value: string;
      updated_at?: string;
    }>
  )
    .filter((r) => !String(r.key || '').startsWith('internal_'))
    .map((r) => ({
      ...r,
      value: r.key === 'tg_bot_token' || r.key === 'bark_url' ? decryptAtRest(r.value) : r.value,
    }));

  const storageRows = (dbHelper.all('SELECT key, value FROM storage_settings') as Array<{ key: string; value: string }>).map(
    (r) => ({
      key: r.key,
      value: r.key === 'r2_secret_access_key' ? decryptAtRest(r.value) : r.value,
    })
  );

  const aiSettingRows = (dbHelper.all('SELECT key, value FROM ai_settings') as Array<{ key: string; value: string }>).map(
    (r) => ({
      key: r.key,
      value: r.key === 'api_key' ? decryptAtRest(r.value) : r.value,
    })
  );

  return {
    format: 'zenlink-full-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      system_settings: dbHelper.all(
        "SELECT key, value FROM system_settings WHERE key NOT LIKE 'internal_%' AND key != 'auto_backup_webdav_password' AND key != 'auto_backup_encrypt_password'"
      ),
      storage_settings: storageRows,
      categories: dbHelper.all(
        'SELECT id, name, icon, sort_order, is_private, parent_id, created_at, updated_at FROM categories ORDER BY parent_id IS NOT NULL ASC, sort_order ASC, id ASC'
      ),
      bookmarks: dbHelper.all(
        'SELECT id, title, description, url, backup_url, favicon, category_id, is_private, sort_order, status, last_check_at, created_at, updated_at FROM bookmarks WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at DESC, id DESC'
      ),
      note_categories: dbHelper.all(
        'SELECT id, name, icon, sort_order, created_at FROM note_categories ORDER BY sort_order ASC, id ASC'
      ),
      notes: dbHelper.all(
        'SELECT id, title, content, category_id, is_pinned, sort_order, tags, COALESCE(is_encrypted, 0) AS is_encrypted, created_at, updated_at FROM notes WHERE deleted_at IS NULL ORDER BY is_pinned DESC, sort_order ASC, id ASC'
      ),
      note_shares: dbHelper.all(
        'SELECT id, note_id, password, expires_at, burn_after_reading, views_count, created_at FROM note_shares'
      ),
      ai_projects: dbHelper.all(
        'SELECT id, name, icon, description, created_at, updated_at FROM ai_projects ORDER BY created_at ASC'
      ),
      ai_conversations: dbHelper.all(
        'SELECT id, title, model, role_id, icon, project_id, is_pinned, is_archived, created_at, updated_at FROM ai_conversations ORDER BY updated_at DESC'
      ),
      ai_messages: dbHelper.all(
        'SELECT id, conversation_id, role, content, created_at FROM ai_messages ORDER BY id ASC'
      ),
      ai_settings: aiSettingRows,
      image_host_profiles: (
        dbHelper.all(
          'SELECT id, name, provider, is_default, enabled, sort_order, config, created_at, updated_at FROM image_host_profiles ORDER BY sort_order ASC, created_at ASC'
        ) as Array<Record<string, any>>
      ).map((p) => ({
        ...p,
        config: typeof p.config === 'string' && p.config ? decryptAtRest(p.config) : '{}',
      })),
      image_host_categories: dbHelper.all(
        'SELECT id, name, sort_order, created_at FROM image_host_categories ORDER BY sort_order ASC, id ASC'
      ),
      image_host_items: dbHelper.all(
        'SELECT id, profile_id, provider, category_id, filename, storage_key, url, replicas, mime_type, size, created_at FROM image_host_items WHERE deleted_at IS NULL ORDER BY created_at DESC'
      ),
      reminders: dbHelper.all(
        'SELECT id, type, title, notes, status, priority, due_at, remind_at, advance_days, billing_cycle, price, currency, auto_renew, notify_channels, last_notified_at, source, created_at, updated_at FROM reminders ORDER BY created_at ASC'
      ),
      reminder_notify_settings: notifyRows,
      clipboard_items: dbHelper.all(
        `SELECT id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at, attachments, created_at
           FROM clipboard_items
          WHERE deleted_at IS NULL
            AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
          ORDER BY is_pinned DESC, created_at DESC`
      ),
      snippets: dbHelper.all(
        'SELECT id, title, category, language, description, content, tags, is_pinned, nexterm_type, os_filter, source_url, created_at, updated_at FROM snippets WHERE deleted_at IS NULL ORDER BY is_pinned DESC, updated_at DESC'
      ),
      custom_plugins: dbHelper.all(
        'SELECT id, name, description, version, category, accent_color, icon_bg, icon_text, author, permissions, manifest_json, widget_html, widget_css, widget_js, app_html, app_css, app_js, created_at, updated_at FROM custom_plugins ORDER BY updated_at DESC'
      ),
      custom_plugin_storage: dbHelper.all(
        'SELECT plugin_id, key, value, updated_at FROM custom_plugin_storage ORDER BY plugin_id ASC, key ASC'
      ),
    },
    files: {
      uploads: await collectDirectoryFiles(UPLOADS_DIR, budget, warnings, 'uploads'),
      imgbed: await collectDirectoryFiles(IMGBED_DIR, budget, warnings, 'imgbed'),
      clipboard: await collectDirectoryFiles(CLIPBOARD_DIR, budget, warnings, 'clipboard'),
    },
    warnings,
  };
}

export interface AutoBackupSettings {
  enabled: boolean;
  intervalDays: number;
  keepCount: number;
  target: 'local' | 'r2' | 'both';
  lastRunAt: string | null;
  webdavEnabled: boolean;
  webdavUrl: string;
  webdavUsername: string;
  webdavDir: string;
  webdavHasPassword: boolean;
  encryptEnabled: boolean;
  encryptHasPassword: boolean;
}

export function sanitizeWebDavDir(raw: unknown): string {
  const s = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!s) return 'zenlink-backups';
  const segments = s
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => Boolean(seg) && seg !== '.' && seg !== '..' && !/[<>:"|?*\x00-\x1f]/.test(seg));
  return segments.length ? segments.join('/').slice(0, 120) : 'zenlink-backups';
}

export function getRawWebDavPassword(): string {
  const row = dbHelper.get("SELECT value FROM system_settings WHERE key = 'auto_backup_webdav_password'") as
    | { value?: string }
    | undefined;
  return decryptAtRest(row?.value || '');
}

export function getRawBackupEncryptPassword(): string {
  const row = dbHelper.get("SELECT value FROM system_settings WHERE key = 'auto_backup_encrypt_password'") as
    | { value?: string }
    | undefined;
  return decryptAtRest(row?.value || '');
}

export function buildWebDavHeaders(username: string, password: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'ZenLink-Backup/1.0',
    ...(extra || {}),
  };
  if (username || password) {
    const token = Buffer.from(`${username}:${password}`, 'utf-8').toString('base64');
    headers.Authorization = `Basic ${token}`;
  }
  return headers;
}

export function joinWebDavUrl(baseUrl: string, ...parts: string[]): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const encodedParts = parts
    .flatMap((p) => p.split('/'))
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg));
  return encodedParts.length ? `${cleanBase}/${encodedParts.join('/')}` : cleanBase;
}

export async function uploadBackupSnapshotToWebDav(
  filename: string,
  jsonBuf: Buffer,
  keepCount: number
): Promise<{ uploadedUrl: string; pruned: number }> {
  const settings = getAutoBackupSettings();
  const baseUrl = settings.webdavUrl.trim();
  if (!baseUrl || !isSafeUrl(baseUrl)) {
    throw new Error('WebDAV 地址未配置或不安全（严禁使用内网/环回/云元数据地址）');
  }
  const password = getRawWebDavPassword();
  const dir = sanitizeWebDavDir(settings.webdavDir);
  const dirUrl = joinWebDavUrl(baseUrl, dir);
  const fileUrl = joinWebDavUrl(baseUrl, dir, filename);

  // 1. 尝试创建目标目录（已存在时通常返回 405 / 301 / 409，忽略）
  try {
    const mkCtrl = new AbortController();
    const mkTimer = setTimeout(() => mkCtrl.abort(), 15_000);
    try {
      await safeFetch(
        dirUrl + '/',
        {
          method: 'MKCOL',
          headers: buildWebDavHeaders(settings.webdavUsername, password),
          signal: mkCtrl.signal,
        },
        0
      );
    } finally {
      clearTimeout(mkTimer);
    }
  } catch {}

  // 2. PUT 上传快照文件
  const putCtrl = new AbortController();
  const putTimer = setTimeout(() => putCtrl.abort(), 45_000);
  try {
    const putRes = await safeFetch(
      fileUrl,
      {
        method: 'PUT',
        headers: buildWebDavHeaders(settings.webdavUsername, password, {
          'Content-Type': 'application/json; charset=utf-8',
        }),
        body: new Uint8Array(jsonBuf),
        signal: putCtrl.signal,
      },
      0
    );
    if (!putRes.ok && putRes.status !== 201 && putRes.status !== 204) {
      throw new Error(`WebDAV 上传失败 (HTTP ${putRes.status})`);
    }
  } finally {
    clearTimeout(putTimer);
  }

  // 3. 尽力清理超出保留份数的远端旧快照
  let pruned = 0;
  try {
    const listCtrl = new AbortController();
    const listTimer = setTimeout(() => listCtrl.abort(), 15_000);
    let xmlText = '';
    try {
      const listRes = await safeFetch(
        dirUrl + '/',
        {
          method: 'PROPFIND',
          headers: buildWebDavHeaders(settings.webdavUsername, password, { Depth: '1' }),
          signal: listCtrl.signal,
        },
        0
      );
      if (listRes.ok || listRes.status === 207) {
        xmlText = await getBoundedResponseText(listRes, 512 * 1024);
      }
    } finally {
      clearTimeout(listTimer);
    }

    if (xmlText) {
      const foundNames = new Set<string>();
      const matches = xmlText.matchAll(/zenlink-auto-\d{8}-\d{6}(?:-[0-9a-f]{4})?\.json/g);
      for (const m of matches) {
        if (AUTO_SNAPSHOT_FILENAME_RE.test(m[0])) foundNames.add(m[0]);
      }
      const sorted = Array.from(foundNames).sort((a, b) => b.localeCompare(a));
      for (const victim of sorted.slice(keepCount)) {
        const delUrl = joinWebDavUrl(baseUrl, dir, victim);
        const delCtrl = new AbortController();
        const delTimer = setTimeout(() => delCtrl.abort(), 15_000);
        try {
          const delRes = await safeFetch(
            delUrl,
            {
              method: 'DELETE',
              headers: buildWebDavHeaders(settings.webdavUsername, password),
              signal: delCtrl.signal,
            },
            0
          );
          if (delRes.ok || delRes.status === 204) pruned++;
        } catch {} finally {
          clearTimeout(delTimer);
        }
      }
    }
  } catch {}

  return { uploadedUrl: `${dir}/${filename}`, pruned };
}

export function getAutoBackupSettings(): AutoBackupSettings {
  const rows = dbHelper.all(
    `SELECT key, value FROM system_settings
      WHERE key IN (
        'auto_backup_enabled','auto_backup_interval_days','auto_backup_keep_count','auto_backup_target','auto_backup_last_run_at',
        'auto_backup_webdav_enabled','auto_backup_webdav_url','auto_backup_webdav_username','auto_backup_webdav_password','auto_backup_webdav_dir',
        'auto_backup_encrypt_enabled','auto_backup_encrypt_password'
      )`
  ) as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  const intervalDays = Math.min(30, Math.max(1, Number(map.auto_backup_interval_days) || 7));
  const keepCount = Math.min(30, Math.max(1, Number(map.auto_backup_keep_count) || 5));
  const rawTarget = map.auto_backup_target;
  const target: 'local' | 'r2' | 'both' = rawTarget === 'r2' || rawTarget === 'both' ? rawTarget : 'local';
  return {
    enabled: map.auto_backup_enabled === 'true',
    intervalDays,
    keepCount,
    target,
    lastRunAt: map.auto_backup_last_run_at || null,
    webdavEnabled: map.auto_backup_webdav_enabled === 'true',
    webdavUrl: map.auto_backup_webdav_url || '',
    webdavUsername: map.auto_backup_webdav_username || '',
    webdavDir: sanitizeWebDavDir(map.auto_backup_webdav_dir),
    webdavHasPassword: Boolean(decryptAtRest(map.auto_backup_webdav_password || '')),
    encryptEnabled: map.auto_backup_encrypt_enabled === 'true',
    encryptHasPassword: Boolean(decryptAtRest(map.auto_backup_encrypt_password || '')),
  };
}

export async function listLocalBackupSnapshots(): Promise<Array<{ filename: string; size: number; createdAt: string }>> {
  let names: string[];
  try {
    names = await fsPromises.readdir(BACKUPS_DIR);
  } catch {
    return [];
  }
  const candidates = names.filter((name) => AUTO_SNAPSHOT_FILENAME_RE.test(name));
  const results = await Promise.allSettled(
    candidates.map(async (name) => {
      const full = resolve(BACKUPS_DIR, name);
      if (!full.startsWith(BACKUPS_DIR + sep)) return null;
      const st = await fsPromises.stat(full);
      if (!st.isFile()) return null;
      return {
        filename: name,
        size: st.size,
        createdAt: st.mtime.toISOString(),
      };
    })
  );
  const list: Array<{ filename: string; size: number; createdAt: string }> = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) list.push(r.value);
  }
  return list.sort((a, b) => b.filename.localeCompare(a.filename));
}

export function formatBackupTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export let isAutoBackupRunning = false;

export async function executeAutoBackup(opts: {
  actor?: string;
  ip?: string;
  targetOverride?: 'local' | 'r2' | 'both';
}): Promise<{
  filename: string;
  size: number;
  savedLocal: boolean;
  uploadedR2Key: string | null;
  uploadedWebDavPath: string | null;
  prunedLocal: number;
  prunedR2: number;
  prunedWebDav: number;
}> {
  if (isAutoBackupRunning) {
    throw new Error('正在执行备份任务，请稍后再试');
  }
  isAutoBackupRunning = true;
  try {
    return await executeAutoBackupInner(opts);
  } finally {
    isAutoBackupRunning = false;
  }
}

export async function executeAutoBackupInner(opts: {
  actor?: string;
  ip?: string;
  targetOverride?: 'local' | 'r2' | 'both';
}): Promise<{
  filename: string;
  size: number;
  savedLocal: boolean;
  uploadedR2Key: string | null;
  uploadedWebDavPath: string | null;
  prunedLocal: number;
  prunedR2: number;
  prunedWebDav: number;
}> {
  const settings = getAutoBackupSettings();
  const target = opts.targetOverride || settings.target;
  const payload = await buildFullBackupPayload();
  let serialized = JSON.stringify(payload);
  let isEncrypted = false;
  if (settings.encryptEnabled) {
    const encPwd = getRawBackupEncryptPassword();
    if (encPwd.length >= 6) {
      const envelope = await encryptBackupPayload(serialized, encPwd);
      serialized = JSON.stringify(envelope);
      isEncrypted = true;
    }
  }
  const jsonBuf = Buffer.from(serialized, 'utf-8');
  const suffix = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0');
  const filename = `zenlink-auto-${formatBackupTimestamp(new Date())}-${suffix}.json`;

  let savedLocal = false;
  let prunedLocal = 0;
  let uploadedR2Key: string | null = null;
  let prunedR2 = 0;
  let uploadedWebDavPath: string | null = null;
  let prunedWebDav = 0;

  if (target === 'local' || target === 'both') {
    await fsPromises.mkdir(BACKUPS_DIR, { recursive: true, mode: 0o700 });
    const targetPath = resolve(BACKUPS_DIR, filename);
    if (!targetPath.startsWith(BACKUPS_DIR + sep)) {
      throw new Error('备份快照路径非法');
    }
    const tmpBackupPath = `${targetPath}.${process.pid}.tmp`;
    try {
      await fsPromises.writeFile(tmpBackupPath, jsonBuf, { mode: 0o600 });
      await fsPromises.rename(tmpBackupPath, targetPath);
    } catch (err) {
      await fsPromises.unlink(tmpBackupPath).catch(() => {});
      throw err;
    }
    savedLocal = true;

    const existing = await listLocalBackupSnapshots();
    for (const victim of existing.slice(settings.keepCount)) {
      const victimPath = resolve(BACKUPS_DIR, victim.filename);
      if (victimPath.startsWith(BACKUPS_DIR + sep)) {
        try {
          await fsPromises.unlink(victimPath);
          prunedLocal++;
        } catch {}
      }
    }
  }

  if (target === 'r2' || target === 'both') {
    const r2Res = await uploadBackupSnapshotToR2(filename, jsonBuf, settings.keepCount);
    uploadedR2Key = r2Res.uploadedKey;
    prunedR2 = r2Res.pruned;
  }

  if (settings.webdavEnabled && settings.webdavUrl) {
    const wdRes = await uploadBackupSnapshotToWebDav(filename, jsonBuf, settings.keepCount);
    uploadedWebDavPath = wdRes.uploadedUrl;
    prunedWebDav = wdRes.pruned;
  }

  const nowIso = new Date().toISOString();
  dbHelper.run(
    "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_last_run_at', ?)",
    [nowIso]
  );
  saveDatabase();

  const detail = `快照 ${filename}（${(jsonBuf.length / 1024).toFixed(1)} KB${isEncrypted ? ' · AES-256-GCM加密' : ''}）· 本地=${savedLocal ? '是' : '否'}${uploadedR2Key ? ` · R2=${uploadedR2Key}` : ''}${uploadedWebDavPath ? ` · WebDAV=${uploadedWebDavPath}` : ''}`;
  recordAuditLog({
    action: 'auto_backup',
    status: 'success',
    actor: opts.actor || 'scheduler',
    ip: opts.ip || '127.0.0.1',
    detail,
  });
  recordSystemLog({
    category: 'runtime',
    level: 'info',
    action: 'auto_backup',
    title: '全站自动备份完成',
    detail,
  });

  return { filename, size: jsonBuf.length, savedLocal, uploadedR2Key, uploadedWebDavPath, prunedLocal, prunedR2, prunedWebDav };
}

export let autoBackupInitTimer: ReturnType<typeof setTimeout> | null = null;
export let autoBackupInterval: ReturnType<typeof setInterval> | null = null;

export async function checkAndRunScheduledAutoBackup(): Promise<void> {
  if (isAutoBackupRunning) return;
  try {
    const cfg = getAutoBackupSettings();
    if (!cfg.enabled) return;
    const intervalMs = cfg.intervalDays * 24 * 60 * 60 * 1000;
    const lastMs = cfg.lastRunAt ? new Date(cfg.lastRunAt).getTime() : 0;
    if (Number.isFinite(lastMs) && lastMs > 0 && Date.now() - lastMs < intervalMs) {
      return;
    }
    await executeAutoBackup({ actor: 'scheduler', ip: '127.0.0.1' });
  } catch (err: any) {
    const msg = err?.message || String(err);
    recordSystemLog({
      category: 'runtime',
      level: 'error',
      action: 'auto_backup',
      title: '定时自动备份失败',
      detail: msg,
    });
    try {
      const notify = getRawNotifySettings();
      if (notify.tg_enabled) {
        await sendTelegramPush('ZenLink 定时自动备份失败', `错误详情：${msg}`).catch(() => {});
      }
      if (notify.bark_enabled) {
        await sendBarkPush('ZenLink 定时自动备份失败', msg).catch(() => {});
      }
    } catch {}
  }
}

export function startAutoBackupScheduler(): void {
  stopAutoBackupScheduler();
  autoBackupInitTimer = setTimeout(() => {
    autoBackupInitTimer = null;
    checkAndRunScheduledAutoBackup().catch(() => {});
  }, 5 * 60 * 1000);
  if (autoBackupInitTimer.unref) autoBackupInitTimer.unref();

  autoBackupInterval = setInterval(() => {
    checkAndRunScheduledAutoBackup().catch(() => {});
  }, 6 * 60 * 60 * 1000);
  if (autoBackupInterval.unref) autoBackupInterval.unref();
}

export function stopAutoBackupScheduler(): void {
  if (autoBackupInitTimer) {
    clearTimeout(autoBackupInitTimer);
    autoBackupInitTimer = null;
  }
  if (autoBackupInterval) {
    clearInterval(autoBackupInterval);
    autoBackupInterval = null;
  }
}
