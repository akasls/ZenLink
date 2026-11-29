import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import { resolve, sep, extname } from 'path';
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from 'fs';
import { PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import dbHelper, { saveDatabase, DATA_DIR } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { getStorageSettings, getR2Client, validateR2Settings, StorageConfig } from '../utils/s3.js';
import { isSafeUrl, safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from '../services/meta-scraper.js';

const IMGBED_DIR = resolve(DATA_DIR, 'imgbed');
if (!existsSync(IMGBED_DIR)) {
  mkdirSync(IMGBED_DIR, { recursive: true });
}

const SECRET_MASK = '••••••••••••••••';
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 默认 20MB（自定义接口可配置 1~50MB）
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

// 内存缓存 Telegram file_path（Telegram file_path 约 1 小时有效，缓存 30 分钟减少重复 getFile 请求）
const tgFilePathCache = new Map<string, { filePath: string; expiresAt: number }>();

type ProviderType = 'local' | 'r2' | 'telegram' | 'custom';

interface ProfileRow {
  id: string;
  name: string;
  provider: ProviderType;
  is_default: number;
  config: string;
  created_at: string;
  updated_at: string;
}

interface ItemRow {
  id: string;
  profile_id: string | null;
  provider: ProviderType;
  filename: string;
  storage_key: string;
  url: string;
  mime_type: string;
  size: number;
  created_at: string;
}

const profileSchema = z.object({
  name: z.string().trim().min(1, '请输入渠道名称').max(60, '渠道名称过长'),
  provider: z.enum(['local', 'r2', 'telegram', 'custom']),
  is_default: z.boolean().optional(),
  config: z.record(z.string(), z.any()).optional().default({}),
});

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
      `INSERT INTO image_host_profiles (id, name, provider, is_default, config) VALUES ('local', '本机存储', 'local', ?, '{}')`,
      [hasAnyDefault ? 0 : 1]
    );
    saveDatabase();
  } else {
    const hasAnyDefault = dbHelper.get('SELECT id FROM image_host_profiles WHERE is_default = 1');
    if (!hasAnyDefault) {
      dbHelper.run("UPDATE image_host_profiles SET is_default = 1 WHERE id = 'local'");
      saveDatabase();
    }
  }
}

function parseStoredConfig(raw: string): Record<string, any> {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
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
  // 魔数快速防伪检测：拦截伪装成图片的 HTML / SVG / 脚本文件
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

  // 通过二进制魔数识别常见图片格式（最可靠）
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
  // ISO BMFF (mp4 / mov / avif)
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand.startsWith('avif') || brand === 'avis') return { mime: 'image/avif', ext: '.avif' };
    if (brand === 'qt  ') return { mime: 'video/quicktime', ext: '.mov' };
    return { mime: 'video/mp4', ext: '.mp4' };
  }
  // WebM / EBML
  if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { mime: 'video/webm', ext: '.webm' };
  }
  // Ogg
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return { mime: 'video/ogg', ext: '.ogv' };
  }

  // 回退基于 MIME 白名单 + 扩展名校验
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

function getEffectiveR2Config(cfg: Record<string, any>): { s3Cfg: Partial<StorageConfig>; bucket: string; publicDomain: string; pathPrefix: string } {
  const pathPrefix = sanitizePathPrefix(cfg.path_prefix);
  if (cfg.use_system_r2) {
    const sys = getStorageSettings();
    const bucket = (sys.r2_bucket_name || '').trim();
    if (!sys.r2_account_id || !sys.r2_access_key_id || !sys.r2_secret_access_key || !bucket) {
      throw new Error('系统存储中尚未配置完整的 Cloudflare R2 凭据，请先前往系统存储配置或在图床渠道中单独填写');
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
  writeFileSync(fullPath, buffer);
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
    throw new Error('初始化 Cloudflare R2 客户端失败，请检查凭据配置');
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
    // 兼容极少数直接返回纯文本 URL 的接口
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

  // 1. 获取全部图床渠道配置（敏感密钥脱敏）
  fastify.get('/api/imgbed/profiles', { preHandler: requireAuth }, async () => {
    ensureBuiltInLocalProfile();
    const rows = dbHelper.all(
      'SELECT * FROM image_host_profiles ORDER BY is_default DESC, CASE WHEN id = \'local\' THEN 0 ELSE 1 END, created_at ASC'
    ) as ProfileRow[];

    const profiles = rows.map((row) => ({
      id: row.id,
      name: row.name,
      provider: row.provider,
      is_default: !!row.is_default,
      config: maskProfileConfig(row.provider, parseStoredConfig(row.config)),
      created_at: row.created_at,
      updated_at: row.updated_at,
    }));
    return { profiles };
  });

  // 2. 新增图床渠道配置
  fastify.post('/api/imgbed/profiles', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = profileSchema.parse(request.body || {});
    let validatedConfig: Record<string, any>;
    try {
      validatedConfig = validateAndMergeConfig(body.provider, body.config || {});
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || '渠道配置不合法' });
    }

    const id = crypto.randomUUID();
    const setDefault = body.is_default ? 1 : 0;

    dbHelper.transaction(() => {
      if (setDefault) {
        dbHelper.run('UPDATE image_host_profiles SET is_default = 0');
      }
      dbHelper.run(
        'INSERT INTO image_host_profiles (id, name, provider, is_default, config) VALUES (?, ?, ?, ?, ?)',
        [id, body.name, body.provider, setDefault, JSON.stringify(validatedConfig)]
      );
    });
    saveDatabase();

    return reply.status(201).send({
      profile: {
        id,
        name: body.name,
        provider: body.provider,
        is_default: !!setDefault,
        config: maskProfileConfig(body.provider, validatedConfig),
      },
    });
  });

  // 3. 更新图床渠道配置
  fastify.put('/api/imgbed/profiles/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const existing = dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [id]) as ProfileRow | undefined;
    if (!existing) {
      return reply.status(404).send({ error: '图床渠道不存在' });
    }

    const body = profileSchema.parse(request.body || {});
    if (id === 'local' && body.provider !== 'local') {
      return reply.status(400).send({ error: '内置本机存储渠道不可更改驱动类型' });
    }

    const prevConfig = parseStoredConfig(existing.config);
    let mergedConfig: Record<string, any>;
    try {
      mergedConfig = validateAndMergeConfig(body.provider, body.config || {}, prevConfig);
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || '渠道配置不合法' });
    }

    dbHelper.transaction(() => {
      if (body.is_default) {
        dbHelper.run('UPDATE image_host_profiles SET is_default = 0');
      }
      const nextDefault = body.is_default !== undefined ? (body.is_default ? 1 : 0) : existing.is_default;
      dbHelper.run(
        `UPDATE image_host_profiles SET name = ?, provider = ?, is_default = ?, config = ?, updated_at = datetime('now') WHERE id = ?`,
        [body.name, body.provider, nextDefault, JSON.stringify(mergedConfig), id]
      );
    });
    ensureBuiltInLocalProfile();
    saveDatabase();

    return {
      profile: {
        id,
        name: body.name,
        provider: body.provider,
        is_default: body.is_default !== undefined ? !!body.is_default : !!existing.is_default,
        config: maskProfileConfig(body.provider, mergedConfig),
      },
    };
  });

  // 4. 设为默认上传渠道
  fastify.post('/api/imgbed/profiles/:id/default', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const existing = dbHelper.get('SELECT id FROM image_host_profiles WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '图床渠道不存在' });
    }

    dbHelper.transaction(() => {
      dbHelper.run('UPDATE image_host_profiles SET is_default = 0');
      dbHelper.run(`UPDATE image_host_profiles SET is_default = 1, updated_at = datetime('now') WHERE id = ?`, [id]);
    });
    saveDatabase();
    return { success: true };
  });

  // 5. 删除图床渠道配置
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
    ensureBuiltInLocalProfile();
    saveDatabase();
    return { success: true };
  });

  // 6. 统一图床上传接口（支持本机 / CF R2 / Telegram / 自定义接口）
  fastify.post('/api/imgbed/upload', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    ensureBuiltInLocalProfile();
    const query = (request.query || {}) as { profileId?: string };

    let fileBuffer: Buffer | null = null;
    let originalFilename = 'image.png';
    let rawMime = '';
    let requestedProfileId = query.profileId ? String(query.profileId).trim() : '';

    try {
      const parts = request.parts();
      for await (const part of parts) {
        if (part.type === 'file') {
          if (!fileBuffer) {
            originalFilename = part.filename || 'image.png';
            rawMime = part.mimetype || '';
            fileBuffer = await part.toBuffer();
          } else {
            // 排空多余文件流避免挂起
            await part.toBuffer();
          }
        } else if (part.fieldname === 'profileId' && typeof part.value === 'string' && part.value.trim()) {
          requestedProfileId = part.value.trim();
        }
      }
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || '解析上传文件失败' });
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return reply.status(400).send({ error: '请选择要上传的图片或视频文件' });
    }

    const profile = (requestedProfileId
      ? dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [requestedProfileId])
      : dbHelper.get('SELECT * FROM image_host_profiles WHERE is_default = 1 LIMIT 1') ||
        dbHelper.get("SELECT * FROM image_host_profiles WHERE id = 'local'")) as ProfileRow | undefined;

    if (!profile) {
      return reply.status(400).send({ error: '指定的图床上传渠道不存在' });
    }

    const cfg = parseStoredConfig(profile.config);
    const maxBytes =
      profile.provider === 'custom' && Number(cfg.max_size_mb) >= 1
        ? Math.min(Number(cfg.max_size_mb) * 1024 * 1024, HARD_MAX_UPLOAD_BYTES)
        : MAX_UPLOAD_BYTES;

    if (fileBuffer.length > maxBytes) {
      return reply.status(400).send({ error: `文件大小超过上限 (${Math.round(maxBytes / 1024 / 1024)}MB)` });
    }

    const detected = detectMimeAndExt(originalFilename, rawMime, fileBuffer);
    if (!detected) {
      return reply.status(400).send({
        error: '不支持的文件格式（仅允许常见安全图片 PNG/JPG/GIF/WebP/AVIF/BMP/ICO 及视频 MP4/WebM/MOV，禁止 HTML/SVG/脚本）',
      });
    }

    const itemId = crypto.randomUUID();
    let uploaded: { storageKey: string; url: string };
    try {
      if (profile.provider === 'local') {
        uploaded = await uploadToLocal(itemId, fileBuffer, detected.ext, cfg);
      } else if (profile.provider === 'r2') {
        uploaded = await uploadToR2(itemId, fileBuffer, detected.ext, detected.mime, cfg);
      } else if (profile.provider === 'telegram') {
        uploaded = await uploadToTelegram(itemId, fileBuffer, originalFilename, detected.ext, detected.mime, cfg);
      } else {
        uploaded = await uploadToCustomApi(itemId, fileBuffer, originalFilename, detected.ext, detected.mime, cfg);
      }
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || '上传失败，请检查渠道配置与网络连通性' });
    }

    const cleanName = (originalFilename || `${itemId}${detected.ext}`).slice(0, 180);
    dbHelper.run(
      `INSERT INTO image_host_items (id, profile_id, provider, filename, storage_key, url, mime_type, size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [itemId, profile.id, profile.provider, cleanName, uploaded.storageKey, uploaded.url, detected.mime, fileBuffer.length]
    );
    saveDatabase();

    const item = dbHelper.get('SELECT * FROM image_host_items WHERE id = ?', [itemId]) as ItemRow;
    const snippets = formatCopySnippets(uploaded.url, cleanName, detected.mime);

    return reply.status(201).send({
      item: { ...item, profile_name: profile.name },
      ...snippets,
    });
  });

  // 7. 获取图床上传历史记录
  fastify.get('/api/imgbed/items', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    const q = (request.query || {}) as { provider?: string; search?: string; limit?: string; offset?: string };
    const limit = Math.min(Math.max(parseInt(q.limit || '60', 10) || 60, 1), 200);
    const offset = Math.max(parseInt(q.offset || '0', 10) || 0, 0);

    const conditions: string[] = [];
    const params: any[] = [];

    if (q.provider && ['local', 'r2', 'telegram', 'custom'].includes(q.provider)) {
      conditions.push('i.provider = ?');
      params.push(q.provider);
    }
    if (q.search && q.search.trim()) {
      conditions.push('(i.filename LIKE ? OR i.url LIKE ?)');
      const like = `%${q.search.trim()}%`;
      params.push(like, like);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const items = dbHelper.all(
      `SELECT i.*, COALESCE(p.name, i.provider) as profile_name
       FROM image_host_items i
       LEFT JOIN image_host_profiles p ON i.profile_id = p.id
       ${whereSql}
       ORDER BY i.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const totalRow = dbHelper.get(
      `SELECT COUNT(*) as total FROM image_host_items i ${whereSql}`,
      params
    );

    return { items, total: totalRow?.total || 0 };
  });

  // 8. 删除已上传记录（本机与 R2 同步删除底层存储文件）
  fastify.delete('/api/imgbed/items/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的图片记录 ID' });
    }

    const item = dbHelper.get('SELECT * FROM image_host_items WHERE id = ?', [id]) as ItemRow | undefined;
    if (!item) {
      return reply.status(404).send({ error: '图片记录不存在' });
    }

    if (item.provider === 'local' && RAW_FILENAME_REGEX.test(item.storage_key)) {
      const fullPath = resolve(IMGBED_DIR, item.storage_key);
      if (fullPath.startsWith(IMGBED_DIR + sep) && existsSync(fullPath)) {
        try {
          unlinkSync(fullPath);
        } catch {}
      }
    } else if (item.provider === 'r2' && item.storage_key) {
      try {
        const profile = item.profile_id
          ? (dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [item.profile_id]) as ProfileRow | undefined)
          : undefined;
        const cfg = profile ? parseStoredConfig(profile.config) : { use_system_r2: true };
        const { s3Cfg, bucket } = getEffectiveR2Config(cfg);
        const client = getR2Client(s3Cfg);
        if (client && bucket) {
          await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: item.storage_key }));
        }
      } catch {}
    }

    dbHelper.run('DELETE FROM image_host_items WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  // 9. 公开访问本机图床文件
  fastify.get('/api/imgbed/raw/:filename', async (request: FastifyRequest, reply: FastifyReply) => {
    const { filename } = request.params as { filename: string };
    if (!RAW_FILENAME_REGEX.test(filename)) {
      return reply.status(400).send({ error: '非法文件名' });
    }

    const fullPath = resolve(IMGBED_DIR, filename);
    if (!fullPath.startsWith(IMGBED_DIR + sep) || !existsSync(fullPath)) {
      return reply.status(404).send({ error: '图片不存在' });
    }

    const ext = extname(filename).toLowerCase();
    const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
    const data = readFileSync(fullPath);

    return reply
      .header('Content-Type', mime)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .send(data);
  });

  // 10. 公开访问 R2 图床文件（未配置自定义公开域名时的服务端代理）
  fastify.get('/api/imgbed/file/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的文件 ID' });
    }

    const item = dbHelper.get("SELECT * FROM image_host_items WHERE id = ? AND provider = 'r2'", [id]) as ItemRow | undefined;
    if (!item) {
      return reply.status(404).send({ error: '图片不存在' });
    }

    try {
      const profile = item.profile_id
        ? (dbHelper.get('SELECT * FROM image_host_profiles WHERE id = ?', [item.profile_id]) as ProfileRow | undefined)
        : undefined;
      const cfg = profile ? parseStoredConfig(profile.config) : { use_system_r2: true };
      const { s3Cfg, bucket } = getEffectiveR2Config(cfg);
      const client = getR2Client(s3Cfg);
      if (!client || !bucket) {
        return reply.status(503).send({ error: 'R2 渠道未就绪' });
      }
      const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: item.storage_key }));
      if (!res.Body) {
        return reply.status(404).send({ error: '远程文件不存在' });
      }
      const bytes = await res.Body.transformToByteArray();
      return reply
        .header('Content-Type', item.mime_type || 'application/octet-stream')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .send(Buffer.from(bytes));
    } catch {
      return reply.status(502).send({ error: '拉取 R2 图片失败' });
    }
  });

  // 11. 公开访问 Telegram 图床文件（服务端安全代理，绝不暴露 Bot Token）
  fastify.get('/api/imgbed/tg/:id', async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的文件 ID' });
    }

    const item = dbHelper.get("SELECT * FROM image_host_items WHERE id = ? AND provider = 'telegram'", [id]) as ItemRow | undefined;
    if (!item || !item.profile_id) {
      return reply.status(404).send({ error: '图片不存在' });
    }

    const profile = dbHelper.get("SELECT * FROM image_host_profiles WHERE id = ? AND provider = 'telegram'", [item.profile_id]) as
      | ProfileRow
      | undefined;
    if (!profile) {
      return reply.status(404).send({ error: '关联的 Telegram 渠道已删除' });
    }

    const cfg = parseStoredConfig(profile.config);
    const botToken = String(cfg.bot_token || '').trim();
    const apiBase = String(cfg.api_base || 'https://api.telegram.org').trim().replace(/\/+$/, '');
    if (!botToken || !isSafeUrl(apiBase)) {
      return reply.status(503).send({ error: 'Telegram 渠道配置无效' });
    }

    try {
      const cacheKey = `${profile.id}:${item.storage_key}`;
      let tgFilePath = '';
      const cached = tgFilePathCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        tgFilePath = cached.filePath;
      } else {
        const infoRes = await safeFetch(
          `${apiBase}/bot${botToken}/getFile?file_id=${encodeURIComponent(item.storage_key)}`,
          { signal: AbortSignal.timeout(15000) },
          0
        );
        const infoText = await getBoundedResponseText(infoRes, 64 * 1024);
        const infoJson = JSON.parse(infoText);
        if (!infoRes.ok || !infoJson?.ok || !infoJson?.result?.file_path) {
          return reply.status(404).send({ error: 'Telegram 文件已失效或不存在' });
        }
        tgFilePath = String(infoJson.result.file_path).replace(/^\/+/, '');
        if (tgFilePath.includes('..')) {
          return reply.status(400).send({ error: '非法远程路径' });
        }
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
        return reply.status(502).send({ error: '拉取 Telegram 文件失败' });
      }

      const buf = await getBoundedResponseBuffer(fileRes, MAX_UPLOAD_BYTES);
      return reply
        .header('Content-Type', item.mime_type || 'application/octet-stream')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .send(buf);
    } catch {
      return reply.status(502).send({ error: '拉取 Telegram 图片失败' });
    }
  });
}
