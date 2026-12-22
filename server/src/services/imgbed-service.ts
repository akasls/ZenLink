import { z } from 'zod';
import crypto from 'crypto';
import { resolve, sep, extname } from 'path';
import { existsSync, mkdirSync, createReadStream, promises as fsPromises } from 'fs';
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import dbHelper, { saveDatabase, DATA_DIR, getTrashRetentionDays } from '../db/index.js';
import { getStorageSettings, getR2Client, validateR2Settings, StorageConfig } from '../utils/s3.js';
import { isSafeUrl, safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from './meta-scraper.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { createRateLimiter, evictOldestIfFull } from '../utils/rate-limit.js';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';

export const IMGBED_DIR = resolve(DATA_DIR, 'imgbed');
if (!existsSync(IMGBED_DIR)) {
  mkdirSync(IMGBED_DIR, { recursive: true });
}

export const SECRET_MASK = '••••••••••••••••';
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const HARD_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export const ALLOWED_MEDIA_MIMES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/x-icon': '.ico',
  'image/vnd.microsoft.icon': '.ico',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/ogg': '.ogv',
};

export const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
};

export const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'apikey',
  'token',
  'x-token',
  'x-auth-token',
  'cookie',
  'secret',
  'x-secret',
]);

export const FORBIDDEN_CUSTOM_HEADERS = new Set([
  'host',
  'content-length',
  'content-type',
  'transfer-encoding',
  'connection',
]);

export const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const RAW_FILENAME_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,6}$/i;

export const tgFilePathCache = new Map<string, { filePath: string; expiresAt: number }>();

export type ProviderType = 'local' | 'r2' | 'telegram' | 'custom';

export interface ProfileRow {
  id: string;
  name: string;
  provider: ProviderType;
  is_default: number;
  enabled: number;
  sort_order: number;
  config: string;
  created_at: string;
  updated_at: string;
}

export interface ImgbedReplica {
  profile_id: string;
  provider: ProviderType;
  profile_name: string;
  storage_key: string;
  url: string;
}

export interface ItemRow {
  id: string;
  profile_id: string | null;
  provider: ProviderType;
  category_id: number | null;
  filename: string;
  storage_key: string;
  url: string;
  replicas: string;
  mime_type: string;
  size: number;
  is_public_upload?: number;
  created_at: string;
}

export const publicImgbedSettingsSchema = z.object({
  enabled: z.boolean(),
  profileIds: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
  maxSizeMb: z.number().int().min(1).max(20).default(5),
  ratePerHour: z.number().int().min(1).max(200).default(20),
});

export const publicUploadRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 3600_000 });

export function checkPublicUploadRateLimit(ipKey: string, maxPerHour: number): boolean {
  return publicUploadRateLimiter.consume(ipKey, maxPerHour, 3600_000).allowed;
}

export function getSystemSettingRaw(key: string): string {
  const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [key]) as { value?: string } | undefined;
  return typeof row?.value === 'string' ? row.value : '';
}

export function getPublicImgbedSettings(): {
  enabled: boolean;
  profileIds: string[];
  maxSizeMb: number;
  ratePerHour: number;
} {
  const enabled = getSystemSettingRaw('public_imgbed_enabled') === 'true';
  let profileIds: string[] = [];
  const rawIds = getSystemSettingRaw('public_imgbed_profile_ids');
  if (rawIds) {
    try {
      const parsed = JSON.parse(rawIds);
      if (Array.isArray(parsed)) {
        profileIds = Array.from(new Set(parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)));
      }
    } catch {}
  }
  const rawMax = Number(getSystemSettingRaw('public_imgbed_max_size_mb'));
  const maxSizeMb = Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 20 ? rawMax : 5;
  const rawRate = Number(getSystemSettingRaw('public_imgbed_rate_per_hour'));
  const ratePerHour = Number.isInteger(rawRate) && rawRate >= 1 && rawRate <= 200 ? rawRate : 20;
  return { enabled, profileIds, maxSizeMb, ratePerHour };
}

/**
 * 判断图床渠道是否具备独立输出「外部直链 URL」的能力（严禁依赖本站容灾 /api/imgbed/v/:id 或本站代理地址）
 */
export function evaluatePublicDirectUrlEligibility(profile: ProfileRow): { eligible: boolean; reason?: string } {
  if (profile.provider === 'local') {
    return { eligible: false, reason: '本机存储依赖本站地址，不可开放为公共直链渠道' };
  }
  if (profile.provider === 'telegram') {
    return { eligible: false, reason: 'Telegram 依赖本站代理，无法输出独立渠道直链' };
  }
  const cfg = parseStoredConfig(profile.config);
  if (profile.provider === 'r2') {
    const { s3Cfg, bucket, publicDomain } = getEffectiveR2Config(cfg);
    const validation = validateR2Settings(s3Cfg);
    if (!validation.valid || !bucket) {
      return { eligible: false, reason: 'R2 凭据或存储桶未配置完整' };
    }
    if (!publicDomain || !/^https?:\/\//i.test(publicDomain) || !isSafeUrl(publicDomain)) {
      return { eligible: false, reason: 'R2 未配置公网访问域名，无法直接输出渠道直链' };
    }
    return { eligible: true };
  }
  if (profile.provider === 'custom') {
    const endpoint = String(cfg.endpoint || '').trim();
    if (!endpoint || !isSafeUrl(endpoint)) {
      return { eligible: false, reason: '自定义接口未配置合法的公网上传地址' };
    }
    return { eligible: true };
  }
  return { eligible: false, reason: '该渠道类型不支持公共直链' };
}

export function isExternalDirectChannelUrl(url: string): boolean {
  const u = (url || '').trim();
  if (!/^https?:\/\//i.test(u)) return false;
  if (/\/api\/imgbed\//i.test(u)) return false;
  return isSafeUrl(u);
}

export const profileSchema = z.object({
  name: z.string().trim().min(1, '请输入渠道名称').max(60, '渠道名称过长'),
  provider: z.enum(['local', 'r2', 'telegram', 'custom']),
  is_default: z.boolean().optional(),
  enabled: z.boolean().optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
  config: z.record(z.string(), z.any()).optional().default({}),
});

export const reorderProfilesSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(100),
});

export const categorySchema = z.object({
  name: z.string().trim().min(1, '请输入分类名称').max(40, '分类名称过长'),
});

export const updateItemSchema = z.object({
  categoryId: z.number().int().positive().nullable(),
});

export const batchItemsSchema = z.object({
  action: z.enum(['move_category', 'delete']),
  ids: z.array(z.string().regex(UUID_REGEX, '无效的图片记录 ID')).min(1, '请至少选择一张图片').max(200, '单次批量操作最多 200 项'),
  categoryId: z.number().int().positive().nullable().optional(),
});

export const transferUrlSchema = z.object({
  urls: z.array(z.string().trim().min(1).max(2048)).min(1, '请至少提供一个图片 URL').max(20, '单次最多转存 20 张图片'),
  referer: z.string().trim().max(2048).optional(),
  profileId: z.string().trim().max(64).optional(),
  categoryId: z.number().int().positive().nullable().optional(),
});

export const MAX_TRANSFER_IMAGE_BYTES = 10 * 1024 * 1024;
export const TRANSFER_FETCH_TIMEOUT_MS = 12_000;

// 外链图片转存频控（每分钟最多 20 次请求，防止出站带宽滥用）
export const transferRateLimiter = createRateLimiter({ maxEntries: 1000, defaultWindowMs: 60_000 });

export function checkTransferRateLimit(actorKey: string, limit = 20): boolean {
  return transferRateLimiter.consume(actorKey, limit, 60_000).allowed;
}

// 外部渠道可达性短 TTL 健康缓存 + 并发去重（健康 60s / 失败 15s，避免每张图重复发 HEAD 探测）
export const reachabilityCache = new Map<string, { alive: boolean; expiresAt: number }>();
export const reachabilityInflight = new Map<string, Promise<boolean>>();

export const imgbedCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of tgFilePathCache.entries()) {
    if (v.expiresAt <= now) tgFilePathCache.delete(k);
  }
  while (tgFilePathCache.size > 500) {
    const oldest = tgFilePathCache.keys().next().value;
    if (!oldest) break;
    tgFilePathCache.delete(oldest);
  }
  for (const [k, v] of reachabilityCache.entries()) {
    if (v.expiresAt <= now) reachabilityCache.delete(k);
  }
  while (reachabilityCache.size > 200) {
    const oldest = reachabilityCache.keys().next().value;
    if (!oldest) break;
    reachabilityCache.delete(oldest);
  }
}, 60_000);
imgbedCleanupTimer.unref();

export function isMaskedValue(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  return s === '' || s === SECRET_MASK || s.includes('••••');
}

export function getOriginSafe(urlStr: string): string {
  try {
    return new URL(urlStr.trim()).origin.toLowerCase();
  } catch {
    return '';
  }
}

export function parseJsonObject(raw: unknown, fieldName: string): Record<string, string> {
  if (raw === undefined || raw === null || raw === '') return {};
  let parsed: any = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error(`${fieldName} 必须是合法的 JSON 对象`);
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${fieldName} 必须是 JSON 对象（键值映射）`);
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) {
    const key = String(k).trim();
    if (!key || FORBIDDEN_JSON_KEYS.has(key) || /[\r\n:]/.test(key)) continue;
    const val = String(v ?? '');
    if (/[\r\n]/.test(val)) {
      throw new Error(`${fieldName} 中不允许包含换行符`);
    }
    out[key] = val;
  }
  return out;
}

export function sanitizePathPrefix(prefix: unknown): string {
  const raw = String(prefix || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!raw) return '';
  if (raw.includes('..') || !/^[a-zA-Z0-9/_-]{1,120}$/.test(raw)) {
    throw new Error('路径前缀仅允许字母、数字、下划线、短横线和斜杠，且不能包含 ..');
  }
  return raw;
}

export function ensureBuiltInLocalProfile(): void {
  const existingLocal = dbHelper.get("SELECT id FROM image_host_profiles WHERE id = 'local'");
  if (!existingLocal) {
    const hasAnyDefault = dbHelper.get('SELECT id FROM image_host_profiles WHERE is_default = 1');
    dbHelper.run(
      `INSERT INTO image_host_profiles (id, name, provider, is_default, enabled, sort_order, config)
       VALUES ('local', '本机存储', 'local', ?, 1, 0, '{}')`,
      [hasAnyDefault ? 0 : 1]
    );
    saveDatabase();
  }
}

export function parseStoredConfig(raw: string): Record<string, any> {
  try {
    const plain = raw ? decryptAtRest(raw) : '{}';
    const parsed = JSON.parse(plain || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function parseReplicas(item: ItemRow): ImgbedReplica[] {
  try {
    const parsed = JSON.parse(item.replicas || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter((r) => r && typeof r === 'object' && r.provider && r.url);
    }
  } catch {}
  // 兼容旧版单渠道记录
  if (item.url) {
    return [
      {
        profile_id: item.profile_id || item.provider,
        provider: item.provider,
        profile_name: item.provider,
        storage_key: item.storage_key || '',
        url: item.url,
      },
    ];
  }
  return [];
}

export function buildProfilePriorityMap(): Map<string, { name: string; enabled: number; sort_order: number }> {
  const rows = dbHelper.all('SELECT id, name, enabled, sort_order FROM image_host_profiles') as Array<{
    id: string;
    name: string;
    enabled: number;
    sort_order: number;
  }>;
  const map = new Map<string, { name: string; enabled: number; sort_order: number }>();
  rows.forEach((r) => map.set(r.id, r));
  return map;
}

export function sortReplicasByLivePriority(
  replicas: ImgbedReplica[],
  profileMap?: Map<string, { name: string; enabled: number; sort_order: number }>
): ImgbedReplica[] {
  if (replicas.length === 0) return replicas;
  const map = profileMap || buildProfilePriorityMap();

  return [...replicas]
    .map((rep, idx) => {
      const p = map.get(rep.profile_id);
      return {
        rep: p ? { ...rep, profile_name: p.name } : rep,
        enabledRank: p ? (p.enabled ? 0 : 1) : 2,
        sortOrder: p ? p.sort_order : 10000 + idx,
        idx,
      };
    })
    .sort((a, b) => a.enabledRank - b.enabledRank || a.sortOrder - b.sortOrder || a.idx - b.idx)
    .map((x) => x.rep);
}

export async function cleanupReplicaFiles(replicas: ImgbedReplica[]): Promise<void> {
  const r2Tasks: Promise<unknown>[] = [];
  for (const rep of replicas) {
    if (rep.provider === 'local' && RAW_FILENAME_REGEX.test(rep.storage_key)) {
      const fullPath = resolve(IMGBED_DIR, rep.storage_key);
      if (fullPath.startsWith(IMGBED_DIR + sep) && existsSync(fullPath)) {
        try {
          await fsPromises.unlink(fullPath);
        } catch {}
      }
    } else if (rep.provider === 'r2' && rep.storage_key) {
      r2Tasks.push(
        (async () => {
          try {
            const profile = dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [rep.profile_id]) as
              | ProfileRow
              | undefined;
            const cfg = profile ? parseStoredConfig(profile.config) : { use_system_r2: true };
            const { s3Cfg, bucket } = getEffectiveR2Config(cfg);
            const client = getR2Client(s3Cfg);
            if (client && bucket) {
              await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: rep.storage_key }));
            }
          } catch {}
        })()
      );
    }
  }
  if (r2Tasks.length > 0) {
    await Promise.allSettled(r2Tasks);
  }
}

export function maskProfileConfig(provider: ProviderType, cfg: Record<string, any>): Record<string, any> {
  const out = { ...cfg };
  if (provider === 'r2') {
    if (out.secret_access_key) out.secret_access_key = SECRET_MASK;
  } else if (provider === 'telegram') {
    if (out.bot_token) out.bot_token = SECRET_MASK;
  } else if (provider === 'custom') {
    if (out.headers_json) {
      try {
        const headers = parseJsonObject(out.headers_json, 'headers_json');
        const masked: Record<string, string> = {};
        for (const [k, v] of Object.entries(headers)) {
          masked[k] = SENSITIVE_HEADER_KEYS.has(k.toLowerCase()) && v ? SECRET_MASK : v;
        }
        out.headers_json = Object.keys(masked).length > 0 ? JSON.stringify(masked, null, 2) : '';
      } catch {
        out.headers_json = '';
      }
    }
  }
  return out;
}

export function validateAndMergeConfig(
  provider: ProviderType,
  inputCfg: Record<string, any>,
  existingCfg: Record<string, any> = {}
): Record<string, any> {
  if (provider === 'local') {
    const publicBaseUrl = String(inputCfg.public_base_url || '').trim().replace(/\/+$/, '');
    if (publicBaseUrl && !isSafeUrl(publicBaseUrl)) {
      throw new Error('本机图床公开访问域名不合法或属于受保护的内网地址');
    }
    return { public_base_url: publicBaseUrl };
  }

  if (provider === 'r2') {
    const useSystemR2 = Boolean(inputCfg.use_system_r2);
    const pathPrefix = sanitizePathPrefix(inputCfg.path_prefix);
    if (useSystemR2) {
      const publicDomain = String(inputCfg.public_domain || '').trim().replace(/\/+$/, '');
      if (publicDomain && !isSafeUrl(publicDomain)) {
        throw new Error('R2 自定义公开访问域名不合法或属于受保护的私有网段');
      }
      return {
        use_system_r2: true,
        path_prefix: pathPrefix,
        public_domain: publicDomain,
      };
    }

    const accountId = String(inputCfg.account_id || '').trim();
    const accessKeyId = String(inputCfg.access_key_id || '').trim();
    const bucketName = String(inputCfg.bucket_name || '').trim();
    const publicDomain = String(inputCfg.public_domain || '').trim().replace(/\/+$/, '');
    let secretAccessKey = String(inputCfg.secret_access_key || '').trim();

    if (isMaskedValue(secretAccessKey)) {
      const prevAccountId = String(existingCfg.account_id || '').trim().toLowerCase();
      if (existingCfg.secret_access_key && (!prevAccountId || prevAccountId === accountId.toLowerCase())) {
        secretAccessKey = String(existingCfg.secret_access_key);
      } else if (existingCfg.secret_access_key && prevAccountId !== accountId.toLowerCase()) {
        throw new Error('更改 Cloudflare Account ID 时请重新填写对应的 Secret Access Key');
      } else {
        secretAccessKey = '';
      }
    }

    if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
      throw new Error('请完整填写 Cloudflare R2 的 Account ID、Access Key、Secret Key 与存储桶名称（或勾选复用系统存储 R2 配置）');
    }

    const v = validateR2Settings({
      r2_account_id: accountId,
      r2_bucket_name: bucketName,
      r2_public_domain: publicDomain,
    });
    if (!v.valid) {
      throw new Error(v.error || 'R2 配置不合法');
    }

    return {
      use_system_r2: false,
      account_id: accountId,
      access_key_id: accessKeyId,
      secret_access_key: secretAccessKey,
      bucket_name: bucketName,
      public_domain: publicDomain,
      path_prefix: pathPrefix,
    };
  }

  if (provider === 'telegram') {
    const chatId = String(inputCfg.chat_id || '').trim();
    const apiBase = String(inputCfg.api_base || 'https://api.telegram.org').trim().replace(/\/+$/, '');
    const publicProxyUrl = String(inputCfg.public_proxy_url || '').trim().replace(/\/+$/, '');
    let botToken = String(inputCfg.bot_token || '').trim();

    if (!isSafeUrl(apiBase)) {
      throw new Error('Telegram API 地址不合法或指向受保护的内网地址');
    }
    if (publicProxyUrl && !isSafeUrl(publicProxyUrl)) {
      throw new Error('公开访问反代地址不合法或指向受保护的内网地址');
    }

    if (isMaskedValue(botToken)) {
      const prevOrigin = getOriginSafe(String(existingCfg.api_base || 'https://api.telegram.org'));
      const nextOrigin = getOriginSafe(apiBase);
      if (existingCfg.bot_token && prevOrigin && prevOrigin === nextOrigin) {
        botToken = String(existingCfg.bot_token);
      } else if (existingCfg.bot_token && prevOrigin !== nextOrigin) {
        throw new Error('更改 Telegram API 端点地址时请重新填写 Bot Token，防止凭据跨源外发');
      } else {
        botToken = '';
      }
    }

    if (!botToken || !/^[0-9]{5,16}:[a-zA-Z0-9_-]{20,100}$/.test(botToken)) {
      throw new Error('请输入有效的 Telegram Bot Token（格式如 123456789:AAH...）');
    }
    if (!chatId || !/^(@[a-zA-Z0-9_]{4,64}|-?[0-9]{5,20})$/.test(chatId)) {
      throw new Error('请输入有效的 Telegram Chat ID（如 -1001234567890 或 @channel_name）');
    }

    return {
      bot_token: botToken,
      chat_id: chatId,
      api_base: apiBase,
      public_proxy_url: publicProxyUrl,
    };
  }

  // custom provider
  const endpoint = String(inputCfg.endpoint || '').trim();
  if (!endpoint || !isSafeUrl(endpoint)) {
    throw new Error('自定义上传接口地址不合法或指向受保护的内网/环回地址');
  }
  const method = String(inputCfg.method || 'POST').toUpperCase();
  if (!['POST', 'PUT'].includes(method)) {
    throw new Error('自定义接口请求方法仅支持 POST 或 PUT');
  }
  const fileField = String(inputCfg.file_field || 'file').trim() || 'file';
  if (!/^[a-zA-Z0-9_.\-\[\]]{1,64}$/.test(fileField)) {
    throw new Error('文件表单字段名格式不合法');
  }

  const responseUrlPath = String(inputCfg.response_url_path || '').trim();
  if (responseUrlPath && !/^[a-zA-Z0-9_.\-\[\]]{1,128}$/.test(responseUrlPath)) {
    throw new Error('响应 URL 字段路径格式不合法（示例: attachment.url 或 data.links.url）');
  }

  const urlPrefix = String(inputCfg.url_prefix || '').trim().replace(/\/+$/, '');
  if (urlPrefix && !isSafeUrl(urlPrefix)) {
    throw new Error('固定拼接前缀必须为合法的公网 http(s) 地址');
  }

  const maxSizeMbRaw = Number(inputCfg.max_size_mb);
  const maxSizeMb = Number.isFinite(maxSizeMbRaw) && maxSizeMbRaw >= 1 && maxSizeMbRaw <= 50
    ? Math.floor(maxSizeMbRaw)
    : 20;

  const incomingHeaders = parseJsonObject(inputCfg.headers_json, '自定义请求头');
  const existingHeaders = parseJsonObject(existingCfg.headers_json, '已存请求头');
  const prevOrigin = getOriginSafe(String(existingCfg.endpoint || ''));
  const nextOrigin = getOriginSafe(endpoint);

  const mergedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(incomingHeaders)) {
    const lk = k.toLowerCase();
    if (FORBIDDEN_CUSTOM_HEADERS.has(lk)) continue;
    if (SENSITIVE_HEADER_KEYS.has(lk) && isMaskedValue(v)) {
      if (prevOrigin && prevOrigin === nextOrigin && existingHeaders[k]) {
        mergedHeaders[k] = existingHeaders[k];
      } else {
        throw new Error(`更改自定义接口域名时请重新填写敏感请求头 ${k}，防止凭据跨源外发`);
      }
    } else {
      mergedHeaders[k] = v;
    }
  }

  const extraFields = parseJsonObject(inputCfg.extra_fields_json, '附加表单字段');

  return {
    endpoint,
    method,
    file_field: fileField,
    headers_json: Object.keys(mergedHeaders).length > 0 ? JSON.stringify(mergedHeaders) : '',
    extra_fields_json: Object.keys(extraFields).length > 0 ? JSON.stringify(extraFields) : '',
    response_url_path: responseUrlPath,
    url_prefix: urlPrefix,
    max_size_mb: maxSizeMb,
  };
}

export function detectMimeAndExt(filename: string, rawMime: string, buffer: Buffer): { mime: string; ext: string } | null {
  const headText = buffer.subarray(0, Math.min(256, buffer.length)).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<script')
  ) {
    return null;
  }

  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (buffer.length >= 6 && (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a')) {
    return { mime: 'image/gif', ext: '.gif' };
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', ext: '.webp' };
  }
  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { mime: 'image/bmp', ext: '.bmp' };
  }
  if (buffer.length >= 4 && buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    return { mime: 'image/x-icon', ext: '.ico' };
  }
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand.startsWith('avif') || brand === 'avis') return { mime: 'image/avif', ext: '.avif' };
    if (brand === 'qt  ') return { mime: 'video/quicktime', ext: '.mov' };
    return { mime: 'video/mp4', ext: '.mp4' };
  }
  if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { mime: 'video/webm', ext: '.webm' };
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return { mime: 'video/ogg', ext: '.ogv' };
  }

  const cleanMime = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (ALLOWED_MEDIA_MIMES[cleanMime]) {
    return { mime: cleanMime, ext: ALLOWED_MEDIA_MIMES[cleanMime] };
  }
  const fileExt = extname(filename || '').toLowerCase();
  if (EXT_TO_MIME[fileExt]) {
    return { mime: EXT_TO_MIME[fileExt], ext: fileExt === '.jpeg' ? '.jpg' : fileExt };
  }
  return null;
}

export function extractByPath(obj: any, dotPath: string): unknown {
  if (!obj || !dotPath) return undefined;
  const segments = dotPath
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean);
  let cur: any = obj;
  for (const seg of segments) {
    if (FORBIDDEN_JSON_KEYS.has(seg)) return undefined;
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

export function resolveExtractedUrl(rawVal: unknown, urlPrefix: string): string {
  if (typeof rawVal !== 'string') {
    throw new Error('接口响应中未提取到有效的字符串 URL');
  }
  const trimmed = rawVal.trim();
  if (!trimmed) {
    throw new Error('接口返回的 URL 为空');
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new Error('自定义接口返回的 URL 协议不安全，仅允许 http/https');
  }
  if (urlPrefix) {
    const cleanPrefix = urlPrefix.replace(/\/+$/, '');
    const cleanRel = trimmed.replace(/^\/+/, '');
    const joined = `${cleanPrefix}/${cleanRel}`;
    if (!/^https?:\/\//i.test(joined)) {
      throw new Error('拼接后的 URL 协议不合法');
    }
    return joined;
  }
  throw new Error('接口返回了相对路径，请在渠道配置中填写「固定拼接前缀」');
}

export function getEffectiveR2Config(cfg: Record<string, any>): {
  s3Cfg: Partial<StorageConfig>;
  bucket: string;
  publicDomain: string;
  pathPrefix: string;
} {
  const pathPrefix = sanitizePathPrefix(cfg.path_prefix);
  if (cfg.use_system_r2) {
    const sys = getStorageSettings();
    const bucket = (sys.r2_bucket_name || '').trim();
    if (!sys.r2_account_id || !sys.r2_access_key_id || !sys.r2_secret_access_key || !bucket) {
      throw new Error('系统存储中尚未配置完整的 Cloudflare R2 凭据');
    }
    const publicDomain = String(cfg.public_domain || sys.r2_public_domain || '').trim().replace(/\/+$/, '');
    return { s3Cfg: sys, bucket, publicDomain, pathPrefix };
  }
  const bucket = String(cfg.bucket_name || '').trim();
  const s3Cfg: Partial<StorageConfig> = {
    r2_account_id: String(cfg.account_id || '').trim(),
    r2_access_key_id: String(cfg.access_key_id || '').trim(),
    r2_secret_access_key: String(cfg.secret_access_key || '').trim(),
    r2_bucket_name: bucket,
    r2_public_domain: String(cfg.public_domain || '').trim(),
  };
  return {
    s3Cfg,
    bucket,
    publicDomain: String(cfg.public_domain || '').trim().replace(/\/+$/, ''),
    pathPrefix,
  };
}

export async function uploadToLocal(
  itemId: string,
  buffer: Buffer,
  ext: string,
  cfg: Record<string, any>
): Promise<{ storageKey: string; url: string }> {
  const storageKey = `${itemId}${ext}`;
  const fullPath = resolve(IMGBED_DIR, storageKey);
  if (!fullPath.startsWith(IMGBED_DIR + sep)) {
    throw new Error('非法文件路径');
  }
  await fsPromises.writeFile(fullPath, buffer);
  const publicBase = String(cfg.public_base_url || '').trim().replace(/\/+$/, '');
  const url = publicBase ? `${publicBase}/api/imgbed/raw/${storageKey}` : `/api/imgbed/raw/${storageKey}`;
  return { storageKey, url };
}

export async function uploadToR2(
  itemId: string,
  buffer: Buffer,
  ext: string,
  mime: string,
  cfg: Record<string, any>
): Promise<{ storageKey: string; url: string }> {
  const { s3Cfg, bucket, publicDomain, pathPrefix } = getEffectiveR2Config(cfg);
  const client = getR2Client(s3Cfg);
  if (!client) {
    throw new Error('初始化 Cloudflare R2 客户端失败');
  }
  const storageKey = pathPrefix ? `${pathPrefix}/${itemId}${ext}` : `imgbed/${itemId}${ext}`;
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: storageKey,
      Body: buffer,
      ContentType: mime,
    })
  );
  const url = publicDomain ? `${publicDomain}/${storageKey}` : `/api/imgbed/file/${itemId}`;
  return { storageKey, url };
}

export async function uploadToTelegram(
  itemId: string,
  buffer: Buffer,
  originalFilename: string,
  ext: string,
  mime: string,
  cfg: Record<string, any>
): Promise<{ storageKey: string; url: string }> {
  const botToken = String(cfg.bot_token || '').trim();
  const chatId = String(cfg.chat_id || '').trim();
  const apiBase = String(cfg.api_base || 'https://api.telegram.org').trim().replace(/\/+$/, '');
  const publicProxyUrl = String(cfg.public_proxy_url || '').trim().replace(/\/+$/, '');

  if (!botToken || !chatId) {
    throw new Error('Telegram 渠道未配置完整的 Bot Token 或 Chat ID');
  }

  const formData = new FormData();
  formData.append('chat_id', chatId);
  const safeName = (originalFilename || `${itemId}${ext}`).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
  const finalName = extname(safeName) ? safeName : `${safeName}${ext}`;
  formData.append('document', new Blob([new Uint8Array(buffer)], { type: mime }), finalName);

  const res = await safeFetch(
    `${apiBase}/bot${botToken}/sendDocument`,
    {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(30000),
    },
    0
  );

  const text = await getBoundedResponseText(res, 256 * 1024);
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Telegram 接口返回异常 (HTTP ${res.status})`);
  }

  if (!res.ok || !json?.ok) {
    throw new Error(`Telegram 上传失败: ${json?.description || `HTTP ${res.status}`}`);
  }

  const result = json.result || {};
  const fileId =
    result.document?.file_id ||
    result.animation?.file_id ||
    result.video?.file_id ||
    (Array.isArray(result.photo) && result.photo.length > 0 ? result.photo[result.photo.length - 1]?.file_id : '');

  if (!fileId || typeof fileId !== 'string') {
    throw new Error('Telegram 上传成功但未返回有效 file_id');
  }

  const url = publicProxyUrl ? `${publicProxyUrl}/api/imgbed/tg/${itemId}` : `/api/imgbed/tg/${itemId}`;
  return { storageKey: fileId, url };
}

export async function uploadToCustomApi(
  itemId: string,
  buffer: Buffer,
  originalFilename: string,
  ext: string,
  mime: string,
  cfg: Record<string, any>
): Promise<{ storageKey: string; url: string }> {
  const endpoint = String(cfg.endpoint || '').trim();
  const method = String(cfg.method || 'POST').toUpperCase();
  const fileField = String(cfg.file_field || 'file').trim() || 'file';
  const responseUrlPath = String(cfg.response_url_path || '').trim();
  const urlPrefix = String(cfg.url_prefix || '').trim();
  const customHeaders = parseJsonObject(cfg.headers_json, '自定义请求头');
  const extraFields = parseJsonObject(cfg.extra_fields_json, '附加表单字段');

  const formData = new FormData();
  for (const [k, v] of Object.entries(extraFields)) {
    formData.append(k, v);
  }
  const safeName = (originalFilename || `${itemId}${ext}`).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
  const finalName = extname(safeName) ? safeName : `${safeName}${ext}`;
  formData.append(fileField, new Blob([new Uint8Array(buffer)], { type: mime }), finalName);

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(customHeaders)) {
    if (!FORBIDDEN_CUSTOM_HEADERS.has(k.toLowerCase())) {
      headers[k] = v;
    }
  }

  const res = await safeFetch(
    endpoint,
    {
      method,
      headers,
      body: formData,
      signal: AbortSignal.timeout(30000),
    },
    0
  );

  const text = await getBoundedResponseText(res, 512 * 1024);
  if (!res.ok) {
    throw new Error(`自定义图床接口返回错误 (HTTP ${res.status})`);
  }

  let rawUrl: unknown = undefined;
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    const trimmed = text.trim();
    if (/^https?:\/\/\S+$/i.test(trimmed)) {
      rawUrl = trimmed;
    } else {
      throw new Error('自定义图床响应非合法 JSON，无法解析链接');
    }
  }

  if (json !== null) {
    if (responseUrlPath) {
      rawUrl = extractByPath(json, responseUrlPath);
    } else {
      const candidatePaths = [
        'attachment.url',
        'data.links.url',
        'data.url',
        'data.link',
        'url',
        'link',
        'src',
        '0.src',
        'image.url',
      ];
      for (const path of candidatePaths) {
        const val = extractByPath(json, path);
        if (typeof val === 'string' && val.trim()) {
          rawUrl = val;
          break;
        }
      }
    }
  }

  const finalUrl = resolveExtractedUrl(rawUrl, urlPrefix);
  return { storageKey: finalUrl, url: finalUrl };
}

export async function fetchTelegramReplicaBytes(profileId: string, fileId: string): Promise<Buffer | null> {
  const profile = dbHelper.get("SELECT * FROM image_host_profiles WHERE id = ? AND provider = 'telegram'", [profileId]) as
    | ProfileRow
    | undefined;
  if (!profile) return null;

  const cfg = parseStoredConfig(profile.config);
  const botToken = String(cfg.bot_token || '').trim();
  const apiBase = String(cfg.api_base || 'https://api.telegram.org').trim().replace(/\/+$/, '');
  if (!botToken || !isSafeUrl(apiBase)) return null;

  const cacheKey = `${profile.id}:${fileId}`;
  let tgFilePath = '';
  const cached = tgFilePathCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    tgFilePath = cached.filePath;
  } else {
    const infoRes = await safeFetch(
      `${apiBase}/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { signal: AbortSignal.timeout(15000) },
      0
    );
    const infoText = await getBoundedResponseText(infoRes, 64 * 1024);
    const infoJson = JSON.parse(infoText);
    if (!infoRes.ok || !infoJson?.ok || !infoJson?.result?.file_path) {
      return null;
    }
    tgFilePath = String(infoJson.result.file_path).replace(/^\/+/, '');
    if (tgFilePath.includes('..')) return null;
    tgFilePathCache.set(cacheKey, { filePath: tgFilePath, expiresAt: Date.now() + 30 * 60 * 1000 });
    if (tgFilePathCache.size > 500) {
      const firstKey = tgFilePathCache.keys().next().value;
      if (firstKey) tgFilePathCache.delete(firstKey);
    }
  }

  const fileRes = await safeFetch(
    `${apiBase}/file/bot${botToken}/${tgFilePath}`,
    { signal: AbortSignal.timeout(30000) },
    0
  );
  if (!fileRes.ok) {
    tgFilePathCache.delete(cacheKey);
    return null;
  }
  return await getBoundedResponseBuffer(fileRes, MAX_UPLOAD_BYTES);
}

export async function probeExternalUrlReachable(targetUrl: string): Promise<boolean> {
  try {
    let res = await safeFetch(
      targetUrl,
      { method: 'HEAD', signal: AbortSignal.timeout(5000) },
      2
    );
    if (res.status === 405 || res.status === 501) {
      try { await res.body?.cancel(); } catch {}
      res = await safeFetch(
        targetUrl,
        {
          method: 'GET',
          headers: { Range: 'bytes=0-0' },
          signal: AbortSignal.timeout(5000),
        },
        2
      );
    }
    const ok = res.ok;
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    try { await res.body?.cancel(); } catch {}
    if (!ok) return false;
    // 若上游返回 200 但实际为 HTML 报错/防盗链页面，则判定为不可用并自动回退下一渠道
    if (ctype.includes('text/html') || ctype.includes('application/xhtml')) return false;
    return true;
  } catch {
    return false;
  }
}

export async function isExternalUrlReachable(targetUrl: string): Promise<boolean> {
  if (!isSafeUrl(targetUrl)) return false;
  const now = Date.now();
  const cached = reachabilityCache.get(targetUrl);
  if (cached && cached.expiresAt > now) {
    return cached.alive;
  }
  const existing = reachabilityInflight.get(targetUrl);
  if (existing) return existing;

  const task = probeExternalUrlReachable(targetUrl)
    .then((alive) => {
      if (reachabilityCache.size >= 1000) {
        for (const [k, v] of reachabilityCache.entries()) {
          if (v.expiresAt <= Date.now()) reachabilityCache.delete(k);
        }
        evictOldestIfFull(reachabilityCache, 1000);
      }
      reachabilityCache.set(targetUrl, {
        alive,
        expiresAt: Date.now() + (alive ? 60_000 : 15_000),
      });
      return alive;
    })
    .finally(() => {
      reachabilityInflight.delete(targetUrl);
    });
  reachabilityInflight.set(targetUrl, task);
  return task;
}

export async function fetchReplicaBuffer(replica: ImgbedReplica): Promise<Buffer | null> {
  try {
    if (replica.provider === 'local') {
      if (!RAW_FILENAME_REGEX.test(replica.storage_key)) return null;
      const fullPath = resolve(IMGBED_DIR, replica.storage_key);
      if (!fullPath.startsWith(IMGBED_DIR + sep) || !existsSync(fullPath)) return null;
      return await fsPromises.readFile(fullPath);
    }
    if (replica.provider === 'r2') {
      const profile = dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [replica.profile_id]) as
        | ProfileRow
        | undefined;
      const cfg = profile ? parseStoredConfig(profile.config) : { use_system_r2: true };
      const { s3Cfg, bucket } = getEffectiveR2Config(cfg);
      const client = getR2Client(s3Cfg);
      if (!client || !bucket || !replica.storage_key) return null;
      const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: replica.storage_key }));
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return Buffer.from(bytes);
    }
    if (replica.provider === 'telegram') {
      return await fetchTelegramReplicaBytes(replica.profile_id, replica.storage_key);
    }
    if (replica.provider === 'custom' && isSafeUrl(replica.url)) {
      const res = await safeFetch(replica.url, { signal: AbortSignal.timeout(12000) }, 2);
      if (!res.ok) return null;
      return await getBoundedResponseBuffer(res, MAX_UPLOAD_BYTES);
    }
  } catch {
    return null;
  }
  return null;
}

export function formatCopySnippets(url: string, filename: string, mime: string) {
  const safeAlt = (filename || 'image').replace(/[\[\]()\r\n]/g, '');
  const isVideo = mime.startsWith('video/');
  return {
    url,
    markdown: isVideo ? `[${safeAlt}](${url})` : `![${safeAlt}](${url})`,
    html: isVideo
      ? `<video src="${url}" controls></video>`
      : `<img src="${url}" alt="${safeAlt}" />`,
    bbcode: isVideo ? `[url]${url}[/url]` : `[img]${url}[/img]`,
  };
}
