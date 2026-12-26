import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { promisify } from 'util';
import { posix } from 'path';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAdmin, isAdminUser } from '../middleware/auth.js';
import { createRateLimiter, evictOldestIfFull, type RateLimiter } from '../utils/rate-limit.js';
import { recordAuditLog } from './audit-service.js';
import {
  DRIVE_DRIVER_LABELS,
  type DriveMountRow,
  normalizePosixPath,
  parseMountConfig,
  maskMountConfig,
  guessMimeType,
  driverList,
  driverGetFile,
  driverFetchStream,
  driverMkdir,
  driverRename,
  driverRemove,
  driverUpload,
  driverFetchSmallText,
} from './drive-drivers.js';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;
export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DANGEROUS_INLINE_EXTS = new Set([
  'html', 'htm', 'xhtml', 'shtml', 'phtml', 'mht', 'mhtml',
  'svg', 'svgz', 'xml', 'xsl', 'xslt',
  'js', 'mjs', 'cjs', 'swf',
]);

export function isDangerousInlineContentType(contentType: string | undefined): boolean {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!ct) return false;
  return (
    ct.includes('html') ||
    ct.includes('svg') ||
    ct.includes('xml') ||
    ct.includes('javascript') ||
    ct.includes('ecmascript') ||
    ct.includes('x-shockwave-flash')
  );
}

/**
 * 脱敏网盘底层驱动与文件系统错误：拦截绝对磁盘路径与底层 errno 细节泄露给外部客户端
 */
export function sanitizeDriveError(err: any, fallback: string): string {
  const code = typeof err?.code === 'string' ? err.code : '';
  if (code === 'ENOENT') return '目标文件或目录不存在';
  if (code === 'EACCES' || code === 'EPERM') return '存储目录无访问权限';
  if (code === 'EISDIR') return '目标是目录而非文件';
  if (code === 'ENOTDIR') return '路径不是有效目录';
  if (code === 'EEXIST') return '目标名称已存在';
  if (code === 'ENOSPC') return '存储空间不足';

  const raw = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!raw) return fallback;
  if (
    /^(?:ENOENT|EACCES|EPERM|EISDIR|ENOTDIR|EEXIST|EBUSY|EMFILE):/i.test(raw) ||
    /[a-zA-Z]:\\[^\s'"]+/.test(raw) ||
    /\/(?:app|home|root|tmp|var|etc|usr|Users|Volumes)\/[^\s'"]+/.test(raw)
  ) {
    return fallback;
  }
  return raw.slice(0, 240);
}

export interface WebDavAccountRow {
  id: string;
  username: string;
  password_hash: string;
  remark: string;
  root_path: string;
  allowed_mount_ids: string;
  can_read: number;
  can_write: number;
  can_delete: number;
  enabled: number;
  created_at: string;
  updated_at: string;
}

export interface DriveShareRow {
  id: string;
  code: string;
  target_path: string;
  is_dir: number;
  target_name: string;
  password_hash: string;
  expires_at: string | null;
  created_at: string;
}

const driveShareCreateSchema = z.object({
  path: z.string().trim().min(1, '请选择要分享的文件或文件夹').max(1000),
  password: z.string().max(64).optional().default(''),
  expires_in_hours: z.number().int().min(0).max(24 * 365).optional().default(0),
});

const driveShareVerifySchema = z.object({
  password: z.string().max(64).default(''),
});

const driveShareListSchema = z.object({
  subpath: z.string().max(1000).optional().default('/'),
  page: z.number().int().min(1).max(1000).optional().default(1),
  per_page: z.number().int().min(1).max(200).optional().default(60),
});

const driveSharePreviewTextSchema = z.object({
  subpath: z.string().max(1000).optional().default(''),
});

export const guestRateMap = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
export const guestUploadRateMap = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
const webdavFailRateMap = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
const driveShareGetRateMap = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
const driveShareVerifyFailMap = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
export const webdavAuthCache = new Map<string, number>();

const WEBDAV_AUTH_CACHE_TTL_MS = 60_000;
const WEBDAV_FAIL_LIMIT_PER_MIN = 30;

const openlistCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, exp] of webdavAuthCache.entries()) {
    if (exp <= now) webdavAuthCache.delete(k);
  }
}, 60_000);
openlistCleanupTimer.unref();

export function isWindowRateExceeded(store: RateLimiter, key: string, limitPerMin: number): boolean {
  const rec = store.peek(key);
  return Boolean(rec && rec.count >= limitPerMin);
}

export function checkWindowRate(store: RateLimiter, ip: string, limitPerMin: number): boolean {
  return store.consume(ip, limitPerMin, 60_000).allowed;
}

const scryptAsync = promisify(crypto.scrypt);

export async function hashWebDavPasswordAsync(plain: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(plain, salt, 32)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export function verifyWebDavPasswordAsync(plain: string, stored: string, accountId: string): Promise<boolean> {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return Promise.resolve(false);
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return Promise.resolve(false);

  const now = Date.now();
  const cacheKey = crypto
    .createHash('sha256')
    .update(`${accountId}\0${stored}\0${plain}`, 'utf8')
    .digest('hex');
  const cachedExp = webdavAuthCache.get(cacheKey);
  if (cachedExp && cachedExp > now) {
    return Promise.resolve(true);
  }

  return new Promise((resolvePromise) => {
    try {
      const expected = Buffer.from(hexHash, 'hex');
      crypto.scrypt(plain, salt, expected.length, (err, actual) => {
        if (err || !actual || expected.length !== actual.length) {
          return resolvePromise(false);
        }
        const ok = crypto.timingSafeEqual(expected, actual);
        if (ok) {
          if (webdavAuthCache.size >= 500) {
            for (const [k, exp] of webdavAuthCache.entries()) {
              if (exp <= now) webdavAuthCache.delete(k);
            }
            evictOldestIfFull(webdavAuthCache, 500);
          }
          webdavAuthCache.set(cacheKey, now + WEBDAV_AUTH_CACHE_TTL_MS);
        }
        resolvePromise(ok);
      });
    } catch {
      resolvePromise(false);
    }
  });
}

export function parseAllowedMountIds(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) return parsed.filter((id) => typeof id === 'string' && UUID_REGEX.test(id));
  } catch {}
  return [];
}

export function serializeWebDavAccount(row: WebDavAccountRow) {
  return {
    id: row.id,
    username: row.username,
    remark: row.remark || '',
    root_path: normalizePosixPath(row.root_path || '/'),
    allowed_mount_ids: parseAllowedMountIds(row.allowed_mount_ids),
    can_read: row.can_read === 1,
    can_write: row.can_write === 1,
    can_delete: row.can_delete === 1,
    enabled: row.enabled === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function getSettingValue(key: string): string {
  const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [key]) as { value?: string } | undefined;
  return typeof row?.value === 'string' ? row.value : '';
}

export function isPublicDriveEnabled(): boolean {
  return getSettingValue('openlist_public_enabled') === 'true';
}

export function resolveScopedOpenListPath(rootPath: string, userPath: string): {
  virtualPath: string;
  remotePath: string;
} {
  const cleanRoot = normalizePosixPath(rootPath || '/');
  const cleanVirtual = normalizePosixPath(userPath || '/');
  if (cleanRoot === '/') return { virtualPath: cleanVirtual, remotePath: cleanVirtual };
  const remotePath = cleanVirtual === '/' ? cleanRoot : `${cleanRoot}${cleanVirtual}`;
  return { virtualPath: cleanVirtual, remotePath };
}

export function listEnabledMounts(isAdmin: boolean): DriveMountRow[] {
  const sql = isAdmin
    ? 'SELECT * FROM drive_mounts WHERE enabled = 1 ORDER BY sort_order ASC, created_at ASC'
    : 'SELECT * FROM drive_mounts WHERE enabled = 1 AND public_visible = 1 ORDER BY sort_order ASC, created_at ASC';
  return dbHelper.all(sql) as DriveMountRow[];
}

export function resolveMountForPath(
  virtualPath: string,
  isAdmin: boolean
): { mount: DriveMountRow; cfg: Record<string, any>; subPath: string; normalizedPath: string } | null {
  const norm = normalizePosixPath(virtualPath);
  if (norm === '/') return null;
  const segs = norm.split('/').filter(Boolean);
  if (segs.length === 0) return null;
  const topMountPath = '/' + segs[0];
  const row = dbHelper.get('SELECT * FROM drive_mounts WHERE mount_path = ? AND enabled = 1', [topMountPath]) as
    | DriveMountRow
    | undefined;
  if (!row) return null;
  if (!isAdmin && row.public_visible !== 1) return null;
  const subPath = segs.length > 1 ? '/' + segs.slice(1).join('/') : '/';
  return { mount: row, cfg: parseMountConfig(row.config), subPath, normalizedPath: norm };
}

export function serializeMountForAdmin(row: DriveMountRow) {
  const cfg = parseMountConfig(row.config);
  return {
    id: row.id,
    mount_path: row.mount_path,
    name: row.name,
    remark: row.remark || '',
    driver: row.driver,
    driver_label: DRIVE_DRIVER_LABELS[row.driver] || row.driver,
    enabled: row.enabled === 1,
    public_visible: row.public_visible === 1,
    public_download: row.public_download !== 0,
    public_upload: row.public_upload === 1,
    sort_order: row.sort_order,
    config: maskMountConfig(cfg),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function serializeMountSummary(row: DriveMountRow) {
  return {
    id: row.id,
    mount_path: row.mount_path,
    name: row.name,
    remark: row.remark || '',
    driver: row.driver,
    driver_label: DRIVE_DRIVER_LABELS[row.driver] || row.driver,
    public_visible: row.public_visible === 1,
    public_download: row.public_download !== 0,
    public_upload: row.public_upload === 1,
  };
}

export function checkReadAccess(request: FastifyRequest, reply: FastifyReply): boolean {
  const isAdmin = isAdminUser(request.user);
  if (!isAdmin) {
    if (!isPublicDriveEnabled()) {
      reply.status(401).send({ error: '未登录或管理员未开启网盘访客访问' });
      return false;
    }
    if (!checkWindowRate(guestRateMap, request.ip || 'unknown', 60)) {
      reply.status(429).send({ error: '网盘访问请求过于频繁，请稍后再试' });
      return false;
    }
  }
  return true;
}

/**
 * 绑定客户端断连 AbortController 与上游文件流清理，防止客户端中途断开后持续拉取上游云盘流量
 */
export interface StreamDisconnectGuard {
  signal: AbortSignal;
  isDisconnected: () => boolean;
  bindStream: (stream: any) => void;
  cleanup: () => void;
}

export function attachStreamDisconnectGuard(request: FastifyRequest, reply: FastifyReply): StreamDisconnectGuard {
  const abortController = new AbortController();
  let clientDisconnected = false;
  let activeStream: any = null;
  const onClientClose = () => {
    if (!reply.raw.writableEnded) {
      clientDisconnected = true;
      if (!abortController.signal.aborted) abortController.abort();
      if (activeStream && typeof activeStream.destroy === 'function' && !activeStream.destroyed) {
        try { activeStream.destroy(); } catch {}
      }
    }
  };
  request.raw.once('close', onClientClose);
  return {
    signal: abortController.signal,
    isDisconnected: () => clientDisconnected,
    bindStream(stream: any) {
      activeStream = stream;
      if (stream && typeof stream.once === 'function') {
        stream.once('close', () => request.raw.off('close', onClientClose));
        stream.once('end', () => request.raw.off('close', onClientClose));
      } else {
        request.raw.off('close', onClientClose);
      }
    },
    cleanup() {
      request.raw.off('close', onClientClose);
    },
  };
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function encodeDavHref(basePrefix: string, relPath: string, isDir: boolean): string {
  const norm = normalizePosixPath(relPath);
  const segs = norm.split('/').filter(Boolean).map((s) => encodeURIComponent(s));
  const joined = segs.length ? `${basePrefix}/${segs.join('/')}` : `${basePrefix}/`;
  if (isDir && !joined.endsWith('/')) return `${joined}/`;
  return joined;
}

function buildDavPropXml(item: {
  href: string;
  name: string;
  isDir: boolean;
  size: number;
  modified?: string;
}): string {
  const modDate = item.modified ? new Date(item.modified) : new Date();
  const httpDate = Number.isNaN(modDate.getTime()) ? new Date().toUTCString() : modDate.toUTCString();
  const resourceType = item.isDir ? '<D:collection/>' : '';
  const extraFileProps = item.isDir
    ? ''
    : `<D:getcontentlength>${Math.max(0, Number(item.size) || 0)}</D:getcontentlength><D:getcontenttype>${escapeXml(guessMimeType(item.name))}</D:getcontenttype>`;
  return [
    '<D:response>',
    `<D:href>${escapeXml(item.href)}</D:href>`,
    '<D:propstat>',
    '<D:prop>',
    `<D:displayname>${escapeXml(item.name)}</D:displayname>`,
    `<D:resourcetype>${resourceType}</D:resourcetype>`,
    `<D:getlastmodified>${escapeXml(httpDate)}</D:getlastmodified>`,
    extraFileProps,
    '</D:prop>',
    '<D:status>HTTP/1.1 200 OK</D:status>',
    '</D:propstat>',
    '</D:response>',
  ].join('');
}

export async function registerWebDavRoutes(fastify: FastifyInstance): Promise<void> {
  await fastify.register(async function webdavServerScope(davApp) {
    (davApp as any).addHttpMethod('PROPFIND', { hasBody: true, overrideExisting: true });
    (davApp as any).addHttpMethod('MKCOL', { hasBody: false, overrideExisting: true });
    (davApp as any).addHttpMethod('MOVE', { hasBody: false, overrideExisting: true });

    davApp.removeAllContentTypeParsers();
    davApp.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES }, (_req, body, done) => {
      done(null, body);
    });

    async function authenticateWebDav(request: FastifyRequest, reply: FastifyReply): Promise<WebDavAccountRow | null> {
      const ip = request.ip || 'unknown';
      if (isWindowRateExceeded(webdavFailRateMap, ip, WEBDAV_FAIL_LIMIT_PER_MIN)) {
        reply.status(429).send('Too Many Requests');
        return null;
      }
      const auth = String(request.headers.authorization || '');
      if (!auth.startsWith('Basic ')) {
        reply.header('WWW-Authenticate', 'Basic realm="ZenLink WebDAV"').status(401).send('Unauthorized');
        return null;
      }
      let decoded = '';
      try {
        decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
      } catch {
        checkWindowRate(webdavFailRateMap, ip, WEBDAV_FAIL_LIMIT_PER_MIN);
        reply.header('WWW-Authenticate', 'Basic realm="ZenLink WebDAV"').status(401).send('Unauthorized');
        return null;
      }
      const sepIdx = decoded.indexOf(':');
      if (sepIdx <= 0) {
        checkWindowRate(webdavFailRateMap, ip, WEBDAV_FAIL_LIMIT_PER_MIN);
        reply.header('WWW-Authenticate', 'Basic realm="ZenLink WebDAV"').status(401).send('Unauthorized');
        return null;
      }
      const username = decoded.slice(0, sepIdx);
      const password = decoded.slice(sepIdx + 1);
      const row = dbHelper.get(
        'SELECT * FROM drive_webdav_accounts WHERE LOWER(username) = LOWER(?) AND enabled = 1',
        [username]
      ) as WebDavAccountRow | undefined;

      const ok = row ? await verifyWebDavPasswordAsync(password, row.password_hash, row.id) : false;
      if (!row || !ok) {
        if (!checkWindowRate(webdavFailRateMap, ip, WEBDAV_FAIL_LIMIT_PER_MIN)) {
          reply.status(429).send('Too Many Requests');
          return null;
        }
        reply.header('WWW-Authenticate', 'Basic realm="ZenLink WebDAV"').status(401).send('Unauthorized');
        return null;
      }
      return row;
    }

    function getAccountAllowedMounts(acc: WebDavAccountRow): DriveMountRow[] {
      const all = listEnabledMounts(true);
      const allowedIds = parseAllowedMountIds(acc.allowed_mount_ids);
      if (allowedIds.length === 0) return all;
      const allowSet = new Set(allowedIds);
      return all.filter((m) => allowSet.has(m.id));
    }

    function resolveAccountPath(
      acc: WebDavAccountRow,
      rawSubPath: string
    ): {
      relPath: string;
      virtualPath: string;
      mount: DriveMountRow | null;
      cfg: Record<string, any> | null;
      subPath: string;
    } | null {
      let decoded = '';
      try {
        decoded = decodeURIComponent(rawSubPath || '/');
      } catch {
        return null;
      }
      if (decoded.includes('\0') || decoded.includes('\\')) return null;
      const relPath = normalizePosixPath(decoded);
      const accRoot = normalizePosixPath(acc.root_path || '/');
      const virtualPath = accRoot === '/' ? relPath : relPath === '/' ? accRoot : `${accRoot}${relPath}`;
      if (virtualPath === '/') {
        return { relPath, virtualPath: '/', mount: null, cfg: null, subPath: '/' };
      }
      const allowed = getAccountAllowedMounts(acc);
      const segs = virtualPath.split('/').filter(Boolean);
      const topMountPath = '/' + segs[0];
      const mount = allowed.find((m) => m.mount_path === topMountPath);
      if (!mount) return null;
      const subPath = segs.length > 1 ? '/' + segs.slice(1).join('/') : '/';
      return { relPath, virtualPath, mount, cfg: parseMountConfig(mount.config), subPath };
    }

    async function handleWebDavRequest(request: FastifyRequest, reply: FastifyReply) {
      const method = request.method.toUpperCase();
      if (method === 'OPTIONS') {
        return reply
          .code(200)
          .header('DAV', '1, 2')
          .header('MS-Author-Via', 'DAV')
          .header('Allow', 'OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, MOVE, DELETE')
          .send();
      }

      const acc = await authenticateWebDav(request, reply);
      if (!acc) return;

      const rawWildcard = (request.params as { '*'?: string })['*'] || '';
      const resolved = resolveAccountPath(acc, '/' + rawWildcard);
      if (!resolved) {
        return reply.status(404).send('Not Found');
      }

      if (method === 'PROPFIND') {
        if (acc.can_read !== 1) return reply.status(403).send('Forbidden');
        const depthHeader = String(request.headers.depth ?? '1').trim().toLowerCase();
        const depth = depthHeader === '0' ? 0 : 1;
        const responses: string[] = [];

        if (!resolved.mount) {
          responses.push(
            buildDavPropXml({
              href: encodeDavHref('/dav', resolved.relPath, true),
              name: 'dav',
              isDir: true,
              size: 0,
            })
          );
          if (depth >= 1) {
            for (const m of getAccountAllowedMounts(acc)) {
              const segName = m.mount_path.replace(/^\/+/, '');
              responses.push(
                buildDavPropXml({
                  href: encodeDavHref('/dav', `/${segName}`, true),
                  name: segName,
                  isDir: true,
                  size: 0,
                  modified: m.updated_at || m.created_at,
                })
              );
            }
          }
          const xml = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses.join('')}</D:multistatus>`;
          return reply.code(207).header('Content-Type', 'application/xml; charset=utf-8').send(xml);
        }

        try {
          const listRes = await driverList(resolved.mount, resolved.cfg!, resolved.subPath, { page: 1, perPage: 200 });
          responses.push(
            buildDavPropXml({
              href: encodeDavHref('/dav', resolved.relPath, true),
              name: posix.basename(resolved.relPath) || resolved.mount.name,
              isDir: true,
              size: 0,
              modified: resolved.mount.updated_at,
            })
          );
          if (depth >= 1) {
            for (const entry of listRes.content) {
              const childRel = resolved.relPath === '/' ? `/${entry.name}` : `${resolved.relPath}/${entry.name}`;
              responses.push(
                buildDavPropXml({
                  href: encodeDavHref('/dav', childRel, entry.is_dir),
                  name: entry.name,
                  isDir: entry.is_dir,
                  size: entry.size,
                  modified: entry.modified,
                })
              );
            }
          }
          const xml = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses.join('')}</D:multistatus>`;
          return reply.code(207).header('Content-Type', 'application/xml; charset=utf-8').send(xml);
        } catch {
          if (resolved.subPath === '/') return reply.status(404).send('Not Found');
          try {
            const detail = await driverGetFile(resolved.mount, resolved.cfg!, resolved.subPath, resolved.virtualPath);
            responses.push(
              buildDavPropXml({
                href: encodeDavHref('/dav', resolved.relPath, detail.is_dir),
                name: detail.name,
                isDir: detail.is_dir,
                size: detail.size,
                modified: detail.modified,
              })
            );
            const xml = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses.join('')}</D:multistatus>`;
            return reply.code(207).header('Content-Type', 'application/xml; charset=utf-8').send(xml);
          } catch {
            return reply.status(404).send('Not Found');
          }
        }
      }

      if (method === 'GET' || method === 'HEAD') {
        if (acc.can_read !== 1) return reply.status(403).send('Forbidden');
        if (!resolved.mount || resolved.subPath === '/') {
          return reply.status(405).send('Method Not Allowed on Collection');
        }
        const guard = attachStreamDisconnectGuard(request, reply);
        try {
          if (method === 'HEAD') {
            guard.cleanup();
            const detail = await driverGetFile(resolved.mount, resolved.cfg!, resolved.subPath, resolved.virtualPath);
            if (detail.is_dir) return reply.code(200).send();
            return reply
              .code(200)
              .header('Content-Type', guessMimeType(detail.name))
              .header('Content-Length', String(detail.size || 0))
              .header('Accept-Ranges', 'bytes')
              .send();
          }
          const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
          const res = await driverFetchStream(resolved.mount, resolved.cfg!, resolved.subPath, rangeHeader, undefined, guard.signal);
          const ext = res.filename.includes('.') ? res.filename.split('.').pop()?.toLowerCase() || '' : '';
          const forceDownload = DANGEROUS_INLINE_EXTS.has(ext) || isDangerousInlineContentType(res.contentType);
          const safeName = res.filename.replace(/[\r\n"\\]/g, '_');
          reply
            .code(res.statusCode || 200)
            .header('Content-Type', forceDownload ? 'application/octet-stream' : res.contentType)
            .header('X-Content-Type-Options', 'nosniff')
            .header('Content-Security-Policy', "default-src 'none'; sandbox");
          if (forceDownload) {
            reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`);
          }
          if (res.acceptRanges) reply.header('Accept-Ranges', res.acceptRanges);
          if (res.contentRange) reply.header('Content-Range', res.contentRange);
          if (res.contentLength !== undefined) reply.header('Content-Length', String(res.contentLength));
          guard.bindStream(res.stream);
          return reply.send(res.stream);
        } catch (err: any) {
          guard.cleanup();
          if (guard.isDisconnected()) return;
          return reply.status(404).send(sanitizeDriveError(err, 'Not Found'));
        }
      }

      if (method === 'PUT') {
        if (acc.can_write !== 1) return reply.status(403).send('Forbidden');
        if (!resolved.mount || resolved.subPath === '/') return reply.status(403).send('Forbidden');
        const bodyBuf = Buffer.isBuffer(request.body)
          ? request.body
          : typeof request.body === 'string'
            ? Buffer.from(request.body, 'utf8')
            : Buffer.alloc(0);
        if (bodyBuf.length > MAX_UPLOAD_BYTES) return reply.status(413).send('Payload Too Large');
        const parentDir = posix.dirname(resolved.subPath);
        const filename = posix.basename(resolved.subPath);
        if (!filename || filename === '.' || filename === '..') return reply.status(400).send('Bad Filename');
        try {
          await driverUpload(resolved.mount, resolved.cfg!, parentDir, filename, bodyBuf);
          return reply.code(201).send();
        } catch (err: any) {
          return reply.status(502).send(sanitizeDriveError(err, 'Upload Failed'));
        }
      }

      if (method === 'MKCOL') {
        if (acc.can_write !== 1) return reply.status(403).send('Forbidden');
        if (!resolved.mount || resolved.subPath === '/') return reply.status(403).send('Forbidden');
        try {
          await driverMkdir(resolved.mount, resolved.cfg!, resolved.subPath);
          return reply.code(201).send();
        } catch (err: any) {
          return reply.status(502).send(sanitizeDriveError(err, 'MKCOL Failed'));
        }
      }

      if (method === 'MOVE') {
        if (acc.can_write !== 1) return reply.status(403).send('Forbidden');
        if (!resolved.mount || resolved.subPath === '/') return reply.status(403).send('Forbidden');
        const destHeader = String(request.headers.destination || '').trim();
        if (!destHeader) return reply.status(400).send('Missing Destination');
        let destPathname = destHeader;
        try {
          if (/^https?:\/\//i.test(destHeader)) destPathname = new URL(destHeader).pathname;
        } catch {
          return reply.status(400).send('Invalid Destination');
        }
        if (!destPathname.startsWith('/dav')) return reply.status(403).send('Cross-Scope Move Forbidden');
        const destRel = destPathname.slice('/dav'.length) || '/';
        const destResolved = resolveAccountPath(acc, destRel);
        if (!destResolved || !destResolved.mount || destResolved.mount.id !== resolved.mount.id) {
          return reply.status(403).send('Forbidden Destination');
        }
        if (posix.dirname(destResolved.subPath) !== posix.dirname(resolved.subPath)) {
          return reply.status(501).send('Cross-directory MOVE not supported');
        }
        const newName = posix.basename(destResolved.subPath);
        try {
          await driverRename(resolved.mount, resolved.cfg!, resolved.subPath, newName);
          return reply.code(201).send();
        } catch (err: any) {
          return reply.status(502).send(sanitizeDriveError(err, 'MOVE Failed'));
        }
      }

      if (method === 'DELETE') {
        if (acc.can_delete !== 1) return reply.status(403).send('Forbidden');
        if (!resolved.mount || resolved.subPath === '/') return reply.status(403).send('Forbidden');
        const parentDir = posix.dirname(resolved.subPath);
        const name = posix.basename(resolved.subPath);
        try {
          await driverRemove(resolved.mount, resolved.cfg!, parentDir, [name]);
          return reply.code(204).send();
        } catch (err: any) {
          return reply.status(502).send(sanitizeDriveError(err, 'DELETE Failed'));
        }
      }

      return reply.status(405).send('Method Not Allowed');
    }

    const DAV_METHODS = ['OPTIONS', 'PROPFIND', 'GET', 'HEAD', 'PUT', 'MKCOL', 'MOVE', 'DELETE'] as any[];
    davApp.route({ method: DAV_METHODS, url: '/dav', config: { cors: false } as any, handler: handleWebDavRequest });
    davApp.route({ method: DAV_METHODS, url: '/dav/*', config: { cors: false } as any, handler: handleWebDavRequest });
  });
}

export function registerDriveShareRoutes(fastify: FastifyInstance): void {
  function generateDriveShareCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = crypto.randomBytes(10);
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  }

  function isDriveShareExpired(expiresAt: string | null | undefined): boolean {
    if (!expiresAt) return false;
    const ts = new Date(expiresAt.endsWith('Z') ? expiresAt : `${expiresAt}Z`).getTime();
    return !Number.isFinite(ts) || ts <= Date.now();
  }

  function serializeDriveShare(row: DriveShareRow) {
    const hasPassword = Boolean(row.password_hash);
    const isDir = row.is_dir === 1;
    return {
      id: row.id,
      code: row.code,
      target_path: row.target_path,
      target_name: row.target_name || posix.basename(row.target_path) || '未命名',
      is_dir: isDir,
      has_password: hasPassword,
      expires_at: row.expires_at,
      created_at: row.created_at,
      share_path: `/d/${row.code}`,
      direct_path: !isDir && !hasPassword ? `/api/openlist/share/${encodeURIComponent(row.code)}/raw` : null,
    };
  }

  function isDriveShareUnlocked(request: FastifyRequest, share: DriveShareRow): boolean {
    if (!share.password_hash) return true;
    const cookieToken = (request.cookies as Record<string, string> | undefined)?.[`drive_share_${share.code}`];
    if (!cookieToken) return false;
    try {
      const decoded = fastify.jwt.verify(cookieToken, { algorithms: ['HS256'] }) as any;
      return (
        decoded?.scope === 'drive_share' &&
        decoded?.shareCode === share.code &&
        decoded?.pwHash === share.password_hash
      );
    } catch {
      return false;
    }
  }

  function resolveShareSubpath(share: DriveShareRow, rawSubpath?: string): string | null {
    const raw = String(rawSubpath || '').trim();
    if (raw.includes('\0') || raw.includes('\\')) return null;
    if (raw.split('/').some((seg) => seg === '..')) return null;
    if (share.is_dir !== 1) {
      if (raw && raw !== '/' && raw !== '.') return null;
      return share.target_path;
    }
    const cleanSub = normalizePosixPath(raw || '/');
    const scoped = resolveScopedOpenListPath(share.target_path, cleanSub);
    if (scoped.remotePath !== share.target_path && !scoped.remotePath.startsWith(`${share.target_path}/`)) {
      return null;
    }
    return scoped.remotePath;
  }

  // 管理：列出全部分享（批量清理过期分享，避免 N+1 DELETE 循环）
  fastify.get('/api/openlist/shares', { preHandler: requireAdmin }, async () => {
    const rows = dbHelper.all('SELECT * FROM drive_shares ORDER BY created_at DESC LIMIT 1000') as DriveShareRow[];
    const active: ReturnType<typeof serializeDriveShare>[] = [];
    const expiredIds: string[] = [];
    for (const r of rows) {
      if (isDriveShareExpired(r.expires_at)) {
        expiredIds.push(r.id);
      } else {
        active.push(serializeDriveShare(r));
      }
    }
    if (expiredIds.length > 0) {
      const placeholders = expiredIds.map(() => '?').join(',');
      dbHelper.run(`DELETE FROM drive_shares WHERE id IN (${placeholders})`, expiredIds);
      saveDatabase();
    }
    return { shares: active };
  });

  // 管理：创建文件或文件夹分享
  fastify.post('/api/openlist/shares', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = driveShareCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数错误' });
    }
    const rawPath = parsed.data.path;
    if (rawPath.includes('\0') || rawPath.includes('\\') || rawPath.split('/').some((seg) => seg === '..')) {
      return reply.status(400).send({ error: '分享路径不合法' });
    }
    const normPath = normalizePosixPath(rawPath);
    if (normPath === '/') {
      return reply.status(400).send({ error: '不支持直接分享根目录，请选择具体网盘、文件夹或文件' });
    }

    const resolved = resolveMountForPath(normPath, true);
    if (!resolved) {
      return reply.status(404).send({ error: '目标路径不存在或对应网盘未启用' });
    }

    let isDir = false;
    let targetName = resolved.subPath === '/' ? resolved.mount.name : posix.basename(resolved.subPath);
    if (resolved.subPath === '/') {
      isDir = true;
    } else {
      try {
        const detail = await driverGetFile(resolved.mount, resolved.cfg, resolved.subPath, resolved.normalizedPath);
        isDir = Boolean(detail.is_dir);
        if (detail.name) targetName = detail.name;
      } catch (err: any) {
        return reply.status(404).send({ error: sanitizeDriveError(err, '目标文件或文件夹不存在') });
      }
    }

    const id = crypto.randomUUID();
    const code = generateDriveShareCode();
    const cleanPass = parsed.data.password.trim();
    const passwordHash = cleanPass ? await hashWebDavPasswordAsync(cleanPass) : '';
    const expiresAt =
      parsed.data.expires_in_hours > 0
        ? new Date(Date.now() + parsed.data.expires_in_hours * 3600 * 1000).toISOString()
        : null;

    dbHelper.run(
      `INSERT INTO drive_shares (id, code, target_path, is_dir, target_name, password_hash, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, code, normPath, isDir ? 1 : 0, targetName, passwordHash, expiresAt]
    );
    saveDatabase();
    recordAuditLog({
      action: 'drive_share_create',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip,
      detail: `${isDir ? '文件夹' : '文件'}分享 ${normPath}${passwordHash ? ' (密码保护)' : ' (公开直链)'}`,
    });

    const row = dbHelper.get('SELECT * FROM drive_shares WHERE id = ?', [id]) as DriveShareRow;
    return reply.status(201).send({ share: serializeDriveShare(row) });
  });

  // 管理：取消/删除分享
  fastify.delete('/api/openlist/shares/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as any)?.id || '');
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的分享 ID' });
    }
    const existing = dbHelper.get('SELECT id FROM drive_shares WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '分享不存在' });
    }
    dbHelper.run('DELETE FROM drive_shares WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  // 公开：获取分享元信息
  fastify.get('/api/openlist/share/:code', async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store').header('X-Robots-Tag', 'noindex, nofollow');
    const ip = request.ip || 'unknown';
    if (!checkWindowRate(driveShareGetRateMap, ip, 90)) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' });
    }
    const code = String((request.params as any)?.code || '').trim();
    if (!code || code.length > 32) {
      return reply.status(400).send({ error: '无效的分享码' });
    }
    const share = dbHelper.get('SELECT * FROM drive_shares WHERE code = ?', [code]) as DriveShareRow | undefined;
    if (!share) {
      return reply.status(404).send({ error: '分享链接不存在或已取消' });
    }
    if (isDriveShareExpired(share.expires_at)) {
      dbHelper.run('DELETE FROM drive_shares WHERE id = ?', [share.id]);
      saveDatabase();
      return reply.status(410).send({ error: '该分享链接已过期' });
    }

    const unlocked = isDriveShareUnlocked(request, share);
    const baseInfo = {
      code: share.code,
      target_name: share.target_name || posix.basename(share.target_path),
      is_dir: share.is_dir === 1,
      has_password: Boolean(share.password_hash),
      unlocked,
      expires_at: share.expires_at,
      created_at: share.created_at,
      direct_path: share.is_dir !== 1 && !share.password_hash ? `/api/openlist/share/${encodeURIComponent(share.code)}/raw` : null,
    };

    if (!unlocked) {
      return { share: baseInfo };
    }

    if (share.is_dir !== 1) {
      const resolved = resolveMountForPath(share.target_path, true);
      if (!resolved) {
        return reply.status(404).send({ error: '原文件所在网盘不可用' });
      }
      try {
        const detail = await driverGetFile(resolved.mount, resolved.cfg, resolved.subPath, resolved.normalizedPath);
        return {
          share: baseInfo,
          file: {
            name: detail.name || baseInfo.target_name,
            size: detail.size || 0,
            is_dir: false,
            modified: detail.modified || '',
            raw_url: `/api/openlist/share/${encodeURIComponent(share.code)}/raw`,
          },
        };
      } catch (err: any) {
        return reply.status(404).send({ error: sanitizeDriveError(err, '原文件已不存在') });
      }
    }

    return { share: baseInfo };
  });

  // 公开：校验加密分享密码
  fastify.post('/api/openlist/share/:code/verify', { bodyLimit: 64 * 1024 }, async (request: FastifyRequest, reply: FastifyReply) => {
    const code = String((request.params as any)?.code || '').trim();
    const ip = request.ip || 'unknown';
    const failKey = `${ip}:${code}`;
    if (isWindowRateExceeded(driveShareVerifyFailMap, failKey, 10) || isWindowRateExceeded(driveShareVerifyFailMap, `code:${code}`, 25)) {
      recordAuditLog({
        action: 'drive_share_verify',
        status: 'blocked',
        ip,
        detail: `分享码 ${code} 密码爆破触发频控拦截`,
      });
      return reply.status(429).send({ error: '密码错误次数过多，请 1 分钟后再试' });
    }
    const parsed = driveShareVerifySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请输入提取密码' });
    }
    const share = dbHelper.get('SELECT * FROM drive_shares WHERE code = ?', [code]) as DriveShareRow | undefined;
    if (!share) {
      return reply.status(404).send({ error: '分享链接不存在或已取消' });
    }
    if (isDriveShareExpired(share.expires_at)) {
      return reply.status(410).send({ error: '该分享链接已过期' });
    }
    if (share.password_hash) {
      const ok = await verifyWebDavPasswordAsync(parsed.data.password.trim(), share.password_hash, `dshare:${share.id}`);
      if (!ok) {
        checkWindowRate(driveShareVerifyFailMap, failKey, 10);
        checkWindowRate(driveShareVerifyFailMap, `code:${code}`, 25);
        return reply.status(401).send({ error: '提取密码错误' });
      }
      const token = fastify.jwt.sign(
        { scope: 'drive_share', shareCode: share.code, pwHash: share.password_hash } as any,
        { expiresIn: '6h' }
      );
      reply.setCookie(`drive_share_${share.code}`, token, {
        path: '/api/openlist/share/',
        httpOnly: true,
        sameSite: 'lax',
        secure: request.protocol === 'https',
        maxAge: 6 * 3600,
      });
    }
    driveShareVerifyFailMap.delete(failKey);
    return { unlocked: true };
  });

  // 公开：列出文件夹分享内部目录
  fastify.post('/api/openlist/share/:code/list', { bodyLimit: 64 * 1024 }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = request.ip || 'unknown';
    if (!checkWindowRate(driveShareGetRateMap, ip, 90)) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' });
    }
    const code = String((request.params as any)?.code || '').trim();
    const parsed = driveShareListSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数错误' });
    }
    const share = dbHelper.get('SELECT * FROM drive_shares WHERE code = ?', [code]) as DriveShareRow | undefined;
    if (!share) return reply.status(404).send({ error: '分享不存在或已取消' });
    if (isDriveShareExpired(share.expires_at)) return reply.status(410).send({ error: '分享已过期' });
    if (share.is_dir !== 1) return reply.status(400).send({ error: '该分享为单文件，不支持列目录' });
    if (!isDriveShareUnlocked(request, share)) {
      return reply.status(401).send({ error: '请输入提取密码', need_password: true });
    }

    const fullVirtualPath = resolveShareSubpath(share, parsed.data.subpath);
    if (!fullVirtualPath) {
      return reply.status(403).send({ error: '非法路径越权' });
    }
    const resolved = resolveMountForPath(fullVirtualPath, true);
    if (!resolved) {
      return reply.status(404).send({ error: '原目录不可用' });
    }
    try {
      const listRes = await driverList(resolved.mount, resolved.cfg, resolved.subPath, {
        page: parsed.data.page,
        perPage: parsed.data.per_page,
        refresh: false,
      });
      return {
        subpath: normalizePosixPath(parsed.data.subpath || '/'),
        content: listRes.content || [],
        total: listRes.total || 0,
      };
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '读取分享目录失败') });
    }
  });

  // 公开：读取分享内的文本/代码文件内容供在线预览
  fastify.post('/api/openlist/share/:code/preview-text', { bodyLimit: 64 * 1024 }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = request.ip || 'unknown';
    if (!checkWindowRate(driveShareGetRateMap, ip, 90)) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' });
    }
    const code = String((request.params as any)?.code || '').trim();
    const parsed = driveSharePreviewTextSchema.safeParse(request.body || {});
    if (!parsed.success) return reply.status(400).send({ error: '参数错误' });
    const share = dbHelper.get('SELECT * FROM drive_shares WHERE code = ?', [code]) as DriveShareRow | undefined;
    if (!share) return reply.status(404).send({ error: '分享不存在或已取消' });
    if (isDriveShareExpired(share.expires_at)) return reply.status(410).send({ error: '分享已过期' });
    if (!isDriveShareUnlocked(request, share)) {
      return reply.status(401).send({ error: '请输入提取密码', need_password: true });
    }

    const fullVirtualPath = resolveShareSubpath(share, parsed.data.subpath);
    if (!fullVirtualPath) return reply.status(403).send({ error: '非法路径越权' });
    const resolved = resolveMountForPath(fullVirtualPath, true);
    if (!resolved || resolved.subPath === '/') return reply.status(404).send({ error: '目标文件不存在' });

    try {
      return await driverFetchSmallText(resolved.mount, resolved.cfg, resolved.subPath, MAX_TEXT_PREVIEW_BYTES);
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '读取文本失败') });
    }
  });

  // 公开：分享文件直链 / 文件夹内文件流式预览与下载（支持 Range、断连中断、防同源 XSS）
  fastify.get('/api/openlist/share/:code/raw', async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = request.ip || 'unknown';
    if (!checkWindowRate(driveShareGetRateMap, ip, 120)) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' });
    }
    const code = String((request.params as any)?.code || '').trim();
    const q = (request.query as Record<string, string | undefined>) || {};
    const share = dbHelper.get('SELECT * FROM drive_shares WHERE code = ?', [code]) as DriveShareRow | undefined;
    if (!share) return reply.status(404).send({ error: '分享不存在或已取消' });
    if (isDriveShareExpired(share.expires_at)) return reply.status(410).send({ error: '分享已过期' });
    if (!isDriveShareUnlocked(request, share)) {
      return reply.status(401).send({ error: '请输入提取密码', need_password: true });
    }

    const fullVirtualPath = resolveShareSubpath(share, q.subpath);
    if (!fullVirtualPath) return reply.status(403).send({ error: '非法路径越权' });
    const resolved = resolveMountForPath(fullVirtualPath, true);
    if (!resolved || resolved.subPath === '/') return reply.status(404).send({ error: '目标文件不存在' });

    const guard = attachStreamDisconnectGuard(request, reply);
    try {
      const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
      const ifNoneMatch = !share.password_hash && typeof request.headers['if-none-match'] === 'string'
        ? request.headers['if-none-match']
        : undefined;
      const res = await driverFetchStream(resolved.mount, resolved.cfg, resolved.subPath, rangeHeader, ifNoneMatch, guard.signal);

      reply.header('X-Robots-Tag', 'noindex, nofollow');
      if (share.password_hash) {
        reply.header('Cross-Origin-Resource-Policy', 'same-origin');
      }

      if (res.notModified) {
        guard.cleanup();
        if (res.etag) reply.header('ETag', res.etag);
        if (res.lastModified) reply.header('Last-Modified', res.lastModified);
        return reply.code(304).header('Cache-Control', 'public, max-age=300').send();
      }

      const ext = res.filename.includes('.') ? res.filename.split('.').pop()?.toLowerCase() || '' : '';
      const forceDownload = q.download === '1' || DANGEROUS_INLINE_EXTS.has(ext) || isDangerousInlineContentType(res.contentType);
      const safeName = res.filename.replace(/[\r\n"\\]/g, '_');

      reply
        .code(res.statusCode || 200)
        .header('Content-Type', forceDownload ? 'application/octet-stream' : res.contentType)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header(
          'Content-Disposition',
          `${forceDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(safeName)}`
        )
        .header('Cache-Control', share.password_hash ? 'private, no-store' : 'public, max-age=300');
      if (res.etag && !share.password_hash) reply.header('ETag', res.etag);
      if (res.lastModified && !share.password_hash) reply.header('Last-Modified', res.lastModified);
      if (res.acceptRanges) reply.header('Accept-Ranges', res.acceptRanges);
      if (res.contentRange) reply.header('Content-Range', res.contentRange);
      if (res.contentLength !== undefined) reply.header('Content-Length', String(res.contentLength));
      guard.bindStream(res.stream);
      return reply.send(res.stream);
    } catch (err: any) {
      guard.cleanup();
      if (guard.isDisconnected()) return;
      return reply.status(502).send({ error: sanitizeDriveError(err, '读取分享文件失败') });
    }
  });
}
