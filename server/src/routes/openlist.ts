import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAdmin, optionalAuth, isAdminUser } from '../middleware/auth.js';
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
  mergeMountConfigWithExisting,
  validateDriveMountConfig,
  clearDriveCaches,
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
import {
  MAX_UPLOAD_BYTES,
  MAX_TEXT_PREVIEW_BYTES,
  UUID_REGEX,
  DANGEROUS_INLINE_EXTS,
  isDangerousInlineContentType,
  sanitizeDriveError,
  type WebDavAccountRow,
  guestUploadRateMap,
  webdavAuthCache,
  checkWindowRate,
  hashWebDavPasswordAsync,
  serializeWebDavAccount,
  isPublicDriveEnabled,
  resolveScopedOpenListPath,
  listEnabledMounts,
  resolveMountForPath,
  serializeMountForAdmin,
  serializeMountSummary,
  checkReadAccess,
  attachStreamDisconnectGuard,
  registerWebDavRoutes,
  registerDriveShareRoutes,
} from '../services/openlist-extras.js';

export { resolveScopedOpenListPath };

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

export default async function openlistRoutes(fastify: FastifyInstance) {
  // ==================== 1. 网盘全局设置、挂载点 CRUD 与独立 WebDAV 账号 CRUD（管理员会话专属） ====================

  fastify.get('/api/openlist/settings', { preHandler: requireAdmin }, async () => {
    const mounts = dbHelper.all('SELECT enabled FROM drive_mounts ORDER BY sort_order ASC, created_at ASC') as Array<{ enabled: number }>;
    return {
      configured: mounts.some((m) => m.enabled === 1),
      public_enabled: isPublicDriveEnabled(),
      mount_count: mounts.length,
      enabled_mount_count: mounts.filter((m) => m.enabled === 1).length,
    };
  });

  fastify.post('/api/openlist/settings', { preHandler: requireAdmin }, async (request: FastifyRequest) => {
    const body = driveSettingsSchema.parse(request.body || {});
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'openlist_public_enabled',
      body.public_enabled ? 'true' : 'false',
    ]);
    bumpCacheVersion('settings');
    saveDatabase();
    return { success: true, public_enabled: body.public_enabled };
  });

  fastify.get('/api/openlist/mounts', { preHandler: requireAdmin }, async () => {
    const rows = dbHelper.all('SELECT * FROM drive_mounts ORDER BY sort_order ASC, created_at ASC') as DriveMountRow[];
    return {
      mounts: rows.map(serializeMountForAdmin),
      public_enabled: isPublicDriveEnabled(),
    };
  });

  fastify.post('/api/openlist/mounts', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.put('/api/openlist/mounts/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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
        body.public_download !== undefined ? (body.public_download ? 1 : 0) : existing.public_download,
        body.public_upload !== undefined ? (body.public_upload ? 1 : 0) : existing.public_upload,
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

  fastify.delete('/api/openlist/mounts/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/openlist/mounts/:id/test', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/openlist/oauth/exchange', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = oauthExchangeSchema.parse(request.body || {});
    try {
      const result = await exchangeOAuthCodeForRefreshToken(body);
      return { ok: true, refresh_token: result.refresh_token };
    } catch (err: any) {
      return reply.status(400).send({ ok: false, error: sanitizeDriveError(err, '换取 Refresh Token 失败') });
    }
  });

  // ==================== 1.5 独立 WebDAV 服务端多账号管理（管理员会话专属） ====================

  fastify.get('/api/openlist/webdav-accounts', { preHandler: requireAdmin }, async () => {
    const rows = dbHelper.all('SELECT * FROM drive_webdav_accounts ORDER BY created_at DESC LIMIT 500') as WebDavAccountRow[];
    return {
      accounts: rows.map(serializeWebDavAccount),
      davPath: '/dav/',
    };
  });

  fastify.post('/api/openlist/webdav-accounts', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.put('/api/openlist/webdav-accounts/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.delete('/api/openlist/webdav-accounts/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的账号 ID' });
    const res = dbHelper.run('DELETE FROM drive_webdav_accounts WHERE id = ?', [id]);
    if (res.changes === 0) return reply.status(404).send({ error: 'WebDAV 账号不存在' });
    webdavAuthCache.clear();
    saveDatabase();
    return { success: true };
  });

  // ==================== 2. 统一虚拟网盘列表 / 浏览 / 预览 / 下载流接口 ====================

  fastify.get('/api/openlist/drives', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkReadAccess(request, reply)) return;
    const isAdmin = isAdminUser(request.user);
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
    const isAdmin = isAdminUser(request.user);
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
    const isAdmin = isAdminUser(request.user);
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
    const isAdmin = isAdminUser(request.user);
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
    const isAdmin = isAdminUser(request.user);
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

  // 安全文件流代理（支持图片、音乐、视频 Range 拖拽、客户端断连自动中止上游流与安全下载）
  fastify.get('/api/openlist/stream', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkReadAccess(request, reply)) return;
    const isAdmin = isAdminUser(request.user);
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

    const guard = attachStreamDisconnectGuard(request, reply);
    try {
      const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
      const ifNoneMatch = typeof request.headers['if-none-match'] === 'string' ? request.headers['if-none-match'] : undefined;
      const res = await driverFetchStream(resolved.mount, resolved.cfg, resolved.subPath, rangeHeader, ifNoneMatch, guard.signal);

      if (res.notModified) {
        guard.cleanup();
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
      guard.bindStream(res.stream);
      return reply.send(res.stream);
    } catch (err: any) {
      guard.cleanup();
      if (guard.isDisconnected()) return;
      return reply.status(502).send({ error: sanitizeDriveError(err, '读取文件流失败') });
    }
  });

  // ==================== 3. 文件写入操作（管理员全权，上传额外支持按挂载点开放访客上传） ====================

  fastify.post('/api/openlist/mkdir', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/openlist/rename', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/openlist/remove', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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
    const isAdmin = isAdminUser(request.user);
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
      return reply.status(400).send({ error: sanitizeDriveError(err, '解析上传文件失败') });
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

  // ==================== 4. 独立多账号 WebDAV 服务端协议与网盘分享路由 ====================
  await registerWebDavRoutes(fastify);
  registerDriveShareRoutes(fastify);
}
