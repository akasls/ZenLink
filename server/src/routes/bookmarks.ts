import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import * as cheerio from 'cheerio';
import { join, basename } from 'path';
import { promises as fsPromises } from 'fs';
import dbHelper, { saveDatabase, getTrashRetentionDays } from '../db/index.js';
import { requireAuth, requireAdmin, optionalAuth, isAdminUser, verifyToken } from '../middleware/auth.js';
import { fetchSiteMeta, checkUrlStatus, isSafeUrl } from '../services/meta-scraper.js';
import { isSafeSvgDataUrl } from '../services/settings-sanitizers.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { getRawNotifySettings, sendTelegramPush, sendBarkPush } from '../services/reminder-service.js';
import { recordSystemLog } from '../services/system-log-service.js';
import { createRateLimiter } from '../utils/rate-limit.js';
import {
  FAVICON_DIR,
  getAvatarSvg,
  isGeneratedFallbackSvg,
  getFaviconKey,
  computeFaviconEtag,
  contentTypeFromExt,
  getMemFavicon,
  setMemFavicon,
  getPublicBookmarkIndex,
  getDiskFavicon,
  fetchAndPersistFavicon,
  schedulePublicFaviconWarmup,
  cleanSiteTitle,
  getAiCleanMeta,
  normalizeBookmarkUrlForDedup,
} from '../services/bookmark-service.js';

export default async function bookmarkRoutes(fastify: FastifyInstance): Promise<void> {
  // ==================== 本地永久持久化 Favicon 图标体系 ====================
  const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
  const faviconRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });

  // 静态直读本地公开图标缓存文件（严格校验仅属于当前有效公开书签，已删除或私有书签立即 404）
  fastify.get('/api/favicon/:filename', async (request, reply) => {
    const { filename } = request.params as { filename: string };
    const strict = (request.query as { strict?: string }).strict === '1';
    const safeName = basename(filename);
    if (WINDOWS_RESERVED.test(safeName) || safeName.includes('..') || !safeName.trim()) {
      return reply.status(404).send({ error: 'Favicon not found' });
    }
    const dotIdx = safeName.lastIndexOf('.');
    const fileKey = dotIdx > 0 ? safeName.slice(0, dotIdx).toLowerCase() : '';
    if (!fileKey) {
      return reply.status(404).send({ error: 'Favicon not found' });
    }

    const authedUser = await verifyToken(request);
    const isAdmin = isAdminUser(authedUser);
    const publicIdx = getPublicBookmarkIndex();
    if (!isAdmin && !publicIdx.publicFaviconKeys.has(fileKey)) {
      return reply.status(404).send({ error: 'Favicon not found' });
    }

    const memKey = `pub:${fileKey}`;
    const memHit = getMemFavicon(memKey);
    const cacheCtrl = isAdmin && !publicIdx.publicFaviconKeys.has(fileKey)
      ? 'private, max-age=86400'
      : 'public, max-age=86400, must-revalidate';

    if (memHit && memHit.filename === safeName) {
      if (strict && isGeneratedFallbackSvg(memHit.buffer, memHit.contentType)) {
        return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
      }
      reply.header('ETag', memHit.etag).header('Cache-Control', cacheCtrl);
      if (matchesIfNoneMatch(request.headers['if-none-match'], memHit.etag)) {
        return reply.status(304).send();
      }
      return reply
        .header('Content-Type', memHit.contentType)
        .header('Content-Security-Policy', memHit.contentType.includes('svg') ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'")
        .send(memHit.buffer);
    }

    const filePath = join(FAVICON_DIR, safeName);
    try {
      const buffer = await fsPromises.readFile(filePath);
      const ext = safeName.split('.').pop()?.toLowerCase() || 'png';
      const contentType = contentTypeFromExt(ext);
      const etag = computeFaviconEtag(buffer);
      setMemFavicon(memKey, { buffer, contentType, filename: safeName });

      if (strict && isGeneratedFallbackSvg(buffer, contentType)) {
        return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
      }
      reply.header('ETag', etag).header('Cache-Control', cacheCtrl);
      if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
        return reply.status(304).send();
      }
      return reply
        .header('Content-Type', contentType)
        .header('Content-Security-Policy', contentType.includes('svg') ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'")
        .send(buffer);
    } catch {
      return reply.status(404).send({ error: 'Favicon not found' });
    }
  });

  // 主 Favicon 获取接口：严格隔离公开/私有书签域，匿名仅放行精确匹配的公开书签主机名并禁止注入任意外部 icon URL
  fastify.get('/api/favicon', async (request, reply) => {
    const { url, icon, title, strict: strictParam } = request.query as {
      url?: string;
      icon?: string;
      title?: string;
      strict?: string;
    };
    const strict = strictParam === '1';
    const targetUrl = url || '';
    const rawCustomIcon = (icon || '').trim();
    const siteTitle = title || '';

    let domain = '';
    try {
      if (targetUrl) {
        const u = targetUrl.startsWith('http') ? targetUrl : `https://${targetUrl}`;
        if (isSafeUrl(u)) {
          domain = new URL(u).hostname.toLowerCase().replace(/\.$/, '');
        }
      }
    } catch {}

    const authedUser = await verifyToken(request);
    const publicIdx = getPublicBookmarkIndex();
    const isPublicHost = Boolean(domain && publicIdx.publicHosts.has(domain));

    // 1. 匿名请求严格校验：仅允许精确匹配的公开书签主机名；禁止探测私有书签或触发任意公网抓取
    if (!authedUser && !isPublicHost) {
      if (strict) {
        return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
      }
      const char = siteTitle || domain || targetUrl || 'Z';
      const svgBuffer = getAvatarSvg(char, domain || siteTitle || targetUrl);
      return reply
        .header('Content-Type', 'image/svg+xml')
        .header('Cache-Control', 'public, max-age=3600')
        .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
        .send(svgBuffer);
    }

    // 2. 校验 customIcon：匿名只允许使用库内公开书签已登记的 icon URL，严防借助 ?icon= 驱使服务端代理任意外部图片
    const isAllowedPublicIcon = Boolean(rawCustomIcon && publicIdx.publicCustomIcons.has(rawCustomIcon));
    const effectiveCustomIcon = authedUser
      ? rawCustomIcon
      : (isAllowedPublicIcon ? rawCustomIcon : '');

    // 非公开书签或已登录用户自定义预览图标走私有隔离缓存域，普通成员按 userId 进一步隔离缓存键，防止跨用户探测私有图标
    const isPrivateScope = Boolean(authedUser && (!isPublicHost || (effectiveCustomIcon && !isAllowedPublicIcon)));
    const rawKeyTarget = isPrivateScope && authedUser && !isAdminUser(authedUser)
      ? `u${authedUser.userId}:${targetUrl}`
      : targetUrl;
    const key = getFaviconKey(rawKeyTarget, domain, effectiveCustomIcon);

    // 3. 优先从对应隔离域内存/磁盘缓存读取（O(1) 命中 + ETag 304 协商，0 外部请求，不计入频控）
    const diskCached = await getDiskFavicon(key, isPrivateScope);
    if (diskCached) {
      if (strict && isGeneratedFallbackSvg(diskCached.buffer, diskCached.contentType)) {
        return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
      }
      reply
        .header('ETag', diskCached.etag)
        .header('Cache-Control', isPrivateScope ? 'private, max-age=86400' : 'public, max-age=86400, must-revalidate');
      if (matchesIfNoneMatch(request.headers['if-none-match'], diskCached.etag)) {
        return reply.status(304).send();
      }
      return reply
        .header('Content-Type', diskCached.contentType)
        .header('Content-Security-Policy', diskCached.contentType.includes('svg') ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'")
        .send(diskCached.buffer);
    }

    // 4. 应用 IP 频控（每分钟限制未命中外网抓取最多 60 次，防清空绕过与内存增长）
    const clientIp = request.ip || 'unknown';
    const rate = faviconRateLimiter.consume(clientIp, 60, 60_000);
    if (!rate.allowed) {
      return reply.status(429).header('Retry-After', String(rate.retryAfterSec)).send({ error: 'Favicon 请求过于频繁，请稍后再试' });
    }

    // 5. 拉取并落盘到对应隔离域
    const result = await fetchAndPersistFavicon(targetUrl, effectiveCustomIcon, siteTitle, key, domain, isPrivateScope);
    if (strict && isGeneratedFallbackSvg(result.buffer, result.contentType)) {
      return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
    }
    return reply
      .header('Content-Type', result.contentType)
      .header('Cache-Control', isPrivateScope ? 'private, max-age=86400' : 'public, max-age=86400, must-revalidate')
      .header('Content-Security-Policy', result.contentType.includes('svg') ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'")
      .send(result.buffer);
  });

  // 后台静默预热（测试环境跳过）：仅预热公开书签图标，并自动清理公开目录中遗留的私有/已删除书签图标文件
  schedulePublicFaviconWarmup();

  // ==================== 前台获取书签列表（版本化内存热缓存 + ETag 304） ====================

  let cachedBookmarkListVersion = '';
  const bookmarkListHotCache = new Map<
    string,
    { bookmarks: any[]; total: number; limit: number; offset: number; hasMore: boolean }
  >();

  fastify.get('/api/bookmarks', { preHandler: [optionalAuth] }, async (request, reply) => {
    const user = (request as any).user;
    const { categoryId, search, limit, offset } = request.query as {
      categoryId?: string;
      search?: string;
      limit?: string;
      offset?: string;
    };

    const maxLimit = user ? 5000 : 1000;
    let effectiveLimit = maxLimit;
    if (limit !== undefined && String(limit).trim() !== '') {
      const parsedLimit = Number(limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
        return reply.status(400).send({ error: '无效的 limit 参数' });
      }
      effectiveLimit = Math.min(parsedLimit, maxLimit);
    }

    let effectiveOffset = 0;
    if (offset !== undefined && String(offset).trim() !== '') {
      const parsedOffset = Number(offset);
      if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
        return reply.status(400).send({ error: '无效的 offset 参数' });
      }
      effectiveOffset = parsedOffset;
    }

    const isAdmin = Boolean(user && isAdminUser(user));
    const isMember = Boolean(user && !isAdmin);
    const combinedVer = `${getCacheVersion('bookmarks')}:${getCacheVersion('categories')}`;
    const roleScope = isAdmin ? `admin:${user.userId}` : isMember ? `member:${user.userId}` : 'public';
    const scope = `${roleScope}:${categoryId || ''}:${search || ''}:${effectiveLimit}:${effectiveOffset}:cv${getCacheVersion('categories')}`;
    const etag = buildWeakEtag('bookmarks', scope);
    reply.header('ETag', etag);
    reply.header('Vary', 'Cookie, Authorization');
    reply.header('Cache-Control', user ? 'private, no-cache' : 'public, max-age=60, must-revalidate');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    // 针对无 search 的高频书签列表请求启用版本化内存热缓存（增删改自动失效，单次响应 < 1ms）
    const isCacheable = !search;
    if (isCacheable) {
      if (cachedBookmarkListVersion !== combinedVer) {
        bookmarkListHotCache.clear();
        cachedBookmarkListVersion = combinedVer;
      }
      const hit = bookmarkListHotCache.get(scope);
      if (hit) {
        return hit;
      }
    }

    let fromClause = 'FROM bookmarks b';
    const whereClauses: string[] = ['b.deleted_at IS NULL'];
    const params: any[] = [];

    // 数据归属隔离：未登录仅公开；子账号见公开+自身；管理员见全局/自身
    if (isAdmin) {
      whereClauses.push('(b.owner_id IS NULL OR b.owner_id = ?)');
      params.push(user.userId);
    } else if (isMember) {
      fromClause += ' LEFT JOIN categories c ON b.category_id = c.id LEFT JOIN categories p ON c.parent_id = p.id';
      whereClauses.push('(b.owner_id = ? OR (b.is_private = 0 AND COALESCE(c.is_private, 0) = 0 AND COALESCE(p.is_private, 0) = 0 AND (b.owner_id IS NULL OR b.owner_id = 1)))');
      params.push(user.userId);
    } else {
      fromClause += ' LEFT JOIN categories c ON b.category_id = c.id LEFT JOIN categories p ON c.parent_id = p.id';
      whereClauses.push('b.is_private = 0 AND COALESCE(c.is_private, 0) = 0 AND COALESCE(p.is_private, 0) = 0 AND (b.owner_id IS NULL OR b.owner_id = 1)');
    }

    if (categoryId) {
      const catNum = Number(categoryId);
      if (!Number.isInteger(catNum) || catNum <= 0) {
        return { bookmarks: [], total: 0, limit: effectiveLimit, offset: effectiveOffset, hasMore: false };
      }
      whereClauses.push('b.category_id = ?');
      params.push(catNum);
    }

    if (search) {
      const escaped = search.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
      whereClauses.push("(b.title LIKE ? ESCAPE '\\' OR b.description LIKE ? ESCAPE '\\' OR b.url LIKE ? ESCAPE '\\')");
      const keyword = `%${escaped}%`;
      params.push(keyword, keyword, keyword);
    }

    const whereSql = whereClauses.length ? ` WHERE ${whereClauses.join(' AND ')}` : '';
    const bookmarks = dbHelper.all(
      `SELECT b.* ${fromClause}${whereSql} ORDER BY b.sort_order ASC, b.created_at DESC LIMIT ? OFFSET ?`,
      [...params, effectiveLimit, effectiveOffset]
    );
    let total: number;
    if (effectiveOffset === 0 && bookmarks.length < effectiveLimit) {
      total = bookmarks.length;
    } else {
      const countRow = dbHelper.get(`SELECT COUNT(*) as total ${fromClause}${whereSql}`, params);
      total = Number(countRow?.total || 0);
    }
    const responsePayload = {
      bookmarks,
      total,
      limit: effectiveLimit,
      offset: effectiveOffset,
      hasMore: effectiveOffset + bookmarks.length < total,
    };
    if (isCacheable) {
      if (bookmarkListHotCache.size >= 32) {
        const firstKey = bookmarkListHotCache.keys().next().value;
        if (firstKey) bookmarkListHotCache.delete(firstKey);
      }
      bookmarkListHotCache.set(scope, responsePayload);
    }
    return responsePayload;
  });

  // ==================== 前台快捷添加书签 ====================

  const safeHttpUrlSchema = z
    .string()
    .url('请输入有效的 URL')
    .refine((val) => {
      try {
        const parsed = new URL(val);
        return ['http:', 'https:'].includes(parsed.protocol);
      } catch {
        return false;
      }
    }, { message: 'URL 协议必须为 http:// 或 https://，禁止 javascript: 等危险协议' });

  const safeBackupUrlSchema = z.union([safeHttpUrlSchema, z.literal('')]).optional().nullable();

  function canMemberUseBookmarkCategory(catId: number, userId: number): { exists: boolean; allowed: boolean } {
    const cat = dbHelper.get(
      `SELECT c.id, c.owner_id, c.is_private, COALESCE(p.is_private, 0) as parent_private
         FROM categories c
         LEFT JOIN categories p ON c.parent_id = p.id
        WHERE c.id = ?`,
      [catId]
    ) as { id: number; owner_id: number | null; is_private: number; parent_private: number } | undefined;
    if (!cat) return { exists: false, allowed: false };
    if (cat.owner_id === userId) return { exists: true, allowed: true };
    // 普通成员仅可挂载到自己的分类，或管理员的公开分类（且父分类也公开）
    const isAdminPublic =
      (cat.owner_id === null || cat.owner_id === 1) &&
      Number(cat.is_private || 0) === 0 &&
      Number(cat.parent_private || 0) === 0;
    return { exists: true, allowed: isAdminPublic };
  }

  const safeFaviconSchema = z
    .string()
    .max(100000)
    .refine((val) => {
      const v = val.trim();
      if (!v) return true;
      if (v.startsWith('/') && !v.startsWith('//')) return true;
      if (/^https?:\/\//i.test(v)) return true;
      if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=]+$/i.test(v)) return true;
      if (/^data:image\/svg\+xml;base64,[a-z0-9+/=]+$/i.test(v)) return isSafeSvgDataUrl(v);
      return false;
    }, { message: '图标 URL 格式不合法' });

  const createBookmarkSchema = z.object({
    title: z.string().min(1, '标题不能为空').max(200),
    description: z.string().max(500).optional().default(''),
    url: safeHttpUrlSchema,
    backupUrl: safeBackupUrlSchema,
    favicon: safeFaviconSchema.optional().default(''),
    categoryId: z.union([z.number().int(), z.literal(0)]).optional().nullable(),
    isPrivate: z.boolean().optional().default(false),
  });

  fastify.post('/api/bookmarks', { preHandler: [requireAuth] }, async (request, reply) => {
    try {
      const body = createBookmarkSchema.parse(request.body);

      // 获取当前最大 sort_order
      const maxSort = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM bookmarks');
      const sortOrder = (maxSort?.max_sort || 0) + 1;

      const caller = (request as any).user;
      const admin = isAdminUser(caller);
      const cleanBackupUrl = body.backupUrl ? body.backupUrl.trim() : null;
      const cleanCategoryId = (body.categoryId && body.categoryId > 0) ? body.categoryId : null;
      if (cleanCategoryId !== null) {
        if (admin) {
          const catExists = dbHelper.get('SELECT id FROM categories WHERE id = ?', [cleanCategoryId]);
          if (!catExists) {
            return reply.status(400).send({ error: '指定的分类不存在' });
          }
        } else {
          const check = canMemberUseBookmarkCategory(cleanCategoryId, caller.userId);
          if (!check.exists) {
            return reply.status(400).send({ error: '指定的分类不存在' });
          }
          if (!check.allowed) {
            return reply.status(403).send({ error: '无权写入他人或私密分类' });
          }
        }
      }

      const ownerId = admin ? null : caller.userId;
      const result = dbHelper.run(
        'INSERT INTO bookmarks (title, description, url, backup_url, favicon, category_id, is_private, sort_order, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [body.title, body.description, body.url, cleanBackupUrl, body.favicon, cleanCategoryId, body.isPrivate ? 1 : 0, sortOrder, ownerId]
      );

      bumpCacheVersion('bookmarks');
      saveDatabase();

      const bookmark = dbHelper.get('SELECT * FROM bookmarks WHERE id = ?', [result.lastInsertRowid]);
      return reply.status(201).send({ bookmark });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.status(400).send({ error: '参数验证失败', details: error.issues });
      }
      throw error;
    }
  });

  // ==================== 更新书签 ====================

  const updateBookmarkSchema = z.object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(500).optional(),
    url: safeHttpUrlSchema.optional(),
    backupUrl: safeBackupUrlSchema,
    favicon: safeFaviconSchema.optional(),
    categoryId: z.union([z.number().int(), z.literal(0)]).optional().nullable(),
    isPrivate: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  });

  fastify.put('/api/bookmarks/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const body = updateBookmarkSchema.parse(request.body);

    const existing = dbHelper.get('SELECT * FROM bookmarks WHERE id = ?', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '书签不存在' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人书签' });
    }

    const fields: string[] = [];
    const values: any[] = [];

    if (body.title !== undefined) { fields.push('title = ?'); values.push(body.title); }
    if (body.description !== undefined) { fields.push('description = ?'); values.push(body.description); }
    if (body.url !== undefined) { fields.push('url = ?'); values.push(body.url); }
    if (body.backupUrl !== undefined) {
      fields.push('backup_url = ?');
      values.push(body.backupUrl ? body.backupUrl.trim() : null);
    }
    if (body.favicon !== undefined) { fields.push('favicon = ?'); values.push(body.favicon); }
    if (body.categoryId !== undefined) {
      const targetCatId = (body.categoryId && body.categoryId > 0) ? body.categoryId : null;
      if (targetCatId !== null) {
        if (isAdminUser(caller)) {
          const catExists = dbHelper.get('SELECT id FROM categories WHERE id = ?', [targetCatId]);
          if (!catExists) {
            return reply.status(400).send({ error: '指定的分类不存在' });
          }
        } else {
          const check = canMemberUseBookmarkCategory(targetCatId, caller.userId);
          if (!check.exists) {
            return reply.status(400).send({ error: '指定的分类不存在' });
          }
          if (!check.allowed) {
            return reply.status(403).send({ error: '无权移动到他人或私密分类' });
          }
        }
      }
      fields.push('category_id = ?');
      values.push(targetCatId);
    }
    if (body.isPrivate !== undefined) { fields.push('is_private = ?'); values.push(body.isPrivate ? 1 : 0); }
    if (body.sortOrder !== undefined) { fields.push('sort_order = ?'); values.push(body.sortOrder); }

    if (fields.length === 0) {
      return reply.status(400).send({ error: '没有需要更新的字段' });
    }

    fields.push("updated_at = datetime('now')");
    values.push(numId);

    dbHelper.run(`UPDATE bookmarks SET ${fields.join(', ')} WHERE id = ?`, values);
    bumpCacheVersion('bookmarks');
    saveDatabase();

    const bookmark = dbHelper.get('SELECT * FROM bookmarks WHERE id = ?', [numId]);
    return { bookmark };
  });

  // ==================== 书签 30 天回收站（软删除 / 恢复 / 彻底删除） ====================

  let lastBookmarkTrashPurgeMs = 0;
  const BOOKMARK_TRASH_PURGE_THROTTLE_MS = 5 * 60 * 1000;

  function purgeExpiredBookmarkTrash(force = false): number {
    const now = Date.now();
    if (!force && process.env.NODE_ENV !== 'test' && now - lastBookmarkTrashPurgeMs < BOOKMARK_TRASH_PURGE_THROTTLE_MS) {
      return 0;
    }
    lastBookmarkTrashPurgeMs = now;
    const days = getTrashRetentionDays();
    const res = dbHelper.run(
      `DELETE FROM bookmarks WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', '-' || ? || ' days')`,
      [days]
    );
    if (res.changes > 0) saveDatabase();
    return res.changes;
  }

  fastify.get('/api/bookmarks/trash', { preHandler: [requireAuth] }, async (request, reply) => {
    purgeExpiredBookmarkTrash();
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const etag = buildWeakEtag('bookmarks', admin ? 'trash' : `trash:${caller.userId}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const items = admin
      ? dbHelper.all(
          `SELECT id, title, description, url, backup_url, favicon, category_id, is_private, sort_order, status, last_check_at, deleted_at, created_at, updated_at
             FROM bookmarks
            WHERE deleted_at IS NOT NULL AND (owner_id IS NULL OR owner_id = ?)
            ORDER BY deleted_at DESC
            LIMIT 500`,
          [caller.userId]
        )
      : dbHelper.all(
          `SELECT id, title, description, url, backup_url, favicon, category_id, is_private, sort_order, status, last_check_at, deleted_at, created_at, updated_at
             FROM bookmarks
            WHERE deleted_at IS NOT NULL AND owner_id = ?
            ORDER BY deleted_at DESC
            LIMIT 500`,
          [caller.userId]
        );
    return { bookmarks: items };
  });

  fastify.post('/api/bookmarks/:id/restore', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const existing = dbHelper.get('SELECT * FROM bookmarks WHERE id = ? AND deleted_at IS NOT NULL', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '回收站中未找到该书签' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人书签' });
    }
    let catId = existing.category_id;
    if (catId != null) {
      const catOk = dbHelper.get('SELECT id FROM categories WHERE id = ?', [catId]);
      if (!catOk) catId = null;
    }
    dbHelper.run(
      `UPDATE bookmarks SET deleted_at = NULL, category_id = ?, updated_at = datetime('now') WHERE id = ?`,
      [catId, numId]
    );
    bumpCacheVersion('bookmarks');
    saveDatabase();
    const bookmark = dbHelper.get('SELECT * FROM bookmarks WHERE id = ?', [numId]);
    return { success: true, bookmark };
  });

  fastify.delete('/api/bookmarks/:id/permanent', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const existing = dbHelper.get('SELECT id, owner_id FROM bookmarks WHERE id = ? AND deleted_at IS NOT NULL', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '回收站中未找到该书签' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人书签' });
    }
    const result = dbHelper.run('DELETE FROM bookmarks WHERE id = ? AND deleted_at IS NOT NULL', [numId]);
    if (result.changes === 0) {
      return reply.status(404).send({ error: '回收站中未找到该书签' });
    }
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/bookmarks/trash', { preHandler: [requireAuth] }, async (request) => {
    const caller = (request as any).user;
    const result = isAdminUser(caller)
      ? dbHelper.run('DELETE FROM bookmarks WHERE deleted_at IS NOT NULL AND (owner_id IS NULL OR owner_id = ?)', [caller.userId])
      : dbHelper.run('DELETE FROM bookmarks WHERE deleted_at IS NOT NULL AND owner_id = ?', [caller.userId]);
    if (result.changes > 0) saveDatabase();
    return { success: true, deleted: result.changes };
  });

  // ==================== 删除书签（软删除移入 30 天回收站） ====================

  fastify.delete('/api/bookmarks/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const existing = dbHelper.get('SELECT id, owner_id FROM bookmarks WHERE id = ? AND deleted_at IS NULL', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '书签不存在' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人书签' });
    }

    const result = dbHelper.run(
      `UPDATE bookmarks SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL`,
      [numId]
    );
    if (result.changes === 0) {
      return reply.status(404).send({ error: '书签不存在' });
    }
    bumpCacheVersion('bookmarks');
    saveDatabase();

    return { success: true };
  });

  // ==================== 批量更新书签排序 ====================

  const reorderIdsSchema = z.object({
    ids: z.array(z.number().int().positive()).max(5000),
  });

  fastify.put('/api/bookmarks/reorder', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = reorderIdsSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数无效' });
    }
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    dbHelper.transaction(() => {
      parsed.data.ids.forEach((bmId, index) => {
        if (admin) {
          dbHelper.run('UPDATE bookmarks SET sort_order = ? WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)', [index + 1, bmId, caller.userId]);
        } else {
          dbHelper.run('UPDATE bookmarks SET sort_order = ? WHERE id = ? AND owner_id = ?', [index + 1, bmId, caller.userId]);
        }
      });
    });
    bumpCacheVersion('bookmarks');
    saveDatabase();
    return { success: true };
  });

  // ==================== 批量管理书签 (修改分类 / 私有状态 / 删除) ====================

  const batchBookmarkSchema = z.object({
    action: z.enum(['update_category', 'set_private', 'delete']),
    ids: z.array(z.number().int().positive()).min(1).max(500),
    categoryId: z.number().int().nullable().optional(),
    isPrivate: z.boolean().optional(),
  });

  fastify.post('/api/bookmarks/batch', { preHandler: [requireAuth] }, async (request, reply) => {
    const parseResult = batchBookmarkSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({ error: parseResult.error.issues[0]?.message || '参数无效' });
    }
    const { action, ids: rawIds, categoryId, isPrivate } = parseResult.data;
    const ids = Array.from(new Set(rawIds));
    if (!ids.length) {
      return { success: true, count: 0 };
    }

    const placeholders = ids.map(() => '?').join(',');
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const ownerClause = admin ? 'AND (owner_id IS NULL OR owner_id = ?)' : 'AND owner_id = ?';

    if (action === 'update_category') {
      const targetCatId = categoryId && categoryId > 0 ? categoryId : null;
      if (targetCatId !== null) {
        if (admin) {
          const catExists = dbHelper.get('SELECT id FROM categories WHERE id = ?', [targetCatId]);
          if (!catExists) {
            return reply.status(400).send({ error: '指定的目标分类不存在' });
          }
        } else {
          const check = canMemberUseBookmarkCategory(targetCatId, caller.userId);
          if (!check.exists) {
            return reply.status(400).send({ error: '指定的目标分类不存在' });
          }
          if (!check.allowed) {
            return reply.status(403).send({ error: '无权移动到他人或私密分类' });
          }
        }
      }
      const result = dbHelper.run(
        `UPDATE bookmarks SET category_id = ?, updated_at = datetime('now') WHERE id IN (${placeholders}) ${ownerClause}`,
        [targetCatId, ...ids, caller.userId]
      );
      bumpCacheVersion('bookmarks');
      saveDatabase();
      return { success: true, count: result.changes };
    }

    if (action === 'set_private') {
      const privVal = isPrivate ? 1 : 0;
      const result = dbHelper.run(
        `UPDATE bookmarks SET is_private = ?, updated_at = datetime('now') WHERE id IN (${placeholders}) ${ownerClause}`,
        [privVal, ...ids, caller.userId]
      );
      bumpCacheVersion('bookmarks');
      saveDatabase();
      return { success: true, count: result.changes };
    }

    if (action === 'delete') {
      const result = dbHelper.run(
        `UPDATE bookmarks SET deleted_at = datetime('now') WHERE id IN (${placeholders}) AND deleted_at IS NULL ${ownerClause}`,
        [...ids, caller.userId]
      );
      bumpCacheVersion('bookmarks');
      saveDatabase();
      return { success: true, count: result.changes };
    }

    return reply.status(400).send({ error: '不支持的操作类型' });
  });

  // ==================== 结构化导出与批量导入 (完整保留一二级分类、图标、私有状态与备用链接) ====================

  fastify.get('/api/bookmarks/export', { preHandler: [requireAuth] }, async (request) => {
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const ownerCond = admin ? '(owner_id IS NULL OR owner_id = ?)' : 'owner_id = ?';
    const categories = dbHelper.all(
      `SELECT id, name, icon, sort_order, is_private, parent_id FROM categories WHERE ${ownerCond} ORDER BY parent_id IS NOT NULL ASC, sort_order ASC, id ASC`,
      [caller.userId]
    );
    const bookmarks = dbHelper.all(
      `SELECT id, title, description, url, backup_url, favicon, category_id, is_private, sort_order FROM bookmarks WHERE deleted_at IS NULL AND ${ownerCond} ORDER BY sort_order ASC, created_at DESC, id DESC`,
      [caller.userId]
    );

    return {
      format: 'zenlink-backup',
      version: 2,
      exportedAt: new Date().toISOString(),
      categories: categories.map((c: any) => ({
        id: c.id,
        name: c.name,
        icon: c.icon || 'pi pi-folder',
        isPrivate: Boolean(c.is_private),
        parentId: c.parent_id ?? null,
        sortOrder: c.sort_order ?? 0,
      })),
      bookmarks: bookmarks.map((b: any) => ({
        title: b.title,
        url: b.url,
        backupUrl: b.backup_url || null,
        description: b.description || '',
        favicon: b.favicon || '',
        categoryId: b.category_id ?? null,
        isPrivate: Boolean(b.is_private),
        sortOrder: b.sort_order ?? 0,
      })),
    };
  });

  const importCategorySchema = z.object({
    id: z.union([z.number().int(), z.string().max(100)]).optional(),
    name: z.string().trim().min(1).max(50),
    icon: z.string().max(100).optional(),
    isPrivate: z.union([z.boolean(), z.number().int()]).optional(),
    is_private: z.union([z.boolean(), z.number().int()]).optional(),
    parentId: z.union([z.number().int(), z.string().max(100)]).optional().nullable(),
    parent_id: z.union([z.number().int(), z.string().max(100)]).optional().nullable(),
    parentName: z.string().trim().max(50).optional().nullable(),
    sortOrder: z.number().int().optional(),
    sort_order: z.number().int().optional(),
  });

  const importBookmarkSchema = z.object({
    title: z.string().trim().min(1).max(200),
    url: z.string().trim().min(1).max(2048),
    backupUrl: z.string().trim().max(2048).optional().nullable(),
    backup_url: z.string().trim().max(2048).optional().nullable(),
    description: z.string().max(500).optional().nullable(),
    favicon: z.string().max(100000).optional().nullable(),
    categoryId: z.union([z.number().int(), z.string().max(100)]).optional().nullable(),
    category_id: z.union([z.number().int(), z.string().max(100)]).optional().nullable(),
    categoryName: z.string().trim().max(50).optional().nullable(),
    parentCategoryName: z.string().trim().max(50).optional().nullable(),
    isPrivate: z.union([z.boolean(), z.number().int()]).optional(),
    is_private: z.union([z.boolean(), z.number().int()]).optional(),
    sortOrder: z.number().int().optional(),
    sort_order: z.number().int().optional(),
  });

  const importPayloadSchema = z.object({
    categories: z.array(importCategorySchema).max(500).optional().default([]),
    bookmarks: z.array(importBookmarkSchema).max(5000),
    dedupe: z.boolean().optional().default(true),
  });

  function normalizeUrlForDedupe(raw: string): string {
    try {
      const parsed = new URL(raw.trim());
      const host = parsed.hostname.toLowerCase();
      const port = parsed.port ? `:${parsed.port}` : '';
      const pathname = parsed.pathname.replace(/\/+$/, '') || '';
      return `${parsed.protocol.toLowerCase()}//${host}${port}${pathname}${parsed.search}`;
    } catch {
      return raw.trim().replace(/\/+$/, '').toLowerCase();
    }
  }

  fastify.post('/api/bookmarks/import', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = importPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: parsed.error.issues[0]?.message || '导入数据格式无效',
        details: parsed.error.issues,
      });
    }

    const { categories: inputCategories, bookmarks: inputBookmarks, dedupe } = parsed.data;

    let categoriesCreated = 0;
    let categoriesReused = 0;
    let bookmarksImported = 0;
    let bookmarksSkipped = 0;
    let bookmarksDeduplicated = 0;

    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const ownerId = caller.userId;
    const ownerCond = admin ? '(owner_id IS NULL OR owner_id = ?)' : 'owner_id = ?';

    dbHelper.transaction(() => {
      // 1. 加载现有分类用于幂等复用（按当前用户隔离）
      const existingCats = dbHelper.all(`SELECT id, name, parent_id FROM categories WHERE ${ownerCond}`, [ownerId]);
      const topCatByName = new Map<string, number>();
      const subCatByKey = new Map<string, number>();
      const topLevelDbIds = new Set<number>();

      for (const c of existingCats) {
        if (c.parent_id == null) {
          topCatByName.set(String(c.name).trim(), c.id);
          topLevelDbIds.add(c.id);
        } else {
          subCatByKey.set(`${c.parent_id}::${String(c.name).trim()}`, c.id);
        }
      }

      const maxCatSortRow = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM categories');
      let nextCatSort = Number(maxCatSortRow?.max_sort || 0);

      const refIdToDbId = new Map<string, number>();

      const ensureTopCategory = (name: string, icon?: string, isPriv?: boolean, explicitSort?: number): number => {
        const cleanName = name.trim().slice(0, 50);
        const existingId = topCatByName.get(cleanName);
        if (existingId) {
          categoriesReused++;
          return existingId;
        }
        nextCatSort += 1;
        const cleanIcon = (icon && icon.trim().slice(0, 100)) || 'pi pi-folder';
        const res = dbHelper.run(
          'INSERT INTO categories (name, icon, is_private, parent_id, sort_order, owner_id) VALUES (?, ?, ?, NULL, ?, ?)',
          [cleanName, cleanIcon, isPriv ? 1 : 0, nextCatSort, ownerId]
        );
        const newId = Number(res.lastInsertRowid);
        topCatByName.set(cleanName, newId);
        topLevelDbIds.add(newId);
        categoriesCreated++;
        return newId;
      };

      const ensureSubCategory = (parentDbId: number, name: string, icon?: string, isPriv?: boolean): number => {
        const cleanName = name.trim().slice(0, 50);
        const key = `${parentDbId}::${cleanName}`;
        const existingId = subCatByKey.get(key);
        if (existingId) {
          categoriesReused++;
          return existingId;
        }
        nextCatSort += 1;
        const cleanIcon = (icon && icon.trim().slice(0, 100)) || 'pi pi-folder';
        const res = dbHelper.run(
          'INSERT INTO categories (name, icon, is_private, parent_id, sort_order, owner_id) VALUES (?, ?, ?, ?, ?, ?)',
          [cleanName, cleanIcon, isPriv ? 1 : 0, parentDbId, nextCatSort, ownerId]
        );
        const newId = Number(res.lastInsertRowid);
        subCatByKey.set(key, newId);
        categoriesCreated++;
        return newId;
      };

      // 先处理一级分类，再处理二级分类（严格遵守两级嵌套规范）
      const topInputs = inputCategories
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => (c.parentId == null && c.parent_id == null && !c.parentName))
        .sort((a, b) => (a.c.sortOrder ?? a.c.sort_order ?? a.idx) - (b.c.sortOrder ?? b.c.sort_order ?? b.idx));

      for (const { c } of topInputs) {
        const isPriv = Boolean(c.isPrivate ?? c.is_private);
        const dbId = ensureTopCategory(c.name, c.icon, isPriv, c.sortOrder ?? c.sort_order);
        if (c.id !== undefined && c.id !== null) {
          refIdToDbId.set(String(c.id), dbId);
        }
      }

      const subInputs = inputCategories
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => !(c.parentId == null && c.parent_id == null && !c.parentName))
        .sort((a, b) => (a.c.sortOrder ?? a.c.sort_order ?? a.idx) - (b.c.sortOrder ?? b.c.sort_order ?? b.idx));

      for (const { c } of subInputs) {
        const isPriv = Boolean(c.isPrivate ?? c.is_private);
        const rawParentId = c.parentId ?? c.parent_id;
        let parentDbId: number | null = null;
        if (rawParentId !== undefined && rawParentId !== null) {
          const mapped = refIdToDbId.get(String(rawParentId));
          if (mapped && topLevelDbIds.has(mapped)) {
            parentDbId = mapped;
          }
        }
        if (parentDbId === null && c.parentName) {
          const byName = topCatByName.get(c.parentName.trim());
          if (byName && topLevelDbIds.has(byName)) {
            parentDbId = byName;
          }
        }

        const dbId = parentDbId !== null
          ? ensureSubCategory(parentDbId, c.name, c.icon, isPriv)
          : ensureTopCategory(c.name, c.icon, isPriv, c.sortOrder ?? c.sort_order);

        if (c.id !== undefined && c.id !== null) {
          refIdToDbId.set(String(c.id), dbId);
        }
      }

      // 2. 加载现有书签 URL 用于去重
      const existingUrls = new Set<string>();
      if (dedupe) {
        const existingBms = dbHelper.all(`SELECT url FROM bookmarks WHERE deleted_at IS NULL AND ${ownerCond}`, [ownerId]);
        for (const row of existingBms) {
          if (row.url) existingUrls.add(normalizeUrlForDedupe(String(row.url)));
        }
      }

      const maxBmSortRow = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM bookmarks');
      let nextBmSort = Number(maxBmSortRow?.max_sort || 0);

      // 优先遵循显式 sortOrder/sort_order 并对同值保留原数组先后顺序，彻底防止导入前后顺序反转
      const orderedBookmarkInputs = inputBookmarks
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) => {
          const sa = a.item.sortOrder ?? a.item.sort_order;
          const sb = b.item.sortOrder ?? b.item.sort_order;
          if (typeof sa === 'number' && typeof sb === 'number' && sa !== sb) {
            return sa - sb;
          }
          return a.idx - b.idx;
        });

      for (const { item } of orderedBookmarkInputs) {
        const cleanUrl = item.url.trim();
        if (!safeHttpUrlSchema.safeParse(cleanUrl).success) {
          bookmarksSkipped++;
          continue;
        }

        const normUrl = normalizeUrlForDedupe(cleanUrl);
        if (dedupe && existingUrls.has(normUrl)) {
          bookmarksDeduplicated++;
          continue;
        }

        const rawBackup = (item.backupUrl ?? item.backup_url ?? '').trim();
        const cleanBackup = rawBackup && safeHttpUrlSchema.safeParse(rawBackup).success ? rawBackup : null;

        const rawFavicon = (item.favicon ?? '').trim();
        const cleanFavicon = rawFavicon && safeFaviconSchema.safeParse(rawFavicon).success ? rawFavicon : '';

        const cleanTitle = item.title.trim().slice(0, 200);
        const cleanDesc = (item.description ?? '').trim().slice(0, 500);
        const isPriv = Boolean(item.isPrivate ?? item.is_private);

        // 解析目标分类 ID
        let targetCatId: number | null = null;
        const rawCatId = item.categoryId ?? item.category_id;
        if (rawCatId !== undefined && rawCatId !== null && String(rawCatId) !== '0') {
          const mapped = refIdToDbId.get(String(rawCatId));
          if (mapped) {
            targetCatId = mapped;
          }
        }
        if (targetCatId === null && item.categoryName) {
          const catName = item.categoryName.trim();
          const parentName = item.parentCategoryName?.trim();
          if (parentName) {
            const pId = ensureTopCategory(parentName, 'pi pi-folder', false);
            targetCatId = ensureSubCategory(pId, catName, 'pi pi-folder', isPriv);
          } else if (topCatByName.has(catName)) {
            targetCatId = topCatByName.get(catName)!;
          } else {
            targetCatId = ensureTopCategory(catName, 'pi pi-folder', isPriv);
          }
        }

        nextBmSort += 1;
        dbHelper.run(
          'INSERT INTO bookmarks (title, description, url, backup_url, favicon, category_id, is_private, sort_order, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [cleanTitle, cleanDesc, cleanUrl, cleanBackup, cleanFavicon, targetCatId, isPriv ? 1 : 0, nextBmSort, ownerId]
        );
        existingUrls.add(normUrl);
        bookmarksImported++;
      }
    });

    bumpCacheVersion('categories');
    bumpCacheVersion('bookmarks');
    saveDatabase();

    return {
      success: true,
      categoriesCreated,
      categoriesReused,
      bookmarksImported,
      bookmarksSkipped,
      bookmarksDeduplicated,
    };
  });

  // ==================== 重复书签扫描与自动抓取网站元信息 ====================

  // 重复书签扫描（按归一化 URL 分组，忽略末尾斜杠、www、http/https 与常见追踪参数）
  fastify.get('/api/bookmarks/duplicates', { preHandler: [requireAuth] }, async (request) => {
    const caller = (request as any).user;
    const ownerCond = isAdminUser(caller) ? '(b.owner_id IS NULL OR b.owner_id = ?)' : 'b.owner_id = ?';
    const rows = dbHelper.all(
      `SELECT b.id, b.title, b.url, b.description, b.category_id, b.is_private, b.created_at,
              c.name AS category_name
         FROM bookmarks b
         LEFT JOIN categories c ON b.category_id = c.id
        WHERE b.deleted_at IS NULL AND ${ownerCond}
        ORDER BY b.created_at ASC, b.id ASC`,
      [caller.userId]
    );
    const groupMap = new Map<string, any[]>();
    for (const row of rows) {
      const key = normalizeBookmarkUrlForDedup(row.url);
      if (!key) continue;
      const arr = groupMap.get(key) || [];
      arr.push(row);
      groupMap.set(key, arr);
    }
    const groups: Array<{ normalizedUrl: string; count: number; items: any[] }> = [];
    let totalDuplicateItems = 0;
    for (const [normalizedUrl, items] of groupMap.entries()) {
      if (items.length >= 2) {
        groups.push({ normalizedUrl, count: items.length, items });
        totalDuplicateItems += items.length - 1;
      }
    }
    groups.sort((a, b) => b.count - a.count);
    return { groups, totalDuplicateItems };
  });

  // 导入 Chrome / Edge / Firefox 导出的 Netscape 标准 HTML 书签文件（保留一/二级文件夹结构 + 自动去重）
  const htmlImportSchema = z.object({
    html: z.string().min(1, '请上传有效的书签 HTML 文件').max(5 * 1024 * 1024, 'HTML 书签文件不能超过 5MB'),
    isPrivate: z.boolean().optional().default(false),
    dedupe: z.boolean().optional().default(true),
  });

  const GENERIC_BROWSER_ROOT_FOLDERS = new Set([
    'bookmarks',
    'bookmarks bar',
    'bookmarks menu',
    'bookmarks toolbar',
    'other bookmarks',
    'mobile bookmarks',
    'favorites',
    'favorites bar',
    'other favorites',
    '书签栏',
    '书签菜单',
    '书签工具栏',
    '其他书签',
    '移动设备书签',
    '收藏夹栏',
    '其他收藏夹',
    '我的收藏',
  ]);

  fastify.post(
    '/api/bookmarks/import-html',
    { preHandler: [requireAuth], bodyLimit: 6 * 1024 * 1024 },
    async (request, reply) => {
      const parsed = htmlImportSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'HTML 书签参数无效' });
      }
      const { html, isPrivate, dedupe } = parsed.data;
      const $ = cheerio.load(html);

      interface ParsedHtmlBm {
        title: string;
        url: string;
        topFolder: string | null;
        subFolder: string | null;
      }
      const collected: ParsedHtmlBm[] = [];

      function walkDl($dl: cheerio.Cheerio<any>, folderStack: string[]) {
        if (collected.length >= 5000) return;
        $dl.children().each((_, child) => {
          if (collected.length >= 5000) return;
          const tag = (child as any).tagName?.toLowerCase();
          const $child = $(child);
          if (tag === 'dt') {
            const $h3 = $child.children('h3').first();
            const $a = $child.children('a').first();
            if ($h3.length > 0) {
              const folderName = $h3.text().trim().slice(0, 50);
              const nextStack =
                folderName && !GENERIC_BROWSER_ROOT_FOLDERS.has(folderName.toLowerCase())
                  ? [...folderStack, folderName]
                  : folderStack;
              const $nestedDl = $child.children('dl').first();
              if ($nestedDl.length > 0) {
                walkDl($nestedDl, nextStack);
              }
            } else if ($a.length > 0) {
              const rawHref = String($a.attr('href') || '').trim();
              if (!/^https?:\/\//i.test(rawHref)) return;
              try {
                const u = new URL(rawHref);
                if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
              } catch {
                return;
              }
              const title = ($a.text().trim() || rawHref).slice(0, 200);
              collected.push({
                title,
                url: rawHref.slice(0, 2048),
                topFolder: folderStack[0] || null,
                subFolder: folderStack[1] || null,
              });
            }
          } else if (tag === 'dl') {
            walkDl($child, folderStack);
          }
        });
      }

      const rootDls = $('dl').filter((_, el) => $(el).parents('dl').length === 0);
      if (rootDls.length > 0) {
        rootDls.each((_, el) => walkDl($(el), []));
      } else {
        // 兜底提取所有直接 <a> 标签
        $('a[href]').each((_, el) => {
          if (collected.length >= 5000) return;
          const rawHref = String($(el).attr('href') || '').trim();
          if (!/^https?:\/\//i.test(rawHref)) return;
          collected.push({
            title: ($(el).text().trim() || rawHref).slice(0, 200),
            url: rawHref.slice(0, 2048),
            topFolder: null,
            subFolder: null,
          });
        });
      }

      if (collected.length === 0) {
        return reply.status(400).send({ error: '未在 HTML 文件中解析到有效的 http/https 书签链接' });
      }

      let categoriesCreated = 0;
      let bookmarksImported = 0;
      let bookmarksDeduplicated = 0;

      const caller = (request as any).user;
      const ownerId = caller.userId;
      const ownerCond = isAdminUser(caller) ? '(owner_id IS NULL OR owner_id = ?)' : 'owner_id = ?';

      dbHelper.transaction(() => {
        const existingCats = dbHelper.all(`SELECT id, name, parent_id FROM categories WHERE ${ownerCond}`, [ownerId]);
        const topByName = new Map<string, number>();
        const subByKey = new Map<string, number>();
        for (const c of existingCats) {
          if (c.parent_id == null) {
            topByName.set(String(c.name).trim(), Number(c.id));
          } else {
            subByKey.set(`${c.parent_id}::${String(c.name).trim()}`, Number(c.id));
          }
        }
        let nextCatSort = Number(dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories')?.m || 0);
        let nextBmSort = Number(dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM bookmarks')?.m || 0);

        const existingUrlKeys = new Set<string>();
        if (dedupe) {
          for (const row of dbHelper.all(`SELECT url FROM bookmarks WHERE deleted_at IS NULL AND ${ownerCond}`, [ownerId])) {
            const k = normalizeBookmarkUrlForDedup(row.url);
            if (k) existingUrlKeys.add(k);
          }
        }

        const ensureTop = (name: string): number => {
          const clean = name.trim().slice(0, 50);
          const hit = topByName.get(clean);
          if (hit) return hit;
          nextCatSort += 1;
          const r = dbHelper.run(
            'INSERT INTO categories (name, icon, is_private, parent_id, sort_order, owner_id) VALUES (?, ?, ?, NULL, ?, ?)',
            [clean, 'Folder', isPrivate ? 1 : 0, nextCatSort, ownerId]
          );
          const id = Number(r.lastInsertRowid);
          topByName.set(clean, id);
          categoriesCreated += 1;
          return id;
        };

        const ensureSub = (parentId: number, name: string): number => {
          const clean = name.trim().slice(0, 50);
          const key = `${parentId}::${clean}`;
          const hit = subByKey.get(key);
          if (hit) return hit;
          nextCatSort += 1;
          const r = dbHelper.run(
            'INSERT INTO categories (name, icon, is_private, parent_id, sort_order, owner_id) VALUES (?, ?, ?, ?, ?, ?)',
            [clean, 'Folder', isPrivate ? 1 : 0, parentId, nextCatSort, ownerId]
          );
          const id = Number(r.lastInsertRowid);
          subByKey.set(key, id);
          categoriesCreated += 1;
          return id;
        };

        for (const item of collected) {
          const normKey = normalizeBookmarkUrlForDedup(item.url);
          if (dedupe && normKey && existingUrlKeys.has(normKey)) {
            bookmarksDeduplicated += 1;
            continue;
          }
          let catId: number | null = null;
          if (item.topFolder) {
            const topId = ensureTop(item.topFolder);
            catId = item.subFolder ? ensureSub(topId, item.subFolder) : topId;
          }
          nextBmSort += 1;
          dbHelper.run(
            `INSERT INTO bookmarks (title, description, url, backup_url, favicon, category_id, is_private, sort_order, owner_id)
             VALUES (?, '', ?, NULL, ?, ?, ?, ?, ?)`,
            [item.title, item.url, `/api/favicon?url=${encodeURIComponent(item.url)}`, catId, isPrivate ? 1 : 0, nextBmSort, ownerId]
          );
          if (normKey) existingUrlKeys.add(normKey);
          bookmarksImported += 1;
        }
      });

      bumpCacheVersion('categories');
      bumpCacheVersion('bookmarks');
      saveDatabase();

      return {
        success: true,
        summary: {
          parsed: collected.length,
          categoriesCreated,
          bookmarksImported,
          bookmarksDeduplicated,
        },
      };
    }
  );

  const fetchMetaSchema = z.object({
    url: z.string().url('请输入有效的 URL'),
  });

  fastify.post('/api/bookmarks/fetch-meta', { preHandler: [requireAuth] }, async (request, reply) => {
    try {
      const { url } = fetchMetaSchema.parse(request.body);
      if (!isSafeUrl(url)) {
        return reply.status(400).send({ error: '目标 URL 不合法或属于受保护的私有网段/环回地址' });
      }

      let meta = { title: '', description: '', favicon: '' };
      let scraped = false;
      try {
        meta = await fetchSiteMeta(url);
        if (meta.title || meta.description) {
          scraped = true;
        }
      } catch {}

      const caller = (request as any).user;
      let aiUsed = false;
      if (isAdminUser(caller)) {
        const cleanResult = await getAiCleanMeta(meta.title, url, meta.description || '');
        meta.title = cleanResult.title || cleanSiteTitle('', url);
        meta.description = cleanResult.description || '';
        aiUsed = !!cleanResult.aiUsed;
      } else {
        meta.title = cleanSiteTitle(meta.title || '', url);
        meta.description = (meta.description || '').trim().slice(0, 200);
      }

      if (!meta.favicon) {
        meta.favicon = `/api/favicon?url=${encodeURIComponent(url)}`;
      }
      return { meta, scraped, aiUsed };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.status(400).send({ error: '请输入有效的 URL' });
      }
      return reply.status(500).send({ error: '抓取失败，请手动填写' });
    }
  });

  // ==================== 连通性检测 ====================

  fastify.post('/api/bookmarks/:id/check', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const bookmark = dbHelper.get('SELECT url, owner_id FROM bookmarks WHERE id = ?', [numId]);

    if (!bookmark) {
      return reply.status(404).send({ error: '书签不存在' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && bookmark.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权检测他人书签' });
    }

    const status = await checkUrlStatus(bookmark.url);
    dbHelper.run(
      "UPDATE bookmarks SET status = ?, last_check_at = datetime('now') WHERE id = ?",
      [status, numId]
    );
    bumpCacheVersion('bookmarks');
    saveDatabase();

    return { id: numId, status };
  });

  let isCheckingAll = false;

  function getDeadLinkCheckSettings() {
    const rows = dbHelper.all(
      `SELECT key, value FROM system_settings WHERE key IN ('deadlink_check_enabled', 'deadlink_check_interval_days', 'deadlink_last_run_at')`
    ) as Array<{ key: string; value: string }>;
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;
    const rawDays = Math.round(Number(map.deadlink_check_interval_days || 7));
    const intervalDays = Number.isFinite(rawDays) ? Math.min(30, Math.max(1, rawDays)) : 7;
    const offlineRow = dbHelper.get(`SELECT COUNT(*) as cnt FROM bookmarks WHERE deleted_at IS NULL AND status = 'offline'`) as { cnt?: number } | undefined;
    return {
      enabled: map.deadlink_check_enabled === 'true',
      intervalDays,
      lastRunAt: map.deadlink_last_run_at || null,
      offlineCount: Number(offlineRow?.cnt || 0),
    };
  }

  async function executeAllBookmarksCheck(notifyOnOffline = false): Promise<{
    results: { id: number; status: string; title: string }[];
    total: number;
    offlineCount: number;
  }> {
    isCheckingAll = true;
    try {
      const bookmarks = dbHelper.all('SELECT id, title, url FROM bookmarks WHERE deleted_at IS NULL') as Array<{
        id: number;
        title: string;
        url: string;
      }>;
      const results: { id: number; status: string; title: string }[] = [];

      // 并发控制：每次最多 5 个并发请求
      const batchSize = 5;
      for (let i = 0; i < bookmarks.length; i += batchSize) {
        const batch = bookmarks.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (bm) => {
            const status = await checkUrlStatus(bm.url);
            dbHelper.run(
              "UPDATE bookmarks SET status = ?, last_check_at = datetime('now') WHERE id = ?",
              [status, bm.id]
            );
            return { id: bm.id, status, title: bm.title };
          })
        );
        results.push(...batchResults);
      }

      const nowIso = new Date().toISOString();
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
        'deadlink_last_run_at',
        nowIso,
      ]);
      bumpCacheVersion('bookmarks');
      saveDatabase();

      const offlineItems = results.filter((r) => r.status === 'offline');
      recordSystemLog({
        category: 'runtime',
        level: offlineItems.length > 0 ? 'warn' : 'info',
        action: 'deadlink_check',
        title: `书签连通性巡检完成（共 ${results.length} 条，失效 ${offlineItems.length} 条）`,
        detail:
          offlineItems.length > 0
            ? `失效书签示例：${offlineItems.slice(0, 6).map((x) => x.title).join('、')}`
            : '全部书签均可正常访问',
      });
      if (notifyOnOffline && offlineItems.length > 0 && process.env.NODE_ENV !== 'test') {
        const cfg = getRawNotifySettings();
        const preview = offlineItems
          .slice(0, 8)
          .map((item) => `• ${item.title}`)
          .join('\n');
        const more = offlineItems.length > 8 ? `\n…等共 ${offlineItems.length} 条失效书签` : '';
        const title = `🔗 ZenLink 书签死链巡检报告 (${offlineItems.length} 条异常)`;
        const body = `本次共检测 ${results.length} 条书签，发现 ${offlineItems.length} 条无法访问：\n${preview}${more}\n\n可前往「系统设置 → 书签管理 → 仅看失效」一键清理或切换备用链接。`;
        if (cfg.tg_enabled && cfg.tg_bot_token.trim() && cfg.tg_chat_id.trim()) {
          sendTelegramPush(title, body, cfg).catch(() => {});
        }
        if (cfg.bark_enabled && cfg.bark_url.trim()) {
          sendBarkPush(title, body, cfg).catch(() => {});
        }
      }

      return { results, total: results.length, offlineCount: offlineItems.length };
    } finally {
      isCheckingAll = false;
    }
  }

  // 每小时检查一次是否到达定期死链巡检周期
  if (process.env.NODE_ENV !== 'test') {
    const deadLinkTimer = setInterval(() => {
      if (isCheckingAll) return;
      try {
        const cfg = getDeadLinkCheckSettings();
        if (!cfg.enabled) return;
        const lastMs = cfg.lastRunAt ? new Date(cfg.lastRunAt).getTime() : 0;
        const intervalMs = cfg.intervalDays * 24 * 3600 * 1000;
        if (!lastMs || Date.now() - lastMs >= intervalMs) {
          executeAllBookmarksCheck(true).catch(() => {});
        }
      } catch {}
    }, 3600_000);
    if (deadLinkTimer.unref) deadLinkTimer.unref();
  }

  const deadLinkSettingsSchema = z.object({
    enabled: z.boolean().optional(),
    intervalDays: z.number().int().min(1, '巡检间隔最少 1 天').max(30, '巡检间隔最多 30 天').optional(),
  });

  fastify.get('/api/bookmarks/check-settings', { preHandler: [requireAdmin] }, async () => {
    return { settings: getDeadLinkCheckSettings(), checking: isCheckingAll };
  });

  fastify.post('/api/bookmarks/check-settings', { preHandler: [requireAdmin] }, async (request, reply) => {
    const parsed = deadLinkSettingsSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '巡检配置无效' });
    }
    const cur = getDeadLinkCheckSettings();
    const nextEnabled = parsed.data.enabled !== undefined ? parsed.data.enabled : cur.enabled;
    const nextDays = parsed.data.intervalDays !== undefined ? parsed.data.intervalDays : cur.intervalDays;
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'deadlink_check_enabled',
      nextEnabled ? 'true' : 'false',
    ]);
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'deadlink_check_interval_days',
      String(nextDays),
    ]);
    saveDatabase();
    return { success: true, settings: getDeadLinkCheckSettings() };
  });

  fastify.post('/api/bookmarks/check-all', { preHandler: [requireAdmin] }, async (_request, reply) => {
    if (isCheckingAll) {
      return reply.status(409).send({ error: '正在执行全量连通性检测，请稍后再试' });
    }
    return executeAllBookmarksCheck(false);
  });
}
