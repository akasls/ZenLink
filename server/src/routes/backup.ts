import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { createReadStream, promises as fsPromises } from 'fs';
import { resolve, sep } from 'path';
import dbHelper, { saveDatabase, DATA_DIR, DB_PATH, cleanupStaleDbTmpFiles } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { bumpCacheVersion } from '../utils/cache.js';
import { isSafeUrl, safeFetch, getBoundedResponseText } from '../services/meta-scraper.js';
import { validateR2Settings, uploadBackupSnapshotToR2 } from '../utils/s3.js';
import { recordAuditLog } from '../services/audit-service.js';
import { recordSystemLog } from '../services/system-log-service.js';
import { getRawNotifySettings, sendTelegramPush, sendBarkPush } from '../services/reminder-service.js';
import {
  encryptAtRest,
  decryptAtRest,
  encryptBackupPayload,
  decryptBackupPayload,
  type EncryptedBackupEnvelope,
} from '../utils/crypto-at-rest.js';

const UPLOADS_DIR = resolve(DATA_DIR, 'uploads');
const IMGBED_DIR = resolve(DATA_DIR, 'imgbed');
const CLIPBOARD_DIR = resolve(DATA_DIR, 'clipboard');
const BACKUPS_DIR = resolve(DATA_DIR, 'backups');
const FAVICONS_DIR = resolve(DATA_DIR, 'favicons');
const FAVICONS_PRIVATE_DIR = resolve(DATA_DIR, 'favicons_private');
const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]{1,180}$/;
const AUTO_SNAPSHOT_FILENAME_RE = /^zenlink-auto-\d{8}-\d{6}(?:-[0-9a-f]{4})?\.json$/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const FORBIDDEN_RESTORE_EXTS = new Set(['html', 'htm', 'xhtml', 'mhtml', 'js', 'mjs', 'cjs']);
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const ALLOWED_SYSTEM_KEYS = new Set([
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
const ALLOWED_STORAGE_KEYS = new Set([
  'storage_type',
  'r2_account_id',
  'r2_access_key_id',
  'r2_secret_access_key',
  'r2_bucket_name',
  'r2_public_domain',
]);
const ALLOWED_AI_KEYS = new Set([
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
const ALLOWED_NOTIFY_KEYS = new Set([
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
const ALLOWED_IMGBED_MIMES = new Set([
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

const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_FILES_BYTES = 42 * 1024 * 1024;

function isSafeRestoreFilename(name: string, disallowSvg = false): boolean {
  if (!name || name === '.gitkeep' || name.includes('..')) return false;
  if (!SAFE_FILENAME_REGEX.test(name) || WINDOWS_RESERVED.test(name)) return false;
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  if (FORBIDDEN_RESTORE_EXTS.has(ext)) return false;
  if (disallowSvg && (ext === 'svg' || ext === 'svgz')) return false;
  return true;
}

function isMaskedPlaceholder(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  return val.includes('••••');
}

function isSafeHttpUrl(val: unknown): boolean {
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

function isSafeFaviconUrl(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const v = val.trim();
  if (!v) return true;
  if (/[\r\n"')]/.test(v)) return false;
  if (v.startsWith('/') && !v.startsWith('//') && !v.includes('..')) return true;
  if (/^https?:\/\//i.test(v)) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v)) {
    return true;
  }
  return false;
}

function isSafeImgbedUrl(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const v = val.trim();
  if (!v || /[\r\n"'<>]/.test(v)) return false;
  if (v.startsWith('/api/imgbed/') && !v.includes('..')) return true;
  return isSafeUrl(v);
}

function sanitizeImgbedProfileConfig(rawConfig: unknown, profileName: string): string {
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

async function collectDirectoryFiles(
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

async function restoreDirectoryFiles(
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

const kvRowSchema = z.object({
  key: z.string().min(1).max(200),
  value: z.string().max(200000),
  updated_at: z.string().max(64).optional(),
});

const fileEntrySchema = z.object({
  filename: z.string().min(1).max(180),
  base64: z.string().max(30 * 1024 * 1024),
});

const fullBackupImportSchema = z.object({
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

async function buildFullBackupPayload() {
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

function sanitizeWebDavDir(raw: unknown): string {
  const s = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!s) return 'zenlink-backups';
  const segments = s
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => Boolean(seg) && seg !== '.' && seg !== '..' && !/[<>:"|?*\x00-\x1f]/.test(seg));
  return segments.length ? segments.join('/').slice(0, 120) : 'zenlink-backups';
}

function getRawWebDavPassword(): string {
  const row = dbHelper.get("SELECT value FROM system_settings WHERE key = 'auto_backup_webdav_password'") as
    | { value?: string }
    | undefined;
  return decryptAtRest(row?.value || '');
}

function getRawBackupEncryptPassword(): string {
  const row = dbHelper.get("SELECT value FROM system_settings WHERE key = 'auto_backup_encrypt_password'") as
    | { value?: string }
    | undefined;
  return decryptAtRest(row?.value || '');
}

function buildWebDavHeaders(username: string, password: string, extra?: Record<string, string>): Record<string, string> {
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

function joinWebDavUrl(baseUrl: string, ...parts: string[]): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const encodedParts = parts
    .flatMap((p) => p.split('/'))
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg));
  return encodedParts.length ? `${cleanBase}/${encodedParts.join('/')}` : cleanBase;
}

async function uploadBackupSnapshotToWebDav(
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

async function listLocalBackupSnapshots(): Promise<Array<{ filename: string; size: number; createdAt: string }>> {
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

function formatBackupTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

let isAutoBackupRunning = false;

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

async function executeAutoBackupInner(opts: {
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

export default async function backupRoutes(fastify: FastifyInstance): Promise<void> {
  // 1. 导出当前项目完整备份（全库业务数据 + 配置 + 本地上传/图床文件，排除登录认证凭据与内部密钥）
  fastify.get('/api/backup/export', { preHandler: [requireAuth] }, async (request: FastifyRequest) => {
    const payload = await buildFullBackupPayload();

    const exportDetail = `导出全站完整备份（书签 ${payload.data.bookmarks.length}、笔记 ${payload.data.notes.length}、闪传 ${payload.data.clipboard_items.length}）`;
    recordAuditLog({
      action: 'backup_export',
      status: 'success',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip || 'unknown',
      detail: exportDetail,
    });
    recordSystemLog({
      category: 'runtime',
      level: 'info',
      action: 'backup_export',
      title: '导出全站完整备份',
      detail: exportDetail,
    });

    return payload;
  });

  // 1.5 定时自动备份设置与本地滚动快照管理（严格管理员会话鉴权，API Key 已被 /api/backup/* 黑名单拦截）
  // 1.5 导出端到端加密的完整项目备份（AES-256-GCM + PBKDF2-SHA256 210k 迭代）
  fastify.post('/api/backup/export-encrypted', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const schema = z.object({
      password: z.string().min(6, '备份加密口令长度至少 6 位').max(200),
    });
    const parsed = schema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '请输入至少 6 位加密口令' });
    }
    const payload = await buildFullBackupPayload();
    const envelope = await encryptBackupPayload(JSON.stringify(payload), parsed.data.password);
    recordAuditLog({
      action: 'backup_export_encrypted',
      status: 'success',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip || 'unknown',
      detail: `导出端到端加密全站备份（书签 ${payload.data.bookmarks.length}、笔记 ${payload.data.notes.length}、片段 ${payload.data.snippets.length}）`,
    });
    return envelope;
  });

  const autoBackupSettingsSchema = z.object({
    enabled: z.boolean().optional(),
    intervalDays: z.number().int().min(1).max(30).optional(),
    keepCount: z.number().int().min(1).max(30).optional(),
    target: z.enum(['local', 'r2', 'both']).optional(),
    webdavEnabled: z.boolean().optional(),
    webdavUrl: z.string().trim().max(500).optional(),
    webdavUsername: z.string().trim().max(200).optional(),
    webdavPassword: z.string().max(300).optional(),
    webdavDir: z.string().trim().max(160).optional(),
    encryptEnabled: z.boolean().optional(),
    encryptPassword: z.string().max(200).optional(),
  });

  fastify.get('/api/backup/auto-settings', { preHandler: [requireAuth] }, async () => {
    return {
      settings: getAutoBackupSettings(),
      snapshots: await listLocalBackupSnapshots(),
    };
  });

  fastify.post('/api/backup/auto-settings', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = autoBackupSettingsSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '自动备份参数不合法' });
    }
    const d = parsed.data;
    if (d.webdavUrl !== undefined && d.webdavUrl !== '' && !isSafeUrl(d.webdavUrl)) {
      return reply.status(400).send({ error: 'WebDAV 地址不合法或属于受保护内网/环回地址' });
    }
    if (d.enabled !== undefined) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_enabled', ?)", [String(d.enabled)]);
    }
    if (d.intervalDays !== undefined) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_interval_days', ?)", [String(d.intervalDays)]);
    }
    if (d.keepCount !== undefined) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_keep_count', ?)", [String(d.keepCount)]);
    }
    if (d.target !== undefined) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_target', ?)", [d.target]);
    }
    if (d.webdavEnabled !== undefined) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_webdav_enabled', ?)", [String(d.webdavEnabled)]);
    }
    const prevAutoSettings = getAutoBackupSettings();
    const hasNewWebdavPass =
      d.webdavPassword !== undefined && d.webdavPassword !== '' && !d.webdavPassword.includes('••••');
    if (d.webdavUrl !== undefined) {
      let originChanged = false;
      if (prevAutoSettings.webdavUrl && d.webdavUrl) {
        try {
          originChanged = new URL(prevAutoSettings.webdavUrl).origin !== new URL(d.webdavUrl).origin;
        } catch {
          originChanged = prevAutoSettings.webdavUrl !== d.webdavUrl;
        }
      }
      if (originChanged && !hasNewWebdavPass && getRawWebDavPassword()) {
        return reply.status(400).send({ error: '更改 WebDAV 服务地址时请重新输入密码，禁止将旧密码跨源复用' });
      }
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_webdav_url', ?)", [d.webdavUrl]);
    }
    if (d.webdavUsername !== undefined) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_webdav_username', ?)", [d.webdavUsername]);
    }
    if (d.webdavDir !== undefined) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_webdav_dir', ?)", [sanitizeWebDavDir(d.webdavDir)]);
    }
    if (hasNewWebdavPass) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_webdav_password', ?)", [
        encryptAtRest(d.webdavPassword!),
      ]);
    }
    if (d.encryptEnabled !== undefined) {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_encrypt_enabled', ?)", [
        String(d.encryptEnabled),
      ]);
    }
    if (d.encryptPassword !== undefined && d.encryptPassword !== '' && !d.encryptPassword.includes('••••')) {
      if (d.encryptPassword.length < 6) {
        return reply.status(400).send({ error: '自动备份加密口令长度至少 6 位' });
      }
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auto_backup_encrypt_password', ?)", [
        encryptAtRest(d.encryptPassword),
      ]);
    }
    saveDatabase();
    return {
      success: true,
      settings: getAutoBackupSettings(),
      snapshots: await listLocalBackupSnapshots(),
    };
  });

  const webdavTestSchema = z.object({
    webdavUrl: z.string().trim().min(1, '请输入 WebDAV 服务地址').max(500),
    webdavUsername: z.string().trim().max(200).optional(),
    webdavPassword: z.string().max(300).optional(),
  });

  fastify.post('/api/backup/webdav-test', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = webdavTestSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数不合法' });
    }
    const { webdavUrl, webdavUsername, webdavPassword } = parsed.data;
    if (!isSafeUrl(webdavUrl)) {
      return reply.status(400).send({ error: 'WebDAV 地址不合法或属于受保护内网/环回地址' });
    }
    const storedAuto = getAutoBackupSettings();
    const effectiveUser = webdavUsername ?? storedAuto.webdavUsername;
    const isReusingStoredPass = !webdavPassword || webdavPassword.includes('••••');
    let effectivePass = '';
    if (isReusingStoredPass) {
      const storedPass = getRawWebDavPassword();
      if (storedPass && storedAuto.webdavUrl) {
        let sameOrigin = false;
        try {
          sameOrigin = new URL(storedAuto.webdavUrl).origin === new URL(webdavUrl).origin;
        } catch {}
        if (!sameOrigin) {
          return reply.status(400).send({ error: '测试其他域名的 WebDAV 服务时请显式提供对应密码，禁止跨源复用已保存密码' });
        }
        effectivePass = storedPass;
      }
    } else {
      effectivePass = webdavPassword;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await safeFetch(
        webdavUrl,
        {
          method: 'PROPFIND',
          headers: buildWebDavHeaders(effectiveUser, effectivePass, { Depth: '0' }),
          signal: ctrl.signal,
        },
        0
      );
      if (res.ok || res.status === 207) {
        return { success: true, status: res.status };
      }
      if (res.status === 401 || res.status === 403) {
        return reply.status(400).send({ error: `WebDAV 鉴权失败 (HTTP ${res.status})，请检查账号或应用专用密码` });
      }
      return reply.status(400).send({ error: `WebDAV 连接返回异常状态 (HTTP ${res.status})` });
    } catch (err: any) {
      return reply.status(400).send({
        error: err?.name === 'AbortError' ? 'WebDAV 连接超时' : 'WebDAV 连接失败，请检查地址与凭证',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  fastify.post('/api/backup/auto-run', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const result = await executeAutoBackup({
        actor: (request.user as any)?.username || 'admin',
        ip: request.ip || 'unknown',
      });
      return {
        success: true,
        result,
        settings: getAutoBackupSettings(),
        snapshots: await listLocalBackupSnapshots(),
      };
    } catch (err: any) {
      const msg = err?.message || '自动备份执行失败';
      recordSystemLog({
        category: 'runtime',
        level: 'error',
        action: 'auto_backup',
        title: '全站自动备份失败',
        detail: msg,
      });
      return reply.status(400).send({ error: msg });
    }
  });

  fastify.get('/api/backup/snapshots/:filename', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { filename } = request.params as { filename: string };
    if (!AUTO_SNAPSHOT_FILENAME_RE.test(filename)) {
      return reply.status(400).send({ error: '无效的快照文件名' });
    }
    const full = resolve(BACKUPS_DIR, filename);
    if (!full.startsWith(BACKUPS_DIR + sep)) {
      return reply.status(404).send({ error: '备份快照不存在' });
    }
    let st;
    try {
      st = await fsPromises.stat(full);
    } catch {
      return reply.status(404).send({ error: '备份快照不存在' });
    }
    if (!st.isFile()) {
      return reply.status(404).send({ error: '备份快照不存在' });
    }
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Length', String(st.size))
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(createReadStream(full));
  });

  fastify.delete('/api/backup/snapshots/:filename', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { filename } = request.params as { filename: string };
    if (!AUTO_SNAPSHOT_FILENAME_RE.test(filename)) {
      return reply.status(400).send({ error: '无效的快照文件名' });
    }
    const full = resolve(BACKUPS_DIR, filename);
    if (!full.startsWith(BACKUPS_DIR + sep)) {
      return reply.status(404).send({ error: '备份快照不存在' });
    }
    try {
      await fsPromises.unlink(full);
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return reply.status(404).send({ error: '备份快照不存在' });
      }
      return reply.status(500).send({ error: '删除备份快照失败' });
    }
    return { success: true, snapshots: await listLocalBackupSnapshots() };
  });

  // 2. 还原完整项目备份（自动支持明文与 AES-256-GCM 端到端加密备份，事务内原子覆盖业务数据与系统配置）
  fastify.post(
    '/api/backup/import',
    { preHandler: [requireAuth], bodyLimit: 72 * 1024 * 1024 },
    async (request: FastifyRequest, reply: FastifyReply) => {
      let rawBody: any = request.body;
      if (rawBody && typeof rawBody === 'object' && rawBody.format === 'zenlink-encrypted-backup') {
        const headerPwd = typeof request.headers['x-backup-password'] === 'string'
          ? decodeURIComponent(request.headers['x-backup-password'])
          : '';
        const bodyPwd = typeof rawBody.decryptPassword === 'string' ? rawBody.decryptPassword : '';
        const pwd = headerPwd || bodyPwd;
        try {
          const decryptedJson = await decryptBackupPayload(rawBody as EncryptedBackupEnvelope, pwd);
          rawBody = JSON.parse(decryptedJson);
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || '加密备份解密失败，请检查口令' });
        }
      }

      const parsed = fullBackupImportSchema.safeParse(rawBody);
      if (!parsed.success) {
        return reply.status(400).send({
          error: parsed.error.issues[0]?.message || '完整备份文件格式无效',
          details: parsed.error.issues,
        });
      }

      const { data, files } = parsed.data;
      const warnings: string[] = [];

      // 安全预校验（在清空/覆盖数据库之前执行，防止 SSRF/XSS/配置污染或半途失败破坏现有数据）
      const cleanSystemSettings: Array<{ key: string; value: string }> = [];
      for (const r of data.system_settings) {
        if (!ALLOWED_SYSTEM_KEYS.has(r.key)) continue;
        const val = String(r.value ?? '');
        if ((r.key === 'site_logo' || r.key === 'search_bg_image') && !isSafeFaviconUrl(val)) {
          return reply.status(400).send({ error: `系统设置 ${r.key} 包含不合法或危险 URL` });
        }
        if (r.key === 'theme_primary_color' && val.trim() !== '' && !/^#[0-9a-fA-F]{3,8}$/.test(val.trim())) {
          return reply.status(400).send({ error: '系统设置 theme_primary_color 格式不合法' });
        }
        if (r.key === 'default_engine' && val.trim() !== '' && !/^[a-zA-Z0-9_-]{1,32}$/.test(val.trim())) {
          return reply.status(400).send({ error: '系统设置 default_engine 不在允许范围内' });
        }
        if (r.key === 'search_engines' && val.trim() !== '') {
          try {
            const parsedEngines = JSON.parse(val);
            if (!Array.isArray(parsedEngines) || parsedEngines.length === 0 || parsedEngines.length > 10) {
              return reply.status(400).send({ error: '系统设置 search_engines 格式不合法' });
            }
            for (const item of parsedEngines) {
              if (
                !item ||
                typeof item !== 'object' ||
                typeof (item as any).id !== 'string' ||
                !/^[a-zA-Z0-9_-]{1,32}$/.test((item as any).id) ||
                typeof (item as any).name !== 'string' ||
                !(item as any).name.trim() ||
                typeof (item as any).url !== 'string' ||
                !/^https?:\/\//i.test((item as any).url.trim())
              ) {
                return reply.status(400).send({ error: '系统设置 search_engines 包含非法项' });
              }
            }
          } catch {
            return reply.status(400).send({ error: '系统设置 search_engines JSON 解析失败' });
          }
        }
        if (r.key === 'search_bg_mode' && val.trim() !== '' && !['dynamic', 'custom_image'].includes(val.trim())) {
          return reply.status(400).send({ error: '系统设置 search_bg_mode 不在允许范围内' });
        }
        if (r.key === 'tg_login_enabled' && val.trim() !== '' && !['true', 'false'].includes(val.trim())) {
          return reply.status(400).send({ error: '系统设置 tg_login_enabled 格式不合法' });
        }
        if (r.key === 'tg_bot_commands_enabled' && val.trim() !== '' && !['true', 'false'].includes(val.trim())) {
          return reply.status(400).send({ error: '系统设置 tg_bot_commands_enabled 格式不合法' });
        }
        if (r.key === 'login_alert_enabled' && val.trim() !== '' && !['true', 'false'].includes(val.trim())) {
          return reply.status(400).send({ error: '系统设置 login_alert_enabled 格式不合法' });
        }
        if (r.key === 'deadlink_check_enabled' && val.trim() !== '' && !['true', 'false'].includes(val.trim())) {
          return reply.status(400).send({ error: '系统设置 deadlink_check_enabled 格式不合法' });
        }
        if (r.key === 'deadlink_check_interval_days' && val.trim() !== '') {
          const days = Number(val.trim());
          if (!Number.isInteger(days) || days < 1 || days > 30) {
            return reply.status(400).send({ error: '系统设置 deadlink_check_interval_days 超出合法范围 (1~30)' });
          }
        }
        if (r.key === 'temp_session_minutes' && val.trim() !== '') {
          const mins = Number(val.trim());
          if (!Number.isInteger(mins) || mins < 5 || mins > 10080) {
            return reply.status(400).send({ error: '系统设置 temp_session_minutes 超出合法范围 (5~10080)' });
          }
        }
        if (r.key === 'preferred_login_method' && val.trim() !== '' && !['password', 'passkey', 'telegram'].includes(val.trim())) {
          return reply.status(400).send({ error: '系统设置 preferred_login_method 不在允许范围内' });
        }
        if (r.key === 'auto_backup_enabled' && val.trim() !== '' && !['true', 'false'].includes(val.trim())) {
          return reply.status(400).send({ error: '系统设置 auto_backup_enabled 格式不合法' });
        }
        if (r.key === 'auto_backup_interval_days' && val.trim() !== '') {
          const days = Number(val.trim());
          if (!Number.isInteger(days) || days < 1 || days > 30) {
            return reply.status(400).send({ error: '系统设置 auto_backup_interval_days 超出合法范围 (1~30)' });
          }
        }
        if (r.key === 'auto_backup_keep_count' && val.trim() !== '') {
          const cnt = Number(val.trim());
          if (!Number.isInteger(cnt) || cnt < 1 || cnt > 30) {
            return reply.status(400).send({ error: '系统设置 auto_backup_keep_count 超出合法范围 (1~30)' });
          }
        }
        if (r.key === 'auto_backup_target' && val.trim() !== '' && !['local', 'r2', 'both'].includes(val.trim())) {
          return reply.status(400).send({ error: '系统设置 auto_backup_target 不在允许范围内' });
        }
        cleanSystemSettings.push({ key: r.key, value: val });
      }

      const cleanStorageMap: Record<string, string> = {};
      for (const r of data.storage_settings) {
        if (!ALLOWED_STORAGE_KEYS.has(r.key)) continue;
        const val = String(r.value ?? '');
        if (r.key === 'r2_secret_access_key' && isMaskedPlaceholder(val)) continue;
        cleanStorageMap[r.key] = val;
      }
      if (cleanStorageMap.storage_type && !['local', 'r2'].includes(cleanStorageMap.storage_type)) {
        return reply.status(400).send({ error: '不支持的存储驱动类型' });
      }
      const r2Validation = validateR2Settings({
        r2_account_id: cleanStorageMap.r2_account_id,
        r2_bucket_name: cleanStorageMap.r2_bucket_name,
        r2_public_domain: cleanStorageMap.r2_public_domain,
      });
      if (!r2Validation.valid) {
        return reply.status(400).send({ error: r2Validation.error || '存储设置 R2 参数不合法' });
      }

      const cleanAiSettings: Array<{ key: string; value: string }> = [];
      for (const r of data.ai_settings) {
        if (!ALLOWED_AI_KEYS.has(r.key)) continue;
        const val = String(r.value ?? '');
        if (r.key === 'api_key' && isMaskedPlaceholder(val)) continue;
        if (r.key === 'base_url' && val.trim() !== '' && !isSafeUrl(val.trim())) {
          return reply.status(400).send({ error: 'AI 接口 base_url 指向了非法或受保护的内网/环回地址' });
        }
        cleanAiSettings.push({ key: r.key, value: val });
      }

      const cleanNotifySettings: Array<{ key: string; value: string; updated_at: string | null }> = [];
      for (const r of data.reminder_notify_settings) {
        if (!ALLOWED_NOTIFY_KEYS.has(r.key)) continue;
        const val = String(r.value ?? '');
        if ((r.key === 'tg_bot_token' || r.key === 'bark_url') && isMaskedPlaceholder(val)) continue;
        if (r.key === 'tg_api_base' && val.trim() !== '' && !isSafeUrl(val.trim())) {
          return reply.status(400).send({ error: 'Telegram API 地址不合法或指向内网/环回地址' });
        }
        if (r.key === 'bark_url' && val.trim() !== '' && !isSafeUrl(val.trim())) {
          return reply.status(400).send({ error: 'Bark 推送地址不合法或指向内网/环回地址' });
        }
        if (r.key === 'public_base_url' && val.trim() !== '') {
          const rawPub = val.trim();
          let pubUrl: URL | null = null;
          try {
            pubUrl = new URL(rawPub);
          } catch {}
          if (!pubUrl || (pubUrl.protocol !== 'http:' && pubUrl.protocol !== 'https:') || /[<>"'\s]/.test(rawPub)) {
            return reply.status(400).send({ error: '通知回调地址仅支持安全的 http:// 或 https:// 协议' });
          }
        }
        cleanNotifySettings.push({ key: r.key, value: val, updated_at: r.updated_at || null });
      }

      const validatedProfiles: Array<{
        id: string;
        name: string;
        provider: 'local' | 'r2' | 'telegram' | 'custom';
        is_default: number;
        enabled: number;
        sort_order: number;
        config: string;
        created_at: string | null;
        updated_at: string | null;
      }> = [];
      for (const p of data.image_host_profiles) {
        if (!p.id || !p.name || !p.provider) continue;
        const prov = String(p.provider);
        if (prov !== 'local' && prov !== 'r2' && prov !== 'telegram' && prov !== 'custom') {
          return reply.status(400).send({ error: `图床渠道「${String(p.name)}」类型不合法` });
        }
        let cfgStr = '{}';
        try {
          cfgStr = sanitizeImgbedProfileConfig(p.config, String(p.name));
        } catch (err: any) {
          return reply.status(400).send({ error: err?.message || '图床渠道配置存在安全风险' });
        }
        validatedProfiles.push({
          id: String(p.id).slice(0, 64),
          name: String(p.name).slice(0, 80),
          provider: prov,
          is_default: p.is_default ? 1 : 0,
          enabled: p.enabled === 0 || p.enabled === false ? 0 : 1,
          sort_order: Number(p.sort_order) || 0,
          config: cfgStr,
          created_at: p.created_at || null,
          updated_at: p.updated_at || null,
        });
      }

      const summary = {
        categories: 0,
        bookmarks: 0,
        noteCategories: 0,
        notes: 0,
        aiConversations: 0,
        aiMessages: 0,
        imgbedItems: 0,
        reminders: 0,
        filesRestored: 0,
      };

      const hasCustomPluginsField = Boolean(
        rawBody &&
          typeof rawBody === 'object' &&
          rawBody.data &&
          typeof rawBody.data === 'object' &&
          Object.prototype.hasOwnProperty.call(rawBody.data, 'custom_plugins') &&
          Array.isArray(rawBody.data.custom_plugins)
      );

      dbHelper.transaction(() => {
        // 按外键依赖从子表到父表安全清空现有业务数据
        dbHelper.run('DELETE FROM ai_messages');
        dbHelper.run('DELETE FROM ai_conversations');
        dbHelper.run('DELETE FROM ai_projects');
        dbHelper.run('DELETE FROM note_shares');
        dbHelper.run('DELETE FROM notes');
        dbHelper.run('DELETE FROM note_categories');
        dbHelper.run('DELETE FROM bookmarks');
        dbHelper.run('DELETE FROM categories');
        dbHelper.run('DELETE FROM image_host_items');
        dbHelper.run('DELETE FROM image_host_categories');
        dbHelper.run('DELETE FROM image_host_profiles');
        dbHelper.run('DELETE FROM reminders');
        dbHelper.run('DELETE FROM clipboard_items');
        dbHelper.run('DELETE FROM snippets');
        if (hasCustomPluginsField) {
          dbHelper.run('DELETE FROM custom_plugin_storage');
          dbHelper.run('DELETE FROM custom_plugins');
        }
        dbHelper.run("DELETE FROM system_settings WHERE key NOT LIKE 'internal_%'");
        dbHelper.run('DELETE FROM storage_settings');
        dbHelper.run('DELETE FROM ai_settings');
        dbHelper.run("DELETE FROM reminder_notify_settings WHERE key NOT LIKE 'internal_%'");

        for (const r of cleanSystemSettings) {
          dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [r.key, r.value]);
        }
        for (const [k, v] of Object.entries(cleanStorageMap)) {
          const stored = k === 'r2_secret_access_key' ? encryptAtRest(v) : v;
          dbHelper.run('INSERT OR REPLACE INTO storage_settings (key, value) VALUES (?, ?)', [k, stored]);
        }
        for (const r of cleanAiSettings) {
          const stored = r.key === 'api_key' ? encryptAtRest(r.value) : r.value;
          dbHelper.run('INSERT OR REPLACE INTO ai_settings (key, value) VALUES (?, ?)', [r.key, stored]);
        }
        for (const r of cleanNotifySettings) {
          const stored = r.key === 'tg_bot_token' || r.key === 'bark_url' ? encryptAtRest(r.value) : r.value;
          dbHelper.run(
            `INSERT OR REPLACE INTO reminder_notify_settings (key, value, updated_at) VALUES (?, ?, COALESCE(?, datetime('now')))`,
            [r.key, stored, r.updated_at]
          );
        }

        // 书签分类（先一级后二级）
        const validCategoryIds = new Set<number>();
        const orderedCats = [...data.categories].sort((a, b) => {
          const ap = a.parent_id == null ? 0 : 1;
          const bp = b.parent_id == null ? 0 : 1;
          if (ap !== bp) return ap - bp;
          return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
        });
        for (const c of orderedCats) {
          const cid = Number(c.id);
          if (!Number.isInteger(cid) || cid <= 0 || !c.name) continue;
          const parentId =
            c.parent_id != null && validCategoryIds.has(Number(c.parent_id)) ? Number(c.parent_id) : null;
          dbHelper.run(
            `INSERT INTO categories (id, name, icon, sort_order, is_private, parent_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              cid,
              String(c.name).trim().slice(0, 50),
              String(c.icon || 'pi pi-folder').slice(0, 100),
              Number.isFinite(Number(c.sort_order)) ? Number(c.sort_order) : 0,
              c.is_private ? 1 : 0,
              parentId,
              c.created_at || null,
              c.updated_at || null,
            ]
          );
          validCategoryIds.add(cid);
          summary.categories++;
        }

        // 书签（严格保留导出顺序与 sort_order）
        const orderedBms = data.bookmarks.map((b, idx) => ({ b, idx }));
        orderedBms.forEach(({ b, idx }) => {
          if (!isSafeHttpUrl(b.url) || !b.title) {
            warnings.push(`跳过无效书签: ${String(b.title || b.url || '未知').slice(0, 40)}`);
            return;
          }
          const catId = b.category_id != null && validCategoryIds.has(Number(b.category_id)) ? Number(b.category_id) : null;
          const cleanBackup = b.backup_url && isSafeHttpUrl(b.backup_url) ? String(b.backup_url).trim() : null;
          const cleanFavicon = isSafeFaviconUrl(b.favicon) ? String(b.favicon || '').trim() : '';
          const sortOrder = idx + 1;

          const safeStatus = b.status === 'online' || b.status === 'offline' ? b.status : 'unknown';

          const idVal = Number(b.id);
          if (Number.isInteger(idVal) && idVal > 0) {
            dbHelper.run(
              `INSERT INTO bookmarks (id, title, description, url, backup_url, favicon, category_id, is_private, sort_order, status, last_check_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
              [
                idVal,
                String(b.title).trim().slice(0, 200),
                String(b.description || '').slice(0, 500),
                String(b.url).trim().slice(0, 2048),
                cleanBackup,
                cleanFavicon,
                catId,
                b.is_private ? 1 : 0,
                sortOrder,
                safeStatus,
                b.last_check_at || null,
                b.created_at || null,
                b.updated_at || null,
              ]
            );
          } else {
            dbHelper.run(
              `INSERT INTO bookmarks (title, description, url, backup_url, favicon, category_id, is_private, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                String(b.title).trim().slice(0, 200),
                String(b.description || '').slice(0, 500),
                String(b.url).trim().slice(0, 2048),
                cleanBackup,
                cleanFavicon,
                catId,
                b.is_private ? 1 : 0,
                sortOrder,
              ]
            );
          }
          summary.bookmarks++;
        });

        // 笔记分类与笔记、分享
        const validNoteCatIds = new Set<number>();
        for (const nc of data.note_categories) {
          const idVal = Number(nc.id);
          if (!Number.isInteger(idVal) || idVal <= 0 || !nc.name) continue;
          dbHelper.run(
            `INSERT INTO note_categories (id, name, icon, sort_order, created_at)
             VALUES (?, ?, ?, ?, COALESCE(?, datetime('now')))`,
            [
              idVal,
              String(nc.name).trim().slice(0, 60),
              String(nc.icon || 'pi pi-folder').slice(0, 100),
              Number(nc.sort_order) || 0,
              nc.created_at || null,
            ]
          );
          validNoteCatIds.add(idVal);
          summary.noteCategories++;
        }

        const validNoteIds = new Set<number>();
        for (const n of data.notes) {
          const idVal = Number(n.id);
          if (!Number.isInteger(idVal) || idVal <= 0) continue;
          const catId = n.category_id != null && validNoteCatIds.has(Number(n.category_id)) ? Number(n.category_id) : null;
          const tagsStr = typeof n.tags === 'string' ? n.tags : JSON.stringify(Array.isArray(n.tags) ? n.tags : []);
          dbHelper.run(
            `INSERT INTO notes (id, title, content, category_id, is_pinned, sort_order, tags, is_encrypted, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              idVal,
              String(n.title || '未命名笔记').slice(0, 200),
              String(n.content || ''),
              catId,
              n.is_pinned ? 1 : 0,
              Number(n.sort_order) || 0,
              tagsStr,
              n.is_encrypted ? 1 : 0,
              n.created_at || null,
              n.updated_at || null,
            ]
          );
          validNoteIds.add(idVal);
          summary.notes++;
        }

        for (const sh of data.note_shares) {
          const noteId = Number(sh.note_id);
          if (!sh.id || !validNoteIds.has(noteId)) continue;
          dbHelper.run(
            `INSERT INTO note_shares (id, note_id, password, expires_at, burn_after_reading, views_count, created_at)
             VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
            [
              String(sh.id).slice(0, 64),
              noteId,
              sh.password ?? null,
              sh.expires_at ?? null,
              sh.burn_after_reading ? 1 : 0,
              Number(sh.views_count) || 0,
              sh.created_at || null,
            ]
          );
        }

        // AI 项目、会话与消息
        const validProjectIds = new Set<string>();
        for (const p of data.ai_projects) {
          if (!p.id || !p.name) continue;
          const pid = String(p.id);
          dbHelper.run(
            `INSERT INTO ai_projects (id, name, icon, description, created_at, updated_at)
             VALUES (?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              pid,
              String(p.name).slice(0, 100),
              String(p.icon || 'pi pi-folder').slice(0, 100),
              String(p.description || ''),
              p.created_at || null,
              p.updated_at || null,
            ]
          );
          validProjectIds.add(pid);
        }

        const validConvIds = new Set<string>();
        for (const conv of data.ai_conversations) {
          if (!conv.id) continue;
          const cid = String(conv.id);
          const projId = conv.project_id && validProjectIds.has(String(conv.project_id)) ? String(conv.project_id) : null;
          dbHelper.run(
            `INSERT INTO ai_conversations (id, title, model, role_id, icon, project_id, is_pinned, is_archived, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              cid,
              String(conv.title || '新对话').slice(0, 200),
              String(conv.model || ''),
              String(conv.role_id || 'default'),
              String(conv.icon || ''),
              projId,
              conv.is_pinned ? 1 : 0,
              conv.is_archived ? 1 : 0,
              conv.created_at || null,
              conv.updated_at || null,
            ]
          );
          validConvIds.add(cid);
          summary.aiConversations++;
        }

        for (const msg of data.ai_messages) {
          const cid = String(msg.conversation_id || '');
          if (!cid || !validConvIds.has(cid)) continue;
          const role = msg.role === 'user' || msg.role === 'assistant' || msg.role === 'system' ? msg.role : 'user';
          dbHelper.run(
            `INSERT INTO ai_messages (conversation_id, role, content, created_at)
             VALUES (?, ?, ?, COALESCE(?, datetime('now')))`,
            [cid, role, String(msg.content || ''), msg.created_at || null]
          );
          summary.aiMessages++;
        }

        // 图床渠道、分类与图片条目（凭据配置统一静态加密落库）
        for (const p of validatedProfiles) {
          dbHelper.run(
            `INSERT INTO image_host_profiles (id, name, provider, is_default, enabled, sort_order, config, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              p.id,
              p.name,
              p.provider,
              p.is_default,
              p.enabled,
              p.sort_order,
              encryptAtRest(p.config),
              p.created_at,
              p.updated_at,
            ]
          );
        }

        const validImgCatIds = new Set<number>();
        for (const ic of data.image_host_categories) {
          const cid = Number(ic.id);
          if (!Number.isInteger(cid) || cid <= 0 || !ic.name) continue;
          dbHelper.run(
            `INSERT INTO image_host_categories (id, name, sort_order, created_at)
             VALUES (?, ?, ?, COALESCE(?, datetime('now')))`,
            [cid, String(ic.name).slice(0, 60), Number(ic.sort_order) || 0, ic.created_at || null]
          );
          validImgCatIds.add(cid);
        }

        const VALID_PROVIDERS = new Set(['local', 'r2', 'telegram', 'custom']);
        for (const item of data.image_host_items) {
          if (!item.id || !item.filename || !item.url || !isSafeImgbedUrl(item.url)) {
            warnings.push(`跳过无效图床记录: ${String(item.filename || item.id || '未知').slice(0, 40)}`);
            continue;
          }
          const catId = item.category_id != null && validImgCatIds.has(Number(item.category_id)) ? Number(item.category_id) : null;
          const itemProvider = VALID_PROVIDERS.has(String(item.provider)) ? String(item.provider) : 'local';
          const rawMime = String(item.mime_type || 'application/octet-stream').split(';')[0].trim().toLowerCase().replace(/[\r\n]/g, '');
          const safeMime = ALLOWED_IMGBED_MIMES.has(rawMime) ? rawMime : 'application/octet-stream';
          const safeStorageKey = String(item.storage_key || '').replace(/\.\.|[\\\r\n]/g, '');

          let rawReplicas: any[] = [];
          try {
            rawReplicas = typeof item.replicas === 'string' ? JSON.parse(item.replicas) : (Array.isArray(item.replicas) ? item.replicas : []);
          } catch {}
          const safeReplicas = Array.isArray(rawReplicas)
            ? rawReplicas
                .filter(
                  (rep) =>
                    rep &&
                    typeof rep === 'object' &&
                    VALID_PROVIDERS.has(String(rep.provider)) &&
                    isSafeImgbedUrl(rep.url)
                )
                .map((rep) => ({
                  profile_id: String(rep.profile_id || rep.provider || 'local').slice(0, 64),
                  provider: String(rep.provider),
                  profile_name: String(rep.profile_name || rep.provider || '').slice(0, 80),
                  storage_key: String(rep.storage_key || '').replace(/\.\.|[\\\r\n]/g, ''),
                  url: String(rep.url).trim(),
                }))
            : [];

          dbHelper.run(
            `INSERT INTO image_host_items (id, profile_id, provider, category_id, filename, storage_key, url, replicas, mime_type, size, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
            [
              String(item.id).slice(0, 64),
              item.profile_id ? String(item.profile_id).slice(0, 64) : null,
              itemProvider,
              catId,
              String(item.filename).slice(0, 180),
              safeStorageKey,
              String(item.url).trim(),
              JSON.stringify(safeReplicas),
              safeMime,
              Math.max(0, Number(item.size) || 0),
              item.created_at || null,
            ]
          );
          summary.imgbedItems++;
        }

        // 待办与订阅提醒
        const VALID_CYCLES = new Set(['weekly', 'monthly', 'quarterly', 'yearly', 'once']);
        for (const rem of data.reminders) {
          if (!rem.id || !rem.title) continue;
          let rawChannels: unknown[] = ['telegram', 'bark'];
          try {
            rawChannels =
              typeof rem.notify_channels === 'string'
                ? JSON.parse(rem.notify_channels)
                : Array.isArray(rem.notify_channels)
                ? rem.notify_channels
                : ['telegram', 'bark'];
          } catch {}
          const cleanChannels = Array.isArray(rawChannels)
            ? rawChannels.filter((c) => c === 'telegram' || c === 'bark')
            : ['telegram', 'bark'];
          const safeCycle = VALID_CYCLES.has(String(rem.billing_cycle)) ? String(rem.billing_cycle) : 'monthly';

          dbHelper.run(
            `INSERT INTO reminders (
               id, type, title, notes, status, priority, due_at, remind_at, advance_days,
               billing_cycle, price, currency, auto_renew, notify_channels, last_notified_at, source, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              String(rem.id).slice(0, 64),
              rem.type === 'subscription' ? 'subscription' : 'todo',
              String(rem.title).slice(0, 120),
              String(rem.notes || '').slice(0, 1000),
              rem.status === 'completed' ? 'completed' : 'pending',
              rem.priority === 'high' || rem.priority === 'low' ? rem.priority : 'medium',
              rem.due_at ?? null,
              rem.remind_at ?? null,
              Math.max(0, Number(rem.advance_days) || 0),
              safeCycle,
              rem.price !== null && rem.price !== undefined && Number.isFinite(Number(rem.price)) ? Number(rem.price) : null,
              String(rem.currency || 'CNY').slice(0, 8),
              rem.auto_renew === 0 || rem.auto_renew === false ? 0 : 1,
              JSON.stringify(cleanChannels),
              rem.last_notified_at ?? null,
              rem.source === 'ai' ? 'ai' : 'manual',
              rem.created_at || null,
              rem.updated_at || null,
            ]
          );
          summary.reminders++;
        }

        // 闪传活跃条目还原（重置公开分享外链，防止迁移后意外暴露）
        const safeClipKeyRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[a-z0-9]{1,10})?$/i;
        for (const cl of data.clipboard_items) {
          const cid = typeof cl.id === 'string' && /^[0-9a-f-]{36}$/i.test(cl.id) ? cl.id : crypto.randomUUID();
          const ctype = cl.type === 'image' || cl.type === 'file' ? cl.type : 'text';
          const storageKey = typeof cl.storage_key === 'string' && safeClipKeyRe.test(cl.storage_key) ? cl.storage_key : '';
          let rawAtts: any[] = [];
          try {
            rawAtts = typeof cl.attachments === 'string' ? JSON.parse(cl.attachments) : Array.isArray(cl.attachments) ? cl.attachments : [];
          } catch {}
          const cleanAtts = rawAtts
            .filter((a) => a && typeof a.storageKey === 'string' && safeClipKeyRe.test(a.storageKey))
            .slice(0, 12)
            .map((a) => ({
              id: String(a.id || a.storageKey).slice(0, 80),
              filename: String(a.filename || a.storageKey).slice(0, 160),
              storageKey: String(a.storageKey),
              mimeType: String(a.mimeType || 'application/octet-stream').slice(0, 100),
              size: Number.isFinite(Number(a.size)) ? Math.max(0, Number(a.size)) : 0,
              isImage: Boolean(a.isImage),
              url: `/api/clipboard/asset/${a.storageKey}`,
            }));
          const expiresAt = typeof cl.expires_at === 'string' && !Number.isNaN(new Date(cl.expires_at).getTime())
            ? new Date(cl.expires_at).toISOString()
            : null;
          dbHelper.run(
            `INSERT INTO clipboard_items (
               id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at, attachments, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
            [
              cid,
              ctype,
              String(cl.title || '').slice(0, 120),
              String(cl.content || '').slice(0, 200_000),
              String(cl.filename || '').slice(0, 160),
              storageKey,
              String(cl.mime_type || 'text/markdown').slice(0, 100),
              Number.isFinite(Number(cl.size)) ? Math.max(0, Number(cl.size)) : 0,
              cl.is_pinned ? 1 : 0,
              expiresAt,
              JSON.stringify(cleanAtts),
              cl.created_at || null,
            ]
          );
        }

        // 参数化代码 / Prompt 片段库
        for (const sn of data.snippets || []) {
          const sid = String(sn.id || '').trim();
          if (!sid || sid.length > 64 || !sn.title) continue;
          const tagsStr = typeof sn.tags === 'string' ? sn.tags : JSON.stringify(Array.isArray(sn.tags) ? sn.tags : []);
          dbHelper.run(
            `INSERT INTO snippets (id, title, category, language, description, content, tags, is_pinned, nexterm_type, os_filter, source_url, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              sid,
              String(sn.title).slice(0, 120),
              String(sn.category || 'command').slice(0, 32),
              String(sn.language || 'bash').slice(0, 32),
              String(sn.description || '').slice(0, 300),
              String(sn.content || '').slice(0, 100000),
              tagsStr,
              sn.is_pinned ? 1 : 0,
              String(sn.nexterm_type || 'auto').slice(0, 16),
              String(sn.os_filter || '').slice(0, 200),
              String(sn.source_url || '').slice(0, 500),
              sn.created_at || null,
              sn.updated_at || null,
            ]
          );
        }

        // 第三方沙箱插件包（仅在备份包含 custom_plugins 且通过 ID/体积基础校验时还原）
        for (const cp of data.custom_plugins || []) {
          const cid = String(cp.id || '').trim();
          if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(cid) || !cp.name) continue;
          dbHelper.run(
            `INSERT INTO custom_plugins (id, name, description, version, category, accent_color, icon_bg, icon_text, author, permissions, manifest_json, widget_html, widget_css, widget_js, app_html, app_css, app_js, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              cid,
              String(cp.name).slice(0, 40),
              String(cp.description || '').slice(0, 160),
              String(cp.version || '1.0.0').slice(0, 20),
              String(cp.category || 'utility').slice(0, 24),
              String(cp.accent_color || '#6366f1').slice(0, 16),
              String(cp.icon_bg || '').slice(0, 120),
              String(cp.icon_text || '').slice(0, 4),
              String(cp.author || '').slice(0, 40),
              typeof cp.permissions === 'string' ? cp.permissions : JSON.stringify(Array.isArray(cp.permissions) ? cp.permissions : ['storage', 'toast']),
              typeof cp.manifest_json === 'string' ? cp.manifest_json : JSON.stringify(cp.manifest_json || {}),
              String(cp.widget_html || '').slice(0, 200_000),
              String(cp.widget_css || '').slice(0, 64_000),
              String(cp.widget_js || '').slice(0, 200_000),
              String(cp.app_html || '').slice(0, 200_000),
              String(cp.app_css || '').slice(0, 64_000),
              String(cp.app_js || '').slice(0, 200_000),
              cp.created_at || null,
              cp.updated_at || null,
            ]
          );
        }

        // 第三方沙箱插件云端隔离存储
        for (const st of data.custom_plugin_storage || []) {
          const pid = String(st.plugin_id || '').trim();
          const skey = String(st.key || '').trim();
          if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(pid) || !skey || skey.length > 64) continue;
          const valStr = typeof st.value === 'string' ? st.value.slice(0, 262_144) : JSON.stringify(st.value ?? null);
          dbHelper.run(
            `INSERT OR REPLACE INTO custom_plugin_storage (plugin_id, key, value, updated_at)
             VALUES (?, ?, ?, COALESCE(?, datetime('now')))`,
            [pid, skey, valStr, st.updated_at || null]
          );
        }
      });

      // 恢复本机附件、图床与闪传本地附件（图床目录额外禁止 SVG 脚本载体，全部目录拒绝 HTML/JS 与路径穿越）
      summary.filesRestored += await restoreDirectoryFiles(UPLOADS_DIR, files.uploads || [], warnings, 'uploads', false);
      summary.filesRestored += await restoreDirectoryFiles(IMGBED_DIR, files.imgbed || [], warnings, 'imgbed', true);
      summary.filesRestored += await restoreDirectoryFiles(CLIPBOARD_DIR, files.clipboard || [], warnings, 'clipboard', false);

      bumpCacheVersion('settings');
      bumpCacheVersion('categories');
      bumpCacheVersion('bookmarks');
      bumpCacheVersion('notes');
      bumpCacheVersion('snippets');
      bumpCacheVersion('reminders');
      bumpCacheVersion('clipboard');
      bumpCacheVersion('imgbed');
      bumpCacheVersion('ai');
      bumpCacheVersion('plugins');
      bumpCacheVersion('users');
      saveDatabase(true);

      const importDetail = `还原全站完整备份（书签 ${summary.bookmarks}、笔记 ${summary.notes}、文件 ${summary.filesRestored}）`;
      recordAuditLog({
        action: 'backup_import',
        status: 'success',
        actor: (request.user as any)?.username || 'admin',
        ip: request.ip || 'unknown',
        detail: importDetail,
      });
      recordSystemLog({
        category: 'runtime',
        level: 'info',
        action: 'backup_import',
        title: '还原全站完整备份',
        detail: importDetail,
      });

      return { success: true, summary, warnings };
    }
  );

  fastify.get('/api/backup/storage-stats', { preHandler: [requireAuth] }, async () => {
    const s = await scanStorageUsage(process.env.NODE_ENV === 'test' ? 0 : 60_000);
    const totalBytes =
      s.dbBytes +
      s.staleTmp.bytes +
      s.favicons.bytes +
      s.uploads.totalBytes +
      s.imgbed.totalBytes +
      s.clipboard.totalBytes;
    const reclaimableOrphanCount =
      s.staleTmp.count + s.uploads.orphanCount + s.imgbed.orphanCount + s.clipboard.orphanCount;
    const reclaimableOrphanBytes =
      s.staleTmp.bytes + s.uploads.orphanBytes + s.imgbed.orphanBytes + s.clipboard.orphanBytes;

    return {
      stats: {
        dbBytes: s.dbBytes,
        totalBytes,
        staleTmpCount: s.staleTmp.count,
        staleTmpBytes: s.staleTmp.bytes,
        faviconsCount: s.favicons.count,
        faviconsBytes: s.favicons.bytes,
        uploadsCount: s.uploads.totalCount,
        uploadsBytes: s.uploads.totalBytes,
        uploadsOrphanCount: s.uploads.orphanCount,
        uploadsOrphanBytes: s.uploads.orphanBytes,
        imgbedCount: s.imgbed.totalCount,
        imgbedBytes: s.imgbed.totalBytes,
        imgbedOrphanCount: s.imgbed.orphanCount,
        imgbedOrphanBytes: s.imgbed.orphanBytes,
        clipboardCount: s.clipboard.totalCount,
        clipboardBytes: s.clipboard.totalBytes,
        clipboardOrphanCount: s.clipboard.orphanCount,
        clipboardOrphanBytes: s.clipboard.orphanBytes,
        reclaimableOrphanCount,
        reclaimableOrphanBytes,
      },
    };
  });

  const cleanupSchema = z.object({
    cleanTmp: z.boolean().optional().default(true),
    cleanOrphans: z.boolean().optional().default(true),
    cleanFavicons: z.boolean().optional().default(false),
  });

  fastify.post(
    '/api/backup/cleanup',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = cleanupSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: '参数验证失败' });
      }
      const { cleanTmp, cleanOrphans, cleanFavicons } = parsed.data;
      const result = await executeStorageCleanup({
        cleanTmp,
        cleanOrphans,
        cleanFavicons,
        orphanMinAgeMs: process.env.NODE_ENV === 'test' ? 0 : 60_000,
        tmpMinAgeMs: process.env.NODE_ENV === 'test' ? 0 : 5000,
        actor: (request.user as any)?.username || 'admin',
        ip: request.ip || 'unknown',
      });
      return {
        success: true,
        removedCount: result.removedCount,
        freedBytes: result.freedBytes,
        detail: result.detail,
      };
    }
  );
}

// ==========================================
// 磁盘存储空间扫描 & 自动定时孤儿文件/临时文件清理调度
// ==========================================
async function scanStorageUsage(orphanMinAgeMs = 60_000) {
  const now = Date.now();
  let dbBytes = 0;
  try {
    dbBytes = (await fsPromises.stat(DB_PATH)).size;
  } catch {}

  // 1. 统计遗留的 zenlink.db.*.tmp
  const staleTmpPaths: Array<{ path: string; size: number }> = [];
  try {
    const entries = await fsPromises.readdir(DATA_DIR);
    for (const name of entries) {
      if (!name.startsWith('zenlink.db.') || !name.endsWith('.tmp')) continue;
      const full = resolve(DATA_DIR, name);
      try {
        const st = await fsPromises.stat(full);
        if (st.isFile() && now - st.mtimeMs >= 5000) {
          staleTmpPaths.push({ path: full, size: st.size });
        }
      } catch {}
    }
  } catch {}

  // 2. 统计图标缓存 (favicons + favicons_private)
  const faviconFiles: Array<{ path: string; size: number }> = [];
  for (const dir of [FAVICONS_DIR, FAVICONS_PRIVATE_DIR]) {
    try {
      const entries = await fsPromises.readdir(dir);
      for (const name of entries) {
        if (!name || name === '.gitkeep') continue;
        const full = resolve(dir, name);
        if (!full.startsWith(dir + sep)) continue;
        try {
          const st = await fsPromises.stat(full);
          if (st.isFile()) faviconFiles.push({ path: full, size: st.size });
        } catch {}
      }
    } catch {}
  }

  // 3. 收集所有仍被引用的文件名（单次正则扫描提取 Set<string>，覆盖 /api/notes/raw、/uploads 等任意路径前缀）
  const referencedUploadNames = new Set<string>();
  const uploadRefRe = /\/([a-zA-Z0-9._%+-]{3,240}\.[a-zA-Z0-9]{1,16})/g;
  const collectUploadRefs = (text: string) => {
    if (!text) return;
    let m: RegExpExecArray | null;
    uploadRefRe.lastIndex = 0;
    while ((m = uploadRefRe.exec(text)) !== null) {
      const raw = m[1];
      referencedUploadNames.add(raw);
      try {
        referencedUploadNames.add(decodeURIComponent(raw));
      } catch {}
    }
  };
  for (const r of dbHelper.all(
    "SELECT content FROM notes WHERE content LIKE '%/api/notes/%' OR content LIKE '%/uploads/%'"
  ) as Array<{ content?: string }>) {
    collectUploadRefs(String(r.content || ''));
  }
  for (const r of dbHelper.all(
    "SELECT content FROM note_revisions WHERE content LIKE '%/api/notes/%' OR content LIKE '%/uploads/%'"
  ) as Array<{ content?: string }>) {
    collectUploadRefs(String(r.content || ''));
  }
  for (const r of dbHelper.all(
    "SELECT content FROM ai_messages WHERE content LIKE '%/api/notes/%' OR content LIKE '%/uploads/%'"
  ) as Array<{ content?: string }>) {
    collectUploadRefs(String(r.content || ''));
  }
  for (const r of dbHelper.all("SELECT value FROM system_settings WHERE key IN ('site_logo', 'search_bg_image')") as Array<{
    value?: string;
  }>) {
    const v = String(r.value || '').trim();
    if (!v) continue;
    collectUploadRefs(v);
    const tail = v.split('/').pop()?.split('?')[0];
    if (tail) {
      referencedUploadNames.add(tail);
      try { referencedUploadNames.add(decodeURIComponent(tail)); } catch {}
    }
  }

  const activeImgbedKeys = new Set<string>(
    (dbHelper.all('SELECT storage_key FROM image_host_items') as Array<{ storage_key?: string }>)
      .map((r) => String(r.storage_key || '').trim())
      .filter(Boolean)
  );
  const activeClipboardKeys = new Set<string>();
  for (const r of dbHelper.all('SELECT storage_key, attachments FROM clipboard_items') as Array<{
    storage_key?: string;
    attachments?: string;
  }>) {
    const sk = String(r.storage_key || '').trim();
    if (sk) activeClipboardKeys.add(sk);
    if (r.attachments) {
      try {
        const arr = JSON.parse(r.attachments);
        if (Array.isArray(arr)) {
          for (const a of arr) {
            const ask = String(a?.storageKey || '').trim();
            if (ask) activeClipboardKeys.add(ask);
          }
        }
      } catch {}
    }
  }
  const scanBucket = async (
    dir: string,
    isReferenced: (filename: string) => boolean
  ): Promise<{
    totalCount: number;
    totalBytes: number;
    orphans: Array<{ path: string; size: number }>;
  }> => {
    let totalCount = 0;
    let totalBytes = 0;
    const orphans: Array<{ path: string; size: number }> = [];
    let entries: string[];
    try {
      entries = await fsPromises.readdir(dir);
    } catch {
      return { totalCount, totalBytes, orphans };
    }
    for (const name of entries) {
      if (!name || name === '.gitkeep') continue;
      const full = resolve(dir, name);
      if (!full.startsWith(dir + sep)) continue;
      try {
        const st = await fsPromises.stat(full);
        if (!st.isFile()) continue;
        totalCount++;
        totalBytes += st.size;
        if (!isReferenced(name) && now - st.mtimeMs >= orphanMinAgeMs) {
          orphans.push({ path: full, size: st.size });
        }
      } catch {}
    }
    return { totalCount, totalBytes, orphans };
  };

  const [uploads, imgbed, clipboard] = await Promise.all([
    scanBucket(
      UPLOADS_DIR,
      (name) => referencedUploadNames.has(name) || referencedUploadNames.has(encodeURIComponent(name))
    ),
    scanBucket(IMGBED_DIR, (name) => activeImgbedKeys.has(name)),
    scanBucket(CLIPBOARD_DIR, (name) => activeClipboardKeys.has(name)),
  ]);

  const sumBytes = (arr: Array<{ size: number }>) => arr.reduce((acc, x) => acc + x.size, 0);

  return {
    dbBytes,
    staleTmp: { count: staleTmpPaths.length, bytes: sumBytes(staleTmpPaths), files: staleTmpPaths },
    favicons: { count: faviconFiles.length, bytes: sumBytes(faviconFiles), files: faviconFiles },
    uploads: {
      totalCount: uploads.totalCount,
      totalBytes: uploads.totalBytes,
      orphanCount: uploads.orphans.length,
      orphanBytes: sumBytes(uploads.orphans),
      orphans: uploads.orphans,
    },
    imgbed: {
      totalCount: imgbed.totalCount,
      totalBytes: imgbed.totalBytes,
      orphanCount: imgbed.orphans.length,
      orphanBytes: sumBytes(imgbed.orphans),
      orphans: imgbed.orphans,
    },
    clipboard: {
      totalCount: clipboard.totalCount,
      totalBytes: clipboard.totalBytes,
      orphanCount: clipboard.orphans.length,
      orphanBytes: sumBytes(clipboard.orphans),
      orphans: clipboard.orphans,
    },
  };
}

export async function executeStorageCleanup(opts: {
  cleanTmp?: boolean;
  cleanOrphans?: boolean;
  cleanFavicons?: boolean;
  orphanMinAgeMs?: number;
  tmpMinAgeMs?: number;
  actor?: string;
  ip?: string;
  onlyLogIfRemoved?: boolean;
}) {
  const {
    cleanTmp = true,
    cleanOrphans = true,
    cleanFavicons = false,
    orphanMinAgeMs = 60 * 60 * 1000,
    tmpMinAgeMs = 5 * 60 * 1000,
    actor = 'system',
    ip = 'local',
    onlyLogIfRemoved = false,
  } = opts;

  const s = await scanStorageUsage(orphanMinAgeMs);

  let removedCount = 0;
  let freedBytes = 0;

  const safeUnlinkList = async (list: Array<{ path: string; size: number }>) => {
    let count = 0;
    let bytes = 0;
    for (const item of list) {
      try {
        await fsPromises.unlink(item.path);
        count++;
        bytes += item.size;
      } catch {}
    }
    return { count, bytes };
  };

  const detail = {
    tmpRemoved: 0,
    uploadsOrphansRemoved: 0,
    imgbedOrphansRemoved: 0,
    clipboardOrphansRemoved: 0,
    faviconsRemoved: 0,
  };

  if (cleanTmp) {
    const res = cleanupStaleDbTmpFiles(tmpMinAgeMs);
    detail.tmpRemoved = res.removedCount;
    removedCount += res.removedCount;
    freedBytes += res.freedBytes;
  }

  if (cleanOrphans) {
    const u = await safeUnlinkList(s.uploads.orphans);
    const im = await safeUnlinkList(s.imgbed.orphans);
    const cl = await safeUnlinkList(s.clipboard.orphans);
    detail.uploadsOrphansRemoved = u.count;
    detail.imgbedOrphansRemoved = im.count;
    detail.clipboardOrphansRemoved = cl.count;
    removedCount += u.count + im.count + cl.count;
    freedBytes += u.bytes + im.bytes + cl.bytes;
  }

  if (cleanFavicons) {
    const fav = await safeUnlinkList(s.favicons.files);
    detail.faviconsRemoved = fav.count;
    removedCount += fav.count;
    freedBytes += fav.bytes;
  }

  if (!onlyLogIfRemoved || removedCount > 0) {
    recordAuditLog({
      action: 'storage_cleanup',
      status: 'success',
      actor,
      ip,
      detail: `清理磁盘文件 ${removedCount} 个，释放 ${(freedBytes / 1024).toFixed(1)} KB`,
    });
  }

  return { removedCount, freedBytes, detail };
}

let storageCleanupInitTimer: ReturnType<typeof setTimeout> | null = null;
let storageCleanupInterval: ReturnType<typeof setInterval> | null = null;

export async function runScheduledStorageCleanup() {
  try {
    const res = await executeStorageCleanup({
      cleanTmp: true,
      cleanOrphans: true,
      cleanFavicons: false,
      orphanMinAgeMs: 60 * 60 * 1000, // 仅清理超过 1 小时且无数据库引用的孤儿文件，避免误删正在编辑/上传中的临时文件
      tmpMinAgeMs: 5 * 60 * 1000,
      actor: 'scheduler',
      ip: '127.0.0.1',
      onlyLogIfRemoved: true,
    });
    if (res.removedCount > 0) {
      const msg = `已回收 ${res.removedCount} 个临时/孤儿文件（释放 ${(res.freedBytes / 1024).toFixed(1)} KB）`;
      console.log(`🧹 [自动调度清理] ${msg}`);
      recordSystemLog({
        category: 'runtime',
        level: 'info',
        action: 'storage_cleanup',
        title: '后台自动磁盘清理完成',
        detail: msg,
      });
    }
    return res;
  } catch (err: any) {
    console.error('[自动调度清理] 执行异常:', err);
    recordSystemLog({
      category: 'runtime',
      level: 'error',
      action: 'storage_cleanup',
      title: '后台自动磁盘清理异常',
      detail: err?.message || String(err),
    });
    return null;
  }
}

export function startStorageCleanupScheduler(): void {
  stopStorageCleanupScheduler();
  // 启动 2 分钟后执行首次自动扫描，之后每 6 小时自动巡检一次
  storageCleanupInitTimer = setTimeout(() => {
    storageCleanupInitTimer = null;
    void runScheduledStorageCleanup();
  }, 2 * 60 * 1000);
  if (storageCleanupInitTimer.unref) storageCleanupInitTimer.unref();

  storageCleanupInterval = setInterval(() => {
    void runScheduledStorageCleanup();
  }, 6 * 60 * 60 * 1000);
  if (storageCleanupInterval.unref) storageCleanupInterval.unref();
}

export function stopStorageCleanupScheduler(): void {
  if (storageCleanupInitTimer) {
    clearTimeout(storageCleanupInitTimer);
    storageCleanupInitTimer = null;
  }
  if (storageCleanupInterval) {
    clearInterval(storageCleanupInterval);
    storageCleanupInterval = null;
  }
}

let autoBackupInitTimer: ReturnType<typeof setTimeout> | null = null;
let autoBackupInterval: ReturnType<typeof setInterval> | null = null;

async function checkAndRunScheduledAutoBackup(): Promise<void> {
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
