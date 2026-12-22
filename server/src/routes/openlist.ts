import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { promisify } from 'util';
import { posix } from 'path';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { bumpCacheVersion, buildWeakEtag, matchesIfNoneMatch } from '../utils/cache.js';
import { recordAuditLog } from '../services/audit-service.js';
import {
  DRIVE_DRIVER_LABELS,
  type DriveDriverType,
  type DriveMountRow,
  normalizePosixPath,
  normalizeMountPath,
  parseMountConfig,
  serializeMountConfigEncrypted,
  maskMountConfig,
  mergeMountConfigWithExisting,
  validateDriveMountConfig,
  clearDriveCaches,
  guessMimeType,
  driverList,
  driverGetFile,
  driverFetchStream,
  driverSearch,
  driverMkdir,
  driverRename,
  driverRemove,
  driverUpload,
  driverFetchSmallText,
  exchangeOAuthCodeForRefreshToken,
} from '../services/drive-drivers.js';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DANGEROUS_INLINE_EXTS = new Set([
  'html', 'htm', 'xhtml', 'shtml', 'phtml', 'mht', 'mhtml',
  'svg', 'svgz', 'xml', 'xsl', 'xslt',
  'js', 'mjs', 'cjs', 'swf',
]);

function isDangerousInlineContentType(contentType: string | undefined): boolean {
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
function sanitizeDriveError(err: any, fallback: string): string {
  const code = typeof err?.code === 'string' ? err.code : '';
  if (code === 'ENOENT') return '目标文件或目录不存在';
  if (code === 'EACCES' || code === 'EPERM') return '存储目录无访问权限';
  if (code === 'EISDIR') return '目标是目录而非文件';
  if (code === 'ENOTDIR') return '路径不是有效目录';
  if (code === 'EEXIST') return '目标名称已存在';
  if (code === 'ENOSPC') return '存储空间不足';

  const raw = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!raw) return fallback;
  // 若包含本地绝对路径或 Node 底层文件系统调用堆栈前缀，统一收敛为安全提示
  if (
    /^(?:ENOENT|EACCES|EPERM|EISDIR|ENOTDIR|EEXIST|EBUSY|EMFILE):/i.test(raw) ||
    /[a-zA-Z]:\\[^\s'"]+/.test(raw) ||
    /\/(?:app|home|root|tmp|var|etc|usr|Users|Volumes)\/[^\s'"]+/.test(raw)
  ) {
    return fallback;
  }
  return raw.slice(0, 240);
}

const DRIVER_ENUM = z.enum([
  'google_drive',
  'onedrive',
  'dropbox',
  'aliyundrive',
  'baidu_netdisk',
  'pan123',
  'quark',
  's3',
  'webdav',
  'local',
  'openlist',
]);

const driveSettingsSchema = z.object({
  public_enabled: z.boolean(),
});

const mountCreateSchema = z.object({
  mount_path: z.string().trim().min(1, '请输入挂载路径（如 /GoogleDrive）').max(64),
  name: z.string().trim().min(1, '请输入挂载显示名称').max(60),
  remark: z.string().trim().max(300).optional().default(''),
  driver: DRIVER_ENUM,
  enabled: z.boolean().optional().default(true),
  public_visible: z.boolean().optional().default(false),
  public_download: z.boolean().optional().default(true),
  public_upload: z.boolean().optional().default(false),
  sort_order: z.number().int().min(0).max(9999).optional().default(0),
  config: z.record(z.string(), z.any()).default({}),
});

const mountUpdateSchema = z.object({
  mount_path: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(60).optional(),
  remark: z.string().trim().max(300).optional(),
  driver: DRIVER_ENUM.optional(),
  enabled: z.boolean().optional(),
  public_visible: z.boolean().optional(),
  public_download: z.boolean().optional(),
  public_upload: z.boolean().optional(),
  sort_order: z.number().int().min(0).max(9999).optional(),
  config: z.record(z.string(), z.any()).optional(),
});

const webdavAccountCreateSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, '用户名至少 2 个字符')
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, '用户名仅支持字母、数字、点、下划线和短横线'),
  password: z.string().min(6, 'WebDAV 账号密码至少 6 位').max(128),
  remark: z.string().trim().max(200).optional().default(''),
  root_path: z.string().trim().max(300).optional().default('/'),
  allowed_mount_ids: z.array(z.string().regex(UUID_REGEX)).max(100).optional().default([]),
  can_read: z.boolean().optional().default(true),
  can_write: z.boolean().optional().default(false),
  can_delete: z.boolean().optional().default(false),
  enabled: z.boolean().optional().default(true),
});

const webdavAccountUpdateSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  password: z.string().min(6, 'WebDAV 账号密码至少 6 位').max(128).optional(),
  remark: z.string().trim().max(200).optional(),
  root_path: z.string().trim().max(300).optional(),
  allowed_mount_ids: z.array(z.string().regex(UUID_REGEX)).max(100).optional(),
  can_read: z.boolean().optional(),
  can_write: z.boolean().optional(),
  can_delete: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

const oauthExchangeSchema = z.object({
  provider: z.enum(['google_drive', 'onedrive', 'dropbox']),
  client_id: z.string().trim().min(1, '请填写 Client ID').max(300),
  client_secret: z.string().max(300).optional(),
  redirect_uri: z.string().trim().min(1, '请填写 Redirect URI').max(500),
  code: z.string().trim().min(1, '请粘贴授权回调 code').max(2000),
  tenant: z.string().trim().max(128).optional(),
  region: z.enum(['global', 'cn']).optional(),
});

const listSchema = z.object({
  path: z.string().max(1000).default('/'),
  password: z.string().max(200).optional().default(''),
  page: z.number().int().min(1).max(1000).optional().default(1),
  per_page: z.number().int().min(1).max(200).optional().default(60),
  refresh: z.boolean().optional().default(false),
});

const getFileSchema = z.object({
  path: z.string().min(1).max(1000),
  password: z.string().max(200).optional().default(''),
});

const searchSchema = z.object({
  parent: z.string().max(1000).optional().default('/'),
  keywords: z.string().trim().min(1, '请输入搜索关键词').max(200),
  scope: z.number().int().min(0).max(2).optional().default(0),
  page: z.number().int().min(1).max(1000).optional().default(1),
  per_page: z.number().int().min(1).max(100).optional().default(50),
  password: z.string().max(200).optional().default(''),
});

const mkdirSchema = z.object({
  path: z.string().trim().min(1, '请输入文件夹路径').max(1000),
});

const renameSchema = z.object({
  path: z.string().trim().min(1).max(1000),
  name: z
    .string()
    .trim()
    .min(1, '请输入新名称')
    .max(200)
    .refine((v) => !/[\\/\0]/.test(v) && v !== '.' && v !== '..', '新名称包含非法字符'),
});

const removeSchema = z.object({
  dir: z.string().max(1000).default('/'),
  names: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(255)
        .refine((v) => !/[\\/\0]/.test(v) && v !== '.' && v !== '..', '文件名包含非法字符')
    )
    .min(1)
    .max(100),
});

interface WebDavAccountRow {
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

interface DriveShareRow {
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

const guestRateMap = new Map<string, { count: number; resetAt: number }>();
const guestUploadRateMap = new Map<string, { count: number; resetAt: number }>();
const webdavFailRateMap = new Map<string, { count: number; resetAt: number }>();
const driveShareGetRateMap = new Map<string, { count: number; resetAt: number }>();
const driveShareVerifyFailMap = new Map<string, { count: number; resetAt: number }>();
const webdavAuthCache = new Map<string, number>();

const WEBDAV_AUTH_CACHE_TTL_MS = 60_000;
const WEBDAV_FAIL_LIMIT_PER_MIN = 30;

// 定期清理已过期的限流窗口与 WebDAV 鉴权缓存，防止长时运行内存堆积
const openlistCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const store of [guestRateMap, guestUploadRateMap, webdavFailRateMap, driveShareGetRateMap, driveShareVerifyFailMap]) {
    for (const [k, v] of store.entries()) {
      if (v.resetAt <= now) store.delete(k);
    }
  }
  for (const [k, exp] of webdavAuthCache.entries()) {
    if (exp <= now) webdavAuthCache.delete(k);
  }
}, 60_000);
openlistCleanupTimer.unref();

function isWindowRateExceeded(
  store: Map<string, { count: number; resetAt: number }>,
  key: string,
  limitPerMin: number
): boolean {
  const rec = store.get(key);
  if (!rec) return false;
  if (rec.resetAt <= Date.now()) {
    store.delete(key);
    return false;
  }
  return rec.count >= limitPerMin;
}

function checkWindowRate(
  store: Map<string, { count: number; resetAt: number }>,
  ip: string,
  limitPerMin: number
): boolean {
  const now = Date.now();
  if (store.size > 2000) {
    for (const [k, v] of store.entries()) {
      if (v.resetAt <= now) store.delete(k);
    }
    if (store.size > 2000) store.clear();
  }
  const rec = store.get(ip);
  if (!rec || rec.resetAt <= now) {
    store.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= limitPerMin) return false;
  rec.count++;
  return true;
}

const scryptAsync = promisify(crypto.scrypt);

async function hashWebDavPasswordAsync(plain: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(plain, salt, 32)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

function verifyWebDavPasswordAsync(plain: string, stored: string, accountId: string): Promise<boolean> {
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
          if (webdavAuthCache.size > 500) {
            for (const [k, exp] of webdavAuthCache.entries()) {
              if (exp <= now) webdavAuthCache.delete(k);
            }
            if (webdavAuthCache.size > 500) webdavAuthCache.clear();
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

function parseAllowedMountIds(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) return parsed.filter((id) => typeof id === 'string' && UUID_REGEX.test(id));
  } catch {}
  return [];
}

function serializeWebDavAccount(row: WebDavAccountRow) {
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

function getSettingValue(key: string): string {
  const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [key]) as { value?: string } | undefined;
  return typeof row?.value === 'string' ? row.value : '';
}

function isPublicDriveEnabled(): boolean {
  return getSettingValue('openlist_public_enabled') === 'true';
}

/**
 * 保留导出的路径沙箱拼接工具（保证任何 .. 无法越出根前缀）
 */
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

function listEnabledMounts(isAdmin: boolean): DriveMountRow[] {
  const sql = isAdmin
    ? 'SELECT * FROM drive_mounts WHERE enabled = 1 ORDER BY sort_order ASC, created_at ASC'
    : 'SELECT * FROM drive_mounts WHERE enabled = 1 AND public_visible = 1 ORDER BY sort_order ASC, created_at ASC';
  return dbHelper.all(sql) as DriveMountRow[];
}

function resolveMountForPath(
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

function serializeMountForAdmin(row: DriveMountRow) {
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

function serializeMountSummary(row: DriveMountRow) {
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

function checkReadAccess(request: FastifyRequest, reply: FastifyReply): boolean {
  const isAdmin = Boolean(request.user);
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

export default async function openlistRoutes(fastify: FastifyInstance) {
  // ==================== 1. 网盘全局设置、挂载点 CRUD 与独立 WebDAV 账号 CRUD（管理员会话专属） ====================

  fastify.get('/api/openlist/settings', { preHandler: requireAuth }, async () => {
    const mounts = dbHelper.all('SELECT * FROM drive_mounts ORDER BY sort_order ASC, created_at ASC') as DriveMountRow[];
    return {
      configured: mounts.some((m) => m.enabled === 1),
      public_enabled: isPublicDriveEnabled(),
      mount_count: mounts.length,
      enabled_mount_count: mounts.filter((m) => m.enabled === 1).length,
    };
  });

  fastify.post('/api/openlist/settings', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    const body = driveSettingsSchema.parse(request.body || {});
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'openlist_public_enabled',
      body.public_enabled ? 'true' : 'false',
    ]);
    bumpCacheVersion('settings');
    saveDatabase();
    return { success: true, public_enabled: body.public_enabled };
  });

  fastify.get('/api/openlist/mounts', { preHandler: requireAuth }, async () => {
    const rows = dbHelper.all('SELECT * FROM drive_mounts ORDER BY sort_order ASC, created_at ASC') as DriveMountRow[];
    return {
      mounts: rows.map(serializeMountForAdmin),
      public_enabled: isPublicDriveEnabled(),
    };
  });

  fastify.post('/api/openlist/mounts', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = mountCreateSchema.parse(request.body || {});
    const mountPath = normalizeMountPath(body.mount_path);
    if (!mountPath) {
      return reply.status(400).send({ error: '挂载路径必须为单级目录名（例如 /GoogleDrive 或 /OneDrive）' });
    }
    const dup = dbHelper.get('SELECT id FROM drive_mounts WHERE mount_path = ?', [mountPath]);
    if (dup) {
      return reply.status(409).send({ error: `挂载路径 ${mountPath} 已存在，请更换其他名称` });
    }

    const err = validateDriveMountConfig(body.driver, body.config || {});
    if (err) return reply.status(400).send({ error: err });

    const id = crypto.randomUUID();
    const encCfg = serializeMountConfigEncrypted(body.config || {});
    dbHelper.run(
      `INSERT INTO drive_mounts (id, mount_path, name, remark, driver, enabled, sort_order, public_visible, public_download, public_upload, config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        mountPath,
        body.name,
        body.remark || '',
        body.driver,
        body.enabled ? 1 : 0,
        body.sort_order ?? 0,
        body.public_visible ? 1 : 0,
        body.public_download !== false ? 1 : 0,
        body.public_upload ? 1 : 0,
        encCfg,
      ]
    );
    bumpCacheVersion('settings');
    saveDatabase();
    recordAuditLog({
      action: 'drive_mount_create',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip,
      detail: `挂载 ${mountPath} (${body.driver})`,
    });

    const row = dbHelper.get('SELECT * FROM drive_mounts WHERE id = ?', [id]) as DriveMountRow;
    return reply.status(201).send({ mount: serializeMountForAdmin(row) });
  });

  fastify.put('/api/openlist/mounts/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的挂载 ID' });

    const existing = dbHelper.get('SELECT * FROM drive_mounts WHERE id = ?', [id]) as DriveMountRow | undefined;
    if (!existing) return reply.status(404).send({ error: '挂载点不存在' });

    const body = mountUpdateSchema.parse(request.body || {});
    const nextDriver: DriveDriverType = body.driver || existing.driver;
    const nextMountPath = body.mount_path !== undefined ? normalizeMountPath(body.mount_path) : existing.mount_path;
    if (!nextMountPath) {
      return reply.status(400).send({ error: '挂载路径必须为单级目录名（例如 /GoogleDrive）' });
    }
    const dup = dbHelper.get('SELECT id FROM drive_mounts WHERE mount_path = ? AND id != ?', [nextMountPath, id]);
    if (dup) {
      return reply.status(409).send({ error: `挂载路径 ${nextMountPath} 已被其他存储占用` });
    }

    const existingCfg = parseMountConfig(existing.config);
    const mergedCfg = body.config ? mergeMountConfigWithExisting(body.config, existingCfg) : existingCfg;
    const err = validateDriveMountConfig(nextDriver, mergedCfg);
    if (err) return reply.status(400).send({ error: err });

    dbHelper.run(
      `UPDATE drive_mounts
          SET mount_path = ?, name = ?, remark = ?, driver = ?, enabled = ?, sort_order = ?, public_visible = ?, public_download = ?, public_upload = ?, config = ?, updated_at = datetime('now')
        WHERE id = ?`,
      [
        nextMountPath,
        body.name ?? existing.name,
        body.remark !== undefined ? body.remark : existing.remark || '',
        nextDriver,
        body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled,
        body.sort_order !== undefined ? body.sort_order : existing.sort_order,
        body.public_visible !== undefined ? (body.public_visible ? 1 : 0) : existing.public_visible,
        body.public_download !== undefined ? (body.public_download ? 1 : 0) : existing.public_download !== 0 ? 1 : 0,
        body.public_upload !== undefined ? (body.public_upload ? 1 : 0) : existing.public_upload === 1 ? 1 : 0,
        serializeMountConfigEncrypted(mergedCfg),
        id,
      ]
    );
    clearDriveCaches(id);
    bumpCacheVersion('settings');
    saveDatabase();

    const updated = dbHelper.get('SELECT * FROM drive_mounts WHERE id = ?', [id]) as DriveMountRow;
    return { mount: serializeMountForAdmin(updated) };
  });

  fastify.delete('/api/openlist/mounts/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的挂载 ID' });
    const res = dbHelper.run('DELETE FROM drive_mounts WHERE id = ?', [id]);
    if (res.changes === 0) return reply.status(404).send({ error: '挂载点不存在' });
    clearDriveCaches(id);
    bumpCacheVersion('settings');
    saveDatabase();
    recordAuditLog({
      action: 'drive_mount_delete',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip,
      detail: `删除挂载点 ${id}`,
    });
    return { success: true };
  });

  fastify.post('/api/openlist/mounts/:id/test', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的挂载 ID' });
    const row = dbHelper.get('SELECT * FROM drive_mounts WHERE id = ?', [id]) as DriveMountRow | undefined;
    if (!row) return reply.status(404).send({ error: '挂载点不存在' });
    try {
      const cfg = parseMountConfig(row.config);
      const res = await driverList(row, cfg, '/', { page: 1, perPage: 5 });
      return { ok: true, total: res.total, provider: res.provider, message: '连接成功' };
    } catch (err: any) {
      return reply.status(400).send({ ok: false, error: sanitizeDriveError(err, '连接测试失败') });
    }
  });

  // OAuth2 授权码一键换取 Refresh Token（Google Drive / OneDrive / Dropbox）
  fastify.post('/api/openlist/oauth/exchange', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = oauthExchangeSchema.parse(request.body || {});
    try {
      const result = await exchangeOAuthCodeForRefreshToken(body);
      return { ok: true, refresh_token: result.refresh_token };
    } catch (err: any) {
      return reply.status(400).send({ ok: false, error: sanitizeDriveError(err, '换取 Refresh Token 失败') });
    }
  });

  // ==================== 1.5 独立 WebDAV 服务端多账号管理（管理员会话专属） ====================

  fastify.get('/api/openlist/webdav-accounts', { preHandler: requireAuth }, async () => {
    const rows = dbHelper.all('SELECT * FROM drive_webdav_accounts ORDER BY created_at DESC') as WebDavAccountRow[];
    return {
      accounts: rows.map(serializeWebDavAccount),
      davPath: '/dav/',
    };
  });

  fastify.post('/api/openlist/webdav-accounts', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = webdavAccountCreateSchema.parse(request.body || {});
    const dup = dbHelper.get('SELECT id FROM drive_webdav_accounts WHERE LOWER(username) = LOWER(?)', [body.username]);
    if (dup) {
      return reply.status(409).send({ error: `WebDAV 用户名「${body.username}」已存在` });
    }
    const id = crypto.randomUUID();
    const rootPath = normalizePosixPath(body.root_path || '/');
    const pwHash = await hashWebDavPasswordAsync(body.password);
    dbHelper.run(
      `INSERT INTO drive_webdav_accounts (id, username, password_hash, remark, root_path, allowed_mount_ids, can_read, can_write, can_delete, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        body.username,
        pwHash,
        body.remark || '',
        rootPath,
        JSON.stringify(body.allowed_mount_ids || []),
        body.can_read ? 1 : 0,
        body.can_write ? 1 : 0,
        body.can_delete ? 1 : 0,
        body.enabled ? 1 : 0,
      ]
    );
    saveDatabase();
    const row = dbHelper.get('SELECT * FROM drive_webdav_accounts WHERE id = ?', [id]) as WebDavAccountRow;
    return reply.status(201).send({ account: serializeWebDavAccount(row) });
  });

  fastify.put('/api/openlist/webdav-accounts/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的账号 ID' });
    const existing = dbHelper.get('SELECT * FROM drive_webdav_accounts WHERE id = ?', [id]) as WebDavAccountRow | undefined;
    if (!existing) return reply.status(404).send({ error: 'WebDAV 账号不存在' });

    const body = webdavAccountUpdateSchema.parse(request.body || {});
    const nextUsername = body.username ?? existing.username;
    if (body.username && body.username.toLowerCase() !== existing.username.toLowerCase()) {
      const dup = dbHelper.get('SELECT id FROM drive_webdav_accounts WHERE LOWER(username) = LOWER(?) AND id != ?', [
        body.username,
        id,
      ]);
      if (dup) return reply.status(409).send({ error: `WebDAV 用户名「${body.username}」已存在` });
    }
    const nextHash = body.password ? await hashWebDavPasswordAsync(body.password) : existing.password_hash;
    const nextRoot = body.root_path !== undefined ? normalizePosixPath(body.root_path || '/') : existing.root_path;
    const nextMounts =
      body.allowed_mount_ids !== undefined ? JSON.stringify(body.allowed_mount_ids) : existing.allowed_mount_ids;

    dbHelper.run(
      `UPDATE drive_webdav_accounts
          SET username = ?, password_hash = ?, remark = ?, root_path = ?, allowed_mount_ids = ?, can_read = ?, can_write = ?, can_delete = ?, enabled = ?, updated_at = datetime('now')
        WHERE id = ?`,
      [
        nextUsername,
        nextHash,
        body.remark !== undefined ? body.remark : existing.remark || '',
        nextRoot,
        nextMounts,
        body.can_read !== undefined ? (body.can_read ? 1 : 0) : existing.can_read,
        body.can_write !== undefined ? (body.can_write ? 1 : 0) : existing.can_write,
        body.can_delete !== undefined ? (body.can_delete ? 1 : 0) : existing.can_delete,
        body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled,
        id,
      ]
    );
    webdavAuthCache.clear();
    saveDatabase();
    const updated = dbHelper.get('SELECT * FROM drive_webdav_accounts WHERE id = ?', [id]) as WebDavAccountRow;
    return { account: serializeWebDavAccount(updated) };
  });

  fastify.delete('/api/openlist/webdav-accounts/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的账号 ID' });
    const res = dbHelper.run('DELETE FROM drive_webdav_accounts WHERE id = ?', [id]);
    if (res.changes === 0) return reply.status(404).send({ error: 'WebDAV 账号不存在' });
    webdavAuthCache.clear();
    saveDatabase();
    return { success: true };
  });

  // ==================== 2. 统一虚拟网盘列表 / 浏览 / 预览 / 下载流接口 ====================

  // 供网盘侧边栏直接渲染可见网盘列表（不含任何密钥，支持版本化 ETag 304）
  fastify.get('/api/openlist/drives', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkReadAccess(request, reply)) return;
    const isAdmin = Boolean(request.user);
    const etag = buildWeakEtag('settings', `openlist-drives:${isAdmin ? 'admin' : 'public'}`);
    reply
      .header('ETag', etag)
      .header('Vary', 'Cookie, Authorization')
      .header('Cache-Control', isAdmin ? 'private, no-cache' : 'public, max-age=60, must-revalidate');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const mounts = listEnabledMounts(isAdmin);
    return {
      configured: mounts.length > 0,
      is_admin: isAdmin,
      public_enabled: isPublicDriveEnabled(),
      drives: mounts.map(serializeMountSummary),
    };
  });

  fastify.post('/api/openlist/list', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkReadAccess(request, reply)) return;
    const isAdmin = Boolean(request.user);
    const body = listSchema.parse(request.body || {});
    const normPath = normalizePosixPath(body.path);

    const enabledMounts = listEnabledMounts(isAdmin);
    const drivesSummary = enabledMounts.map(serializeMountSummary);
    if (enabledMounts.length === 0) {
      return {
        configured: false,
        path: '/',
        content: [],
        total: 0,
        readme: '',
        write: false,
        can_upload: false,
        can_download: false,
        provider: '',
        remark: '',
        is_admin: isAdmin,
        drives: [],
      };
    }

    // 虚拟根目录 `/`：展示所有已挂载的云盘/存储入口
    if (normPath === '/') {
      const content = enabledMounts.map((m) => ({
        name: m.mount_path.replace(/^\/+/, ''),
        display_name: m.name,
        remark: m.remark || '',
        size: 0,
        is_dir: true,
        modified: m.updated_at || m.created_at || '',
        type: 1,
        driver: DRIVE_DRIVER_LABELS[m.driver] || m.driver,
      }));
      return {
        configured: true,
        path: '/',
        content,
        total: content.length,
        readme: '',
        write: false,
        can_upload: false,
        can_download: false,
        provider: `已挂载 ${enabledMounts.length} 个网盘`,
        remark: '',
        is_admin: isAdmin,
        drives: drivesSummary,
      };
    }

    const resolved = resolveMountForPath(normPath, isAdmin);
    if (!resolved) {
      return reply.status(404).send({ error: '挂载点不存在或无访问权限' });
    }

    const canDownload = isAdmin || resolved.mount.public_download !== 0;
    const canUpload = isAdmin || (resolved.mount.public_visible === 1 && resolved.mount.public_upload === 1);

    try {
      const res = await driverList(resolved.mount, resolved.cfg, resolved.subPath, {
        page: body.page,
        perPage: body.per_page,
        password: body.password,
        refresh: Boolean(body.refresh && isAdmin),
      });
      return {
        configured: true,
        path: resolved.normalizedPath,
        content: res.content,
        total: res.total,
        readme: res.readme,
        write: Boolean(res.write && isAdmin),
        can_upload: Boolean(res.write && canUpload),
        can_download: canDownload,
        provider: `${resolved.mount.name} (${res.provider})`,
        remark: resolved.mount.remark || '',
        is_admin: isAdmin,
        drives: drivesSummary,
      };
    } catch (err: any) {
      const msg = sanitizeDriveError(err, '读取网盘目录失败');
      if (err?.statusCode === 403 && /password|密码/i.test(msg)) {
        return reply.status(403).send({ error: '该目录受访问密码保护', need_password: true });
      }
      return reply.status(502).send({ error: msg });
    }
  });

  fastify.post('/api/openlist/get', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkReadAccess(request, reply)) return;
    const isAdmin = Boolean(request.user);
    const body = getFileSchema.parse(request.body || {});
    const resolved = resolveMountForPath(body.path, isAdmin);
    if (!resolved || resolved.subPath === '/') {
      return reply.status(404).send({ error: '文件不存在或无访问权限' });
    }
    if (!isAdmin && resolved.mount.public_download === 0) {
      return reply.status(403).send({ error: '该网盘仅开放目录浏览，未开放访客下载与预览权限' });
    }
    try {
      const file = await driverGetFile(
        resolved.mount,
        resolved.cfg,
        resolved.subPath,
        resolved.normalizedPath,
        body.password
      );
      return { file, can_download: true };
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '获取文件详情失败') });
    }
  });

  fastify.post('/api/openlist/search', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkReadAccess(request, reply)) return;
    const isAdmin = Boolean(request.user);
    const body = searchSchema.parse(request.body || {});
    const normParent = normalizePosixPath(body.parent);

    if (normParent === '/') {
      const mounts = listEnabledMounts(isAdmin);
      const settled = await Promise.allSettled(
        mounts.map((m) => driverSearch(m, parseMountConfig(m.config), '/', body.keywords))
      );
      const hits = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
      return { content: hits.slice(0, body.per_page), total: hits.length };
    }

    const resolved = resolveMountForPath(normParent, isAdmin);
    if (!resolved) return reply.status(404).send({ error: '目标挂载点不存在' });
    try {
      const hits = await driverSearch(resolved.mount, resolved.cfg, resolved.subPath, body.keywords);
      return { content: hits.slice(0, body.per_page), total: hits.length };
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '搜索失败') });
    }
  });

  fastify.post('/api/openlist/preview-text', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkReadAccess(request, reply)) return;
    const isAdmin = Boolean(request.user);
    const body = getFileSchema.parse(request.body || {});
    const resolved = resolveMountForPath(body.path, isAdmin);
    if (!resolved || resolved.subPath === '/') {
      return reply.status(404).send({ error: '文件不存在' });
    }
    if (!isAdmin && resolved.mount.public_download === 0) {
      return reply.status(403).send({ error: '该网盘未开放访客下载与预览权限' });
    }
    try {
      return await driverFetchSmallText(resolved.mount, resolved.cfg, resolved.subPath, MAX_TEXT_PREVIEW_BYTES);
    } catch (err: any) {
      return reply.status(400).send({ error: sanitizeDriveError(err, '文本预览加载失败') });
    }
  });

  // 安全文件流代理（支持图片、音乐、视频 Range 拖拽与安全下载）
  fastify.get('/api/openlist/stream', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkReadAccess(request, reply)) return;
    const isAdmin = Boolean(request.user);
    const query = (request.query || {}) as { path?: string; dl?: string };
    const reqPath = String(query.path || '').trim();
    if (!reqPath) return reply.status(400).send({ error: '缺少文件路径参数' });

    const resolved = resolveMountForPath(reqPath, isAdmin);
    if (!resolved || resolved.subPath === '/') {
      return reply.status(404).send({ error: '文件不存在或无访问权限' });
    }
    if (!isAdmin && resolved.mount.public_download === 0) {
      return reply.status(403).send({ error: '该网盘未开放访客下载与预览权限' });
    }

    try {
      const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
      const ifNoneMatch = typeof request.headers['if-none-match'] === 'string' ? request.headers['if-none-match'] : undefined;
      const res = await driverFetchStream(resolved.mount, resolved.cfg, resolved.subPath, rangeHeader, ifNoneMatch);

      if (res.notModified) {
        if (res.etag) reply.header('ETag', res.etag);
        if (res.lastModified) reply.header('Last-Modified', res.lastModified);
        return reply
          .code(304)
          .header('Cache-Control', isAdmin ? 'private, max-age=300' : 'public, max-age=60')
          .send();
      }

      const ext = res.filename.includes('.') ? res.filename.split('.').pop()?.toLowerCase() || '' : '';
      const forceDownload = query.dl === '1' || DANGEROUS_INLINE_EXTS.has(ext) || isDangerousInlineContentType(res.contentType);
      const safeName = res.filename.replace(/[\r\n"\\]/g, '_');

      reply
        .code(res.statusCode || 200)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cache-Control', isAdmin ? 'private, max-age=300' : 'public, max-age=60')
        .header('Content-Type', forceDownload ? 'application/octet-stream' : res.contentType);

      if (res.etag) reply.header('ETag', res.etag);
      if (res.lastModified) reply.header('Last-Modified', res.lastModified);
      if (res.acceptRanges) reply.header('Accept-Ranges', res.acceptRanges);
      if (res.contentRange) reply.header('Content-Range', res.contentRange);
      if (res.contentLength !== undefined) reply.header('Content-Length', String(res.contentLength));
      if (forceDownload) {
        reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`);
      }
      return reply.send(res.stream);
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '读取文件流失败') });
    }
  });

  // ==================== 3. 文件写入操作（管理员全权，上传额外支持按挂载点开放访客上传） ====================

  fastify.post('/api/openlist/mkdir', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = mkdirSchema.parse(request.body || {});
    const resolved = resolveMountForPath(body.path, true);
    if (!resolved || resolved.subPath === '/') {
      return reply.status(400).send({ error: '请先进入具体网盘挂载目录后再新建文件夹' });
    }
    try {
      await driverMkdir(resolved.mount, resolved.cfg, resolved.subPath);
      return { success: true };
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '新建文件夹失败') });
    }
  });

  fastify.post('/api/openlist/rename', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = renameSchema.parse(request.body || {});
    const resolved = resolveMountForPath(body.path, true);
    if (!resolved || resolved.subPath === '/') {
      return reply.status(400).send({ error: '根挂载点请在「系统设置 → 网盘挂载管理」中修改' });
    }
    try {
      await driverRename(resolved.mount, resolved.cfg, resolved.subPath, body.name);
      return { success: true };
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '重命名失败') });
    }
  });

  fastify.post('/api/openlist/remove', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = removeSchema.parse(request.body || {});
    const resolved = resolveMountForPath(body.dir, true);
    if (!resolved) {
      return reply.status(400).send({ error: '请进入具体网盘挂载目录后再删除文件' });
    }
    try {
      await driverRemove(resolved.mount, resolved.cfg, resolved.subPath, body.names);
      return { success: true };
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '删除失败') });
    }
  });

  fastify.post('/api/openlist/upload', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const isAdmin = Boolean(request.user);
    if (!isAdmin) {
      if (!isPublicDriveEnabled()) {
        return reply.status(401).send({ error: '请登录后上传文件' });
      }
      if (!checkWindowRate(guestUploadRateMap, request.ip || 'unknown', 20)) {
        return reply.status(429).send({ error: '上传请求过于频繁，请稍后再试' });
      }
    }

    let dir = '/';
    let fileBuffer: Buffer | null = null;
    let filename = '';

    try {
      const parts = request.parts({ limits: { files: 1, fileSize: MAX_UPLOAD_BYTES } });
      for await (const part of parts) {
        if (part.type === 'file') {
          if (!fileBuffer) {
            filename = String(part.filename || 'upload.bin').replace(/[\\/\0]/g, '_').trim() || 'upload.bin';
            fileBuffer = await part.toBuffer();
          } else {
            part.file.resume();
          }
        } else if (part.fieldname === 'dir' && typeof part.value === 'string') {
          dir = part.value;
        }
      }
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || '解析上传文件失败' });
    }

    if (!fileBuffer || fileBuffer.length === 0) {
      return reply.status(400).send({ error: '请选择要上传的文件' });
    }
    if (fileBuffer.length > MAX_UPLOAD_BYTES) {
      return reply.status(400).send({ error: '单个文件最大支持 50MB' });
    }

    const resolved = resolveMountForPath(dir, isAdmin);
    if (!resolved) {
      return reply.status(isAdmin ? 400 : 403).send({ error: '目标网盘不存在或无上传权限' });
    }
    if (!isAdmin && (resolved.mount.public_visible !== 1 || resolved.mount.public_upload !== 1)) {
      return reply.status(403).send({ error: '该网盘未开放访客上传权限' });
    }

    try {
      await driverUpload(resolved.mount, resolved.cfg, resolved.subPath, filename, fileBuffer);
      const virtualPath = `${resolved.normalizedPath.replace(/\/+$/, '')}/${filename}`;
      return { success: true, path: virtualPath };
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '上传失败') });
    }
  });

  // ==================== 4. 独立多账号 WebDAV 服务端协议 (/dav & /dav/*) ====================
  // 类似 OpenList：每个 WebDAV 账号可独立绑定根路径、允许挂载的网盘白名单与 读/写/删 权限

  await fastify.register(async function webdavServerScope(davApp) {
    // Fastify v5 官方注册 WebDAV 扩展 HTTP 方法（作用域隔离在 /dav 插件内）
    (davApp as any).addHttpMethod('PROPFIND', { hasBody: true, overrideExisting: true });
    (davApp as any).addHttpMethod('MKCOL', { hasBody: false, overrideExisting: true });
    (davApp as any).addHttpMethod('MOVE', { hasBody: false, overrideExisting: true });

    davApp.removeAllContentTypeParsers();
    davApp.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES }, (_req, body, done) => {
      done(null, body);
    });

    async function authenticateWebDav(request: FastifyRequest, reply: FastifyReply): Promise<WebDavAccountRow | null> {
      const ip = request.ip || 'unknown';
      // 鉴权与 scrypt 之前先检查失败频控，彻底阻断暴力破解与事件循环 CPU 耗尽 DoS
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

      // 1. PROPFIND (目录与文件属性列举)
      if (method === 'PROPFIND') {
        if (acc.can_read !== 1) return reply.status(403).send('Forbidden');
        const depthHeader = String(request.headers.depth ?? '1').trim().toLowerCase();
        const depth = depthHeader === '0' ? 0 : 1;
        const responses: string[] = [];

        // 虚拟根目录 `/`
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

        // 具体网盘内的目录或单文件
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
          // 目标可能是单个文件而非目录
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

      // 2. GET / HEAD (下载与流式 Range 播放)
      if (method === 'GET' || method === 'HEAD') {
        if (acc.can_read !== 1) return reply.status(403).send('Forbidden');
        if (!resolved.mount || resolved.subPath === '/') {
          return reply.status(405).send('Method Not Allowed on Collection');
        }
        try {
          if (method === 'HEAD') {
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
          const res = await driverFetchStream(resolved.mount, resolved.cfg!, resolved.subPath, rangeHeader);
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
          return reply.send(res.stream);
        } catch (err: any) {
          return reply.status(404).send(sanitizeDriveError(err, 'Not Found'));
        }
      }

      // 3. PUT (上传文件)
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

      // 4. MKCOL (新建目录)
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

      // 5. MOVE (同目录重命名)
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

      // 6. DELETE (删除文件或目录)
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

  // =========================================================================
  // 网盘文件 / 文件夹分享（支持密码保护、有效期与无密码直链）
  // =========================================================================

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

  // 管理：列出全部分享（仅在清理了过期分享时落盘，避免每次只读触发写盘）
  fastify.get('/api/openlist/shares', { preHandler: requireAuth }, async () => {
    const rows = dbHelper.all('SELECT * FROM drive_shares ORDER BY created_at DESC') as DriveShareRow[];
    const active: ReturnType<typeof serializeDriveShare>[] = [];
    let purged = 0;
    for (const r of rows) {
      if (isDriveShareExpired(r.expires_at)) {
        dbHelper.run('DELETE FROM drive_shares WHERE id = ?', [r.id]);
        purged++;
      } else {
        active.push(serializeDriveShare(r));
      }
    }
    if (purged > 0) saveDatabase();
    return { shares: active };
  });

  // 管理：创建文件或文件夹分享
  fastify.post('/api/openlist/shares', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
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
  fastify.delete('/api/openlist/shares/:id', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  // 公开：获取分享元信息（未解锁加密分享不泄露文件详情，禁止缓存与搜索引擎抓取）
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

  // 公开：校验加密分享密码并下发绑定密码哈希的 HttpOnly Cookie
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

  // 公开：列出文件夹分享内部目录（严格限定在 share.target_path 沙箱内）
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

  // 公开：分享文件直链 / 文件夹内文件流式预览与下载（支持 Range、防同源 XSS）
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

    try {
      const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
      const ifNoneMatch = !share.password_hash && typeof request.headers['if-none-match'] === 'string'
        ? request.headers['if-none-match']
        : undefined;
      const res = await driverFetchStream(resolved.mount, resolved.cfg, resolved.subPath, rangeHeader, ifNoneMatch);

      reply.header('X-Robots-Tag', 'noindex, nofollow');
      if (share.password_hash) {
        reply.header('Cross-Origin-Resource-Policy', 'same-origin');
      }

      if (res.notModified) {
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
      return reply.send(res.stream);
    } catch (err: any) {
      return reply.status(502).send({ error: sanitizeDriveError(err, '读取分享文件失败') });
    }
  });
}
