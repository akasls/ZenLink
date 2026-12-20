import { resolve, dirname, sep, posix } from 'path';
import crypto from 'crypto';
import { existsSync, mkdirSync, promises as fsPromises, createReadStream } from 'fs';
import { Readable } from 'stream';
import * as cheerio from 'cheerio';
import {
  S3Client,
  ListObjectsV2Command,
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { DATA_DIR } from '../db/index.js';
import { isSafeUrl, isSafeUrlAsync, safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from './meta-scraper.js';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';

export type DriveDriverType =
  | 'google_drive'
  | 'onedrive'
  | 'dropbox'
  | 'aliyundrive'
  | 'baidu_netdisk'
  | 'pan123'
  | 'quark'
  | 's3'
  | 'webdav'
  | 'local'
  | 'openlist';

export const DRIVE_DRIVER_LABELS: Record<DriveDriverType, string> = {
  google_drive: 'Google Drive',
  onedrive: 'Microsoft OneDrive',
  dropbox: 'Dropbox',
  aliyundrive: '阿里云盘',
  baidu_netdisk: '百度网盘',
  pan123: '123云盘',
  quark: '夸克网盘',
  s3: 'S3 / R2 / OSS 对象存储',
  webdav: 'WebDAV 网盘',
  local: '本机存储目录',
  openlist: 'OpenList / AList 实例',
};

export const SECRET_MASK = '••••••••••••••••';
const DRIVE_LOCAL_ROOT = resolve(DATA_DIR, 'drive');
if (!existsSync(DRIVE_LOCAL_ROOT)) {
  mkdirSync(DRIVE_LOCAL_ROOT, { recursive: true });
}

export interface DriveMountRow {
  id: string;
  mount_path: string;
  name: string;
  driver: DriveDriverType;
  remark?: string;
  enabled: number;
  sort_order: number;
  public_visible: number;
  public_download?: number;
  public_upload?: number;
  config: string;
  created_at: string;
  updated_at: string;
}

export interface DriveEntry {
  name: string;
  size: number;
  is_dir: boolean;
  modified: string;
  created?: string;
  thumb?: string;
  type: number;
  driver?: string;
}

export interface DriveFileDetail extends DriveEntry {
  raw_url: string;
  readme?: string;
  provider?: string;
}

export interface DriveSearchHit {
  parent: string;
  name: string;
  is_dir: boolean;
  size: number;
  type: number;
}

export interface DriveListResult {
  content: DriveEntry[];
  total: number;
  readme: string;
  write: boolean;
  provider: string;
}

export interface DriveStreamResult {
  stream: Readable | Buffer;
  contentType: string;
  contentLength?: number;
  statusCode?: number;
  contentRange?: string;
  acceptRanges?: string;
  etag?: string;
  lastModified?: string;
  notModified?: boolean;
  filename: string;
}

const SECRET_CONFIG_KEYS = new Set([
  'client_secret',
  'refresh_token',
  'access_token',
  'secret_access_key',
  'password',
  'token',
  'cookie',
]);

// OAuth2 & 云盘登录访问令牌内存缓存
const oauthTokenCache = new Map<string, { token: string; expiresAt: number }>();
// 云盘路径 -> 远端 folderId / driveId 短期缓存（60s）
const gdriveIdCache = new Map<string, { id: string; expiresAt: number }>();
// 远端网盘目录列表短期热缓存（30s TTL，最多 200 条，写操作自动失效）
const DRIVE_LIST_CACHE_TTL_MS = 30_000;
const DRIVE_LIST_CACHE_MAX = 200;
const driveListCache = new Map<string, { result: DriveListResult; expiresAt: number }>();

const driveCacheCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of oauthTokenCache.entries()) {
    if (v.expiresAt <= now) oauthTokenCache.delete(k);
  }
  if (oauthTokenCache.size > 200) oauthTokenCache.clear();
  for (const [k, v] of gdriveIdCache.entries()) {
    if (v.expiresAt <= now) gdriveIdCache.delete(k);
  }
  if (gdriveIdCache.size > 500) gdriveIdCache.clear();
  for (const [k, v] of driveListCache.entries()) {
    if (v.expiresAt <= now) driveListCache.delete(k);
  }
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

async function safeFetchStream(
  url: string,
  options: Record<string, any> = {},
  maxRedirects = 3,
  connectTimeoutMs = 20_000
): Promise<Response> {
  // 仅对建连与响应头设置超时，响应头到达后立即清除定时器，防止大文件流式下载/视频播放满 60s 被强行中断
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), connectTimeoutMs);
  try {
    const res = await safeFetch(url, { ...options, signal: ctrl.signal }, maxRedirects);
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

function safeParseDriveJson(res: Response, text: string, label: string): any {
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

function buildStreamProxyUrl(virtualFullPath: string): string {
  return `/api/openlist/stream?path=${encodeURIComponent(virtualFullPath)}`;
}

// =========================================================================
// 1. Google Drive (REST API v3)
// =========================================================================

async function getGoogleAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
  const clientId = String(cfg.client_id || '').trim();
  const clientSecret = String(cfg.client_secret || '').trim();
  const refreshToken = String(cfg.refresh_token || '').trim();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Google Drive 缺少 Client ID、Client Secret 或 Refresh Token');
  }
  const cacheKey = `${mountId}:gdrive`;
  if (!force) {
    const cached = oauthTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await safeFetch(
    'https://oauth2.googleapis.com/token',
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
  if (!res.ok || !json?.access_token) {
    throw new Error(json?.error_description || json?.error || `Google OAuth 刷新令牌失败 (HTTP ${res.status})`);
  }
  const expiresIn = Math.max(300, Number(json.expires_in) || 3600);
  oauthTokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + expiresIn * 1000 });
  return json.access_token;
}

function escapeGDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function resolveGDriveItemByPath(
  mountId: string,
  cfg: Record<string, any>,
  accessToken: string,
  subPath: string
): Promise<{ id: string; name: string; is_dir: boolean; size: number; modified: string; thumb: string } | null> {
  const rootId = String(cfg.root_folder_id || 'root').trim() || 'root';
  const clean = normalizePosixPath(subPath);
  if (clean === '/') {
    return { id: rootId, name: '', is_dir: true, size: 0, modified: '', thumb: '' };
  }

  const segs = clean.split('/').filter(Boolean);
  let parentId = rootId;
  let lastFile: any = null;

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const isLast = i === segs.length - 1;
    const prefixPath = '/' + segs.slice(0, i + 1).join('/');
    const cacheKey = `${mountId}:${prefixPath}`;
    if (!isLast) {
      const cached = gdriveIdCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        parentId = cached.id;
        continue;
      }
    }

    const q = `'${escapeGDriveQuery(parentId)}' in parents and name = '${escapeGDriveQuery(seg)}' and trashed = false`;
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,modifiedTime,thumbnailLink)&pageSize=2&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await safeFetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) }, 0);
    const text = await getBoundedResponseText(res, 256 * 1024);
    if (!res.ok) throw new Error(`Google Drive 查询失败 (HTTP ${res.status})`);
    const json = JSON.parse(text);
    const hit = Array.isArray(json.files) ? json.files[0] : null;
    if (!hit) return null;

    const isDir = hit.mimeType === 'application/vnd.google-apps.folder';
    if (isDir) {
      if (gdriveIdCache.size > 500) gdriveIdCache.clear();
      gdriveIdCache.set(cacheKey, { id: hit.id, expiresAt: Date.now() + 60_000 });
    }
    parentId = hit.id;
    lastFile = {
      id: hit.id,
      name: hit.name,
      is_dir: isDir,
      size: Number(hit.size || 0),
      modified: hit.modifiedTime || '',
      thumb: hit.thumbnailLink || '',
    };
  }
  return lastFile;
}

// =========================================================================
// 2. Microsoft OneDrive / SharePoint (Microsoft Graph API v1.0)
// =========================================================================

function getOneDriveEndpoints(cfg: Record<string, any>) {
  const isCn = cfg.region === 'cn';
  const tenant = String(cfg.tenant || 'common').trim() || 'common';
  return {
    tokenUrl: isCn
      ? `https://login.chinacloudapi.cn/${encodeURIComponent(tenant)}/oauth2/v2.0/token`
      : `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
    graphBase: isCn ? 'https://microsoftgraph.chinacloudapi.cn/v1.0' : 'https://graph.microsoft.com/v1.0',
  };
}

async function getOneDriveAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
  const clientId = String(cfg.client_id || '').trim();
  const clientSecret = String(cfg.client_secret || '').trim();
  const refreshToken = String(cfg.refresh_token || '').trim();
  if (!clientId || !refreshToken) {
    throw new Error('OneDrive 缺少 Client ID 或 Refresh Token');
  }
  const cacheKey = `${mountId}:onedrive`;
  if (!force) {
    const cached = oauthTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  }

  const { tokenUrl } = getOneDriveEndpoints(cfg);
  const params = new URLSearchParams({
    client_id: clientId,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
    scope: 'Files.ReadWrite.All offline_access',
  });
  if (clientSecret) params.set('client_secret', clientSecret);

  const res = await safeFetch(
    tokenUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: AbortSignal.timeout(15_000),
    },
    0
  );
  const text = await getBoundedResponseText(res, 64 * 1024);
  let json: any = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok || !json?.access_token) {
    throw new Error(json?.error_description || json?.error || `OneDrive 刷新令牌失败 (HTTP ${res.status})`);
  }
  const expiresIn = Math.max(300, Number(json.expires_in) || 3600);
  oauthTokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + expiresIn * 1000 });
  return json.access_token;
}

function buildOneDriveItemPath(cfg: Record<string, any>, subPath: string): string {
  const root = normalizePosixPath(cfg.root_path || '/');
  const sub = normalizePosixPath(subPath);
  const combined = root === '/' ? sub : sub === '/' ? root : `${root}${sub}`;
  if (combined === '/') return '/me/drive/root';
  const encoded = combined
    .split('/')
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `/me/drive/root:/${encoded}:`;
}

// =========================================================================
// 3. S3 / Cloudflare R2 / OSS / MinIO
// =========================================================================

const driveS3ClientPool = new Map<string, S3Client>();
const DRIVE_S3_POOL_MAX = 16;

async function createDriveS3Client(cfg: Record<string, any>): Promise<{ client: S3Client; bucket: string; prefix: string; publicDomain: string }> {
  const endpoint = String(cfg.endpoint || '').trim().replace(/\/+$/, '');
  const accessKeyId = String(cfg.access_key_id || '').trim();
  const secretAccessKey = String(cfg.secret_access_key || '').trim();
  const bucket = String(cfg.bucket || '').trim();
  const region = String(cfg.region || 'auto').trim() || 'auto';
  const prefix = String(cfg.prefix || '').trim().replace(/^\/+|\/+$/g, '');
  const publicDomain = String(cfg.public_domain || '').trim().replace(/\/+$/, '');
  const forcePathStyle = Boolean(cfg.force_path_style);

  // 强制异步 DNS 校验，彻底抵御指向内网/环回/云元数据 IP 的 S3 Endpoint DNS Rebinding SSRF
  if (!endpoint || !isSafeUrl(endpoint) || !(await isSafeUrlAsync(endpoint))) {
    throw new Error('S3 Endpoint 地址不合法或解析至受保护内网地址（已拦截 SSRF）');
  }
  if (!accessKeyId || !secretAccessKey || !bucket) {
    throw new Error('S3 存储缺少 Access Key、Secret Key 或 Bucket 名称');
  }

  const secretHash = crypto.createHash('sha256').update(secretAccessKey).digest('hex').slice(0, 16);
  const poolKey = `${endpoint}|${region}|${accessKeyId}|${secretHash}|${forcePathStyle ? '1' : '0'}`;
  let client = driveS3ClientPool.get(poolKey);
  if (client) {
    driveS3ClientPool.delete(poolKey);
    driveS3ClientPool.set(poolKey, client);
  } else {
    if (driveS3ClientPool.size >= DRIVE_S3_POOL_MAX) {
      const oldestKey = driveS3ClientPool.keys().next().value;
      if (oldestKey) {
        const oldClient = driveS3ClientPool.get(oldestKey);
        driveS3ClientPool.delete(oldestKey);
        try { oldClient?.destroy(); } catch {}
      }
    }
    client = new S3Client({
      region,
      endpoint,
      forcePathStyle,
      credentials: { accessKeyId, secretAccessKey },
    });
    driveS3ClientPool.set(poolKey, client);
  }
  return { client, bucket, prefix, publicDomain };
}

function buildS3Key(prefix: string, subPath: string, trailingSlash = false): string {
  const cleanSub = normalizePosixPath(subPath).replace(/^\/+/, '');
  const joined = [prefix, cleanSub].filter(Boolean).join('/');
  if (!joined) return '';
  return trailingSlash ? `${joined.replace(/\/+$/, '')}/` : joined.replace(/\/+$/, '');
}

// =========================================================================
// 4. WebDAV (PROPFIND / MKCOL / MOVE / DELETE / PUT / GET, Basic & Bearer)
// =========================================================================

const WEBDAV_PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:displayname/></d:prop></d:propfind>';

function buildWebDavTargetUrl(cfg: Record<string, any>, subPath: string): { url: string; headers: Record<string, string> } {
  const baseUrl = String(cfg.url || '').trim().replace(/\/+$/, '');
  if (!baseUrl || !isSafeUrl(baseUrl)) {
    throw new Error('WebDAV 地址不合法（禁止内网/环回地址）');
  }
  const root = normalizePosixPath(cfg.root_path || '/');
  const sub = normalizePosixPath(subPath);
  const full = root === '/' ? sub : sub === '/' ? root : `${root}${sub}`;
  const encodedPath = full
    .split('/')
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join('/');
  const url = encodedPath ? `${baseUrl}/${encodedPath}` : `${baseUrl}/`;
  const headers: Record<string, string> = {};
  if (cfg.auth_type === 'bearer' && String(cfg.token || '').trim()) {
    headers.Authorization = `Bearer ${String(cfg.token).trim()}`;
  } else {
    const user = String(cfg.username || '').trim();
    const pass = String(cfg.password || '');
    if (user || pass) {
      headers.Authorization = `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`;
    }
  }
  return { url, headers };
}

function parseWebDavPropfindXml(xml: string, requestUrl: string): DriveEntry[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const reqPathname = new URL(requestUrl).pathname.replace(/\/+$/, '') || '/';
  const entries: DriveEntry[] = [];

  $('d\\:response, D\\:response, response').each((_i, el) => {
    const hrefRaw = $(el).find('d\\:href, D\\:href, href').first().text().trim();
    if (!hrefRaw) return;
    let itemPath = hrefRaw;
    try {
      if (/^https?:\/\//i.test(hrefRaw)) itemPath = new URL(hrefRaw).pathname;
    } catch {}
    const decodedPath = decodeURIComponent(itemPath).replace(/\/+$/, '') || '/';
    const decodedReq = decodeURIComponent(reqPathname).replace(/\/+$/, '') || '/';
    if (decodedPath === decodedReq) return; // 跳过当前目录自身

    const name = posix.basename(decodedPath);
    if (!name || name === '.' || name === '..') return;

    const resourceTypeHtml = $(el).find('d\\:resourcetype, D\\:resourcetype, resourcetype').first().html() || '';
    const isDir = /collection/i.test(resourceTypeHtml) || hrefRaw.endsWith('/');
    const sizeText = $(el).find('d\\:getcontentlength, D\\:getcontentlength, getcontentlength').first().text().trim();
    const modified = $(el).find('d\\:getlastmodified, D\\:getlastmodified, getlastmodified').first().text().trim();

    entries.push({
      name,
      is_dir: isDir,
      size: isDir ? 0 : Number(sizeText) || 0,
      modified: modified ? new Date(modified).toISOString() : '',
      type: guessEntryType(name, isDir),
    });
  });
  return entries;
}

// =========================================================================
// 5. Local Chrooted Directory (confined strictly inside server/data/drive/)
// =========================================================================

async function resolveLocalMountPath(mountId: string, cfg: Record<string, any>, subPath: string): Promise<string> {
  const subRootRaw = String(cfg.root_subpath || mountId).replace(/\\/g, '/').replace(/\0/g, '').trim();
  const safeSubRoot = normalizePosixPath(subRootRaw).replace(/^\/+/, '') || mountId;
  const mountRoot = resolve(DRIVE_LOCAL_ROOT, safeSubRoot);
  if (mountRoot !== DRIVE_LOCAL_ROOT && !mountRoot.startsWith(DRIVE_LOCAL_ROOT + sep)) {
    throw new Error('本机挂载目录超出安全范围');
  }
  await fsPromises.mkdir(mountRoot, { recursive: true });

  // 真实路径校验：防止符号链接跳出 DRIVE_LOCAL_ROOT / mountRoot 沙箱
  const realDriveRoot = await fsPromises.realpath(DRIVE_LOCAL_ROOT);
  const realMountRoot = await fsPromises.realpath(mountRoot);
  if (realMountRoot !== realDriveRoot && !realMountRoot.startsWith(realDriveRoot + sep)) {
    throw new Error('本机挂载目录存在非法符号链接越权');
  }

  const cleanSub = normalizePosixPath(subPath).replace(/^\/+/, '');
  const full = cleanSub ? resolve(mountRoot, cleanSub) : mountRoot;
  if (full !== mountRoot && !full.startsWith(mountRoot + sep)) {
    throw new Error('非法路径越权');
  }

  // 向上回溯至最近已存在的真实节点并校验 realpath，阻断目录或文件级符号链接逃逸
  let cursor = full;
  while (true) {
    try {
      const realCursor = await fsPromises.realpath(cursor);
      if (realCursor !== realMountRoot && !realCursor.startsWith(realMountRoot + sep)) {
        throw new Error('检测到符号链接越权访问，已拦截');
      }
      break;
    } catch (err: any) {
      if (err?.code !== 'ENOENT') throw err;
      const parent = dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  }

  return full;
}

// =========================================================================
// 6. OpenList / AList v3 Remote Instance Driver (backward-compatible)
// =========================================================================

async function resolveOpenListRemoteToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
  const mode = cfg.auth_mode || 'token';
  if (mode === 'guest') return '';
  if (mode === 'token') return String(cfg.token || '').trim();
  const baseUrl = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  const username = String(cfg.username || '').trim();
  const password = String(cfg.password || '');
  if (!baseUrl || !isSafeUrl(baseUrl) || !username || !password) {
    throw new Error('OpenList 实例地址或账密未配置完整');
  }
  const cacheKey = `${mountId}:openlist`;
  if (!force) {
    const cached = oauthTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.token;
  }
  const res = await safeFetch(
    `${baseUrl}/api/auth/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
      signal: AbortSignal.timeout(15_000),
    },
    0
  );
  const json = JSON.parse(await getBoundedResponseText(res, 128 * 1024));
  if (!res.ok || Number(json?.code) !== 200 || !json?.data?.token) {
    throw new Error(json?.message || 'OpenList 登录失败');
  }
  const token = String(json.data.token);
  oauthTokenCache.set(cacheKey, { token, expiresAt: Date.now() + 24 * 3600_000 });
  return token;
}

async function callOpenListInstance(
  mountId: string,
  cfg: Record<string, any>,
  endpoint: string,
  payload: Record<string, unknown>
): Promise<{ code: number; message: string; data: any }> {
  const baseUrl = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  if (!baseUrl || !isSafeUrl(baseUrl)) {
    throw new Error('OpenList 实例地址不合法（禁止内网/环回地址）');
  }
  const runOnce = async (force: boolean) => {
    const token = await resolveOpenListRemoteToken(mountId, cfg, force);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = token;
    const res = await safeFetch(
      `${baseUrl}${endpoint}`,
      { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000) },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 4 * 1024 * 1024));
    return { code: Number(json?.code ?? res.status), message: String(json?.message || ''), data: json?.data };
  };
  let r = await runOnce(false);
  if (r.code === 401 && cfg.auth_mode === 'password') r = await runOnce(true);
  return r;
}

function joinOpenListRemotePath(cfg: Record<string, any>, subPath: string): string {
  const root = normalizePosixPath(cfg.root_path || '/');
  const sub = normalizePosixPath(subPath);
  return root === '/' ? sub : sub === '/' ? root : `${root}${sub}`;
}

// =========================================================================
// 7. Dropbox (API v2)
// =========================================================================

function dropboxHeaderSafeJson(obj: Record<string, any>): string {
  return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
}

function buildDropboxPath(cfg: Record<string, any>, subPath: string): string {
  const root = normalizePosixPath(cfg.root_path || '/');
  const sub = normalizePosixPath(subPath);
  const full = root === '/' ? sub : sub === '/' ? root : `${root}${sub}`;
  return full === '/' ? '' : full;
}

async function getDropboxAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
  const refreshToken = String(cfg.refresh_token || '').trim();
  const directToken = String(cfg.access_token || '').trim();
  if (!refreshToken && directToken) return directToken;
  const clientId = String(cfg.client_id || '').trim();
  const clientSecret = String(cfg.client_secret || '').trim();
  if (!clientId || !refreshToken) {
    throw new Error('Dropbox 缺少 App Key (Client ID) 与 Refresh Token（或直接填写 Access Token）');
  }
  const cacheKey = `${mountId}:dropbox`;
  if (!force) {
    const cached = oauthTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  }
  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
  });
  if (clientSecret) params.set('client_secret', clientSecret);
  const res = await safeFetch(
    'https://api.dropboxapi.com/oauth2/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: AbortSignal.timeout(15_000),
    },
    0
  );
  const text = await getBoundedResponseText(res, 64 * 1024);
  let json: any = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok || !json?.access_token) {
    throw new Error(json?.error_description || json?.error_summary || `Dropbox 刷新令牌失败 (HTTP ${res.status})`);
  }
  const expiresIn = Math.max(300, Number(json.expires_in) || 14400);
  oauthTokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + expiresIn * 1000 });
  return json.access_token;
}

// =========================================================================
// 8. 阿里云盘 (AliyunDrive OpenAPI: https://openapi.alipan.com)
// =========================================================================

async function getAliyunAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
  const directToken = String(cfg.access_token || '').trim();
  const refreshToken = String(cfg.refresh_token || '').trim();
  const clientId = String(cfg.client_id || '').trim();
  const clientSecret = String(cfg.client_secret || '').trim();
  if (!refreshToken && directToken) return directToken;
  if (!refreshToken || !clientId || !clientSecret) {
    throw new Error('阿里云盘需要配置 Client ID、Client Secret 与 Refresh Token（或直接填写 Access Token）');
  }
  const cacheKey = `${mountId}:aliyundrive`;
  if (!force) {
    const cached = oauthTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  }
  const res = await safeFetch(
    'https://openapi.alipan.com/oauth/access_token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(15_000),
    },
    0
  );
  const text = await getBoundedResponseText(res, 64 * 1024);
  let json: any = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok || !json?.access_token) {
    throw new Error(json?.message || json?.code || `阿里云盘刷新令牌失败 (HTTP ${res.status})`);
  }
  const expiresIn = Math.max(300, Number(json.expires_in) || 7200);
  oauthTokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + expiresIn * 1000 });
  return json.access_token;
}

async function getAliyunDriveId(mountId: string, cfg: Record<string, any>, token: string): Promise<string> {
  const driveType = cfg.drive_type === 'backup' ? 'backup' : 'resource';
  const cacheKey = `${mountId}:ali_drive:${driveType}`;
  const cached = gdriveIdCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.id;

  const res = await safeFetch(
    'https://openapi.alipan.com/adrive/v1.0/user/getDriveInfo',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(15_000),
    },
    0
  );
  const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
  if (!res.ok) throw new Error(json?.message || `获取阿里云盘 Drive ID 失败 (HTTP ${res.status})`);
  const driveId =
    driveType === 'backup'
      ? String(json.backup_drive_id || json.default_drive_id || '')
      : String(json.resource_drive_id || json.default_drive_id || '');
  if (!driveId) throw new Error('未能获取到有效的阿里云盘 Drive ID');
  gdriveIdCache.set(cacheKey, { id: driveId, expiresAt: Date.now() + 300_000 });
  return driveId;
}

async function resolveAliyunItemByPath(
  mountId: string,
  cfg: Record<string, any>,
  token: string,
  driveId: string,
  subPath: string
): Promise<{ id: string; name: string; is_dir: boolean; size: number; modified: string; thumb: string } | null> {
  const rootId = String(cfg.root_folder_id || 'root').trim() || 'root';
  const clean = normalizePosixPath(subPath);
  if (clean === '/') {
    return { id: rootId, name: '', is_dir: true, size: 0, modified: '', thumb: '' };
  }
  const segs = clean.split('/').filter(Boolean);
  let parentId = rootId;
  let last: any = null;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const isLast = i === segs.length - 1;
    const cacheKey = `${mountId}:ali:/${segs.slice(0, i + 1).join('/')}`;
    if (!isLast) {
      const cached = gdriveIdCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        parentId = cached.id;
        continue;
      }
    }
    const res = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/list',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, parent_file_id: parentId, limit: 200 }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 1024 * 1024));
    if (!res.ok) throw new Error(json?.message || `阿里云盘目录查询失败 (HTTP ${res.status})`);
    const hit = (json.items || []).find((it: any) => it?.name === seg);
    if (!hit) return null;
    const isDir = hit.type === 'folder';
    if (isDir) {
      if (gdriveIdCache.size > 500) gdriveIdCache.clear();
      gdriveIdCache.set(cacheKey, { id: hit.file_id, expiresAt: Date.now() + 60_000 });
    }
    parentId = hit.file_id;
    last = {
      id: String(hit.file_id),
      name: String(hit.name || seg),
      is_dir: isDir,
      size: isDir ? 0 : Number(hit.size || 0),
      modified: String(hit.updated_at || ''),
      thumb: String(hit.thumbnail || ''),
    };
  }
  return last;
}

// =========================================================================
// 9. 百度网盘 (Baidu Netdisk OpenAPI: https://pan.baidu.com)
// =========================================================================

async function getBaiduAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
  const directToken = String(cfg.access_token || '').trim();
  const refreshToken = String(cfg.refresh_token || '').trim();
  const clientId = String(cfg.client_id || '').trim();
  const clientSecret = String(cfg.client_secret || '').trim();
  if (!refreshToken && directToken) return directToken;
  if (!refreshToken || !clientId || !clientSecret) {
    throw new Error('百度网盘需要配置 AppKey (Client ID)、SecretKey 与 Refresh Token（或直接填写 Access Token）');
  }
  const cacheKey = `${mountId}:baidu`;
  if (!force) {
    const cached = oauthTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  }
  const url = `https://openapi.baidu.com/oauth/2.0/token?grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}&client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}`;
  const res = await safeFetch(url, { signal: AbortSignal.timeout(15_000) }, 0);
  const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
  if (!res.ok || !json?.access_token) {
    throw new Error(json?.error_description || json?.error || `百度网盘刷新令牌失败 (HTTP ${res.status})`);
  }
  const expiresIn = Math.max(300, Number(json.expires_in) || 86400);
  oauthTokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + expiresIn * 1000 });
  return json.access_token;
}

function joinBaiduPath(cfg: Record<string, any>, subPath: string): string {
  const root = normalizePosixPath(cfg.root_path || '/');
  const sub = normalizePosixPath(subPath);
  return root === '/' ? sub : sub === '/' ? root : `${root}${sub}`;
}

async function resolveBaiduFileMeta(token: string, cfg: Record<string, any>, subPath: string): Promise<any> {
  const clean = normalizePosixPath(subPath);
  const parentDir = joinBaiduPath(cfg, posix.dirname(clean));
  const targetName = posix.basename(clean);
  const url = `https://pan.baidu.com/rest/2.0/xpan/file?method=list&access_token=${encodeURIComponent(token)}&dir=${encodeURIComponent(parentDir)}&limit=500`;
  const res = await safeFetch(url, { headers: { 'User-Agent': 'pan.baidu.com' }, signal: AbortSignal.timeout(15_000) }, 0);
  const json = JSON.parse(await getBoundedResponseText(res, 1024 * 1024));
  if (Number(json?.errno) !== 0) throw new Error(`百度网盘查询文件失败 (errno=${json?.errno})`);
  const hit = (json.list || []).find((it: any) => it?.server_filename === targetName);
  if (!hit) throw new Error('百度网盘文件不存在');
  return hit;
}

// =========================================================================
// 10. 123云盘 (OpenAPI: https://open-api.123pan.com)
// =========================================================================

async function getPan123AccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
  const clientId = String(cfg.client_id || '').trim();
  const clientSecret = String(cfg.client_secret || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error('123云盘需要配置开放平台 Client ID 与 Client Secret');
  }
  const cacheKey = `${mountId}:pan123`;
  if (!force) {
    const cached = oauthTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  }
  const res = await safeFetch(
    'https://open-api.123pan.com/api/v1/access_token',
    {
      method: 'POST',
      headers: { Platform: 'open_platform', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientID: clientId, clientSecret }),
      signal: AbortSignal.timeout(15_000),
    },
    0
  );
  const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
  if (!res.ok || Number(json?.code) !== 0 || !json?.data?.accessToken) {
    throw new Error(json?.message || `123云盘获取 Token 失败 (HTTP ${res.status})`);
  }
  const token = String(json.data.accessToken);
  const expMs = json.data.expiredAt ? new Date(json.data.expiredAt).getTime() : Date.now() + 24 * 3600_000;
  oauthTokenCache.set(cacheKey, { token, expiresAt: Math.max(Date.now() + 300_000, expMs - 300_000) });
  return token;
}

async function resolvePan123ItemByPath(
  mountId: string,
  cfg: Record<string, any>,
  token: string,
  subPath: string
): Promise<{ id: number; name: string; is_dir: boolean; size: number; modified: string } | null> {
  const rootId = Number(cfg.root_folder_id || 0) || 0;
  const clean = normalizePosixPath(subPath);
  if (clean === '/') return { id: rootId, name: '', is_dir: true, size: 0, modified: '' };
  const segs = clean.split('/').filter(Boolean);
  let parentId = rootId;
  let last: any = null;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const isLast = i === segs.length - 1;
    const cacheKey = `${mountId}:p123:/${segs.slice(0, i + 1).join('/')}`;
    if (!isLast) {
      const cached = gdriveIdCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        parentId = Number(cached.id);
        continue;
      }
    }
    const url = `https://open-api.123pan.com/api/v2/file/list?parentFileId=${parentId}&limit=100`;
    const res = await safeFetch(
      url,
      { headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform' }, signal: AbortSignal.timeout(15_000) },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 1024 * 1024));
    if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘查询失败 (HTTP ${res.status})`);
    const hit = (json.data?.fileList || []).find((f: any) => !f.trashed && f.filename === seg);
    if (!hit) return null;
    const isDir = Number(hit.type) === 1;
    if (isDir) {
      if (gdriveIdCache.size > 500) gdriveIdCache.clear();
      gdriveIdCache.set(cacheKey, { id: String(hit.fileId), expiresAt: Date.now() + 60_000 });
    }
    parentId = Number(hit.fileId);
    last = {
      id: Number(hit.fileId),
      name: String(hit.filename || seg),
      is_dir: isDir,
      size: isDir ? 0 : Number(hit.size || 0),
      modified: String(hit.updateAt || hit.createAt || ''),
    };
  }
  return last;
}

// =========================================================================
// 11. 夸克网盘 (Quark Drive API: https://drive-pc.quark.cn)
// =========================================================================

function getQuarkHeaders(cfg: Record<string, any>): Record<string, string> {
  const cookie = String(cfg.cookie || '').trim();
  if (!cookie) throw new Error('夸克网盘缺少 Cookie 凭证');
  return {
    Cookie: cookie,
    Referer: 'https://pan.quark.cn/',
    Origin: 'https://pan.quark.cn',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  };
}

async function resolveQuarkItemByPath(
  mountId: string,
  cfg: Record<string, any>,
  subPath: string
): Promise<{ fid: string; name: string; is_dir: boolean; size: number; modified: string } | null> {
  const rootFid = String(cfg.root_folder_id || '0').trim() || '0';
  const clean = normalizePosixPath(subPath);
  if (clean === '/') return { fid: rootFid, name: '', is_dir: true, size: 0, modified: '' };
  const segs = clean.split('/').filter(Boolean);
  let parentFid = rootFid;
  let last: any = null;
  const headers = getQuarkHeaders(cfg);
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const isLast = i === segs.length - 1;
    const cacheKey = `${mountId}:quark:/${segs.slice(0, i + 1).join('/')}`;
    if (!isLast) {
      const cached = gdriveIdCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        parentFid = cached.id;
        continue;
      }
    }
    const url = `https://drive-pc.quark.cn/1/clouddrive/file/sort?pr=ucpro&fr=pc&pdir_fid=${encodeURIComponent(parentFid)}&_page=1&_size=200&_fetch_total=1&_sort=file_type:asc,updated_at:desc`;
    const res = await safeFetch(url, { headers, signal: AbortSignal.timeout(15_000) }, 0);
    const json = JSON.parse(await getBoundedResponseText(res, 1024 * 1024));
    if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘目录查询失败 (HTTP ${res.status})`);
    const hit = (json.data?.list || []).find((f: any) => f?.file_name === seg);
    if (!hit) return null;
    const isDir = Boolean(hit.dir);
    if (isDir) {
      if (gdriveIdCache.size > 500) gdriveIdCache.clear();
      gdriveIdCache.set(cacheKey, { id: String(hit.fid), expiresAt: Date.now() + 60_000 });
    }
    parentFid = String(hit.fid);
    last = {
      fid: String(hit.fid),
      name: String(hit.file_name || seg),
      is_dir: isDir,
      size: isDir ? 0 : Number(hit.size || 0),
      modified: hit.updated_at ? new Date(Number(hit.updated_at)).toISOString() : '',
    };
  }
  return last;
}

// =========================================================================
// Unified Driver Dispatchers
// =========================================================================

export async function driverList(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subPath: string,
  opts: { page: number; perPage: number; password?: string; refresh?: boolean }
): Promise<DriveListResult> {
  const cleanSub = normalizePosixPath(subPath);
  const useCache = mount.driver !== 'local' && !opts.refresh && !opts.password;
  const cacheKey = `${mount.id}:${cleanSub}:${opts.page}:${opts.perPage}`;

  if (useCache) {
    const cached = driveListCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  } else if (opts.refresh && mount.driver !== 'local') {
    invalidateDriveListCache(mount.id);
  }

  const result = await driverListUncached(mount, cfg, cleanSub, opts);
  if (useCache) {
    const now = Date.now();
    if (driveListCache.size >= DRIVE_LIST_CACHE_MAX) {
      for (const [k, v] of driveListCache.entries()) {
        if (v.expiresAt <= now) driveListCache.delete(k);
      }
      while (driveListCache.size >= DRIVE_LIST_CACHE_MAX) {
        const oldest = driveListCache.keys().next().value;
        if (!oldest) break;
        driveListCache.delete(oldest);
      }
    }
    driveListCache.set(cacheKey, { result, expiresAt: now + DRIVE_LIST_CACHE_TTL_MS });
  }
  return result;
}

async function driverListUncached(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  cleanSub: string,
  opts: { page: number; perPage: number; password?: string; refresh?: boolean }
): Promise<DriveListResult> {

  if (mount.driver === 'local') {
    const fullDir = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    const dirents = await fsPromises.readdir(fullDir, { withFileTypes: true });
    const entries: DriveEntry[] = [];
    for (const d of dirents) {
      if (d.name.startsWith('.zenlink_') || d.isSymbolicLink()) continue;
      try {
        const st = await fsPromises.stat(resolve(fullDir, d.name));
        const isDir = d.isDirectory();
        entries.push({
          name: d.name,
          is_dir: isDir,
          size: isDir ? 0 : st.size,
          modified: st.mtime.toISOString(),
          type: guessEntryType(d.name, isDir),
        });
      } catch {}
    }
    let readme = '';
    const readmeEntry = entries.find((e) => !e.is_dir && /^readme\.md$/i.test(e.name));
    if (readmeEntry && readmeEntry.size <= 128 * 1024) {
      try {
        readme = await fsPromises.readFile(resolve(fullDir, readmeEntry.name), 'utf8');
      } catch {}
    }
    const start = (opts.page - 1) * opts.perPage;
    return {
      content: entries.slice(start, start + opts.perPage),
      total: entries.length,
      readme,
      write: true,
      provider: DRIVE_DRIVER_LABELS.local,
    };
  }

  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const dirItem = await resolveGDriveItemByPath(mount.id, cfg, token, cleanSub);
    if (!dirItem || !dirItem.is_dir) throw new Error('Google Drive 目标目录不存在');
    const q = `'${escapeGDriveQuery(dirItem.id)}' in parents and trashed = false`;
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,modifiedTime,thumbnailLink)&pageSize=${Math.min(opts.perPage, 100)}&orderBy=folder,name&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await safeFetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }, 0);
    const text = await getBoundedResponseText(res, 2 * 1024 * 1024);
    if (!res.ok) throw new Error(`Google Drive 列出目录失败 (HTTP ${res.status})`);
    const json = JSON.parse(text);
    const files = Array.isArray(json.files) ? json.files : [];
    const content: DriveEntry[] = files.map((f: any) => {
      const isDir = f.mimeType === 'application/vnd.google-apps.folder';
      return {
        name: String(f.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        modified: String(f.modifiedTime || ''),
        thumb: String(f.thumbnailLink || ''),
        type: guessEntryType(String(f.name || ''), isDir),
      };
    });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.google_drive };
  }

  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanSub);
    const url = `${graphBase}${itemPath}/children?$top=${Math.min(opts.perPage, 200)}&$expand=thumbnails`;
    const res = await safeFetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }, 0);
    const text = await getBoundedResponseText(res, 2 * 1024 * 1024);
    let json: any = null;
    try { json = JSON.parse(text); } catch {}
    if (!res.ok) throw new Error(json?.error?.message || `OneDrive 列出目录失败 (HTTP ${res.status})`);
    const list = Array.isArray(json?.value) ? json.value : [];
    const content: DriveEntry[] = list.map((f: any) => {
      const isDir = Boolean(f.folder);
      const thumb = f.thumbnails?.[0]?.medium?.url || f.thumbnails?.[0]?.small?.url || '';
      return {
        name: String(f.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        modified: String(f.lastModifiedDateTime || ''),
        thumb: String(thumb),
        type: guessEntryType(String(f.name || ''), isDir),
      };
    });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.onedrive };
  }

  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const s3Prefix = buildS3Key(prefix, cleanSub, true);
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: s3Prefix || undefined,
        Delimiter: '/',
        MaxKeys: Math.min(opts.perPage * 2, 500),
      })
    );
    const entries: DriveEntry[] = [];
    for (const cp of res.CommonPrefixes || []) {
      const p = String(cp.Prefix || '');
      const rel = s3Prefix ? p.slice(s3Prefix.length) : p;
      const name = rel.replace(/\/+$/, '');
      if (name) {
        entries.push({ name, is_dir: true, size: 0, modified: '', type: 1 });
      }
    }
    for (const obj of res.Contents || []) {
      const k = String(obj.Key || '');
      if (!k || k === s3Prefix || k.endsWith('/.zenlink_keep')) continue;
      const rel = s3Prefix ? k.slice(s3Prefix.length) : k;
      if (!rel || rel.includes('/')) continue;
      entries.push({
        name: rel,
        is_dir: false,
        size: Number(obj.Size || 0),
        modified: obj.LastModified ? obj.LastModified.toISOString() : '',
        type: guessEntryType(rel, false),
      });
    }
    const start = (opts.page - 1) * opts.perPage;
    return {
      content: entries.slice(start, start + opts.perPage),
      total: entries.length,
      readme: '',
      write: true,
      provider: DRIVE_DRIVER_LABELS.s3,
    };
  }

  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const dbxPath = buildDropboxPath(cfg, cleanSub);
    const res = await safeFetch(
      'https://api.dropboxapi.com/2/files/list_folder',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dbxPath, limit: Math.min(opts.perPage * 2, 200) }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const text = await getBoundedResponseText(res, 2 * 1024 * 1024);
    let json: any = null;
    try { json = JSON.parse(text); } catch {}
    if (!res.ok) throw new Error(json?.error_summary || `Dropbox 列出目录失败 (HTTP ${res.status})`);
    const entries: DriveEntry[] = (json?.entries || []).map((it: any) => {
      const isDir = it['.tag'] === 'folder';
      return {
        name: String(it.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(it.size || 0),
        modified: String(it.server_modified || it.client_modified || ''),
        type: guessEntryType(String(it.name || ''), isDir),
      };
    });
    const start = (opts.page - 1) * opts.perPage;
    return { content: entries.slice(start, start + opts.perPage), total: entries.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.dropbox };
  }

  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const dir = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanSub);
    if (!dir || !dir.is_dir) throw new Error('阿里云盘目标目录不存在');
    const res = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/list',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, parent_file_id: dir.id, limit: Math.min(opts.perPage, 200) }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 2 * 1024 * 1024));
    if (!res.ok) throw new Error(json?.message || `阿里云盘列出目录失败 (HTTP ${res.status})`);
    const content: DriveEntry[] = (json.items || []).map((it: any) => {
      const isDir = it.type === 'folder';
      return {
        name: String(it.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(it.size || 0),
        modified: String(it.updated_at || ''),
        thumb: String(it.thumbnail || ''),
        type: guessEntryType(String(it.name || ''), isDir),
      };
    });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.aliyundrive };
  }

  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const dir = joinBaiduPath(cfg, cleanSub);
    const start = (opts.page - 1) * opts.perPage;
    const url = `https://pan.baidu.com/rest/2.0/xpan/file?method=list&access_token=${encodeURIComponent(token)}&dir=${encodeURIComponent(dir)}&start=${start}&limit=${Math.min(opts.perPage, 200)}`;
    const res = await safeFetch(url, { headers: { 'User-Agent': 'pan.baidu.com' }, signal: AbortSignal.timeout(20_000) }, 0);
    const json = JSON.parse(await getBoundedResponseText(res, 2 * 1024 * 1024));
    if (Number(json?.errno) !== 0) throw new Error(`百度网盘列出目录失败 (errno=${json?.errno})`);
    const content: DriveEntry[] = (json.list || []).map((it: any) => {
      const isDir = Number(it.isdir) === 1;
      const thumb = it.thumbs?.url2 || it.thumbs?.url1 || '';
      return {
        name: String(it.server_filename || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(it.size || 0),
        modified: it.server_mtime ? new Date(Number(it.server_mtime) * 1000).toISOString() : '',
        thumb: String(thumb),
        type: guessEntryType(String(it.server_filename || ''), isDir),
      };
    });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.baidu_netdisk };
  }

  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const dir = await resolvePan123ItemByPath(mount.id, cfg, token, cleanSub);
    if (!dir || !dir.is_dir) throw new Error('123云盘目标目录不存在');
    const url = `https://open-api.123pan.com/api/v2/file/list?parentFileId=${dir.id}&limit=${Math.min(opts.perPage, 100)}`;
    const res = await safeFetch(
      url,
      { headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform' }, signal: AbortSignal.timeout(20_000) },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 2 * 1024 * 1024));
    if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘列出目录失败 (HTTP ${res.status})`);
    const content: DriveEntry[] = (json.data?.fileList || [])
      .filter((f: any) => !f.trashed)
      .map((f: any) => {
        const isDir = Number(f.type) === 1;
        return {
          name: String(f.filename || ''),
          is_dir: isDir,
          size: isDir ? 0 : Number(f.size || 0),
          modified: String(f.updateAt || f.createAt || ''),
          type: guessEntryType(String(f.filename || ''), isDir),
        };
      });
    return { content, total: content.length, readme: '', write: true, provider: DRIVE_DRIVER_LABELS.pan123 };
  }

  if (mount.driver === 'quark') {
    const dir = await resolveQuarkItemByPath(mount.id, cfg, cleanSub);
    if (!dir || !dir.is_dir) throw new Error('夸克网盘目标目录不存在');
    const headers = getQuarkHeaders(cfg);
    const url = `https://drive-pc.quark.cn/1/clouddrive/file/sort?pr=ucpro&fr=pc&pdir_fid=${encodeURIComponent(dir.fid)}&_page=${opts.page}&_size=${Math.min(opts.perPage, 100)}&_fetch_total=1&_sort=file_type:asc,updated_at:desc`;
    const res = await safeFetch(url, { headers, signal: AbortSignal.timeout(20_000) }, 0);
    const json = JSON.parse(await getBoundedResponseText(res, 2 * 1024 * 1024));
    if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘列出目录失败 (HTTP ${res.status})`);
    const content: DriveEntry[] = (json.data?.list || []).map((f: any) => {
      const isDir = Boolean(f.dir);
      return {
        name: String(f.file_name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        modified: f.updated_at ? new Date(Number(f.updated_at)).toISOString() : '',
        thumb: String(f.preview_url || ''),
        type: guessEntryType(String(f.file_name || ''), isDir),
      };
    });
    return {
      content,
      total: Number(json.metadata?._total ?? content.length),
      readme: '',
      write: true,
      provider: DRIVE_DRIVER_LABELS.quark,
    };
  }

  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, cleanSub);
    const res = await safeFetch(
      url,
      {
        method: 'PROPFIND',
        headers: { ...headers, Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
        body: WEBDAV_PROPFIND_BODY,
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const xml = await getBoundedResponseText(res, 2 * 1024 * 1024);
    if (!res.ok && res.status !== 207) {
      throw new Error(`WebDAV PROPFIND 失败 (HTTP ${res.status})`);
    }
    const entries = parseWebDavPropfindXml(xml, url);
    const start = (opts.page - 1) * opts.perPage;
    return {
      content: entries.slice(start, start + opts.perPage),
      total: entries.length,
      readme: '',
      write: true,
      provider: DRIVE_DRIVER_LABELS.webdav,
    };
  }

  // openlist driver
  const remotePath = joinOpenListRemotePath(cfg, cleanSub);
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/list', {
    path: remotePath,
    password: opts.password || '',
    page: opts.page,
    per_page: opts.perPage,
    refresh: Boolean(opts.refresh),
  });
  if (r.code !== 200) {
    const err: any = new Error(r.message || `OpenList 读取目录失败 (${r.code})`);
    err.statusCode = r.code;
    throw err;
  }
  const baseUrl = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  const rawList = Array.isArray(r.data?.content) ? r.data.content : [];
  const content: DriveEntry[] = rawList.map((it: any) => ({
    name: String(it?.name || ''),
    size: Number(it?.size || 0),
    is_dir: Boolean(it?.is_dir),
    modified: String(it?.modified || ''),
    thumb: it?.thumb && String(it.thumb).startsWith('/') ? `${baseUrl}${it.thumb}` : String(it?.thumb || ''),
    type: Number(it?.type || 0),
  }));
  return {
    content,
    total: Number(r.data?.total ?? content.length),
    readme: String(r.data?.readme || ''),
    write: Boolean(r.data?.write),
    provider: String(r.data?.provider || DRIVE_DRIVER_LABELS.openlist),
  };
}

export async function driverGetFile(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subPath: string,
  virtualFullPath: string,
  password = ''
): Promise<DriveFileDetail> {
  const cleanSub = normalizePosixPath(subPath);
  const name = posix.basename(cleanSub);

  if (mount.driver === 'local') {
    const full = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    const st = await fsPromises.stat(full);
    const isDir = st.isDirectory();
    return {
      name,
      is_dir: isDir,
      size: isDir ? 0 : st.size,
      modified: st.mtime.toISOString(),
      type: guessEntryType(name, isDir),
      raw_url: isDir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.local,
    };
  }

  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const hit = await resolveGDriveItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit) throw new Error('Google Drive 文件不存在');
    return {
      name: hit.name,
      is_dir: hit.is_dir,
      size: hit.size,
      modified: hit.modified,
      thumb: hit.thumb,
      type: guessEntryType(hit.name, hit.is_dir),
      raw_url: hit.is_dir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.google_drive,
    };
  }

  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanSub);
    const res = await safeFetch(
      `${graphBase}${itemPath}`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 256 * 1024));
    if (!res.ok) throw new Error(json?.error?.message || `OneDrive 获取文件失败 (HTTP ${res.status})`);
    const isDir = Boolean(json.folder);
    const directUrl = String(json['@microsoft.graph.downloadUrl'] || '');
    return {
      name: String(json.name || name),
      is_dir: isDir,
      size: isDir ? 0 : Number(json.size || 0),
      modified: String(json.lastModifiedDateTime || ''),
      type: guessEntryType(String(json.name || name), isDir),
      raw_url: isDir ? '' : directUrl || buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.onedrive,
    };
  }

  if (mount.driver === 's3') {
    const { client, bucket, prefix, publicDomain } = await createDriveS3Client(cfg);
    const key = buildS3Key(prefix, cleanSub, false);
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const rawUrl =
      publicDomain && /^https?:\/\//i.test(publicDomain)
        ? `${publicDomain}/${key.split('/').map(encodeURIComponent).join('/')}`
        : buildStreamProxyUrl(virtualFullPath);
    return {
      name,
      is_dir: false,
      size: Number(head.ContentLength || 0),
      modified: head.LastModified ? head.LastModified.toISOString() : '',
      type: guessEntryType(name, false),
      raw_url: rawUrl,
      provider: DRIVE_DRIVER_LABELS.s3,
    };
  }

  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const dbxPath = buildDropboxPath(cfg, cleanSub);
    const metaRes = await safeFetch(
      'https://api.dropboxapi.com/2/files/get_metadata',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dbxPath }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const meta = JSON.parse(await getBoundedResponseText(metaRes, 128 * 1024));
    if (!metaRes.ok) throw new Error(meta?.error_summary || `Dropbox 获取文件失败 (HTTP ${metaRes.status})`);
    const isDir = meta['.tag'] === 'folder';
    let rawUrl = '';
    if (!isDir) {
      const linkRes = await safeFetch(
        'https://api.dropboxapi.com/2/files/get_temporary_link',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: dbxPath }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      ).catch(() => null);
      if (linkRes?.ok) {
        try {
          const linkJson = JSON.parse(await getBoundedResponseText(linkRes, 64 * 1024));
          if (linkJson?.link && isSafeUrl(linkJson.link)) rawUrl = String(linkJson.link);
        } catch {}
      }
      if (!rawUrl) rawUrl = buildStreamProxyUrl(virtualFullPath);
    }
    return {
      name: String(meta.name || name),
      is_dir: isDir,
      size: isDir ? 0 : Number(meta.size || 0),
      modified: String(meta.server_modified || meta.client_modified || ''),
      type: guessEntryType(String(meta.name || name), isDir),
      raw_url: rawUrl,
      provider: DRIVE_DRIVER_LABELS.dropbox,
    };
  }

  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const hit = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanSub);
    if (!hit) throw new Error('阿里云盘文件不存在');
    return {
      name: hit.name,
      is_dir: hit.is_dir,
      size: hit.size,
      modified: hit.modified,
      thumb: hit.thumb,
      type: guessEntryType(hit.name, hit.is_dir),
      raw_url: hit.is_dir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.aliyundrive,
    };
  }

  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const hit = await resolveBaiduFileMeta(token, cfg, cleanSub);
    const isDir = Number(hit.isdir) === 1;
    return {
      name: String(hit.server_filename || name),
      is_dir: isDir,
      size: isDir ? 0 : Number(hit.size || 0),
      modified: hit.server_mtime ? new Date(Number(hit.server_mtime) * 1000).toISOString() : '',
      type: guessEntryType(String(hit.server_filename || name), isDir),
      raw_url: isDir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.baidu_netdisk,
    };
  }

  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const hit = await resolvePan123ItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit) throw new Error('123云盘文件不存在');
    return {
      name: hit.name,
      is_dir: hit.is_dir,
      size: hit.size,
      modified: hit.modified,
      type: guessEntryType(hit.name, hit.is_dir),
      raw_url: hit.is_dir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.pan123,
    };
  }

  if (mount.driver === 'quark') {
    const hit = await resolveQuarkItemByPath(mount.id, cfg, cleanSub);
    if (!hit) throw new Error('夸克网盘文件不存在');
    return {
      name: hit.name,
      is_dir: hit.is_dir,
      size: hit.size,
      modified: hit.modified,
      type: guessEntryType(hit.name, hit.is_dir),
      raw_url: hit.is_dir ? '' : buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.quark,
    };
  }

  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, cleanSub);
    const res = await safeFetch(url, { method: 'HEAD', headers, signal: AbortSignal.timeout(15_000) }, 0);
    if (!res.ok && res.status !== 405) throw new Error(`WebDAV 文件不存在或不可访问 (HTTP ${res.status})`);
    const len = Number(res.headers.get('content-length') || 0);
    const mod = res.headers.get('last-modified') || '';
    return {
      name,
      is_dir: false,
      size: len,
      modified: mod ? new Date(mod).toISOString() : '',
      type: guessEntryType(name, false),
      raw_url: buildStreamProxyUrl(virtualFullPath),
      provider: DRIVE_DRIVER_LABELS.webdav,
    };
  }

  // openlist driver
  const remotePath = joinOpenListRemotePath(cfg, cleanSub);
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/get', { path: remotePath, password });
  if (r.code !== 200 || !r.data) throw new Error(r.message || '获取 OpenList 文件失败');
  const baseUrl = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  const raw = String(r.data.raw_url || '');
  const absRaw = raw.startsWith('/') ? `${baseUrl}${raw}` : raw;
  return {
    name: String(r.data.name || name),
    is_dir: Boolean(r.data.is_dir),
    size: Number(r.data.size || 0),
    modified: String(r.data.modified || ''),
    thumb: r.data.thumb && String(r.data.thumb).startsWith('/') ? `${baseUrl}${r.data.thumb}` : String(r.data.thumb || ''),
    type: Number(r.data.type || 0),
    raw_url: /^https?:\/\//i.test(absRaw) ? absRaw : '',
    provider: String(r.data.provider || DRIVE_DRIVER_LABELS.openlist),
  };
}

export async function driverFetchStream(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subPath: string,
  rangeHeader?: string,
  ifNoneMatch?: string
): Promise<DriveStreamResult> {
  const cleanSub = normalizePosixPath(subPath);
  const filename = posix.basename(cleanSub);

  if (mount.driver === 'local') {
    const full = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    const st = await fsPromises.stat(full);
    if (!st.isFile()) throw new Error('目标不是文件');
    const mime = guessMimeType(filename);
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const lastModified = st.mtime.toUTCString();
    if (!rangeHeader && ifNoneMatch && ifNoneMatch === etag) {
      return {
        stream: Buffer.alloc(0),
        contentType: mime,
        contentLength: 0,
        statusCode: 304,
        etag,
        lastModified,
        notModified: true,
        filename,
      };
    }
    if (st.size > 0 && rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader)) {
      const [startStr, endStr] = rangeHeader.replace(/^bytes=/i, '').split('-');
      let start = 0;
      let end = st.size - 1;
      if (!startStr && endStr) {
        const suffix = Number(endStr);
        if (Number.isFinite(suffix) && suffix > 0) {
          start = Math.max(0, st.size - suffix);
        }
      } else {
        if (startStr) start = Number(startStr);
        if (endStr) end = Math.min(Number(endStr), st.size - 1);
      }
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < st.size) {
        return {
          stream: createReadStream(full, { start, end }),
          contentType: mime,
          contentLength: end - start + 1,
          statusCode: 206,
          contentRange: `bytes ${start}-${end}/${st.size}`,
          acceptRanges: 'bytes',
          etag,
          lastModified,
          filename,
        };
      }
    }
    return {
      stream: createReadStream(full),
      contentType: mime,
      contentLength: st.size,
      acceptRanges: 'bytes',
      etag,
      lastModified,
      filename,
    };
  }

  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const hit = await resolveGDriveItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit || hit.is_dir) throw new Error('Google Drive 文件不存在');
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(hit.id)}?alt=media&supportsAllDrives=true`,
      { headers },
      0
    );
    if (!res.ok && res.status !== 206) throw new Error(`拉取 Google Drive 文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanSub);
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(`${graphBase}${itemPath}/content`, { headers }, 3);
    if (!res.ok && res.status !== 206) throw new Error(`拉取 OneDrive 文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const key = buildS3Key(prefix, cleanSub, false);
    const res = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: key, Range: rangeHeader || undefined })
    );
    if (!res.Body) throw new Error('S3 文件体为空');
    return {
      stream: res.Body as Readable,
      contentType: res.ContentType || guessMimeType(filename),
      contentLength: res.ContentLength,
      statusCode: res.ContentRange ? 206 : 200,
      contentRange: res.ContentRange,
      acceptRanges: 'bytes',
      filename,
    };
  }

  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const dbxPath = buildDropboxPath(cfg, cleanSub);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Dropbox-API-Arg': dropboxHeaderSafeJson({ path: dbxPath }),
    };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(
      'https://content.dropboxapi.com/2/files/download',
      { method: 'POST', headers },
      0
    );
    if (!res.ok && res.status !== 206) throw new Error(`拉取 Dropbox 文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const hit = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanSub);
    if (!hit || hit.is_dir) throw new Error('阿里云盘文件不存在');
    const dlRes = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/getDownloadUrl',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, file_id: hit.id, expire_sec: 900 }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const dlJson = safeParseDriveJson(dlRes, await getBoundedResponseText(dlRes, 64 * 1024), '阿里云盘');
    const dlUrl = String(dlJson?.url || '');
    if (!dlRes.ok || !dlUrl || !isSafeUrl(dlUrl)) throw new Error(dlJson?.message || '获取阿里云盘下载链接失败');
    const headers: Record<string, string> = {};
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(dlUrl, { headers }, 3);
    if (!res.ok && res.status !== 206) throw new Error(`拉取阿里云盘文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const hit = await resolveBaiduFileMeta(token, cfg, cleanSub);
    if (Number(hit.isdir) === 1) throw new Error('目标不是文件');
    const metaUrl = `https://pan.baidu.com/rest/2.0/xpan/multimedia?method=filemetas&access_token=${encodeURIComponent(token)}&fsids=${encodeURIComponent(`[${hit.fs_id}]`)}&dlink=1`;
    const metaRes = await safeFetch(metaUrl, { headers: { 'User-Agent': 'pan.baidu.com' }, signal: AbortSignal.timeout(15_000) }, 0);
    const metaJson = safeParseDriveJson(metaRes, await getBoundedResponseText(metaRes, 64 * 1024), '百度网盘');
    const dlink = String(metaJson?.list?.[0]?.dlink || '');
    if (Number(metaJson?.errno) !== 0 || !dlink || !isSafeUrl(dlink)) throw new Error('获取百度网盘下载链接失败');
    const headers: Record<string, string> = { 'User-Agent': 'pan.baidu.com' };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(`${dlink}&access_token=${encodeURIComponent(token)}`, { headers }, 3);
    if (!res.ok && res.status !== 206) throw new Error(`拉取百度网盘文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const hit = await resolvePan123ItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit || hit.is_dir) throw new Error('123云盘文件不存在');
    const dlRes = await safeFetch(
      `https://open-api.123pan.com/api/v1/file/download_info?fileId=${hit.id}`,
      { headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform' }, signal: AbortSignal.timeout(15_000) },
      0
    );
    const dlJson = safeParseDriveJson(dlRes, await getBoundedResponseText(dlRes, 64 * 1024), '123云盘');
    const dlUrl = String(dlJson?.data?.downloadUrl || '');
    if (!dlRes.ok || Number(dlJson?.code) !== 0 || !dlUrl || !isSafeUrl(dlUrl)) {
      throw new Error(dlJson?.message || '获取 123云盘下载链接失败');
    }
    const headers: Record<string, string> = {};
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(dlUrl, { headers }, 3);
    if (!res.ok && res.status !== 206) throw new Error(`拉取 123云盘文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'quark') {
    const hit = await resolveQuarkItemByPath(mount.id, cfg, cleanSub);
    if (!hit || hit.is_dir) throw new Error('夸克网盘文件不存在');
    const qHeaders = getQuarkHeaders(cfg);
    const dlRes = await safeFetch(
      'https://drive-pc.quark.cn/1/clouddrive/file/download?pr=ucpro&fr=pc',
      {
        method: 'POST',
        headers: { ...qHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fids: [hit.fid] }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const dlJson = safeParseDriveJson(dlRes, await getBoundedResponseText(dlRes, 64 * 1024), '夸克网盘');
    const dlUrl = String(dlJson?.data?.[0]?.download_url || '');
    if (!dlRes.ok || Number(dlJson?.status) !== 200 || !dlUrl || !isSafeUrl(dlUrl)) {
      throw new Error(dlJson?.message || '获取夸克网盘下载链接失败');
    }
    const headers: Record<string, string> = { ...qHeaders };
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(dlUrl, { headers }, 3);
    if (!res.ok && res.status !== 206) throw new Error(`拉取夸克网盘文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, cleanSub);
    if (rangeHeader) headers.Range = rangeHeader;
    const res = await safeFetchStream(url, { headers }, 2);
    if (!res.ok && res.status !== 206) throw new Error(`拉取 WebDAV 文件流失败 (HTTP ${res.status})`);
    return {
      stream: Readable.fromWeb(res.body as any),
      contentType: res.headers.get('content-type') || guessMimeType(filename),
      contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
      statusCode: res.status,
      contentRange: res.headers.get('content-range') || undefined,
      acceptRanges: res.headers.get('accept-ranges') || 'bytes',
      filename,
    };
  }

  // openlist fallback
  const detail = await driverGetFile(mount, cfg, cleanSub, `${mount.mount_path}${cleanSub}`);
  if (!detail.raw_url || !isSafeUrl(detail.raw_url)) throw new Error('无安全可用的直链');
  const headers: Record<string, string> = {};
  if (rangeHeader) headers.Range = rangeHeader;
  const res = await safeFetch(detail.raw_url, { headers, signal: AbortSignal.timeout(60_000) }, 3);
  if (!res.ok && res.status !== 206) throw new Error(`拉取文件失败 (HTTP ${res.status})`);
  return {
    stream: Readable.fromWeb(res.body as any),
    contentType: res.headers.get('content-type') || guessMimeType(filename),
    contentLength: res.headers.get('content-length') ? Number(res.headers.get('content-length')) : undefined,
    statusCode: res.status,
    contentRange: res.headers.get('content-range') || undefined,
    acceptRanges: res.headers.get('accept-ranges') || 'bytes',
    filename,
  };
}

export async function driverSearch(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subParent: string,
  keywords: string
): Promise<DriveSearchHit[]> {
  const kw = keywords.trim().toLowerCase();
  const cleanParent = normalizePosixPath(subParent);

  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const q = `name contains '${escapeGDriveQuery(keywords.trim())}' and trashed = false`;
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size)&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await safeFetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }, 0);
    if (!res.ok) return [];
    const json = JSON.parse(await getBoundedResponseText(res, 512 * 1024));
    return (json.files || []).map((f: any) => {
      const isDir = f.mimeType === 'application/vnd.google-apps.folder';
      return {
        parent: mount.mount_path,
        name: String(f.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        type: guessEntryType(String(f.name || ''), isDir),
      };
    });
  }

  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanParent);
    const escaped = encodeURIComponent(keywords.trim().replace(/'/g, "''"));
    const res = await safeFetch(
      `${graphBase}${itemPath}/search(q='${escaped}')?$top=50`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) },
      0
    );
    if (!res.ok) return [];
    const json = JSON.parse(await getBoundedResponseText(res, 512 * 1024));
    return (json.value || []).map((f: any) => {
      const isDir = Boolean(f.folder);
      const rawParent = String(f.parentReference?.path || '').replace(/^\/drive\/root:?/, '') || '/';
      const virtualParent = rawParent === '/' ? mount.mount_path : `${mount.mount_path}${normalizePosixPath(rawParent)}`;
      return {
        parent: virtualParent,
        name: String(f.name || ''),
        is_dir: isDir,
        size: isDir ? 0 : Number(f.size || 0),
        type: guessEntryType(String(f.name || ''), isDir),
      };
    });
  }

  if (mount.driver === 'openlist') {
    const r = await callOpenListInstance(mount.id, cfg, '/api/fs/search', {
      parent: joinOpenListRemotePath(cfg, cleanParent),
      keywords,
      scope: 0,
      page: 1,
      per_page: 50,
    });
    if (r.code !== 200) return [];
    const root = normalizePosixPath(cfg.root_path || '/');
    return (r.data?.content || []).map((it: any) => {
      let p = normalizePosixPath(String(it?.parent || '/'));
      if (root !== '/' && p.startsWith(root)) p = p.slice(root.length) || '/';
      return {
        parent: p === '/' ? mount.mount_path : `${mount.mount_path}${p}`,
        name: String(it?.name || ''),
        is_dir: Boolean(it?.is_dir),
        size: Number(it?.size || 0),
        type: Number(it?.type || 0),
      };
    });
  }

  // local / s3 / webdav: 轻量目录筛选搜索
  const listed = await driverList(mount, cfg, cleanParent, { page: 1, perPage: 200 });
  const parentVirtual = cleanParent === '/' ? mount.mount_path : `${mount.mount_path}${cleanParent}`;
  return listed.content
    .filter((e) => e.name.toLowerCase().includes(kw))
    .map((e) => ({
      parent: parentVirtual,
      name: e.name,
      is_dir: e.is_dir,
      size: e.size,
      type: e.type,
    }));
}

export async function driverMkdir(mount: DriveMountRow, cfg: Record<string, any>, subPath: string): Promise<void> {
  invalidateDriveListCache(mount.id);
  const cleanSub = normalizePosixPath(subPath);
  const name = posix.basename(cleanSub);
  const parent = posix.dirname(cleanSub);

  if (mount.driver === 'local') {
    const full = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    await fsPromises.mkdir(full, { recursive: true });
    return;
  }
  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const parentItem = await resolveGDriveItemByPath(mount.id, cfg, token, parent);
    if (!parentItem || !parentItem.is_dir) throw new Error('父目录不存在');
    const res = await safeFetch(
      'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentItem.id] }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Google Drive 创建文件夹失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const parentUrlPath = buildOneDriveItemPath(cfg, parent);
    const res = await safeFetch(
      `${graphBase}${parentUrlPath}/children`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'rename' }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`OneDrive 创建文件夹失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const keepKey = `${buildS3Key(prefix, cleanSub, true)}.zenlink_keep`;
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: keepKey, Body: Buffer.alloc(0) }));
    return;
  }
  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const res = await safeFetch(
      'https://api.dropboxapi.com/2/files/create_folder_v2',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: buildDropboxPath(cfg, cleanSub), autorename: false }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Dropbox 创建文件夹失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const parentItem = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, parent);
    if (!parentItem || !parentItem.is_dir) throw new Error('父目录不存在');
    const res = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/create',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, parent_file_id: parentItem.id, name, type: 'folder', check_name_mode: 'auto_rename' }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`阿里云盘创建文件夹失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const body = new URLSearchParams({ path: joinBaiduPath(cfg, cleanSub), size: '0', isdir: '1', rtype: '1' });
    const res = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=create&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (Number(json?.errno) !== 0) throw new Error(`百度网盘创建文件夹失败 (errno=${json?.errno})`);
    return;
  }
  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const parentItem = await resolvePan123ItemByPath(mount.id, cfg, token, parent);
    if (!parentItem || !parentItem.is_dir) throw new Error('父目录不存在');
    const res = await safeFetch(
      'https://open-api.123pan.com/upload/v1/file/mkdir',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, parentID: parentItem.id }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘创建文件夹失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'quark') {
    const parentItem = await resolveQuarkItemByPath(mount.id, cfg, parent);
    if (!parentItem || !parentItem.is_dir) throw new Error('父目录不存在');
    const res = await safeFetch(
      'https://drive-pc.quark.cn/1/clouddrive/file?pr=ucpro&fr=pc',
      {
        method: 'POST',
        headers: { ...getQuarkHeaders(cfg), 'Content-Type': 'application/json' },
        body: JSON.stringify({ pdir_fid: parentItem.fid, file_name: name, dir_path: '', dir_init_lock: false }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘创建文件夹失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, cleanSub);
    const res = await safeFetch(url, { method: 'MKCOL', headers, signal: AbortSignal.timeout(15_000) }, 0);
    if (!res.ok) throw new Error(`WebDAV 创建目录失败 (HTTP ${res.status})`);
    return;
  }
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/mkdir', { path: joinOpenListRemotePath(cfg, cleanSub) });
  if (r.code !== 200) throw new Error(r.message || '新建文件夹失败');
}

export async function driverRename(mount: DriveMountRow, cfg: Record<string, any>, subPath: string, newName: string): Promise<void> {
  invalidateDriveListCache(mount.id);
  const cleanSub = normalizePosixPath(subPath);
  const parent = posix.dirname(cleanSub);
  const targetSub = parent === '/' ? `/${newName}` : `${parent}/${newName}`;

  if (mount.driver === 'local') {
    const src = await resolveLocalMountPath(mount.id, cfg, cleanSub);
    const dst = await resolveLocalMountPath(mount.id, cfg, targetSub);
    await fsPromises.rename(src, dst);
    return;
  }
  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const hit = await resolveGDriveItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit) throw new Error('目标不存在');
    const res = await safeFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(hit.id)}?supportsAllDrives=true`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Google Drive 重命名失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, cleanSub);
    const res = await safeFetch(
      `${graphBase}${itemPath}`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`OneDrive 重命名失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const srcKey = buildS3Key(prefix, cleanSub, false);
    const dstKey = buildS3Key(prefix, targetSub, false);
    try {
      await client.send(
        new CopyObjectCommand({
          Bucket: bucket,
          CopySource: `${bucket}/${srcKey.split('/').map(encodeURIComponent).join('/')}`,
          Key: dstKey,
        })
      );
    } catch (err: any) {
      const code = String(err?.name || err?.Code || '');
      if (code === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404) {
        throw new Error('对象存储 (S3/R2) 暂不支持直接重命名目录，仅支持重命名单个文件');
      }
      throw err;
    }
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: srcKey }));
    return;
  }
  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const res = await safeFetch(
      'https://api.dropboxapi.com/2/files/move_v2',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from_path: buildDropboxPath(cfg, cleanSub), to_path: buildDropboxPath(cfg, targetSub) }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Dropbox 重命名失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const hit = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanSub);
    if (!hit) throw new Error('目标不存在');
    const res = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/update',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, file_id: hit.id, name: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    if (!res.ok) throw new Error(`阿里云盘重命名失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const body = new URLSearchParams({
      async: '0',
      filelist: JSON.stringify([{ path: joinBaiduPath(cfg, cleanSub), newname: newName }]),
    });
    const res = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=filemanager&opera=rename&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (Number(json?.errno) !== 0) throw new Error(`百度网盘重命名失败 (errno=${json?.errno})`);
    return;
  }
  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const hit = await resolvePan123ItemByPath(mount.id, cfg, token, cleanSub);
    if (!hit) throw new Error('目标不存在');
    const res = await safeFetch(
      'https://open-api.123pan.com/api/v1/file/name',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: hit.id, fileName: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘重命名失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'quark') {
    const hit = await resolveQuarkItemByPath(mount.id, cfg, cleanSub);
    if (!hit) throw new Error('目标不存在');
    const res = await safeFetch(
      'https://drive-pc.quark.cn/1/clouddrive/file/rename?pr=ucpro&fr=pc',
      {
        method: 'POST',
        headers: { ...getQuarkHeaders(cfg), 'Content-Type': 'application/json' },
        body: JSON.stringify({ fid: hit.fid, file_name: newName }),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘重命名失败 (HTTP ${res.status})`);
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'webdav') {
    const src = buildWebDavTargetUrl(cfg, cleanSub);
    const dst = buildWebDavTargetUrl(cfg, targetSub);
    const res = await safeFetch(
      src.url,
      { method: 'MOVE', headers: { ...src.headers, Destination: dst.url, Overwrite: 'F' }, signal: AbortSignal.timeout(15_000) },
      0
    );
    if (!res.ok) throw new Error(`WebDAV 重命名失败 (HTTP ${res.status})`);
    return;
  }
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/rename', {
    path: joinOpenListRemotePath(cfg, cleanSub),
    name: newName,
  });
  if (r.code !== 200) throw new Error(r.message || '重命名失败');
}

export async function driverRemove(mount: DriveMountRow, cfg: Record<string, any>, subDir: string, names: string[]): Promise<void> {
  invalidateDriveListCache(mount.id);
  const cleanDir = normalizePosixPath(subDir);
  const joinItem = (n: string) => (cleanDir === '/' ? `/${n}` : `${cleanDir}/${n}`);

  if (mount.driver === 'local') {
    for (const n of names) {
      const full = await resolveLocalMountPath(mount.id, cfg, joinItem(n));
      await fsPromises.rm(full, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
    return;
  }
  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    for (const n of names) {
      const hit = await resolveGDriveItemByPath(mount.id, cfg, token, joinItem(n));
      if (!hit) continue;
      const res = await safeFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(hit.id)}?supportsAllDrives=true`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ trashed: true }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      if (!res.ok) throw new Error(`Google Drive 删除「${n}」失败 (HTTP ${res.status})`);
    }
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    for (const n of names) {
      const itemPath = buildOneDriveItemPath(cfg, joinItem(n));
      const res = await safeFetch(
        `${graphBase}${itemPath}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) },
        0
      );
      if (!res.ok && res.status !== 404) throw new Error(`OneDrive 删除「${n}」失败 (HTTP ${res.status})`);
    }
    return;
  }
  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    for (const n of names) {
      const key = buildS3Key(prefix, joinItem(n), false);
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: `${key}/.zenlink_keep` })).catch(() => {});
    }
    return;
  }
  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    for (const n of names) {
      const res = await safeFetch(
        'https://api.dropboxapi.com/2/files/delete_v2',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: buildDropboxPath(cfg, joinItem(n)) }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      if (!res.ok) throw new Error(`Dropbox 删除「${n}」失败 (HTTP ${res.status})`);
    }
    return;
  }
  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    for (const n of names) {
      const hit = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, joinItem(n));
      if (!hit) continue;
      const res = await safeFetch(
        'https://openapi.alipan.com/adrive/v1.0/openFile/recyclebin/trash',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ drive_id: driveId, file_id: hit.id }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      if (!res.ok) throw new Error(`阿里云盘删除「${n}」失败 (HTTP ${res.status})`);
    }
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const filelist = names.map((n) => joinBaiduPath(cfg, joinItem(n)));
    const body = new URLSearchParams({ async: '0', filelist: JSON.stringify(filelist) });
    const res = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=filemanager&opera=delete&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      },
      0
    );
    const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
    if (Number(json?.errno) !== 0) throw new Error(`百度网盘删除失败 (errno=${json?.errno})`);
    return;
  }
  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const fileIDs: number[] = [];
    for (const n of names) {
      const hit = await resolvePan123ItemByPath(mount.id, cfg, token, joinItem(n));
      if (hit) fileIDs.push(hit.id);
    }
    if (fileIDs.length) {
      const res = await safeFetch(
        'https://open-api.123pan.com/api/v1/file/trash',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIDs }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
      if (!res.ok || Number(json?.code) !== 0) throw new Error(json?.message || `123云盘删除失败 (HTTP ${res.status})`);
    }
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'quark') {
    const fids: string[] = [];
    for (const n of names) {
      const hit = await resolveQuarkItemByPath(mount.id, cfg, joinItem(n));
      if (hit) fids.push(hit.fid);
    }
    if (fids.length) {
      const res = await safeFetch(
        'https://drive-pc.quark.cn/1/clouddrive/file/delete?pr=ucpro&fr=pc',
        {
          method: 'POST',
          headers: { ...getQuarkHeaders(cfg), 'Content-Type': 'application/json' },
          body: JSON.stringify({ action_type: 2, filelist: fids, exclude_fids: [] }),
          signal: AbortSignal.timeout(15_000),
        },
        0
      );
      const json = JSON.parse(await getBoundedResponseText(res, 64 * 1024));
      if (!res.ok || Number(json?.status) !== 200) throw new Error(json?.message || `夸克网盘删除失败 (HTTP ${res.status})`);
    }
    clearDriveCaches(mount.id);
    return;
  }
  if (mount.driver === 'webdav') {
    for (const n of names) {
      const target = buildWebDavTargetUrl(cfg, joinItem(n));
      const res = await safeFetch(target.url, { method: 'DELETE', headers: target.headers, signal: AbortSignal.timeout(15_000) }, 0);
      if (!res.ok && res.status !== 404) throw new Error(`WebDAV 删除「${n}」失败 (HTTP ${res.status})`);
    }
    return;
  }
  const r = await callOpenListInstance(mount.id, cfg, '/api/fs/remove', {
    dir: joinOpenListRemotePath(cfg, cleanDir),
    names,
  });
  if (r.code !== 200) throw new Error(r.message || '删除失败');
}

export async function driverUpload(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subDir: string,
  filename: string,
  buf: Buffer
): Promise<void> {
  invalidateDriveListCache(mount.id);
  const cleanDir = normalizePosixPath(subDir);
  const subFile = cleanDir === '/' ? `/${filename}` : `${cleanDir}/${filename}`;
  const mime = guessMimeType(filename);

  if (mount.driver === 'local') {
    const full = await resolveLocalMountPath(mount.id, cfg, subFile);
    await fsPromises.writeFile(full, buf);
    return;
  }
  if (mount.driver === 'google_drive') {
    const token = await getGoogleAccessToken(mount.id, cfg);
    const parentItem = await resolveGDriveItemByPath(mount.id, cfg, token, cleanDir);
    if (!parentItem || !parentItem.is_dir) throw new Error('Google Drive 目标目录不存在');
    const boundary = `zenlink_gd_${Date.now()}`;
    const meta = JSON.stringify({ name: filename, parents: [parentItem.id] });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
      buf,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const res = await safeFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(120_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Google Drive 上传失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 'onedrive') {
    const token = await getOneDriveAccessToken(mount.id, cfg);
    const { graphBase } = getOneDriveEndpoints(cfg);
    const itemPath = buildOneDriveItemPath(cfg, subFile);
    if (buf.length <= 4 * 1024 * 1024) {
      const res = await safeFetch(
        `${graphBase}${itemPath}/content`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': mime },
          body: new Uint8Array(buf),
          signal: AbortSignal.timeout(120_000),
        },
        0
      );
      if (!res.ok) throw new Error(`OneDrive 上传失败 (HTTP ${res.status})`);
      return;
    }
    // >4MB 使用 Graph createUploadSession 分片上传
    const sessRes = await safeFetch(
      `${graphBase}${itemPath}/createUploadSession`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const sessJson = JSON.parse(await getBoundedResponseText(sessRes, 64 * 1024));
    if (!sessRes.ok || !sessJson?.uploadUrl || !isSafeUrl(sessJson.uploadUrl)) {
      throw new Error('创建 OneDrive 上传会话失败');
    }
    const chunkSize = 5 * 1024 * 1024;
    for (let offset = 0; offset < buf.length; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, buf.length);
      const slice = buf.subarray(offset, end);
      const putRes = await safeFetch(
        sessJson.uploadUrl,
        {
          method: 'PUT',
          headers: {
            'Content-Length': String(slice.length),
            'Content-Range': `bytes ${offset}-${end - 1}/${buf.length}`,
          },
          body: new Uint8Array(slice),
          signal: AbortSignal.timeout(120_000),
        },
        0
      );
      if (!putRes.ok && putRes.status !== 202) {
        throw new Error(`OneDrive 分片上传失败 (HTTP ${putRes.status})`);
      }
    }
    return;
  }
  if (mount.driver === 's3') {
    const { client, bucket, prefix } = await createDriveS3Client(cfg);
    const key = buildS3Key(prefix, subFile, false);
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buf, ContentType: mime }));
    return;
  }
  if (mount.driver === 'dropbox') {
    const token = await getDropboxAccessToken(mount.id, cfg);
    const res = await safeFetch(
      'https://content.dropboxapi.com/2/files/upload',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': dropboxHeaderSafeJson({ path: buildDropboxPath(cfg, subFile), mode: 'overwrite', autorename: false }),
        },
        body: new Uint8Array(buf),
        signal: AbortSignal.timeout(120_000),
      },
      0
    );
    if (!res.ok) throw new Error(`Dropbox 上传失败 (HTTP ${res.status})`);
    return;
  }
  if (mount.driver === 'aliyundrive') {
    const token = await getAliyunAccessToken(mount.id, cfg);
    const driveId = await getAliyunDriveId(mount.id, cfg, token);
    const parentItem = await resolveAliyunItemByPath(mount.id, cfg, token, driveId, cleanDir);
    if (!parentItem || !parentItem.is_dir) throw new Error('阿里云盘目标目录不存在');
    const createRes = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/create',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          drive_id: driveId,
          parent_file_id: parentItem.id,
          name: filename,
          type: 'file',
          check_name_mode: 'overwrite',
          size: buf.length,
          part_info_list: [{ part_number: 1 }],
        }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const created = JSON.parse(await getBoundedResponseText(createRes, 64 * 1024));
    const uploadUrl = created?.part_info_list?.[0]?.upload_url;
    if (!createRes.ok || !created?.file_id) throw new Error(created?.message || '阿里云盘初始化上传失败');
    if (uploadUrl && isSafeUrl(uploadUrl)) {
      const putRes = await safeFetch(uploadUrl, { method: 'PUT', body: new Uint8Array(buf), signal: AbortSignal.timeout(120_000) }, 0);
      if (!putRes.ok) throw new Error(`阿里云盘分片写入失败 (HTTP ${putRes.status})`);
    }
    const doneRes = await safeFetch(
      'https://openapi.alipan.com/adrive/v1.0/openFile/complete',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drive_id: driveId, file_id: created.file_id, upload_id: created.upload_id }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    if (!doneRes.ok) throw new Error(`阿里云盘完成上传失败 (HTTP ${doneRes.status})`);
    return;
  }
  if (mount.driver === 'baidu_netdisk') {
    const token = await getBaiduAccessToken(mount.id, cfg);
    const remotePath = joinBaiduPath(cfg, subFile);
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    const blockList = JSON.stringify([md5]);
    const preBody = new URLSearchParams({ path: remotePath, size: String(buf.length), isdir: '0', autoinit: '1', rtype: '3', block_list: blockList });
    const preRes = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=precreate&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: preBody.toString(),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const preJson = JSON.parse(await getBoundedResponseText(preRes, 64 * 1024));
    if (Number(preJson?.errno) !== 0 || !preJson?.uploadid) throw new Error(`百度网盘预上传失败 (errno=${preJson?.errno})`);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buf)], { type: mime }), filename);
    const upUrl = `https://d.pcs.baidu.com/rest/2.0/pcs/superfile2?method=upload&access_token=${encodeURIComponent(token)}&type=tmpfile&path=${encodeURIComponent(remotePath)}&uploadid=${encodeURIComponent(preJson.uploadid)}&partseq=0`;
    const upRes = await safeFetch(upUrl, { method: 'POST', headers: { 'User-Agent': 'pan.baidu.com' }, body: form, signal: AbortSignal.timeout(120_000) }, 0);
    if (!upRes.ok) throw new Error(`百度网盘分片上传失败 (HTTP ${upRes.status})`);
    const createBody = new URLSearchParams({
      path: remotePath,
      size: String(buf.length),
      isdir: '0',
      rtype: '3',
      uploadid: String(preJson.uploadid),
      block_list: blockList,
    });
    const finRes = await safeFetch(
      `https://pan.baidu.com/rest/2.0/xpan/file?method=create&access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'pan.baidu.com' },
        body: createBody.toString(),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const finJson = JSON.parse(await getBoundedResponseText(finRes, 64 * 1024));
    if (Number(finJson?.errno) !== 0) throw new Error(`百度网盘合并文件失败 (errno=${finJson?.errno})`);
    return;
  }
  if (mount.driver === 'pan123') {
    const token = await getPan123AccessToken(mount.id, cfg);
    const parentItem = await resolvePan123ItemByPath(mount.id, cfg, token, cleanDir);
    if (!parentItem || !parentItem.is_dir) throw new Error('123云盘目标目录不存在');
    const etag = crypto.createHash('md5').update(buf).digest('hex');
    const createRes = await safeFetch(
      'https://open-api.123pan.com/upload/v1/file/create',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentFileID: parentItem.id, filename, etag, size: buf.length, duplicate: 2 }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const created = JSON.parse(await getBoundedResponseText(createRes, 64 * 1024));
    if (!createRes.ok || Number(created?.code) !== 0) throw new Error(created?.message || '123云盘初始化上传失败');
    if (created.data?.reuse) return;
    const preuploadID = String(created.data?.preuploadID || '');
    const urlRes = await safeFetch(
      'https://open-api.123pan.com/upload/v1/file/get_upload_url',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ preuploadID, sliceNo: 1 }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const urlJson = JSON.parse(await getBoundedResponseText(urlRes, 64 * 1024));
    const presignedURL = String(urlJson?.data?.presignedURL || '');
    if (!presignedURL || !isSafeUrl(presignedURL)) throw new Error('获取 123云盘上传链接失败');
    const putRes = await safeFetch(presignedURL, { method: 'PUT', body: new Uint8Array(buf), signal: AbortSignal.timeout(120_000) }, 0);
    if (!putRes.ok) throw new Error(`123云盘分片写入失败 (HTTP ${putRes.status})`);
    const doneRes = await safeFetch(
      'https://open-api.123pan.com/upload/v1/file/upload_complete',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Platform: 'open_platform', 'Content-Type': 'application/json' },
        body: JSON.stringify({ preuploadID }),
        signal: AbortSignal.timeout(20_000),
      },
      0
    );
    const doneJson = JSON.parse(await getBoundedResponseText(doneRes, 64 * 1024));
    if (!doneRes.ok || Number(doneJson?.code) !== 0) throw new Error(doneJson?.message || '123云盘完成上传失败');
    return;
  }
  if (mount.driver === 'quark') {
    throw new Error('夸克网盘当前支持目录浏览、流式预览下载、新建文件夹、重命名与删除，暂不支持网页直传写入');
  }
  if (mount.driver === 'webdav') {
    const { url, headers } = buildWebDavTargetUrl(cfg, subFile);
    const res = await safeFetch(
      url,
      {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': mime },
        body: new Uint8Array(buf),
        signal: AbortSignal.timeout(120_000),
      },
      0
    );
    if (!res.ok) throw new Error(`WebDAV 上传失败 (HTTP ${res.status})`);
    return;
  }
  // openlist driver
  const baseUrl = String(cfg.base_url || '').trim().replace(/\/+$/, '');
  const token = await resolveOpenListRemoteToken(mount.id, cfg);
  const headers: Record<string, string> = {
    'File-Path': encodeURIComponent(joinOpenListRemotePath(cfg, subFile)),
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(buf.length),
  };
  if (token) headers.Authorization = token;
  const res = await safeFetch(
    `${baseUrl}/api/fs/put`,
    { method: 'PUT', headers, body: new Uint8Array(buf), signal: AbortSignal.timeout(120_000) },
    0
  );
  const json = JSON.parse(await getBoundedResponseText(res, 256 * 1024));
  if (Number(json?.code ?? res.status) !== 200) throw new Error(json?.message || 'OpenList 上传失败');
}

export async function driverFetchSmallText(
  mount: DriveMountRow,
  cfg: Record<string, any>,
  subPath: string,
  maxBytes: number
): Promise<{ content: string; truncated: boolean; size: number; name: string }> {
  const streamRes = await driverFetchStream(mount, cfg, subPath);
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;

  if (Buffer.isBuffer(streamRes.stream)) {
    if (streamRes.stream.length > maxBytes) {
      truncated = true;
      chunks.push(streamRes.stream.subarray(0, maxBytes));
    } else {
      chunks.push(streamRes.stream);
    }
    total = streamRes.stream.length;
  } else {
    for await (const chunk of streamRes.stream) {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (total + b.length > maxBytes) {
        const remain = maxBytes - total;
        if (remain > 0) chunks.push(b.subarray(0, remain));
        truncated = true;
        try { streamRes.stream.destroy(); } catch {}
        break;
      }
      chunks.push(b);
      total += b.length;
    }
  }

  const finalBuf = Buffer.concat(chunks);
  if (finalBuf.includes(0)) {
    throw new Error('该文件为二进制内容，不支持文本预览');
  }
  return {
    name: streamRes.filename,
    size: streamRes.contentLength ?? total,
    truncated,
    content: finalBuf.toString('utf8'),
  };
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
