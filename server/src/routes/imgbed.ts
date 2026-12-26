import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import { resolve, sep, extname } from 'path';
import { existsSync, createReadStream, promises as fsPromises } from 'fs';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import dbHelper, { saveDatabase, getTrashRetentionDays } from '../db/index.js';
import { requireAdmin, optionalAuth, isAdminUser } from '../middleware/auth.js';
import { getR2Client } from '../utils/s3.js';
import { isSafeUrl, safeFetch, getBoundedResponseBuffer } from '../services/meta-scraper.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';
import {
  IMGBED_DIR,
  MAX_UPLOAD_BYTES,
  HARD_MAX_UPLOAD_BYTES,
  EXT_TO_MIME,
  UUID_REGEX,
  RAW_FILENAME_REGEX,
  type ProfileRow,
  type ImgbedReplica,
  type ItemRow,
  publicImgbedSettingsSchema,
  checkPublicUploadRateLimit,
  getPublicImgbedSettings,
  evaluatePublicDirectUrlEligibility,
  isExternalDirectChannelUrl,
  profileSchema,
  reorderProfilesSchema,
  categorySchema,
  updateItemSchema,
  batchItemsSchema,
  transferUrlSchema,
  MAX_TRANSFER_IMAGE_BYTES,
  TRANSFER_FETCH_TIMEOUT_MS,
  checkTransferRateLimit,
  ensureBuiltInLocalProfile,
  parseStoredConfig,
  parseReplicas,
  buildProfilePriorityMap,
  sortReplicasByLivePriority,
  cleanupReplicaFiles,
  maskProfileConfig,
  validateAndMergeConfig,
  detectMimeAndExt,
  uploadToLocal,
  uploadToR2,
  uploadToTelegram,
  uploadToCustomApi,
  isExternalUrlReachable,
  fetchReplicaBuffer,
  formatCopySnippets,
} from '../services/imgbed-service.js';

export default async function imgbedRoutes(fastify: FastifyInstance) {
  ensureBuiltInLocalProfile();

  // ==================== 1. 图床渠道配置与优先级排序 ====================

  fastify.get('/api/imgbed/profiles', { preHandler: requireAdmin }, async () => {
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

  fastify.post('/api/imgbed/profiles', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.put('/api/imgbed/profiles/reorder', { preHandler: requireAdmin }, async (request: FastifyRequest) => {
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

  fastify.put('/api/imgbed/profiles/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/imgbed/profiles/:id/default', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.delete('/api/imgbed/profiles/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.get('/api/imgbed/categories', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/imgbed/categories', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = categorySchema.parse(request.body || {});
    const maxOrder = dbHelper.get('SELECT COALESCE(MAX(sort_order), -1) as m FROM image_host_categories');
    const nextOrder = (maxOrder?.m ?? -1) + 1;
    const res = dbHelper.run('INSERT INTO image_host_categories (name, sort_order) VALUES (?, ?)', [body.name, nextOrder]);
    saveDatabase();
    const category = dbHelper.get('SELECT * FROM image_host_categories WHERE id = ?', [res.lastInsertRowid]);
    return reply.status(201).send({ category: { ...category, count: 0 } });
  });

  fastify.put('/api/imgbed/categories/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.delete('/api/imgbed/categories/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/imgbed/upload', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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
  fastify.post('/api/imgbed/transfer-url', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

    let clientDisconnected = false;
    const activeControllers = new Set<AbortController>();
    const onClientClose = () => {
      if (!reply.raw.writableEnded) {
        clientDisconnected = true;
        for (const ctrl of activeControllers) {
          if (!ctrl.signal.aborted) ctrl.abort();
        }
      }
    };
    request.raw.once('close', onClientClose);

    async function runWorker() {
      while (true) {
        if (clientDisconnected) break;
        const idx = cursor++;
        if (idx >= uniqueUrls.length) break;
        const targetUrl = uniqueUrls[idx];

        if (!isSafeUrl(targetUrl)) {
          results[idx] = { originalUrl: targetUrl, success: false, error: '目标地址不安全或属于受保护内网地址' };
          continue;
        }

        const controller = new AbortController();
        activeControllers.add(controller);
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
          const rawMsg = typeof err?.message === 'string' ? err.message : '';
          const safeErrMsg =
            err?.name === 'AbortError'
              ? '下载超时'
              : rawMsg && !/[a-zA-Z]:\\|\/(?:app|home|root|tmp|var|etc|usr|Users)\/|^(?:ENOENT|EACCES|EPERM|ECONNREFUSED):/i.test(rawMsg)
                ? rawMsg.slice(0, 160)
                : '转存失败';
          results[idx] = {
            originalUrl: targetUrl,
            success: false,
            error: safeErrMsg,
          };
        } finally {
          clearTimeout(timer);
          activeControllers.delete(controller);
        }
      }
    }

    try {
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    } finally {
      request.raw.off('close', onClientClose);
    }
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

  fastify.get('/api/imgbed/items', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.post('/api/imgbed/items/batch', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  fastify.put('/api/imgbed/items/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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
  fastify.delete('/api/imgbed/items/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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
  fastify.get('/api/imgbed/trash', { preHandler: requireAdmin }, async () => {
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

  fastify.post('/api/imgbed/items/:id/restore', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的图片记录 ID' });
    const item = dbHelper.get('SELECT id FROM image_host_items WHERE id = ? AND deleted_at IS NOT NULL', [id]);
    if (!item) return reply.status(404).send({ error: '回收站中未找到该图片' });
    dbHelper.run('UPDATE image_host_items SET deleted_at = NULL WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/imgbed/items/:id/permanent', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的图片记录 ID' });
    const item = dbHelper.get('SELECT * FROM image_host_items WHERE id = ?', [id]) as ItemRow | undefined;
    if (!item) return reply.status(404).send({ error: '图片记录不存在' });
    await cleanupReplicaFiles(parseReplicas(item));
    dbHelper.run('DELETE FROM image_host_items WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/imgbed/trash', { preHandler: requireAdmin }, async () => {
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
    if (!isAdminUser(request.user) && isTrashedImgbedStorageKey(filename)) {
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
  fastify.get('/api/imgbed/public-settings', { preHandler: requireAdmin }, async () => {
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
  fastify.post('/api/imgbed/public-settings', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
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
