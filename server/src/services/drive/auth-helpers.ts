import { resolve, dirname, sep, posix } from 'path';
import crypto from 'crypto';
import { existsSync, promises as fsPromises } from 'fs';
import * as cheerio from 'cheerio';
import { S3Client } from '@aws-sdk/client-s3';
import { isSafeUrl, isSafeUrlAsync, safeFetch, getBoundedResponseText } from '../meta-scraper.js';
import type { DriveEntry } from './types.js';
import {
  DRIVE_LOCAL_ROOT,
  oauthTokenCache,
  gdriveIdCache,
  normalizePosixPath,
  safeParseDriveJson,
  guessEntryType,
} from './common.js';

// =========================================================================
// 1. Google Drive (REST API v3)
// =========================================================================

export async function getGoogleAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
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

export function escapeGDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function resolveGDriveItemByPath(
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

export function getOneDriveEndpoints(cfg: Record<string, any>) {
  const isCn = cfg.region === 'cn';
  const tenant = String(cfg.tenant || 'common').trim() || 'common';
  return {
    tokenUrl: isCn
      ? `https://login.chinacloudapi.cn/${encodeURIComponent(tenant)}/oauth2/v2.0/token`
      : `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
    graphBase: isCn ? 'https://microsoftgraph.chinacloudapi.cn/v1.0' : 'https://graph.microsoft.com/v1.0',
  };
}

export async function getOneDriveAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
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

export function buildOneDriveItemPath(cfg: Record<string, any>, subPath: string): string {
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

export async function createDriveS3Client(cfg: Record<string, any>): Promise<{ client: S3Client; bucket: string; prefix: string; publicDomain: string }> {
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

export function buildS3Key(prefix: string, subPath: string, trailingSlash = false): string {
  const cleanSub = normalizePosixPath(subPath).replace(/^\/+/, '');
  const joined = [prefix, cleanSub].filter(Boolean).join('/');
  if (!joined) return '';
  return trailingSlash ? `${joined.replace(/\/+$/, '')}/` : joined.replace(/\/+$/, '');
}

// =========================================================================
// 4. WebDAV (PROPFIND / MKCOL / MOVE / DELETE / PUT / GET, Basic & Bearer)
// =========================================================================

export const WEBDAV_PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:displayname/></d:prop></d:propfind>';

export function buildWebDavTargetUrl(cfg: Record<string, any>, subPath: string): { url: string; headers: Record<string, string> } {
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

export function parseWebDavPropfindXml(xml: string, requestUrl: string): DriveEntry[] {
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

export async function resolveLocalMountPath(mountId: string, cfg: Record<string, any>, subPath: string): Promise<string> {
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

export async function resolveOpenListRemoteToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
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

export async function callOpenListInstance(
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

export function joinOpenListRemotePath(cfg: Record<string, any>, subPath: string): string {
  const root = normalizePosixPath(cfg.root_path || '/');
  const sub = normalizePosixPath(subPath);
  return root === '/' ? sub : sub === '/' ? root : `${root}${sub}`;
}

// =========================================================================
// 7. Dropbox (API v2)
// =========================================================================

export function dropboxHeaderSafeJson(obj: Record<string, any>): string {
  return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (c) => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
}

export function buildDropboxPath(cfg: Record<string, any>, subPath: string): string {
  const root = normalizePosixPath(cfg.root_path || '/');
  const sub = normalizePosixPath(subPath);
  const full = root === '/' ? sub : sub === '/' ? root : `${root}${sub}`;
  return full === '/' ? '' : full;
}

export async function getDropboxAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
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

export async function getAliyunAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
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

export async function getAliyunDriveId(mountId: string, cfg: Record<string, any>, token: string): Promise<string> {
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

export async function resolveAliyunItemByPath(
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

export async function getBaiduAccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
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

export function joinBaiduPath(cfg: Record<string, any>, subPath: string): string {
  const root = normalizePosixPath(cfg.root_path || '/');
  const sub = normalizePosixPath(subPath);
  return root === '/' ? sub : sub === '/' ? root : `${root}${sub}`;
}

export async function resolveBaiduFileMeta(token: string, cfg: Record<string, any>, subPath: string): Promise<any> {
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

export async function getPan123AccessToken(mountId: string, cfg: Record<string, any>, force = false): Promise<string> {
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

export async function resolvePan123ItemByPath(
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

export function getQuarkHeaders(cfg: Record<string, any>): Record<string, string> {
  const cookie = String(cfg.cookie || '').trim();
  if (!cookie) throw new Error('夸克网盘缺少 Cookie 凭证');
  return {
    Cookie: cookie,
    Referer: 'https://pan.quark.cn/',
    Origin: 'https://pan.quark.cn',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  };
}

export async function resolveQuarkItemByPath(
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

