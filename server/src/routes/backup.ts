import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { createReadStream, promises as fsPromises } from 'fs';
import { resolve, sep } from 'path';
import dbHelper, { saveDatabase, getDatabaseTableStats } from '../db/index.js';
import {
  scanStorageUsage,
  executeStorageCleanup,
  runScheduledStorageCleanup,
  startStorageCleanupScheduler,
  stopStorageCleanupScheduler,
} from '../services/storage-maintenance.js';
import { requireAdmin } from '../middleware/auth.js';
import { bumpCacheVersion } from '../utils/cache.js';
import { isSafeUrl, safeFetch, getBoundedResponseText } from '../services/meta-scraper.js';
import { validateR2Settings } from '../utils/s3.js';
import { recordAuditLog } from '../services/audit-service.js';
import { recordSystemLog } from '../services/system-log-service.js';
import {
  encryptAtRest,
  decryptAtRest,
  encryptBackupPayload,
  decryptBackupPayload,
  type EncryptedBackupEnvelope,
} from '../utils/crypto-at-rest.js';
export {
  executeStorageCleanup,
  runScheduledStorageCleanup,
  startStorageCleanupScheduler,
  stopStorageCleanupScheduler,
};
export {
  getAutoBackupSettings,
  executeAutoBackup,
  startAutoBackupScheduler,
  stopAutoBackupScheduler,
} from '../services/backup-service.js';
import {
  UPLOADS_DIR,
  IMGBED_DIR,
  CLIPBOARD_DIR,
  BACKUPS_DIR,
  AUTO_SNAPSHOT_FILENAME_RE,
  ALLOWED_SYSTEM_KEYS,
  ALLOWED_STORAGE_KEYS,
  ALLOWED_AI_KEYS,
  ALLOWED_NOTIFY_KEYS,
  ALLOWED_IMGBED_MIMES,
  isMaskedPlaceholder,
  isSafeHttpUrl,
  isSafeFaviconUrl,
  isSafeImgbedUrl,
  sanitizeImgbedProfileConfig,
  restoreDirectoryFiles,
  fullBackupImportSchema,
  buildFullBackupPayload,
  sanitizeWebDavDir,
  getRawWebDavPassword,
  buildWebDavHeaders,
  getAutoBackupSettings,
  listLocalBackupSnapshots,
  executeAutoBackup,
} from '../services/backup-service.js';

export default async function backupRoutes(fastify: FastifyInstance): Promise<void> {
  // 1. 导出当前项目完整备份（全库业务数据 + 配置 + 本地上传/图床文件，排除登录认证凭据与内部密钥）
  fastify.get('/api/backup/export', { preHandler: [requireAdmin] }, async (request: FastifyRequest) => {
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
  fastify.post('/api/backup/export-encrypted', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.get('/api/backup/auto-settings', { preHandler: [requireAdmin] }, async () => {
    return {
      settings: getAutoBackupSettings(),
      snapshots: await listLocalBackupSnapshots(),
    };
  });

  fastify.post('/api/backup/auto-settings', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/backup/webdav-test', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/backup/auto-run', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.get('/api/backup/snapshots/:filename', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.delete('/api/backup/snapshots/:filename', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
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
    { preHandler: [requireAdmin], bodyLimit: 72 * 1024 * 1024 },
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

        // 第三方沙箱插件包（严格消毒颜色/背景样式、权限白名单与允许域名，防恶意备份注入）
        const VALID_PLUGIN_PERMS = new Set(['storage', 'toast', 'network', 'clipboard']);
        const SAFE_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
        const SAFE_ICON_BG_RE = /^(?:linear-gradient\([a-zA-Z0-9#(),.%\s-]{1,120}\)|#[0-9a-fA-F]{3,8})$/;
        for (const cp of data.custom_plugins || []) {
          const cid = String(cp.id || '').trim();
          if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(cid) || !cp.name) continue;
          const rawAccent = String(cp.accent_color || '#6366f1').trim();
          const safeAccent = SAFE_COLOR_RE.test(rawAccent) ? rawAccent : '#6366f1';
          const rawIconBg = String(cp.icon_bg || '').trim();
          const safeIconBg = SAFE_ICON_BG_RE.test(rawIconBg) ? rawIconBg : '';

          let rawPerms: unknown[] = [];
          try {
            rawPerms = typeof cp.permissions === 'string' ? JSON.parse(cp.permissions) : Array.isArray(cp.permissions) ? cp.permissions : [];
          } catch {}
          const safePerms = Array.from(
            new Set(rawPerms.filter((p): p is string => typeof p === 'string' && VALID_PLUGIN_PERMS.has(p)))
          );

          let manifestObj: Record<string, any> = {};
          try {
            const parsedM = typeof cp.manifest_json === 'string' ? JSON.parse(cp.manifest_json) : cp.manifest_json;
            if (parsedM && typeof parsedM === 'object' && !Array.isArray(parsedM)) {
              manifestObj = { ...parsedM };
            }
          } catch {}
          if (Array.isArray(manifestObj.allowedDomains)) {
            manifestObj.allowedDomains = manifestObj.allowedDomains
              .filter((d: unknown): d is string => typeof d === 'string')
              .map((d: string) => d.trim().toLowerCase())
              .filter((d: string) => /^[a-z0-9.-]{1,120}$/.test(d) && isSafeUrl(`https://${d}/`))
              .slice(0, 20);
          }

          dbHelper.run(
            `INSERT INTO custom_plugins (id, name, description, version, category, accent_color, icon_bg, icon_text, author, permissions, manifest_json, widget_html, widget_css, widget_js, app_html, app_css, app_js, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), COALESCE(?, datetime('now')))`,
            [
              cid,
              String(cp.name).slice(0, 40),
              String(cp.description || '').slice(0, 160),
              String(cp.version || '1.0.0').slice(0, 20),
              String(cp.category || 'utility').slice(0, 24),
              safeAccent,
              safeIconBg,
              String(cp.icon_text || '').slice(0, 4),
              String(cp.author || '').slice(0, 40),
              JSON.stringify(safePerms),
              JSON.stringify(manifestObj),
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

  fastify.get('/api/backup/storage-stats', { preHandler: [requireAdmin] }, async () => {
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
        dbTables: getDatabaseTableStats(),
      },
    };
  });

  const cleanupSchema = z.object({
    cleanTmp: z.boolean().optional().default(true),
    cleanOrphans: z.boolean().optional().default(true),
    cleanFavicons: z.boolean().optional().default(false),
    vacuumDb: z.boolean().optional().default(false),
  });

  fastify.post(
    '/api/backup/cleanup',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = cleanupSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: '参数验证失败' });
      }
      const { cleanTmp, cleanOrphans, cleanFavicons, vacuumDb } = parsed.data;
      const result = await executeStorageCleanup({
        cleanTmp,
        cleanOrphans,
        cleanFavicons,
        vacuumDb,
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
