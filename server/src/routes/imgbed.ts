import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import { resolve, sep, extname } from 'path';
import { existsSync, mkdirSync, createReadStream, promises as fsPromises } from 'fs';
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import dbHelper, { saveDatabase, DATA_DIR, getTrashRetentionDays } from '../db/index.js';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { getStorageSettings, getR2Client, validateR2Settings, StorageConfig } from '../utils/s3.js';
import { isSafeUrl, safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from '../services/meta-scraper.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';

const IMGBED_DIR = resolve(DATA_DIR, 'imgbed');
if (!existsSync(IMGBED_DIR)) {
  mkdirSync(IMGBED_DIR, { recursive: true });
}

const SECRET_MASK = '••••••••••••••••';
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const HARD_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const ALLOWED_MEDIA_MIMES: Record<string, string> = {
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

const EXT_TO_MIME: Record<string, string> = {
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

const SENSITIVE_HEADER_KEYS = new Set([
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

const FORBIDDEN_CUSTOM_HEADERS = new Set([
  'host',
  'content-length',
  'content-type',
  'transfer-encoding',
  'connection',
]);

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RAW_FILENAME_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,6}$/i;

const tgFilePathCache = new Map<string, { filePath: string; expiresAt: number }>();

type ProviderType = 'local' | 'r2' | 'telegram' | 'custom';

interface ProfileRow {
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

interface ItemRow {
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

const publicImgbedSettingsSchema = z.object({
  enabled: z.boolean(),
  profileIds: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
  maxSizeMb: z.number().int().min(1).max(20).default(5),
  ratePerHour: z.number().int().min(1).max(200).default(20),
});

const publicUploadRateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkPublicUploadRateLimit(ipKey: string, maxPerHour: number): boolean {
  const now = Date.now();
  if (publicUploadRateLimitMap.size > 2000) {
    for (const [k, v] of publicUploadRateLimitMap.entries()) {
      if (v.resetAt <= now) publicUploadRateLimitMap.delete(k);
    }
    if (publicUploadRateLimitMap.size > 2000) publicUploadRateLimitMap.clear();
  }
  const rec = publicUploadRateLimitMap.get(ipKey);
  if (!rec || rec.resetAt <= now) {
    publicUploadRateLimitMap.set(ipKey, { count: 1, resetAt: now + 3600_000 });
    return true;
  }
  if (rec.count >= maxPerHour) return false;
  rec.count++;
  return true;
}

function getSystemSettingRaw(key: string): string {
  const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [key]) as { value?: string } | undefined;
  return typeof row?.value === 'string' ? row.value : '';
}

function getPublicImgbedSettings(): {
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
function evaluatePublicDirectUrlEligibility(profile: ProfileRow): { eligible: boolean; reason?: string } {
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

function isExternalDirectChannelUrl(url: string): boolean {
  const u = (url || '').trim();
  if (!/^https?:\/\//i.test(u)) return false;
  if (/\/api\/imgbed\//i.test(u)) return false;
  return isSafeUrl(u);
}

const profileSchema = z.object({
  name: z.string().trim().min(1, '请输入渠道名称').max(60, '渠道名称过长'),
  provider: z.enum(['local', 'r2', 'telegram', 'custom']),
  is_default: z.boolean().optional(),
  enabled: z.boolean().optional(),
  sort_order: z.number().int().min(0).max(10000).optional(),
  config: z.record(z.string(), z.any()).optional().default({}),
});

const reorderProfilesSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(100),
});

const categorySchema = z.object({
  name: z.string().trim().min(1, '请输入分类名称').max(40, '分类名称过长'),
});

const updateItemSchema = z.object({
  categoryId: z.number().int().positive().nullable(),
});

const batchItemsSchema = z.object({
  action: z.enum(['move_category', 'delete']),
  ids: z.array(z.string().regex(UUID_REGEX, '无效的图片记录 ID')).min(1, '请至少选择一张图片').max(200, '单次批量操作最多 200 项'),
  categoryId: z.number().int().positive().nullable().optional(),
});

const transferUrlSchema = z.object({
  urls: z.array(z.string().trim().min(1).max(2048)).min(1, '请至少提供一个图片 URL').max(20, '单次最多转存 20 张图片'),
  referer: z.string().trim().max(2048).optional(),
  profileId: z.string().trim().max(64).optional(),
  categoryId: z.number().int().positive().nullable().optional(),
});

const MAX_TRANSFER_IMAGE_BYTES = 10 * 1024 * 1024;
const TRANSFER_FETCH_TIMEOUT_MS = 12_000;

// 外链图片转存频控（每分钟最多 20 次请求，防止出站带宽滥用）
const transferRateMap = new Map<string, { count: number; resetAt: number }>();

function checkTransferRateLimit(actorKey: string, limit = 20): boolean {
  const now = Date.now();
  if (transferRateMap.size > 1000) {
    for (const [k, v] of transferRateMap.entries()) {
      if (v.resetAt <= now) transferRateMap.delete(k);
    }
    if (transferRateMap.size > 1000) transferRateMap.clear();
  }
  const rec = transferRateMap.get(actorKey);
  if (!rec || rec.resetAt <= now) {
    transferRateMap.set(actorKey, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= limit) return false;
  rec.count++;
  return true;
}

// 外部渠道可达性短 TTL 健康缓存 + 并发去重（健康 60s / 失败 15s，避免每张图重复发 HEAD 探测）
const reachabilityCache = new Map<string, { alive: boolean; expiresAt: number }>();
const reachabilityInflight = new Map<string, Promise<boolean>>();

const imgbedCleanupTimer = setInterval(() => {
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
  for (const store of [publicUploadRateLimitMap, transferRateMap]) {
    for (const [k, v] of store.entries()) {
      if (v.resetAt <= now) store.delete(k);
    }
  }
}, 60_000);
imgbedCleanupTimer.unref();

function isMaskedValue(val: unknown): boolean {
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

function parseJsonObject(raw: unknown, fieldName: string): Record<string, string> {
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

function sanitizePathPrefix(prefix: unknown): string {
  const raw = String(prefix || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!raw) return '';
  if (raw.includes('..') || !/^[a-zA-Z0-9/_-]{1,120}$/.test(raw)) {
    throw new Error('路径前缀仅允许字母、数字、下划线、短横线和斜杠，且不能包含 ..');
  }
  return raw;
}

function ensureBuiltInLocalProfile(): void {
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

function parseStoredConfig(raw: string): Record<string, any> {
  try {
    const plain = raw ? decryptAtRest(raw) : '{}';
    const parsed = JSON.parse(plain || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function parseReplicas(item: ItemRow): ImgbedReplica[] {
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

function buildProfilePriorityMap(): Map<string, { name: string; enabled: number; sort_order: number }> {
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

function sortReplicasByLivePriority(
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

async function cleanupReplicaFiles(replicas: ImgbedReplica[]): Promise<void> {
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

function maskProfileConfig(provider: ProviderType, cfg: Record<string, any>): Record<string, any> {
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

function validateAndMergeConfig(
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

function detectMimeAndExt(filename: string, rawMime: string, buffer: Buffer): { mime: string; ext: string } | null {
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

function extractByPath(obj: any, dotPath: string): unknown {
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

function resolveExtractedUrl(rawVal: unknown, urlPrefix: string): string {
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

function getEffectiveR2Config(cfg: Record<string, any>): {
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

async function uploadToLocal(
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

async function uploadToR2(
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

async function uploadToTelegram(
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

async function uploadToCustomApi(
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

async function fetchTelegramReplicaBytes(profileId: string, fileId: string): Promise<Buffer | null> {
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

async function probeExternalUrlReachable(targetUrl: string): Promise<boolean> {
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

async function isExternalUrlReachable(targetUrl: string): Promise<boolean> {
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
      if (reachabilityCache.size > 1000) {
        for (const [k, v] of reachabilityCache.entries()) {
          if (v.expiresAt <= Date.now()) reachabilityCache.delete(k);
        }
        if (reachabilityCache.size > 1000) reachabilityCache.clear();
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

async function fetchReplicaBuffer(replica: ImgbedReplica): Promise<Buffer | null> {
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

function formatCopySnippets(url: string, filename: string, mime: string) {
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

export default async function imgbedRoutes(fastify: FastifyInstance) {
  ensureBuiltInLocalProfile();

  // ==================== 1. 图床渠道配置与优先级排序 ====================

  fastify.get('/api/imgbed/profiles', { preHandler: requireAuth }, async () => {
    ensureBuiltInLocalProfile();
    const rows = dbHelper.all(
      'SELECT * FROM image_host_profiles ORDER BY sort_order ASC, created_at ASC'
    ) as ProfileRow[];

    const profiles = rows.map((row) => ({
      id: row.id,
      name: row.name,
      provider: row.provider,
      is_default: !!row.is_default,
      enabled: row.enabled !== 0,
      sort_order: row.sort_order ?? 0,
      config: maskProfileConfig(row.provider, parseStoredConfig(row.config)),
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
    return { profiles };
  });

  fastify.post('/api/imgbed/profiles', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = profileSchema.parse(request.body || {});
    let validatedConfig: Record<string, any>;
    try {
      validatedConfig = validateAndMergeConfig(body.provider, body.config || {});
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || '渠道配置不合法' });
    }

    const id = crypto.randomUUID();
    const maxOrderRow = dbHelper.get('SELECT COALESCE(MAX(sort_order), -1) as m FROM image_host_profiles');
    const sortOrder = body.sort_order ?? ((maxOrderRow?.m ?? -1) + 1);
    const enabled = body.enabled === false ? 0 : 1;
    const setDefault = body.is_default ? 1 : 0;

    dbHelper.transaction(() => {
      if (setDefault) {
        dbHelper.run('UPDATE image_host_profiles SET is_default = 0');
      }
      dbHelper.run(
        'INSERT INTO image_host_profiles (id, name, provider, is_default, enabled, sort_order, config) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, body.name, body.provider, setDefault, enabled, sortOrder, encryptAtRest(JSON.stringify(validatedConfig))]
      );
    });
    saveDatabase();

    return reply.status(201).send({
      profile: {
        id,
        name: body.name,
        provider: body.provider,
        is_default: !!setDefault,
        enabled: !!enabled,
        sort_order: sortOrder,
        config: maskProfileConfig(body.provider, validatedConfig),
      },
    });
  });

  fastify.put('/api/imgbed/profiles/reorder', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    const body = reorderProfilesSchema.parse(request.body || {});
    dbHelper.transaction(() => {
      body.ids.forEach((id, idx) => {
        dbHelper.run(
          `UPDATE image_host_profiles SET sort_order = ?, updated_at = datetime('now') WHERE id = ?`,
          [idx, id]
        );
      });
    });
    saveDatabase();
    return { success: true };
  });

  fastify.put('/api/imgbed/profiles/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const existing = dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [id]) as ProfileRow | undefined;
    if (!existing) {
      return reply.status(404).send({ error: '图床渠道不存在' });
    }

    const rawBody = (request.body && typeof request.body === 'object' ? request.body : {}) as Record<string, unknown>;
    const hasConfigField = Object.prototype.hasOwnProperty.call(rawBody, 'config') && rawBody.config !== undefined;
    const body = profileSchema.partial().parse(rawBody);
    const nextName = body.name !== undefined ? body.name : existing.name;
    const nextProvider = (body.provider !== undefined ? body.provider : existing.provider) as ProfileRow['provider'];

    if (id === 'local' && nextProvider !== 'local') {
      return reply.status(400).send({ error: '内置本机存储渠道不可更改驱动类型' });
    }

    const prevConfig = parseStoredConfig(existing.config);
    let mergedConfig: Record<string, any> = prevConfig;
    if (hasConfigField || (body.provider !== undefined && body.provider !== existing.provider)) {
      try {
        mergedConfig = validateAndMergeConfig(nextProvider, body.config || {}, prevConfig);
      } catch (err: any) {
        return reply.status(400).send({ error: err.message || '渠道配置不合法' });
      }
    }

    const nextEnabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled;
    const nextSort = body.sort_order !== undefined ? body.sort_order : existing.sort_order;
    const nextDefault = body.is_default !== undefined ? (body.is_default ? 1 : 0) : existing.is_default;

    dbHelper.transaction(() => {
      if (body.is_default) {
        dbHelper.run('UPDATE image_host_profiles SET is_default = 0');
      }
      dbHelper.run(
        `UPDATE image_host_profiles
         SET name = ?, provider = ?, is_default = ?, enabled = ?, sort_order = ?, config = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [nextName, nextProvider, nextDefault, nextEnabled, nextSort, encryptAtRest(JSON.stringify(mergedConfig)), id]
      );
    });
    saveDatabase();

    return {
      profile: {
        id,
        name: nextName,
        provider: nextProvider,
        is_default: !!nextDefault,
        enabled: !!nextEnabled,
        sort_order: nextSort,
        config: maskProfileConfig(nextProvider, mergedConfig),
      },
    };
  });

  fastify.post('/api/imgbed/profiles/:id/default', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const existing = dbHelper.get('SELECT id FROM image_host_profiles WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '图床渠道不存在' });
    }

    dbHelper.transaction(() => {
      dbHelper.run('UPDATE image_host_profiles SET is_default = 0');
      dbHelper.run(`UPDATE image_host_profiles SET is_default = 1, enabled = 1, updated_at = datetime('now') WHERE id = ?`, [id]);
    });
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/imgbed/profiles/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (id === 'local') {
      return reply.status(400).send({ error: '内置本机存储渠道不可删除' });
    }
    const existing = dbHelper.get('SELECT id FROM image_host_profiles WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '图床渠道不存在' });
    }

    dbHelper.run('DELETE FROM image_host_profiles WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  // ==================== 2. 图片分类管理 ====================

  let lastImgbedTrashPurgeMs = 0;
  const IMGBED_TRASH_PURGE_THROTTLE_MS = 5 * 60 * 1000;

  async function purgeExpiredImgbedTrash(force = false): Promise<number> {
    const now = Date.now();
    if (!force && process.env.NODE_ENV !== 'test' && now - lastImgbedTrashPurgeMs < IMGBED_TRASH_PURGE_THROTTLE_MS) {
      return 0;
    }
    lastImgbedTrashPurgeMs = now;
    const days = getTrashRetentionDays();
    const expired = dbHelper.all(
      `SELECT * FROM image_host_items WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', '-' || ? || ' days')`,
      [days]
    ) as ItemRow[];
    if (expired.length === 0) return 0;
    const allReplicas: ImgbedReplica[] = [];
    for (const item of expired) allReplicas.push(...parseReplicas(item));
    await cleanupReplicaFiles(allReplicas);
    dbHelper.transaction(() => {
      for (const item of expired) {
        dbHelper.run('DELETE FROM image_host_items WHERE id = ?', [item.id]);
      }
    });
    saveDatabase();
    return expired.length;
  }

  fastify.get('/api/imgbed/categories', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const etag = buildWeakEtag('imgbed', 'categories');
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const categories = dbHelper.all(
      `SELECT c.id, c.name, c.sort_order, c.created_at,
              COUNT(i.id) as count
       FROM image_host_categories c
       LEFT JOIN image_host_items i ON i.category_id = c.id AND i.deleted_at IS NULL
       GROUP BY c.id
       ORDER BY c.sort_order ASC, c.id ASC`
    );
    const countsRow = dbHelper.get(
      'SELECT COUNT(*) as total, SUM(CASE WHEN category_id IS NULL THEN 1 ELSE 0 END) as uncategorized FROM image_host_items WHERE deleted_at IS NULL'
    );
    return {
      categories,
      total: Number(countsRow?.total || 0),
      uncategorized: Number(countsRow?.uncategorized || 0),
    };
  });

  fastify.post('/api/imgbed/categories', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = categorySchema.parse(request.body || {});
    const maxOrder = dbHelper.get('SELECT COALESCE(MAX(sort_order), -1) as m FROM image_host_categories');
    const nextOrder = (maxOrder?.m ?? -1) + 1;
    const res = dbHelper.run('INSERT INTO image_host_categories (name, sort_order) VALUES (?, ?)', [body.name, nextOrder]);
    saveDatabase();
    const category = dbHelper.get('SELECT * FROM image_host_categories WHERE id = ?', [res.lastInsertRowid]);
    return reply.status(201).send({ category: { ...category, count: 0 } });
  });

  fastify.put('/api/imgbed/categories/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.status(400).send({ error: '无效的分类 ID' });
    }
    const existing = dbHelper.get('SELECT id FROM image_host_categories WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '图片分类不存在' });
    }
    const body = categorySchema.parse(request.body || {});
    dbHelper.run('UPDATE image_host_categories SET name = ? WHERE id = ?', [body.name, id]);
    saveDatabase();
    const category = dbHelper.get('SELECT * FROM image_host_categories WHERE id = ?', [id]);
    return { category };
  });

  fastify.delete('/api/imgbed/categories/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.status(400).send({ error: '无效的分类 ID' });
    }
    const existing = dbHelper.get('SELECT id FROM image_host_categories WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '图片分类不存在' });
    }
    dbHelper.transaction(() => {
      dbHelper.run('UPDATE image_host_items SET category_id = NULL WHERE category_id = ?', [id]);
      dbHelper.run('DELETE FROM image_host_categories WHERE id = ?', [id]);
    });
    saveDatabase();
    return { success: true };
  });

  // ==================== 3. 多渠道同步上传与历史记录 ====================

  fastify.post('/api/imgbed/upload', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    ensureBuiltInLocalProfile();
    const query = (request.query || {}) as { profileId?: string; categoryId?: string };

    let fileBuffer: Buffer | null = null;
    let originalFilename = 'image.png';
    let rawMime = '';
    let requestedProfileId = query.profileId ? String(query.profileId).trim() : '';
    let requestedCategoryId = query.categoryId ? String(query.categoryId).trim() : '';

    try {
      const parts = request.parts({ limits: { files: 1, fileSize: HARD_MAX_UPLOAD_BYTES } });
      for await (const part of parts) {
        if (part.type === 'file') {
          if (!fileBuffer) {
            originalFilename = part.filename || 'image.png';
            rawMime = part.mimetype || '';
            fileBuffer = await part.toBuffer();
          } else {
            part.file.resume();
          }
        } else if (part.fieldname === 'profileId' && typeof part.value === 'string' && part.value.trim()) {
          requestedProfileId = part.value.trim();
        } else if (part.fieldname === 'categoryId' && typeof part.value === 'string' && part.value.trim()) {
          requestedCategoryId = part.value.trim();
        }
      }
    } catch {
      return reply.status(400).send({ error: '解析上传文件失败，请检查文件格式与大小限制' });
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return reply.status(400).send({ error: '请选择要上传的图片或视频文件' });
    }

    let categoryId: number | null = null;
    if (requestedCategoryId && requestedCategoryId !== 'all' && requestedCategoryId !== 'uncategorized') {
      const parsedCatId = Number(requestedCategoryId);
      if (!Number.isInteger(parsedCatId) || parsedCatId <= 0) {
        return reply.status(400).send({ error: '无效的图片分类 ID' });
      }
      const catRow = dbHelper.get('SELECT id FROM image_host_categories WHERE id = ?', [parsedCatId]);
      if (!catRow) {
        return reply.status(400).send({ error: '目标图片分类不存在' });
      }
      categoryId = parsedCatId;
    }

    // 选择上传目标：若指定单个 profileId 则上传至该渠道；否则自动按优先级同步上传至所有已启用渠道
    let targetProfiles: ProfileRow[] = [];
    if (requestedProfileId) {
      const one = dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [requestedProfileId]) as ProfileRow | undefined;
      if (!one) {
        return reply.status(400).send({ error: '指定的图床上传渠道不存在' });
      }
      targetProfiles = [one];
    } else {
      targetProfiles = dbHelper.all(
        'SELECT * FROM image_host_profiles WHERE enabled = 1 ORDER BY sort_order ASC, created_at ASC'
      ) as ProfileRow[];
      if (targetProfiles.length === 0) {
        return reply.status(400).send({ error: '当前没有已启用的上传渠道，请先前往「系统设置 → 图床渠道」启用至少一个渠道' });
      }
    }

    const detected = detectMimeAndExt(originalFilename, rawMime, fileBuffer);
    if (!detected) {
      return reply.status(400).send({
        error: '不支持的文件格式（仅允许常见安全图片 PNG/JPG/GIF/WebP/AVIF/BMP/ICO 及视频 MP4/WebM/MOV，禁止 HTML/SVG/脚本）',
      });
    }

    const itemId = crypto.randomUUID();
    const buf = fileBuffer;

    const uploadTasks = targetProfiles.map(async (profile) => {
      const cfg = parseStoredConfig(profile.config);
      const maxBytes =
        profile.provider === 'custom' && Number(cfg.max_size_mb) >= 1
          ? Math.min(Number(cfg.max_size_mb) * 1024 * 1024, HARD_MAX_UPLOAD_BYTES)
          : MAX_UPLOAD_BYTES;

      if (buf.length > maxBytes) {
        throw new Error(`文件超过该渠道上限 (${Math.round(maxBytes / 1024 / 1024)}MB)`);
      }

      let uploaded: { storageKey: string; url: string };
      if (profile.provider === 'local') {
        uploaded = await uploadToLocal(itemId, buf, detected.ext, cfg);
      } else if (profile.provider === 'r2') {
        uploaded = await uploadToR2(itemId, buf, detected.ext, detected.mime, cfg);
      } else if (profile.provider === 'telegram') {
        uploaded = await uploadToTelegram(itemId, buf, originalFilename, detected.ext, detected.mime, cfg);
      } else {
        uploaded = await uploadToCustomApi(itemId, buf, originalFilename, detected.ext, detected.mime, cfg);
      }

      const replica: ImgbedReplica = {
        profile_id: profile.id,
        provider: profile.provider,
        profile_name: profile.name,
        storage_key: uploaded.storageKey,
        url: uploaded.url,
      };
      return replica;
    });

    const settled = await Promise.allSettled(uploadTasks);
    const replicas: ImgbedReplica[] = [];
    const warnings: string[] = [];

    settled.forEach((res, idx) => {
      const prof = targetProfiles[idx];
      if (res.status === 'fulfilled') {
        replicas.push(res.value);
      } else {
        warnings.push(`${prof.name}: ${res.reason?.message || '上传失败'}`);
      }
    });

    if (replicas.length === 0) {
      return reply.status(400).send({
        error: warnings.length === 1 ? warnings[0] : `所有启用渠道均上传失败：${warnings.join('；')}`,
      });
    }

    const primary = replicas[0];
    const failoverUrl = `/api/imgbed/v/${itemId}`;
    // 始终返回本站统一容灾链接（用户自己域名 + /api/imgbed/v/:id），访问时自动按实时渠道优先级跳转，A 失效自动换 B
    const primaryUrl = failoverUrl;
    const cleanName = (originalFilename || `${itemId}${detected.ext}`).slice(0, 180);

    dbHelper.run(
      `INSERT INTO image_host_items (id, profile_id, provider, category_id, filename, storage_key, url, replicas, mime_type, size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        itemId,
        primary.profile_id,
        primary.provider,
        categoryId,
        cleanName,
        primary.storage_key,
        primaryUrl,
        JSON.stringify(replicas),
        detected.mime,
        buf.length,
      ]
    );
    saveDatabase();

    const row = dbHelper.get('SELECT * FROM image_host_items WHERE id = ?', [itemId]) as ItemRow;
    const snippets = formatCopySnippets(primaryUrl, cleanName, detected.mime);

    return reply.status(201).send({
      item: {
        ...row,
        profile_name: primary.profile_name,
        replicas,
        failover_url: failoverUrl,
      },
      replicas,
      failover_url: failoverUrl,
      warnings,
      ...snippets,
    });
  });

  // 8.5 外链图片批量安全转存至图床（供浏览器扩展网页剪藏 / 云笔记使用，全链路 SSRF 防护 + 魔数校验 + 频控）
  fastify.post('/api/imgbed/transfer-url', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const actorKey = `${(request.user as any)?.userId || 'anon'}:${request.ip || 'unknown'}`;
    if (!checkTransferRateLimit(actorKey, 20)) {
      return reply.status(429).send({ error: '外链图片转存请求过于频繁，请 1 分钟后再试' });
    }
    ensureBuiltInLocalProfile();
    const parsedBody = transferUrlSchema.safeParse(request.body || {});
    if (!parsedBody.success) {
      return reply.status(400).send({ error: parsedBody.error.issues[0]?.message || '请求参数无效' });
    }
    const { urls, referer, profileId, categoryId: rawCategoryId } = parsedBody.data;

    let categoryId: number | null = null;
    if (typeof rawCategoryId === 'number' && Number.isInteger(rawCategoryId) && rawCategoryId > 0) {
      const catRow = dbHelper.get('SELECT id FROM image_host_categories WHERE id = ?', [rawCategoryId]);
      if (!catRow) {
        return reply.status(400).send({ error: '目标图片分类不存在' });
      }
      categoryId = rawCategoryId;
    }

    let targetProfiles: ProfileRow[] = [];
    if (profileId) {
      const one = dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [profileId]) as ProfileRow | undefined;
      if (!one) {
        return reply.status(400).send({ error: '指定的图床上传渠道不存在' });
      }
      targetProfiles = [one];
    } else {
      targetProfiles = dbHelper.all(
        'SELECT * FROM image_host_profiles WHERE enabled = 1 ORDER BY sort_order ASC, created_at ASC'
      ) as ProfileRow[];
      if (targetProfiles.length === 0) {
        return reply.status(400).send({ error: '当前没有已启用的图床上传渠道' });
      }
    }

    const safeReferer = referer && isSafeUrl(referer) ? referer : '';
    const uniqueUrls = Array.from(new Set(urls));

    const results: Array<{
      originalUrl: string;
      success: boolean;
      failoverUrl?: string;
      error?: string;
    }> = new Array(uniqueUrls.length);

    let cursor = 0;
    const workerCount = Math.min(4, uniqueUrls.length);

    async function runWorker() {
      while (true) {
        const idx = cursor++;
        if (idx >= uniqueUrls.length) break;
        const targetUrl = uniqueUrls[idx];

        if (!isSafeUrl(targetUrl)) {
          results[idx] = { originalUrl: targetUrl, success: false, error: '目标地址不安全或属于受保护内网地址' };
          continue;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TRANSFER_FETCH_TIMEOUT_MS);
        try {
          const headers: Record<string, string> = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          };
          if (safeReferer) headers.Referer = safeReferer;

          const res = await safeFetch(targetUrl, { method: 'GET', headers, signal: controller.signal }, 3);
          if (!res.ok) {
            results[idx] = { originalUrl: targetUrl, success: false, error: `远程下载失败 (HTTP ${res.status})` };
            continue;
          }

          const buf = await getBoundedResponseBuffer(res, MAX_TRANSFER_IMAGE_BYTES);
          if (!buf || buf.length === 0) {
            results[idx] = { originalUrl: targetUrl, success: false, error: '远程图片内容为空' };
            continue;
          }

          let rawName = 'clipped-image';
          try {
            const p = new URL(targetUrl).pathname.split('/').filter(Boolean).pop() || '';
            if (p) rawName = decodeURIComponent(p).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_').slice(0, 120);
          } catch {}

          const contentType = res.headers.get('content-type') || '';
          const detected = detectMimeAndExt(rawName, contentType, buf);
          if (!detected || !detected.mime.startsWith('image/')) {
            results[idx] = { originalUrl: targetUrl, success: false, error: '目标资源不是受支持的安全图片格式' };
            continue;
          }

          const itemId = crypto.randomUUID();
          const finalName = rawName.toLowerCase().endsWith(detected.ext)
            ? rawName
            : `${rawName.replace(/\.[^.]{1,6}$/, '') || 'clipped'}${detected.ext}`;

          const uploadSettled = await Promise.allSettled(
            targetProfiles.map(async (profile) => {
              const cfg = parseStoredConfig(profile.config);
              const maxBytes =
                profile.provider === 'custom' && Number(cfg.max_size_mb) >= 1
                  ? Math.min(Number(cfg.max_size_mb) * 1024 * 1024, HARD_MAX_UPLOAD_BYTES)
                  : MAX_UPLOAD_BYTES;
              if (buf.length > maxBytes) {
                throw new Error(`图片超过渠道上限 (${Math.round(maxBytes / 1024 / 1024)}MB)`);
              }
              let uploaded: { storageKey: string; url: string };
              if (profile.provider === 'local') {
                uploaded = await uploadToLocal(itemId, buf, detected.ext, cfg);
              } else if (profile.provider === 'r2') {
                uploaded = await uploadToR2(itemId, buf, detected.ext, detected.mime, cfg);
              } else if (profile.provider === 'telegram') {
                uploaded = await uploadToTelegram(itemId, buf, finalName, detected.ext, detected.mime, cfg);
              } else {
                uploaded = await uploadToCustomApi(itemId, buf, finalName, detected.ext, detected.mime, cfg);
              }
              const replica: ImgbedReplica = {
                profile_id: profile.id,
                provider: profile.provider,
                profile_name: profile.name,
                storage_key: uploaded.storageKey,
                url: uploaded.url,
              };
              return replica;
            })
          );

          const replicas: ImgbedReplica[] = [];
          const errs: string[] = [];
          uploadSettled.forEach((r, pIdx) => {
            if (r.status === 'fulfilled') replicas.push(r.value);
            else errs.push(`${targetProfiles[pIdx].name}: ${r.reason?.message || '上传失败'}`);
          });

          if (replicas.length === 0) {
            results[idx] = { originalUrl: targetUrl, success: false, error: errs[0] || '图床上传失败' };
            continue;
          }

          const primary = replicas[0];
          const failoverUrl = `/api/imgbed/v/${itemId}`;
          dbHelper.run(
            `INSERT INTO image_host_items (id, profile_id, provider, category_id, filename, storage_key, url, replicas, mime_type, size)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              itemId,
              primary.profile_id,
              primary.provider,
              categoryId,
              finalName.slice(0, 180),
              primary.storage_key,
              failoverUrl,
              JSON.stringify(replicas),
              detected.mime,
              buf.length,
            ]
          );

          results[idx] = { originalUrl: targetUrl, success: true, failoverUrl };
        } catch (err: any) {
          results[idx] = {
            originalUrl: targetUrl,
            success: false,
            error: err?.name === 'AbortError' ? '下载超时' : (err?.message || '转存失败'),
          };
        } finally {
          clearTimeout(timer);
        }
      }
    }

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    const transferredCount = results.filter((r) => r.success).length;
    if (transferredCount > 0) {
      saveDatabase();
    }

    return reply.send({
      results,
      transferredCount,
      failedCount: results.length - transferredCount,
    });
  });

  fastify.get('/api/imgbed/items', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const q = (request.query || {}) as {
      categoryId?: string;
      provider?: string;
      search?: string;
      limit?: string;
      offset?: string;
    };
    const limit = Math.min(Math.max(parseInt(q.limit || '80', 10) || 80, 1), 200);
    const offset = Math.max(parseInt(q.offset || '0', 10) || 0, 0);

    const etag = buildWeakEtag('imgbed', `items:${q.categoryId || ''}:${q.provider || ''}:${q.search || ''}:${limit}:${offset}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    const conditions: string[] = ['i.deleted_at IS NULL'];
    const params: any[] = [];

    if (q.categoryId && q.categoryId !== 'all') {
      if (q.categoryId === 'uncategorized') {
        conditions.push('i.category_id IS NULL');
      } else {
        const cid = Number(q.categoryId);
        if (Number.isInteger(cid) && cid > 0) {
          conditions.push('i.category_id = ?');
          params.push(cid);
        }
      }
    }
    if (q.provider && ['local', 'r2', 'telegram', 'custom'].includes(q.provider)) {
      conditions.push('(i.provider = ? OR i.replicas LIKE ?)');
      params.push(q.provider, `%"provider":"${q.provider}"%`);
    }
    if (q.search && q.search.trim()) {
      const escaped = q.search.trim().replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
      conditions.push("(i.filename LIKE ? ESCAPE '\\' OR i.url LIKE ? ESCAPE '\\' OR i.replicas LIKE ? ESCAPE '\\')");
      const like = `%${escaped}%`;
      params.push(like, like, like);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = dbHelper.all(
      `SELECT i.*, COALESCE(p.name, i.provider) as profile_name, c.name as category_name
       FROM image_host_items i
       LEFT JOIN image_host_profiles p ON i.profile_id = p.id
       LEFT JOIN image_host_categories c ON i.category_id = c.id
       ${whereSql}
       ORDER BY i.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    ) as Array<ItemRow & { profile_name?: string; category_name?: string }>;

    const profileMap = buildProfilePriorityMap();
    const items = rows.map((row) => {
      const orderedReplicas = sortReplicasByLivePriority(parseReplicas(row), profileMap);
      const isPublicUpload = Number(row.is_public_upload) === 1;
      return {
        ...row,
        is_public_upload: isPublicUpload,
        replicas: orderedReplicas,
        failover_url: isPublicUpload ? '' : `/api/imgbed/v/${row.id}`,
      };
    });

    let total: number;
    if (offset === 0 && rows.length < limit) {
      total = rows.length;
    } else {
      const totalRow = dbHelper.get(`SELECT COUNT(*) as total FROM image_host_items i ${whereSql}`, params);
      total = Number(totalRow?.total || 0);
    }
    return { items, total };
  });

  fastify.post('/api/imgbed/items/batch', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = batchItemsSchema.parse(request.body || {});
    const uniqueIds = Array.from(new Set(body.ids));

    if (body.action === 'move_category') {
      const categoryId = body.categoryId ?? null;
      if (categoryId !== null) {
        const cat = dbHelper.get('SELECT id FROM image_host_categories WHERE id = ?', [categoryId]);
        if (!cat) {
          return reply.status(400).send({ error: '目标图片分类不存在' });
        }
      }
      let updated = 0;
      dbHelper.transaction(() => {
        for (const id of uniqueIds) {
          const res = dbHelper.run('UPDATE image_host_items SET category_id = ? WHERE id = ?', [categoryId, id]);
          updated += res.changes || 0;
        }
      });
      saveDatabase();
      return { success: true, affected: updated };
    }

    // 批量软删除移入回收站（暂不清理物理文件，彻底删除或超期时再释放）
    const placeholders = uniqueIds.map(() => '?').join(',');
    const targetItems = dbHelper.all(
      `SELECT id FROM image_host_items WHERE deleted_at IS NULL AND id IN (${placeholders})`,
      uniqueIds
    ) as Array<{ id: string }>;

    let deleted = 0;
    dbHelper.transaction(() => {
      for (const item of targetItems) {
        const res = dbHelper.run(`UPDATE image_host_items SET deleted_at = datetime('now') WHERE id = ?`, [item.id]);
        deleted += res.changes || 0;
      }
    });
    saveDatabase();
    return { success: true, affected: deleted };
  });

  fastify.put('/api/imgbed/items/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的图片记录 ID' });
    }
    const item = dbHelper.get('SELECT id FROM image_host_items WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!item) {
      return reply.status(404).send({ error: '图片记录不存在' });
    }
    const body = updateItemSchema.parse(request.body || {});
    if (body.categoryId !== null) {
      const cat = dbHelper.get('SELECT id FROM image_host_categories WHERE id = ?', [body.categoryId]);
      if (!cat) {
        return reply.status(400).send({ error: '目标分类不存在' });
      }
    }
    dbHelper.run('UPDATE image_host_items SET category_id = ? WHERE id = ?', [body.categoryId, id]);
    saveDatabase();
    return { success: true };
  });

  // 单条软删除移入回收站
  fastify.delete('/api/imgbed/items/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的图片记录 ID' });
    }

    const item = dbHelper.get('SELECT id FROM image_host_items WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!item) {
      return reply.status(404).send({ error: '图片记录不存在' });
    }

    dbHelper.run(`UPDATE image_host_items SET deleted_at = datetime('now') WHERE id = ?`, [id]);
    saveDatabase();
    return { success: true };
  });

  // 图床回收站：列表 / 恢复 / 彻底删除 / 清空
  fastify.get('/api/imgbed/trash', { preHandler: requireAuth }, async () => {
    await purgeExpiredImgbedTrash();
    const rows = dbHelper.all(
      `SELECT i.*, COALESCE(p.name, i.provider) as profile_name, c.name as category_name
       FROM image_host_items i
       LEFT JOIN image_host_profiles p ON i.profile_id = p.id
       LEFT JOIN image_host_categories c ON i.category_id = c.id
       WHERE i.deleted_at IS NOT NULL
       ORDER BY i.deleted_at DESC`
    ) as Array<ItemRow & { profile_name?: string; category_name?: string; deleted_at?: string }>;
    const profileMap = buildProfilePriorityMap();
    const items = rows.map((row) => ({
      ...row,
      replicas: sortReplicasByLivePriority(parseReplicas(row), profileMap),
      failover_url: `/api/imgbed/v/${row.id}`,
    }));
    return { items, retentionDays: getTrashRetentionDays() };
  });

  fastify.post('/api/imgbed/items/:id/restore', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的图片记录 ID' });
    const item = dbHelper.get('SELECT id FROM image_host_items WHERE id = ? AND deleted_at IS NOT NULL', [id]);
    if (!item) return reply.status(404).send({ error: '回收站中未找到该图片' });
    dbHelper.run('UPDATE image_host_items SET deleted_at = NULL WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/imgbed/items/:id/permanent', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的图片记录 ID' });
    const item = dbHelper.get('SELECT * FROM image_host_items WHERE id = ?', [id]) as ItemRow | undefined;
    if (!item) return reply.status(404).send({ error: '图片记录不存在' });
    await cleanupReplicaFiles(parseReplicas(item));
    dbHelper.run('DELETE FROM image_host_items WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/imgbed/trash', { preHandler: requireAuth }, async () => {
    const rows = dbHelper.all('SELECT * FROM image_host_items WHERE deleted_at IS NOT NULL') as ItemRow[];
    const allReplicas: ImgbedReplica[] = [];
    for (const item of rows) allReplicas.push(...parseReplicas(item));
    await cleanupReplicaFiles(allReplicas);
    dbHelper.run('DELETE FROM image_host_items WHERE deleted_at IS NOT NULL');
    saveDatabase();
    return { success: true, cleared: rows.length };
  });

  // ==================== 4. 多渠道按优先级自动容灾访问 + 单渠道路由 ====================

  // 统一自动容灾访问入口：按当前渠道优先级顺序探测并跳转，A 渠道失效自动换 B 渠道
  fastify.get('/api/imgbed/v/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的文件 ID' });
    }

    const item = dbHelper.get('SELECT * FROM image_host_items WHERE id = ? AND deleted_at IS NULL', [id]) as ItemRow | undefined;
    if (!item) {
      return reply.status(404).send({ error: '图片不存在' });
    }
    if (Number(item.is_public_upload) === 1) {
      return reply.status(403).send({ error: '公共图床上传的图片仅允许使用渠道直链访问，禁止使用本机容灾链接' });
    }

    const orderedReplicas = sortReplicasByLivePriority(parseReplicas(item));
    for (const replica of orderedReplicas) {
      // 1. 外部公网直链渠道（自定义接口 / 带公网域名的 R2）：先做快速可用性探测，可用则 302 跳转直连渠道，失效则跳过换下一渠道
      if (
        (replica.provider === 'custom' || replica.provider === 'r2') &&
        /^https?:\/\//i.test(replica.url) &&
        isSafeUrl(replica.url)
      ) {
        const alive = await isExternalUrlReachable(replica.url);
        if (alive) {
          return reply
            .code(302)
            .header('Cache-Control', 'no-cache')
            .header('X-Imgbed-Provider', replica.provider)
            .header('X-Imgbed-Profile', replica.profile_id)
            .redirect(replica.url);
        }
        continue;
      }

      // 2. 本机存储渠道：校验文件存在，若配置了自定义公网前缀则 302 跳转，否则直接高效返回文件流
      if (replica.provider === 'local') {
        if (!RAW_FILENAME_REGEX.test(replica.storage_key)) continue;
        const fullPath = resolve(IMGBED_DIR, replica.storage_key);
        if (!fullPath.startsWith(IMGBED_DIR + sep)) continue;
        let stat;
        try {
          stat = await fsPromises.stat(fullPath);
          if (!stat.isFile()) continue;
        } catch {
          continue;
        }
        if (/^https?:\/\//i.test(replica.url) && isSafeUrl(replica.url)) {
          return reply
            .code(302)
            .header('Cache-Control', 'no-cache')
            .header('X-Imgbed-Provider', replica.provider)
            .header('X-Imgbed-Profile', replica.profile_id)
            .redirect(replica.url);
        }
        const etag = `W/"img-${item.id}-${stat.size}-${Math.floor(stat.mtimeMs)}"`;
        reply
          .header('ETag', etag)
          .header('X-Imgbed-Provider', replica.provider)
          .header('X-Imgbed-Profile', replica.profile_id)
          .header('Cache-Control', 'public, max-age=60, must-revalidate');
        if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
          return reply.status(304).send();
        }
        return reply
          .header('Content-Type', item.mime_type || 'application/octet-stream')
          .header('Content-Length', String(stat.size))
          .header('X-Content-Type-Options', 'nosniff')
          .header('Content-Security-Policy', "default-src 'none'; sandbox")
          .send(createReadStream(fullPath));
      }

      // 3. 私有 R2 / Telegram 渠道（需服务端鉴权或保护 Bot Token）：代理拉取并返回字节流
      const data = await fetchReplicaBuffer(replica);
      if (data && data.length > 0) {
        return reply
          .header('Content-Type', item.mime_type || 'application/octet-stream')
          .header('X-Content-Type-Options', 'nosniff')
          .header('Content-Security-Policy', "default-src 'none'; sandbox")
          .header('X-Imgbed-Provider', replica.provider)
          .header('X-Imgbed-Profile', replica.profile_id)
          .header('Cache-Control', 'no-cache')
          .send(data);
      }
    }

    return reply.status(502).send({ error: '所有可用渠道均加载失败' });
  });

let trashedImgbedKeyCache: { version: number; keys: Set<string> } | null = null;

function isTrashedImgbedStorageKey(filename: string): boolean {
  const ver = getCacheVersion('imgbed');
  if (!trashedImgbedKeyCache || trashedImgbedKeyCache.version !== ver) {
    const keys = new Set<string>();
    const rows = dbHelper.all(
      'SELECT storage_key, replicas FROM image_host_items WHERE deleted_at IS NOT NULL'
    ) as Array<{ storage_key?: string; replicas?: string }>;
    for (const r of rows) {
      const sk = String(r.storage_key || '').trim();
      if (sk) keys.add(sk);
      if (r.replicas) {
        try {
          const arr = JSON.parse(r.replicas);
          if (Array.isArray(arr)) {
            for (const rep of arr) {
              const rsk = String(rep?.storage_key || '').trim();
              if (rsk) keys.add(rsk);
            }
          }
        } catch {}
      }
    }
    trashedImgbedKeyCache = { version: ver, keys };
  }
  return trashedImgbedKeyCache.keys.has(filename);
}

  fastify.get('/api/imgbed/raw/:filename', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { filename } = request.params as { filename: string };
    if (!RAW_FILENAME_REGEX.test(filename)) {
      return reply.status(400).send({ error: '非法文件名' });
    }
    if (!request.user && isTrashedImgbedStorageKey(filename)) {
      return reply.status(404).send({ error: '图片不存在' });
    }

    const fullPath = resolve(IMGBED_DIR, filename);
    if (!fullPath.startsWith(IMGBED_DIR + sep)) {
      return reply.status(404).send({ error: '图片不存在' });
    }
    let stat;
    try {
      stat = await fsPromises.stat(fullPath);
      if (!stat.isFile()) return reply.status(404).send({ error: '图片不存在' });
    } catch {
      return reply.status(404).send({ error: '图片不存在' });
    }

    const ext = extname(filename).toLowerCase();
    const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
    const etag = `W/"raw-${filename}-${stat.size}"`;

    reply
      .header('ETag', etag)
      .header('Cache-Control', 'public, max-age=31536000, immutable');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    return reply
      .header('Content-Type', mime)
      .header('Content-Length', String(stat.size))
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .send(createReadStream(fullPath));
  });

  fastify.get('/api/imgbed/file/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的文件 ID' });
    }

    const item = dbHelper.get('SELECT * FROM image_host_items WHERE id = ? AND deleted_at IS NULL', [id]) as ItemRow | undefined;
    if (!item) {
      return reply.status(404).send({ error: '图片不存在' });
    }
    if (Number(item.is_public_upload) === 1) {
      return reply.status(403).send({ error: '公共图床上传的图片仅允许使用渠道直链访问，禁止使用本机容灾链接' });
    }

    const r2Replica = parseReplicas(item).find((r) => r.provider === 'r2');
    if (!r2Replica) {
      return reply.status(404).send({ error: '该文件无 R2 副本' });
    }

    const buf = await fetchReplicaBuffer(r2Replica);
    if (!buf) {
      return reply.status(502).send({ error: '拉取 R2 图片失败' });
    }

    return reply
      .header('Content-Type', item.mime_type || 'application/octet-stream')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .send(buf);
  });

  // ==================== 5. 公共图床服务（游客按白名单渠道上传，仅返回渠道直链，禁用本机容灾链接） ====================

  // 5.1 管理员读取公共图床配置及各渠道资格评估
  fastify.get('/api/imgbed/public-settings', { preHandler: requireAuth }, async () => {
    ensureBuiltInLocalProfile();
    const settings = getPublicImgbedSettings();
    const allProfiles = dbHelper.all(
      'SELECT * FROM image_host_profiles ORDER BY sort_order ASC, created_at ASC'
    ) as ProfileRow[];

    const profiles = allProfiles.map((p) => {
      const evalRes = evaluatePublicDirectUrlEligibility(p);
      return {
        id: p.id,
        name: p.name,
        provider: p.provider,
        enabled: p.enabled === 1,
        eligible: evalRes.eligible,
        ineligibleReason: evalRes.reason || '',
      };
    });

    const eligibleIdSet = new Set(profiles.filter((p) => p.eligible && p.enabled).map((p) => p.id));
    return {
      ...settings,
      profileIds: settings.profileIds.filter((id) => eligibleIdSet.has(id)),
      profiles,
    };
  });

  // 5.2 管理员保存公共图床配置（强制校验勾选渠道具备独立外链直出能力）
  fastify.post('/api/imgbed/public-settings', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    ensureBuiltInLocalProfile();
    const body = publicImgbedSettingsSchema.parse(request.body || {});
    const uniqueIds = Array.from(new Set(body.profileIds));

    for (const pid of uniqueIds) {
      const profile = dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [pid]) as ProfileRow | undefined;
      if (!profile) {
        return reply.status(400).send({ error: `图床渠道不存在: ${pid}` });
      }
      if (profile.enabled !== 1) {
        return reply.status(400).send({ error: `渠道「${profile.name}」当前未启用，无法开放为公共上传渠道` });
      }
      const evalRes = evaluatePublicDirectUrlEligibility(profile);
      if (!evalRes.eligible) {
        return reply.status(400).send({ error: `渠道「${profile.name}」不可开放为公共直链渠道：${evalRes.reason}` });
      }
    }

    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'public_imgbed_enabled',
      body.enabled ? 'true' : 'false',
    ]);
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'public_imgbed_profile_ids',
      JSON.stringify(uniqueIds),
    ]);
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'public_imgbed_max_size_mb',
      String(body.maxSizeMb),
    ]);
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'public_imgbed_rate_per_hour',
      String(body.ratePerHour),
    ]);

    bumpCacheVersion('settings');
    saveDatabase();

    return {
      success: true,
      enabled: body.enabled,
      profileIds: uniqueIds,
      maxSizeMb: body.maxSizeMb,
      ratePerHour: body.ratePerHour,
    };
  });

  // 5.3 公共访客读取开放渠道列表（严格脱敏，零密钥/零配置泄露）
  fastify.get('/api/imgbed/public/channels', async (_request: FastifyRequest, reply: FastifyReply) => {
    const settings = getPublicImgbedSettings();
    reply.header('Cache-Control', 'no-cache');
    if (!settings.enabled || settings.profileIds.length === 0) {
      return {
        enabled: settings.enabled,
        maxSizeMb: settings.maxSizeMb,
        channels: [],
      };
    }

    const rows = dbHelper.all(
      'SELECT * FROM image_host_profiles WHERE enabled = 1 ORDER BY sort_order ASC, created_at ASC'
    ) as ProfileRow[];
    const whitelist = new Set(settings.profileIds);
    const channels = rows
      .filter((p) => whitelist.has(p.id) && evaluatePublicDirectUrlEligibility(p).eligible)
      .map((p) => ({
        id: p.id,
        name: p.name,
        provider: p.provider,
      }));

    return {
      enabled: true,
      maxSizeMb: settings.maxSizeMb,
      channels,
    };
  });

  // 5.4 公共访客上传图片（仅允许白名单内具备独立直链的渠道，严禁返回或允许访问本机容灾 /api/imgbed/v/:id）
  fastify.post('/api/imgbed/public/upload', async (request: FastifyRequest, reply: FastifyReply) => {
    const settings = getPublicImgbedSettings();
    if (!settings.enabled) {
      return reply.status(403).send({ error: '公共图床服务未开启' });
    }
    if (settings.profileIds.length === 0) {
      return reply.status(403).send({ error: '管理员尚未配置可供公共使用的上传渠道' });
    }

    const clientIp = request.ip || 'unknown';
    if (!checkPublicUploadRateLimit(clientIp, settings.ratePerHour)) {
      return reply.status(429).send({ error: `上传过于频繁（单 IP 每小时上限 ${settings.ratePerHour} 次），请稍后再试` });
    }

    const query = (request.query || {}) as { profileId?: string };
    let requestedProfileId = query.profileId ? String(query.profileId).trim() : '';
    let fileBuffer: Buffer | null = null;
    let originalFilename = 'image.png';
    let rawMime = '';

    const publicMaxUploadBytes = Math.max(1, Math.min(Number(settings.maxSizeMb) || 5, 50)) * 1024 * 1024;
    try {
      const parts = request.parts({ limits: { files: 1, fileSize: publicMaxUploadBytes } });
      for await (const part of parts) {
        if (part.type === 'file') {
          if (!fileBuffer) {
            originalFilename = part.filename || 'image.png';
            rawMime = part.mimetype || '';
            fileBuffer = await part.toBuffer();
          } else {
            part.file.resume();
          }
        } else if (part.fieldname === 'profileId' && typeof part.value === 'string' && part.value.trim()) {
          requestedProfileId = part.value.trim();
        }
      }
    } catch {
      return reply.status(400).send({ error: '解析上传文件失败，请检查文件格式与大小限制' });
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return reply.status(400).send({ error: '请选择要上传的图片文件' });
    }

    const whitelist = new Set(settings.profileIds);
    const enabledRows = dbHelper.all(
      'SELECT * FROM image_host_profiles WHERE enabled = 1 ORDER BY sort_order ASC, created_at ASC'
    ) as ProfileRow[];
    const allowedProfiles = enabledRows.filter(
      (p) => whitelist.has(p.id) && evaluatePublicDirectUrlEligibility(p).eligible
    );

    if (allowedProfiles.length === 0) {
      return reply.status(403).send({ error: '当前没有可用的公共直链上传渠道' });
    }

    let targetProfile: ProfileRow | undefined;
    if (requestedProfileId) {
      targetProfile = allowedProfiles.find((p) => p.id === requestedProfileId);
      if (!targetProfile) {
        return reply.status(403).send({ error: '所选图床渠道未对公共上传开放或不支持直链输出' });
      }
    } else {
      targetProfile = allowedProfiles[0];
    }

    const cfg = parseStoredConfig(targetProfile.config);
    const publicLimitBytes = settings.maxSizeMb * 1024 * 1024;
    const channelLimitBytes =
      targetProfile.provider === 'custom' && Number(cfg.max_size_mb) >= 1
        ? Math.min(Number(cfg.max_size_mb) * 1024 * 1024, HARD_MAX_UPLOAD_BYTES)
        : MAX_UPLOAD_BYTES;
    const effectiveMaxBytes = Math.min(publicLimitBytes, channelLimitBytes);

    if (fileBuffer.length > effectiveMaxBytes) {
      const limitMb = Math.max(1, Math.round((effectiveMaxBytes / (1024 * 1024)) * 10) / 10);
      return reply.status(400).send({ error: `文件超过公共上传上限 (${limitMb}MB)` });
    }

    // 公共上传仅放行安全栅格图片（PNG/JPG/GIF/WebP/AVIF/BMP/ICO），阻断 SVG/HTML/视频与脚本
    const detected = detectMimeAndExt(originalFilename, rawMime, fileBuffer);
    if (!detected || !detected.mime.startsWith('image/')) {
      return reply.status(400).send({
        error: '公共图床仅支持常见安全图片格式（PNG/JPG/GIF/WebP/AVIF/BMP/ICO），禁止 SVG/HTML/视频与脚本',
      });
    }

    const itemId = crypto.randomUUID();
    let uploaded: { storageKey: string; url: string };
    try {
      if (targetProfile.provider === 'r2') {
        uploaded = await uploadToR2(itemId, fileBuffer, detected.ext, detected.mime, cfg);
      } else if (targetProfile.provider === 'custom') {
        uploaded = await uploadToCustomApi(itemId, fileBuffer, originalFilename, detected.ext, detected.mime, cfg);
      } else {
        return reply.status(403).send({ error: '该渠道不支持公共直链上传' });
      }
    } catch {
      return reply.status(502).send({ error: '上传至目标图床渠道失败，请稍后重试' });
    }

    if (!isExternalDirectChannelUrl(uploaded.url)) {
      return reply.status(502).send({ error: '目标渠道未返回有效的独立外部直链，已中止返回本站容灾地址' });
    }

    const cleanName = (originalFilename || `${itemId}${detected.ext}`).slice(0, 180);
    const replica: ImgbedReplica = {
      profile_id: targetProfile.id,
      provider: targetProfile.provider,
      profile_name: targetProfile.name,
      storage_key: uploaded.storageKey,
      url: uploaded.url,
    };

    dbHelper.run(
      `INSERT INTO image_host_items (id, profile_id, provider, category_id, filename, storage_key, url, replicas, mime_type, size, is_public_upload)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 1)`,
      [
        itemId,
        targetProfile.id,
        targetProfile.provider,
        cleanName,
        uploaded.storageKey,
        uploaded.url,
        JSON.stringify([replica]),
        detected.mime,
        fileBuffer.length,
      ]
    );
    saveDatabase();

    const row = dbHelper.get('SELECT created_at FROM image_host_items WHERE id = ?', [itemId]) as { created_at?: string } | undefined;
    const snippets = formatCopySnippets(uploaded.url, cleanName, detected.mime);

    // 严格仅返回渠道直链 URL，绝不返回 failover_url 或 /api/imgbed/v/:id
    return reply.status(201).send({
      item: {
        id: itemId,
        filename: cleanName,
        mime_type: detected.mime,
        size: fileBuffer.length,
        url: uploaded.url,
        provider: targetProfile.provider,
        profile_name: targetProfile.name,
        created_at: row?.created_at || new Date().toISOString(),
      },
      ...snippets,
    });
  });

  fastify.get('/api/imgbed/tg/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的文件 ID' });
    }

    const item = dbHelper.get('SELECT * FROM image_host_items WHERE id = ? AND deleted_at IS NULL', [id]) as ItemRow | undefined;
    if (!item) {
      return reply.status(404).send({ error: '图片不存在' });
    }
    if (Number(item.is_public_upload) === 1) {
      return reply.status(403).send({ error: '公共图床上传的图片仅允许使用渠道直链访问，禁止使用本机容灾链接' });
    }

    const tgReplica = parseReplicas(item).find((r) => r.provider === 'telegram');
    if (!tgReplica) {
      return reply.status(404).send({ error: '该文件无 Telegram 副本' });
    }

    const buf = await fetchReplicaBuffer(tgReplica);
    if (!buf) {
      return reply.status(502).send({ error: '拉取 Telegram 图片失败' });
    }

    return reply
      .header('Content-Type', item.mime_type || 'application/octet-stream')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .send(buf);
  });
}
