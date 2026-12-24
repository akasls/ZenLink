import { resolve, posix } from 'path';
import { existsSync, mkdirSync } from 'fs';
import { DATA_DIR } from '../../db/index.js';
import { isSafeUrl, safeFetch, getBoundedResponseText } from '../meta-scraper.js';
import { encryptAtRest, decryptAtRest } from '../../utils/crypto-at-rest.js';
import { evictOldestIfFull } from '../../utils/rate-limit.js';
import { SECRET_MASK, type DriveDriverType, type DriveListResult } from './types.js';

const DRIVE_LOCAL_ROOT = resolve(DATA_DIR, 'drive');
if (!existsSync(DRIVE_LOCAL_ROOT)) {
  mkdirSync(DRIVE_LOCAL_ROOT, { recursive: true });
}

export { DRIVE_LOCAL_ROOT };

const SECRET_CONFIG_KEYS = new Set([
  'client_secret',
  'refresh_token',
  'access_token',
  'secret_access_key',
  'password',
  'token',
  'cookie',
]);

// OAuth2 & 云盘登录访问令牌内存缓存（硬上限 200 条）
export const OAUTH_TOKEN_CACHE_MAX = 200;
export const oauthTokenCache = new Map<string, { token: string; expiresAt: number }>();
// 云盘路径 -> 远端 folderId / driveId 短期缓存（60s，硬上限 500 条）
export const GDRIVE_ID_CACHE_MAX = 500;
export const gdriveIdCache = new Map<string, { id: string; expiresAt: number }>();
// 远端网盘目录列表短期热缓存（30s TTL，最多 200 条，写操作自动失效）
export const DRIVE_LIST_CACHE_TTL_MS = 30_000;
export const DRIVE_LIST_CACHE_MAX = 200;
export const driveListCache = new Map<string, { result: DriveListResult; expiresAt: number }>();

export function setOauthTokenCache(key: string, token: string, expiresAt: number): void {
  const now = Date.now();
  if (!oauthTokenCache.has(key) && oauthTokenCache.size >= OAUTH_TOKEN_CACHE_MAX) {
    for (const [k, v] of oauthTokenCache.entries()) {
      if (v.expiresAt <= now) oauthTokenCache.delete(k);
    }
    evictOldestIfFull(oauthTokenCache, OAUTH_TOKEN_CACHE_MAX);
  }
  oauthTokenCache.set(key, { token, expiresAt });
}

export function setGdriveIdCache(key: string, id: string, ttlMs = 60_000): void {
  const now = Date.now();
  if (!gdriveIdCache.has(key) && gdriveIdCache.size >= GDRIVE_ID_CACHE_MAX) {
    for (const [k, v] of gdriveIdCache.entries()) {
      if (v.expiresAt <= now) gdriveIdCache.delete(k);
    }
    evictOldestIfFull(gdriveIdCache, GDRIVE_ID_CACHE_MAX);
  }
  gdriveIdCache.set(key, { id, expiresAt: now + ttlMs });
}

const driveCacheCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of oauthTokenCache.entries()) {
    if (v.expiresAt <= now) oauthTokenCache.delete(k);
  }
  evictOldestIfFull(oauthTokenCache, OAUTH_TOKEN_CACHE_MAX);
  for (const [k, v] of gdriveIdCache.entries()) {
    if (v.expiresAt <= now) gdriveIdCache.delete(k);
  }
  evictOldestIfFull(gdriveIdCache, GDRIVE_ID_CACHE_MAX);
  for (const [k, v] of driveListCache.entries()) {
    if (v.expiresAt <= now) driveListCache.delete(k);
  }
  evictOldestIfFull(driveListCache, DRIVE_LIST_CACHE_MAX);
}, 60_000);
driveCacheCleanupTimer.unref();

export function invalidateDriveListCache(mountId?: string) {
  if (!mountId) {
    driveListCache.clear();
    return;
  }
  for (const k of driveListCache.keys()) {
    if (k.startsWith(`${mountId}:`)) driveListCache.delete(k);
  }
}

export function clearDriveCaches(mountId?: string) {
  if (!mountId) {
    oauthTokenCache.clear();
    gdriveIdCache.clear();
    driveListCache.clear();
    return;
  }
  for (const k of oauthTokenCache.keys()) {
    if (k.startsWith(`${mountId}:`)) oauthTokenCache.delete(k);
  }
  for (const k of gdriveIdCache.keys()) {
    if (k.startsWith(`${mountId}:`)) gdriveIdCache.delete(k);
  }
  invalidateDriveListCache(mountId);
}

export function normalizePosixPath(raw: string): string {
  const cleaned = String(raw || '').replace(/\\/g, '/').replace(/\0/g, '').trim();
  const segments = cleaned.split('/');
  const stack: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') stack.pop();
    else stack.push(seg);
  }
  return '/' + stack.join('/');
}

export function normalizeMountPath(raw: string): string {
  const norm = normalizePosixPath(raw);
  if (norm === '/') return '';
  const segs = norm.split('/').filter(Boolean);
  if (segs.length !== 1) return '';
  const seg = segs[0];
  if (seg.length > 60 || /[\\/\0<>:"|?*]/.test(seg)) return '';
  return '/' + seg;
}

export function parseMountConfig(raw: string): Record<string, any> {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (SECRET_CONFIG_KEYS.has(k) && typeof v === 'string' && v) {
        out[k] = decryptAtRest(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeMountConfigEncrypted(cfg: Record<string, any>): string {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(cfg || {})) {
    if (SECRET_CONFIG_KEYS.has(k) && typeof v === 'string' && v.trim()) {
      out[k] = encryptAtRest(v.trim());
    } else {
      out[k] = v;
    }
  }
  return JSON.stringify(out);
}

export function maskMountConfig(cfg: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(cfg || {})) {
    if (SECRET_CONFIG_KEYS.has(k)) {
      out[k] = typeof v === 'string' && v.trim() ? SECRET_MASK : '';
    } else {
      out[k] = v;
    }
  }
  return out;
}

function extractConfigEndpointOrigin(cfg: Record<string, any>): string {
  for (const key of ['url', 'base_url', 'endpoint', 'api_url']) {
    const raw = typeof cfg?.[key] === 'string' ? cfg[key].trim() : '';
    if (!raw) continue;
    try {
      return new URL(raw).origin.toLowerCase();
    } catch {
      return raw.toLowerCase();
    }
  }
  return '';
}

export function mergeMountConfigWithExisting(
  incoming: Record<string, any>,
  existing: Record<string, any>
): Record<string, any> {
  const out: Record<string, any> = { ...incoming };
  const prevOrigin = extractConfigEndpointOrigin(existing);
  const nextOrigin = extractConfigEndpointOrigin(incoming);
  const originChanged = Boolean(prevOrigin && nextOrigin && prevOrigin !== nextOrigin);
  for (const k of SECRET_CONFIG_KEYS) {
    const v = out[k];
    if (v === undefined || v === '' || (typeof v === 'string' && v.includes('••••'))) {
      if (!originChanged && existing[k]) out[k] = existing[k];
      else delete out[k];
    }
  }
  return out;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus']);
const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'json', 'yaml', 'yml', 'xml', 'csv', 'log', 'ini', 'conf', 'sh', 'bash', 'ps1', 'js', 'ts', 'py', 'go', 'rs', 'java', 'html', 'css', 'pdf',
]);

export async function safeFetchStream(
  url: string,
  options: Record<string, any> = {},
  maxRedirects = 3,
  connectTimeoutMs = 20_000,
  externalSignal?: AbortSignal
): Promise<Response> {
  // 仅对建连与响应头设置超时，响应头到达后立即清除定时器，防止大文件流式下载/视频播放被误杀；
  // 同时透传外部客户端断连 AbortSignal，客户端提前断开时立即终止上游抓取并释放连接。
  const ctrl = new AbortController();
  const onExternalAbort = () => ctrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      ctrl.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => ctrl.abort(), connectTimeoutMs);
  try {
    const res = await safeFetch(url, { ...options, signal: ctrl.signal }, maxRedirects);
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    throw err;
  }
}

export function safeParseDriveJson(res: Response, text: string, label: string): any {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} 上游返回非 JSON 响应 (HTTP ${res.status})`);
  }
}

export function guessEntryType(name: string, isDir: boolean): number {
  if (isDir) return 1;
  const idx = name.lastIndexOf('.');
  const ext = idx > 0 ? name.slice(idx + 1).toLowerCase() : '';
  if (VIDEO_EXTS.has(ext)) return 2;
  if (AUDIO_EXTS.has(ext)) return 3;
  if (TEXT_EXTS.has(ext)) return 4;
  if (IMAGE_EXTS.has(ext)) return 5;
  return 0;
}

export function guessMimeType(filename: string): string {
  const idx = filename.lastIndexOf('.');
  const ext = idx > 0 ? filename.slice(idx + 1).toLowerCase() : '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    ogv: 'video/ogg',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    pdf: 'application/pdf',
    txt: 'text/plain; charset=utf-8',
    md: 'text/markdown; charset=utf-8',
    json: 'application/json; charset=utf-8',
    csv: 'text/csv; charset=utf-8',
    zip: 'application/zip',
  };
  return map[ext] || 'application/octet-stream';
}

export function buildStreamProxyUrl(virtualFullPath: string): string {
  return `/api/openlist/stream?path=${encodeURIComponent(virtualFullPath)}`;
}


/**
 * 校验各驱动配置合法性（含严格 SSRF 防护）
 */
export function validateDriveMountConfig(driver: DriveDriverType, cfg: Record<string, any>): string | null {
  if (driver === 'google_drive') {
    if (!String(cfg.client_id || '').trim()) return '请填写 Google OAuth Client ID';
    if (!String(cfg.client_secret || '').trim()) return '请填写 Google OAuth Client Secret';
    if (!String(cfg.refresh_token || '').trim()) return '请填写 Google Refresh Token（或通过 OAuth 授权码换取）';
    return null;
  }
  if (driver === 'onedrive') {
    if (!String(cfg.client_id || '').trim()) return '请填写 Microsoft 应用 Client ID';
    if (!String(cfg.refresh_token || '').trim()) return '请填写 OneDrive Refresh Token（或通过 OAuth 授权码换取）';
    return null;
  }
  if (driver === 'dropbox') {
    const hasAccess = Boolean(String(cfg.access_token || '').trim());
    const hasOAuth = Boolean(String(cfg.client_id || '').trim() && String(cfg.refresh_token || '').trim());
    if (!hasAccess && !hasOAuth) {
      return '请填写 Dropbox App Key + Refresh Token（或直接填写 Access Token）';
    }
    return null;
  }
  if (driver === 'aliyundrive') {
    const hasAccess = Boolean(String(cfg.access_token || '').trim());
    const hasOAuth = Boolean(
      String(cfg.client_id || '').trim() && String(cfg.client_secret || '').trim() && String(cfg.refresh_token || '').trim()
    );
    if (!hasAccess && !hasOAuth) {
      return '请填写阿里云盘 OpenAPI Client ID、Client Secret 与 Refresh Token（或直接填写 Access Token）';
    }
    return null;
  }
  if (driver === 'baidu_netdisk') {
    const hasAccess = Boolean(String(cfg.access_token || '').trim());
    const hasOAuth = Boolean(
      String(cfg.client_id || '').trim() && String(cfg.client_secret || '').trim() && String(cfg.refresh_token || '').trim()
    );
    if (!hasAccess && !hasOAuth) {
      return '请填写百度网盘 AppKey、SecretKey 与 Refresh Token（或直接填写 Access Token）';
    }
    return null;
  }
  if (driver === 'pan123') {
    if (!String(cfg.client_id || '').trim() || !String(cfg.client_secret || '').trim()) {
      return '请填写 123云盘开放平台 Client ID 与 Client Secret';
    }
    return null;
  }
  if (driver === 'quark') {
    if (!String(cfg.cookie || '').trim()) {
      return '请填写夸克网盘网页端 Cookie';
    }
    return null;
  }
  if (driver === 's3') {
    const ep = String(cfg.endpoint || '').trim();
    if (!ep || !/^https?:\/\//i.test(ep) || !isSafeUrl(ep)) {
      return '请填写合法的公网 S3 Endpoint 地址（禁止内网/环回地址）';
    }
    if (!String(cfg.bucket || '').trim()) return '请填写 S3 Bucket 名称';
    if (!String(cfg.access_key_id || '').trim() || !String(cfg.secret_access_key || '').trim()) {
      return '请填写完整的 Access Key ID 与 Secret Access Key';
    }
    const pub = String(cfg.public_domain || '').trim();
    if (pub && (!/^https?:\/\//i.test(pub) || !isSafeUrl(pub))) {
      return '公开访问域名不合法';
    }
    return null;
  }
  if (driver === 'webdav') {
    const url = String(cfg.url || '').trim();
    if (!url || !/^https?:\/\//i.test(url) || !isSafeUrl(url)) {
      return '请填写合法的公网 WebDAV 服务地址（禁止内网/环回地址）';
    }
    return null;
  }
  if (driver === 'local') {
    const sub = String(cfg.root_subpath || '').trim();
    if (sub && (sub.includes('..') || sub.includes('\\') || sub.includes('\0'))) {
      return '本机挂载子目录名称不合法';
    }
    return null;
  }
  if (driver === 'openlist') {
    const base = String(cfg.base_url || '').trim();
    if (!base || !/^https?:\/\//i.test(base) || !isSafeUrl(base)) {
      return '请填写合法的公网 OpenList 服务地址（禁止内网/环回地址）';
    }
    return null;
  }
  return '不支持的网盘存储驱动';
}

export async function exchangeOAuthCodeForRefreshToken(params: {
  provider: 'google_drive' | 'onedrive' | 'dropbox';
  client_id: string;
  client_secret?: string;
  redirect_uri: string;
  code: string;
  tenant?: string;
  region?: 'global' | 'cn';
}): Promise<{ refresh_token: string; access_token?: string }> {
  const tokenUrl =
    params.provider === 'google_drive'
      ? 'https://oauth2.googleapis.com/token'
      : params.provider === 'dropbox'
        ? 'https://api.dropboxapi.com/oauth2/token'
        : params.region === 'cn'
          ? `https://login.chinacloudapi.cn/${encodeURIComponent(params.tenant || 'common')}/oauth2/v2.0/token`
          : `https://login.microsoftonline.com/${encodeURIComponent(params.tenant || 'common')}/oauth2/v2.0/token`;

  const body = new URLSearchParams({
    client_id: params.client_id.trim(),
    code: params.code.trim(),
    redirect_uri: params.redirect_uri.trim(),
    grant_type: 'authorization_code',
  });
  if (params.client_secret?.trim()) body.set('client_secret', params.client_secret.trim());
  if (params.provider === 'onedrive') body.set('scope', 'Files.ReadWrite.All offline_access');

  const res = await safeFetch(
    tokenUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    },
    0
  );
  const text = await getBoundedResponseText(res, 64 * 1024);
  let json: any = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok || !json?.refresh_token) {
    throw new Error(json?.error_description || json?.error || `OAuth 换取 Refresh Token 失败 (HTTP ${res.status})`);
  }
  return { refresh_token: String(json.refresh_token), access_token: json.access_token ? String(json.access_token) : undefined };
}
