import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import { existsSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'fs';
import { resolve, sep } from 'path';
import dbHelper, { saveDatabase, DATA_DIR } from '../db/index.js';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import {
  fetchSiteMeta,
  isSafeUrl,
  safeFetch,
  getBoundedResponseText,
} from '../services/meta-scraper.js';
import { recordSystemLog } from '../services/system-log-service.js';

const SOFTWARE_DIR = resolve(DATA_DIR, 'software');
if (!existsSync(SOFTWARE_DIR)) {
  mkdirSync(SOFTWARE_DIR, { recursive: true });
}

const MAX_SOFTWARE_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB
const SAFE_MEDIA_FILENAME_RE = /^[a-zA-Z0-9._-]{1,120}$/;

function isSafeHttpUrl(val: string): boolean {
  const s = (val || '').trim();
  if (!s) return true;
  if (/[\r\n"')]/.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function isSafeMediaOrHttpUrl(val: string): boolean {
  const s = (val || '').trim();
  if (!s) return true;
  if (/[\r\n"')]/.test(s) || s.includes('..')) return false;
  if (s.startsWith('/') && !s.startsWith('//')) return true;
  return isSafeHttpUrl(s);
}

function sniffSafeImage(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (
    buf.length >= 6 &&
    (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return { mime: 'image/gif', ext: '.gif' };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) {
    return { mime: 'image/x-icon', ext: '.ico' };
  }
  return null;
}

function mimeFromExt(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.ico')) return 'image/x-icon';
  return 'application/octet-stream';
}

const platformEnum = z.enum(['pc', 'android', 'ios', 'extension']);

const categoryCreateSchema = z.object({
  name: z.string().trim().min(1, '分类名称不能为空').max(40, '分类名称不能超过 40 字'),
  icon: z.string().trim().max(60).optional().default('AppWindow'),
  isPrivate: z.boolean().optional().default(false),
  parentId: z.number().int().positive().nullable().optional().default(null),
  sortOrder: z.number().int().min(0).max(99999).optional(),
});

const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  icon: z.string().trim().max(60).optional(),
  isPrivate: z.boolean().optional(),
  parentId: z.number().int().positive().nullable().optional(),
  sortOrder: z.number().int().min(0).max(99999).optional(),
});

const extraLinkSchema = z.object({
  label: z.string().trim().min(1).max(40),
  url: z.string().trim().min(1).max(2048).refine((v) => isSafeHttpUrl(v), '链接仅支持 http/https 协议'),
});

const softwareCreateSchema = z.object({
  name: z.string().trim().min(1, '软件名称不能为空').max(80, '软件名称不能超过 80 字'),
  summary: z.string().trim().max(240).optional().default(''),
  description: z.string().max(30000).optional().default(''),
  platforms: z
    .array(platformEnum)
    .min(1, '请至少选择一个支持平台')
    .max(4)
    .transform((arr) => Array.from(new Set(arr))),
  categoryId: z.number().int().positive().nullable().optional(),
  icon: z.string().trim().max(2048).refine(isSafeMediaOrHttpUrl, '图标链接格式不合法').optional().default(''),
  url: z.string().trim().max(2048).refine(isSafeHttpUrl, '官网/下载链接仅支持 http/https 协议').optional().default(''),
  links: z.array(extraLinkSchema).max(12).optional().default([]),
  images: z
    .array(z.string().trim().min(1).max(2048).refine(isSafeMediaOrHttpUrl, '图片链接格式不合法'))
    .max(12)
    .optional()
    .default([]),
  tags: z
    .array(z.string().trim().min(1).max(24))
    .max(10)
    .optional()
    .default([])
    .transform((arr) => Array.from(new Set(arr))),
  isPrivate: z.boolean().optional().default(false),
  sortOrder: z.number().int().min(0).max(99999).optional(),
});

const softwareUpdateSchema = softwareCreateSchema.partial();

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function hydrateSoftwareRow(row: any) {
  const platforms = safeJsonParse<string[]>(row.platforms, ['pc']).filter((p) =>
    p === 'pc' || p === 'android' || p === 'ios' || p === 'extension'
  );
  const links = safeJsonParse<Array<{ label: string; url: string }>>(row.links, []).filter(
    (l) => l && typeof l.label === 'string' && typeof l.url === 'string' && isSafeHttpUrl(l.url)
  );
  const images = safeJsonParse<string[]>(row.images, []).filter(
    (img) => typeof img === 'string' && isSafeMediaOrHttpUrl(img)
  );
  const tags = safeJsonParse<string[]>(row.tags, []).filter((t) => typeof t === 'string' && t.trim().length > 0);

  return {
    id: Number(row.id),
    name: String(row.name || ''),
    summary: String(row.summary || ''),
    description: String(row.description || ''),
    platforms: platforms.length > 0 ? platforms : ['pc'],
    category_id: row.category_id === null || row.category_id === undefined ? null : Number(row.category_id),
    category_name: row.category_name || null,
    icon: String(row.icon || ''),
    url: String(row.url || ''),
    links,
    images,
    tags,
    is_private: Number(row.is_private) === 1 ? 1 : 0,
    sort_order: Number(row.sort_order || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export default async function softwareRoutes(fastify: FastifyInstance): Promise<void> {
  // ==========================================
  // 1. 分类列表（公开访客仅见公开分类与公开软件计数）
  // ==========================================
  fastify.get('/api/software/categories', { preHandler: [optionalAuth] }, async (request: FastifyRequest) => {
    const isAuth = Boolean(request.user);
    const categories = isAuth
      ? dbHelper.all(
          `SELECT c.*,
                  (SELECT COUNT(*) FROM software_items s WHERE s.category_id = c.id) AS count
             FROM software_categories c
            ORDER BY c.parent_id IS NOT NULL ASC, c.sort_order ASC, c.id ASC`
        )
      : dbHelper.all(
          `SELECT c.*,
                  (SELECT COUNT(*) FROM software_items s WHERE s.category_id = c.id AND s.is_private = 0) AS count
             FROM software_categories c
             LEFT JOIN software_categories p ON c.parent_id = p.id
            WHERE c.is_private = 0 AND (p.id IS NULL OR p.is_private = 0)
            ORDER BY c.parent_id IS NOT NULL ASC, c.sort_order ASC, c.id ASC`
        );

    return { categories };
  });

  fastify.post(
    '/api/software/categories',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = categoryCreateSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
      }
      const { name, icon, isPrivate, parentId, sortOrder } = parsed.data;
      if (parentId !== null && parentId !== undefined) {
        const parentCat = dbHelper.get('SELECT id, parent_id FROM software_categories WHERE id = ?', [parentId]);
        if (!parentCat) {
          return reply.status(400).send({ error: '上级分类不存在' });
        }
        if (parentCat.parent_id !== null) {
          return reply.status(400).send({ error: '最多支持二级分类，不能在二级分类下继续嵌套' });
        }
      }
      let finalOrder = sortOrder;
      if (finalOrder === undefined) {
        const maxRow = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM software_categories');
        finalOrder = Number(maxRow?.max_sort || 0) + 1;
      }
      const res = dbHelper.run(
        `INSERT INTO software_categories (name, icon, sort_order, is_private, parent_id) VALUES (?, ?, ?, ?, ?)`,
        [name, icon, finalOrder, isPrivate ? 1 : 0, parentId ?? null]
      );
      saveDatabase();
      const category = dbHelper.get('SELECT * FROM software_categories WHERE id = ?', [res.lastInsertRowid]);
      return reply.status(201).send({ category });
    }
  );

  fastify.put(
    '/api/software/categories/reorder',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const schema = z.object({ ids: z.array(z.number().int().positive()).max(1000) });
      const parsed = schema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: '排序参数格式错误' });
      }
      dbHelper.transaction(() => {
        parsed.data.ids.forEach((id, idx) => {
          dbHelper.run('UPDATE software_categories SET sort_order = ? WHERE id = ?', [idx + 1, id]);
        });
      });
      saveDatabase();
      return { success: true };
    }
  );

  fastify.put(
    '/api/software/categories/:id',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const id = Number((request.params as any).id);
      if (!Number.isInteger(id) || id <= 0) {
        return reply.status(400).send({ error: '无效的分类 ID' });
      }
      const existing = dbHelper.get('SELECT * FROM software_categories WHERE id = ?', [id]);
      if (!existing) {
        return reply.status(404).send({ error: '分类不存在' });
      }
      const parsed = categoryUpdateSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
      }
      const d = parsed.data;
      const nextParentId = d.parentId !== undefined ? d.parentId : existing.parent_id;
      if (nextParentId !== null && nextParentId !== undefined) {
        if (nextParentId === id) {
          return reply.status(400).send({ error: '不能将分类设为自身的上级分类' });
        }
        const parentCat = dbHelper.get('SELECT id, parent_id FROM software_categories WHERE id = ?', [nextParentId]);
        if (!parentCat) {
          return reply.status(400).send({ error: '上级分类不存在' });
        }
        if (parentCat.parent_id !== null) {
          return reply.status(400).send({ error: '最多支持二级分类，不能继续嵌套' });
        }
      }
      dbHelper.run(
        `UPDATE software_categories
            SET name = ?, icon = ?, is_private = ?, parent_id = ?, sort_order = ?, updated_at = datetime('now')
          WHERE id = ?`,
        [
          d.name ?? existing.name,
          d.icon ?? existing.icon,
          d.isPrivate !== undefined ? (d.isPrivate ? 1 : 0) : existing.is_private,
          nextParentId ?? null,
          d.sortOrder ?? existing.sort_order,
          id,
        ]
      );
      saveDatabase();
      const category = dbHelper.get('SELECT * FROM software_categories WHERE id = ?', [id]);
      return { category };
    }
  );

  fastify.delete(
    '/api/software/categories/:id',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const id = Number((request.params as any).id);
      if (!Number.isInteger(id) || id <= 0) {
        return reply.status(400).send({ error: '无效的分类 ID' });
      }
      const existing = dbHelper.get('SELECT id FROM software_categories WHERE id = ?', [id]);
      if (!existing) {
        return reply.status(404).send({ error: '分类不存在' });
      }
      dbHelper.run('UPDATE software_categories SET parent_id = NULL WHERE parent_id = ?', [id]);
      dbHelper.run('UPDATE software_items SET category_id = NULL WHERE category_id = ?', [id]);
      dbHelper.run('DELETE FROM software_categories WHERE id = ?', [id]);
      saveDatabase();
      return { success: true };
    }
  );

  // ==========================================
  // 2. 软件图片上传与公私有隔离媒体访问
  // ==========================================
  fastify.post(
    '/api/software/upload',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const file = await request.file({ limits: { fileSize: MAX_SOFTWARE_IMAGE_BYTES } });
      if (!file) {
        return reply.status(400).send({ error: '请上传图片文件' });
      }
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of file.file) {
        total += chunk.length;
        if (total > MAX_SOFTWARE_IMAGE_BYTES) {
          return reply.status(413).send({ error: '图片大小不能超过 10MB' });
        }
        chunks.push(chunk);
      }
      const buf = Buffer.concat(chunks);
      const sniffed = sniffSafeImage(buf);
      if (!sniffed) {
        return reply.status(400).send({ error: '仅支持 PNG、JPG、GIF、WEBP 或 ICO 格式图片' });
      }

      if (!existsSync(SOFTWARE_DIR)) mkdirSync(SOFTWARE_DIR, { recursive: true });
      const filename = `${crypto.randomUUID()}${sniffed.ext}`;
      const fullPath = resolve(SOFTWARE_DIR, filename);
      if (!fullPath.startsWith(SOFTWARE_DIR + sep)) {
        return reply.status(400).send({ error: '非法存储路径' });
      }
      writeFileSync(fullPath, buf, { mode: 0o600 });

      return reply.status(201).send({
        url: `/api/software/media/${filename}`,
        filename,
        mimeType: sniffed.mime,
        size: buf.length,
      });
    }
  );

  fastify.get(
    '/api/software/media/:filename',
    { preHandler: [optionalAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const filename = String((request.params as any).filename || '');
      if (!SAFE_MEDIA_FILENAME_RE.test(filename) || filename.includes('..')) {
        return reply.status(400).send({ error: '非法文件名' });
      }
      const fullPath = resolve(SOFTWARE_DIR, filename);
      if (!fullPath.startsWith(SOFTWARE_DIR + sep) || !existsSync(fullPath)) {
        return reply.status(404).send({ error: '图片不存在' });
      }

      const st = statSync(fullPath);
      if (!st.isFile()) {
        return reply.status(404).send({ error: '图片不存在' });
      }

      const mediaUrl = `/api/software/media/${filename}`;
      const isAuth = Boolean(request.user);

      // 严格公私有隔离：未登录访客仅可访问被公开软件（且其分类及上级父分类均非私有）引用的图片
      if (!isAuth) {
        const publicRef = dbHelper.get(
          `SELECT s.id
             FROM software_items s
             LEFT JOIN software_categories c ON s.category_id = c.id
             LEFT JOIN software_categories pc ON c.parent_id = pc.id
            WHERE s.is_private = 0
              AND (c.id IS NULL OR c.is_private = 0)
              AND (pc.id IS NULL OR pc.is_private = 0)
              AND (s.icon = ? OR s.images LIKE ?)
            LIMIT 1`,
          [mediaUrl, `%${mediaUrl}%`]
        );
        if (!publicRef) {
          return reply.status(404).send({ error: '图片不存在' });
        }
      }

      const buf = readFileSync(fullPath);
      reply.header('Content-Type', mimeFromExt(filename));
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
      reply.header('Cache-Control', isAuth ? 'private, max-age=3600' : 'public, max-age=86400');
      return reply.send(buf);
    }
  );

  // ==========================================
  // 3. 软件推荐 CRUD 与筛选
  // ==========================================
  fastify.get('/api/software', { preHandler: [optionalAuth] }, async (request: FastifyRequest) => {
    const isAuth = Boolean(request.user);
    const query = (request.query || {}) as {
      platform?: string;
      categoryId?: string;
      q?: string;
    };

    const whereParts: string[] = [];
    const params: any[] = [];

    if (!isAuth) {
      whereParts.push('s.is_private = 0');
      whereParts.push('(c.id IS NULL OR c.is_private = 0)');
      whereParts.push('(pc.id IS NULL OR pc.is_private = 0)');
    }

    if (query.categoryId !== undefined && query.categoryId !== '' && query.categoryId !== 'all') {
      if (query.categoryId === 'uncategorized') {
        whereParts.push('s.category_id IS NULL');
      } else {
        const cid = Number(query.categoryId);
        if (Number.isInteger(cid) && cid > 0) {
          whereParts.push('(s.category_id = ? OR c.parent_id = ?)');
          params.push(cid, cid);
        }
      }
    }

    const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const rows = dbHelper.all(
      `SELECT s.*, c.name AS category_name
         FROM software_items s
         LEFT JOIN software_categories c ON s.category_id = c.id
         LEFT JOIN software_categories pc ON c.parent_id = pc.id
        ${whereSql}
        ORDER BY s.sort_order ASC, s.created_at DESC, s.id DESC`,
      params
    );

    let items = rows.map(hydrateSoftwareRow);

    const plat = (query.platform || '').trim().toLowerCase();
    if (plat === 'pc' || plat === 'android' || plat === 'ios' || plat === 'extension') {
      items = items.filter((item) => item.platforms.includes(plat));
    }

    const kw = (query.q || '').trim().toLowerCase();
    if (kw) {
      items = items.filter(
        (item) =>
          item.name.toLowerCase().includes(kw) ||
          item.summary.toLowerCase().includes(kw) ||
          item.description.toLowerCase().includes(kw) ||
          item.tags.some((t) => t.toLowerCase().includes(kw))
      );
    }

    return { items };
  });

  fastify.get(
    '/api/software/:id',
    { preHandler: [optionalAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const id = Number((request.params as any).id);
      if (!Number.isInteger(id) || id <= 0) {
        return reply.status(400).send({ error: '无效的软件 ID' });
      }
      const isAuth = Boolean(request.user);
      const row = dbHelper.get(
        `SELECT s.*, c.name AS category_name, c.is_private AS category_is_private, pc.is_private AS parent_is_private
           FROM software_items s
           LEFT JOIN software_categories c ON s.category_id = c.id
           LEFT JOIN software_categories pc ON c.parent_id = pc.id
          WHERE s.id = ?`,
        [id]
      );
      if (!row) {
        return reply.status(404).send({ error: '软件不存在' });
      }
      if (!isAuth && (Number(row.is_private) === 1 || Number(row.category_is_private) === 1 || Number(row.parent_is_private) === 1)) {
        return reply.status(404).send({ error: '软件不存在' });
      }
      return { item: hydrateSoftwareRow(row) };
    }
  );

  fastify.post(
    '/api/software',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = softwareCreateSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
      }
      const d = parsed.data;
      if (d.categoryId !== undefined && d.categoryId !== null) {
        const cat = dbHelper.get('SELECT id FROM software_categories WHERE id = ?', [d.categoryId]);
        if (!cat) {
          return reply.status(400).send({ error: '指定的软件分类不存在' });
        }
      }
      let finalOrder = d.sortOrder;
      if (finalOrder === undefined) {
        const maxRow = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM software_items');
        finalOrder = Number(maxRow?.max_sort || 0) + 1;
      }

      const res = dbHelper.run(
        `INSERT INTO software_items (
           name, summary, description, platforms, category_id, icon, url, links, images, tags, is_private, sort_order
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          d.name,
          d.summary,
          d.description,
          JSON.stringify(d.platforms),
          d.categoryId ?? null,
          d.icon,
          d.url,
          JSON.stringify(d.links),
          JSON.stringify(d.images),
          JSON.stringify(d.tags),
          d.isPrivate ? 1 : 0,
          finalOrder,
        ]
      );
      saveDatabase();

      const created = dbHelper.get(
        `SELECT s.*, c.name AS category_name
           FROM software_items s
           LEFT JOIN software_categories c ON s.category_id = c.id
          WHERE s.id = ?`,
        [res.lastInsertRowid]
      );
      return reply.status(201).send({ item: hydrateSoftwareRow(created) });
    }
  );

  fastify.put(
    '/api/software/reorder',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const schema = z.object({ ids: z.array(z.number().int().positive()).max(5000) });
      const parsed = schema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: '排序参数格式错误' });
      }
      dbHelper.transaction(() => {
        parsed.data.ids.forEach((id, idx) => {
          dbHelper.run('UPDATE software_items SET sort_order = ? WHERE id = ?', [idx + 1, id]);
        });
      });
      saveDatabase();
      return { success: true };
    }
  );

  fastify.put(
    '/api/software/:id',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const id = Number((request.params as any).id);
      if (!Number.isInteger(id) || id <= 0) {
        return reply.status(400).send({ error: '无效的软件 ID' });
      }
      const existing = dbHelper.get('SELECT * FROM software_items WHERE id = ?', [id]);
      if (!existing) {
        return reply.status(404).send({ error: '软件不存在' });
      }
      const parsed = softwareUpdateSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
      }
      const d = parsed.data;
      if (d.categoryId !== undefined && d.categoryId !== null) {
        const cat = dbHelper.get('SELECT id FROM software_categories WHERE id = ?', [d.categoryId]);
        if (!cat) {
          return reply.status(400).send({ error: '指定的软件分类不存在' });
        }
      }

      dbHelper.run(
        `UPDATE software_items
            SET name = ?, summary = ?, description = ?, platforms = ?, category_id = ?,
                icon = ?, url = ?, links = ?, images = ?, tags = ?, is_private = ?, sort_order = ?,
                updated_at = datetime('now')
          WHERE id = ?`,
        [
          d.name ?? existing.name,
          d.summary ?? existing.summary,
          d.description ?? existing.description,
          d.platforms ? JSON.stringify(d.platforms) : existing.platforms,
          d.categoryId !== undefined ? d.categoryId : existing.category_id,
          d.icon !== undefined ? d.icon : existing.icon,
          d.url !== undefined ? d.url : existing.url,
          d.links !== undefined ? JSON.stringify(d.links) : existing.links,
          d.images !== undefined ? JSON.stringify(d.images) : existing.images,
          d.tags !== undefined ? JSON.stringify(d.tags) : existing.tags,
          d.isPrivate !== undefined ? (d.isPrivate ? 1 : 0) : existing.is_private,
          d.sortOrder !== undefined ? d.sortOrder : existing.sort_order,
          id,
        ]
      );
      saveDatabase();

      const updated = dbHelper.get(
        `SELECT s.*, c.name AS category_name
           FROM software_items s
           LEFT JOIN software_categories c ON s.category_id = c.id
          WHERE s.id = ?`,
        [id]
      );
      return { item: hydrateSoftwareRow(updated) };
    }
  );

  fastify.delete(
    '/api/software/:id',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const id = Number((request.params as any).id);
      if (!Number.isInteger(id) || id <= 0) {
        return reply.status(400).send({ error: '无效的软件 ID' });
      }
      const existing = dbHelper.get('SELECT id FROM software_items WHERE id = ?', [id]);
      if (!existing) {
        return reply.status(404).send({ error: '软件不存在' });
      }
      dbHelper.run('DELETE FROM software_items WHERE id = ?', [id]);
      saveDatabase();
      return { success: true };
    }
  );

  // ==========================================
  // 4. AI 智能生成软件介绍 & 自动匹配分类/平台/标签
  // ==========================================
  const aiAnalyzeSchema = z.object({
    name: z.string().trim().max(120).optional().default(''),
    url: z.string().trim().max(2048).optional().default(''),
  });

  function extractCleanSoftwareName(inputName: string, metaTitle: string, rawUrl: string): string {
    if (inputName.trim()) return inputName.trim().slice(0, 60);
    // 优先识别 GitHub 仓库链接：https://github.com/owner/repo
    if (rawUrl) {
      try {
        const u = new URL(rawUrl);
        if (/^(?:www\.)?github\.com$/i.test(u.hostname)) {
          const segs = u.pathname.split('/').filter(Boolean);
          if (segs.length >= 2) {
            return segs[1].replace(/[-_]+/g, ' ').trim().slice(0, 60);
          }
        }
      } catch {}
    }
    if (metaTitle.trim()) {
      let cleaned = metaTitle.trim();
      // 去除 GitHub 前缀 "GitHub - owner/repo: desc"
      const ghMatch = cleaned.match(/^GitHub\s*[-–—:]\s*[^/\s]+\/([^:\s–—-]+)(?:[:：\-–—]|$)/i);
      if (ghMatch && ghMatch[1]) {
        return ghMatch[1].trim().slice(0, 60);
      }
      // 拆分标题主段并过滤泛化站点前缀
      const parts = cleaned
        .split(/\s*[-|–—·:：_｜]\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      const genericPrefix = /^(github|gitee|gitlab|home|首页|官网|下载|app store|google play|microsoft store)$/i;
      const picked = parts.find((p) => !genericPrefix.test(p) && p.length >= 2) || parts[0] || cleaned;
      cleaned = picked.replace(/(?:官方网站|官网|官方下载|最新版下载|免费下载|下载中心|App\s*Store)$/i, '').trim();
      if (cleaned) return cleaned.slice(0, 60);
    }
    if (rawUrl) {
      try {
        const host = new URL(rawUrl).hostname.replace(/^www\./i, '');
        const primary = host.split('.')[0];
        if (primary && primary.length >= 2) {
          return primary.charAt(0).toUpperCase() + primary.slice(1);
        }
        return host;
      } catch {}
    }
    return '未命名软件';
  }

  async function fetchRichPageContext(rawUrl: string): Promise<{
    title: string;
    description: string;
    excerpt: string;
  }> {
    let title = '';
    let description = '';
    let excerpt = '';
    try {
      const meta = await fetchSiteMeta(rawUrl);
      title = (meta.title || '').trim();
      description = (meta.description || '').trim();
    } catch {}

    // 补充抓取正文首段/H1/og:description，弥补纯 meta description 缺失或过短的问题
    try {
      const res = await safeFetch(
        rawUrl,
        {
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          },
          signal: AbortSignal.timeout(8000),
        },
        3
      );
      if (res.ok) {
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/xhtml')) {
          const html = await getBoundedResponseText(res, 128 * 1024);
          const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']{1,200})["']/i)?.[1]
            || html.match(/<meta[^>]+content=["']([^"']{1,200})["'][^>]+property=["']og:title["']/i)?.[1];
          const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']{1,500})["']/i)?.[1]
            || html.match(/<meta[^>]+content=["']([^"']{1,500})["'][^>]+property=["']og:description["']/i)?.[1];
          if (!title && ogTitle) title = ogTitle.trim();
          if (ogDesc && ogDesc.trim().length > description.length) description = ogDesc.trim();

          const h1s = Array.from(html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi))
            .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
            .filter((s) => s.length >= 2 && s.length <= 120)
            .slice(0, 2);

          const bodyOnly = html
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
            .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
            .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
            .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/gi, ' ')
            .replace(/&amp;/gi, '&')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/\s+/g, ' ')
            .trim();

          const pieces: string[] = [];
          if (h1s.length) pieces.push(`页面主标题: ${h1s.join(' / ')}`);
          if (bodyOnly) pieces.push(bodyOnly.slice(0, 700));
          excerpt = pieces.join('\n').slice(0, 850);
        } else {
          try { await res.body?.cancel(); } catch {}
        }
      } else {
        try { await res.body?.cancel(); } catch {}
      }
    } catch {}

    return { title, description, excerpt };
  }

  function parseLlmJsonSafely(rawContent: string): Record<string, any> | null {
    let text = String(rawContent || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace < 0 || lastBrace <= firstBrace) return null;
    text = text.slice(firstBrace, lastBrace + 1);

    try {
      return JSON.parse(text);
    } catch {}

    // 修复 LLM 在 JSON 字符串值内直接输出裸换行符或尾部逗号导致的解析失败
    let repaired = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (escaped) {
        repaired += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        repaired += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        repaired += ch;
        continue;
      }
      if (inString && ch === '\n') {
        repaired += '\\n';
        continue;
      }
      if (inString && ch === '\r') {
        continue;
      }
      repaired += ch;
    }
    repaired = repaired.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(repaired);
    } catch {
      return null;
    }
  }

  function inferPlatformsHeuristic(text: string, rawUrl: string): Array<'pc' | 'android' | 'ios' | 'extension'> {
    const hay = `${text} ${rawUrl}`.toLowerCase();
    const out: Array<'pc' | 'android' | 'ios' | 'extension'> = [];
    if (/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org|microsoftedge\.microsoft\.com\/addons|浏览器插件|浏览器扩展|chrome\s*extension|userscript)/i.test(hay)) {
      out.push('extension');
    }
    if (/(windows|macos|mac\b|linux|desktop|pc|exe|dmg|appimage|桌面|电脑)/i.test(hay)) {
      out.push('pc');
    }
    if (/(android|play\.google\.com|apk|安卓|f-droid|coolapk)/i.test(hay)) {
      out.push('android');
    }
    if (/(apps\.apple\.com|\bios\b|iphone|ipad|app store|testflight)/i.test(hay)) {
      out.push('ios');
    }
    if (out.length === 0) {
      if (/chromewebstore\.google\.com|addons\.mozilla\.org/i.test(rawUrl)) out.push('extension');
      else if (/apps\.apple\.com/i.test(rawUrl)) out.push('ios');
      else if (/play\.google\.com/i.test(rawUrl)) out.push('android');
      else out.push('pc');
    }
    return Array.from(new Set(out));
  }

  function matchCategoryHeuristic(
    text: string,
    cats: Array<{ id: number; name: string; parent_id: number | null; fullPath: string }>
  ): { id: number; name: string; fullPath: string } | null {
    if (!cats.length) return null;
    // 剔除通用托管平台域名（如 github.com / gitee.com），避免任何开源软件因包含 "git" 被误判为开发编程
    const hay = text
      .replace(/https?:\/\/(?:www\.)?(?:github|gitlab|gitee|sourceforge)\.[a-z.]+\//gi, ' ')
      .toLowerCase();
    // 优先匹配二级分类，再回退一级分类
    const sorted = [...cats].sort((a, b) => (b.parent_id ? 1 : 0) - (a.parent_id ? 1 : 0));

    const rules: Array<{ keywords: RegExp; catMatch: RegExp }> = [
      { keywords: /(clash|v2ray|sing-box|shadowrocket|loon|surge|quantumult|mihomo|flclash|\bvpn\b|proxy|tailscale|zerotier|代理|翻墙|科学上网|抓包|测速)/i, catMatch: /(网络|代理|科学|VPN|抓包)/i },
      { keywords: /(vlc|potplayer|iina|\bmpv\b|spotify|music|plex|emby|jellyfin|video|audio|影音|播放|音乐|视频|漫画|阅读|听歌|追剧)/i, catMatch: /(影音|娱乐|媒体|播放|音乐|视频|阅读)/i },
      { keywords: /(figma|photoshop|blender|canva|illustrator|snipaste|pixpin|design|draw|设计|修图|截图|绘图|创意|图片|剪辑)/i, catMatch: /(设计|创意|截图|图片|影音)/i },
      { keywords: /(bitwarden|1password|keepass|veracrypt|\b2fa\b|\bgpg\b|privacy|security|密码|安全|加密|隐私|杀毒|认证)/i, catMatch: /(安全|隐私|密码)/i },
      { keywords: /(notion|obsidian|raycast|alfred|typora|\bwps\b|office|todo|calendar|mail|办公|笔记|效率|文档|日程|待办|翻译|输入法)/i, catMatch: /(效率|办公|笔记|文档)/i },
      { keywords: /(everything|7-zip|7zip|listary|powertoys|bandizip|uninstall|clean|disk|sync|download|aria2|\bidm\b|motrix|工具|压缩|清理|磁盘|系统|下载|文件)/i, catMatch: /(系统|工具|下载|实用)/i },
      { keywords: /(ollama|cherry studio|chatbox|chatgpt|claude|gemini|deepseek|\bllm\b|大模型|人工智能)/i, catMatch: /(AI|智能|效率)/i },
      { keywords: /(vscode|visual studio|\bgit\b|docker|\bide\b|terminal|\bssh\b|postman|cursor|python|nodejs|编程|开发|代码|终端|数据库|调试)/i, catMatch: /(开发|编程|代码|终端)/i },
    ];
    for (const rule of rules) {
      if (rule.keywords.test(hay)) {
        const hit = sorted.find((c) => rule.catMatch.test(c.name) || rule.catMatch.test(c.fullPath));
        if (hit) return hit;
      }
    }
    const direct = sorted.find((c) => c.name && hay.includes(c.name.toLowerCase()));
    if (direct) return direct;
    return sorted.find((c) => /其他|精选|常用|工具/.test(c.name)) || sorted[0];
  }

  fastify.post(
    '/api/software/ai-analyze',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = aiAnalyzeSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: '参数验证失败' });
      }
      const inputName = parsed.data.name.trim();
      const inputUrl = parsed.data.url.trim();
      if (!inputName && !inputUrl) {
        return reply.status(400).send({ error: '请至少填写软件名称或官网/下载链接' });
      }
      if (inputUrl && (!isSafeHttpUrl(inputUrl) || !isSafeUrl(inputUrl))) {
        return reply.status(400).send({ error: '链接不合法或指向受保护的内网地址' });
      }

      const rawCategories = dbHelper.all(
        'SELECT id, name, parent_id FROM software_categories ORDER BY parent_id IS NOT NULL ASC, sort_order ASC, id ASC'
      ) as Array<{ id: number; name: string; parent_id: number | null }>;

      const parentNameMap = new Map<number, string>();
      for (const c of rawCategories) {
        if (!c.parent_id) parentNameMap.set(c.id, c.name);
      }
      const categories = rawCategories.map((c) => ({
        ...c,
        fullPath: c.parent_id && parentNameMap.has(c.parent_id)
          ? `${parentNameMap.get(c.parent_id)} / ${c.name}`
          : c.name,
      }));

      let metaTitle = '';
      let metaDesc = '';
      let pageExcerpt = '';
      let suggestedIcon = '';
      if (inputUrl) {
        suggestedIcon = `/api/favicon?url=${encodeURIComponent(inputUrl)}`;
        if (process.env.NODE_ENV !== 'test') {
          const ctx = await fetchRichPageContext(inputUrl);
          metaTitle = ctx.title;
          metaDesc = ctx.description;
          pageExcerpt = ctx.excerpt;
        }
      }

      const resolvedName = extractCleanSoftwareName(inputName, metaTitle, inputUrl);
      const combinedContext = `${resolvedName} ${metaTitle} ${metaDesc} ${pageExcerpt.slice(0, 300)} ${inputUrl}`;
      const heuristicCat = matchCategoryHeuristic(combinedContext, categories);
      const heuristicPlatforms = inferPlatformsHeuristic(combinedContext, inputUrl);

      const fallbackResult = {
        name: resolvedName,
        summary: (metaDesc || `${resolvedName} — 实用精选软件工具`).slice(0, 90),
        description: metaDesc
          ? `### 核心用途\n${metaDesc}\n\n### 主要亮点\n- 功能聚焦、界面直观，适合日常高频使用\n- 建议前往官网获取最新稳定版本`
          : `### 核心用途\n**${resolvedName}** 是一款实用高效的软件工具。\n\n### 主要亮点\n- 上手简单，可满足对应场景下的日常需求\n- 建议在详情页补充自定义使用技巧与截图`,
        categoryId: heuristicCat ? heuristicCat.id : null,
        categoryName: heuristicCat ? heuristicCat.fullPath : null,
        platforms: heuristicPlatforms,
        tags: heuristicCat ? [heuristicCat.name.slice(0, 8), '精选'] : ['精选'],
        icon: suggestedIcon,
      };

      // 测试环境直接返回确定性智能兜底结果
      if (process.env.NODE_ENV === 'test') {
        return { source: 'fallback', result: fallbackResult };
      }

      let fallbackReason = '';
      try {
        const apiKeyRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'") as { value?: string } | undefined;
        if (!apiKeyRow?.value) {
          fallbackReason = '未配置 AI API Key';
          return { source: 'fallback', fallbackReason, result: fallbackResult };
        }
        const baseUrlRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'base_url'") as { value?: string } | undefined;
        const bookmarkModelRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'bookmark_model'") as { value?: string } | undefined;
        const writingModelRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'writing_model'") as { value?: string } | undefined;
        const modelRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'model'") as { value?: string } | undefined;
        const availableModelsRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'available_models'") as { value?: string } | undefined;

        let availableList: string[] = [];
        try {
          if (availableModelsRow?.value) availableList = JSON.parse(availableModelsRow.value);
        } catch {}

        const cleanBaseUrl = (baseUrlRow?.value || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
        const chatUrl = cleanBaseUrl.endsWith('/chat/completions')
          ? cleanBaseUrl
          : cleanBaseUrl.endsWith('/v1')
            ? `${cleanBaseUrl}/chat/completions`
            : `${cleanBaseUrl}/v1/chat/completions`;
        const model =
          bookmarkModelRow?.value?.trim() ||
          writingModelRow?.value?.trim() ||
          modelRow?.value?.trim() ||
          availableList[0] ||
          '';
        if (!model || !isSafeUrl(chatUrl)) {
          fallbackReason = !model ? '未选择可用 AI 模型' : 'AI API 地址不合法';
          return { source: 'fallback', fallbackReason, result: fallbackResult };
        }

        const catListText =
          categories
            .map((c) => `ID=${c.id} | ${c.fullPath}${c.parent_id ? ' [二级分类]' : ' [一级分类]'}`)
            .join('\n') || '（暂无分类）';

        const systemPrompt = [
          '你是资深软件评测编辑与产品顾问。你的任务是根据用户提供的软件名称、官网/GitHub 链接及页面内容，提炼出让普通用户「一眼看懂这个软件是干啥的」的高质量纯简体中文软件推荐信息，并精准匹配最合适的分类。',
          '',
          '【严格要求】',
          '1. 所有文本字段（summary、description、tags）必须使用流畅地道的【纯简体中文】（专有名词如 Windows/macOS/Docker/Markdown 可保留英文）。若原始页面是英文或抓取内容不全，请结合你的软件知识库准确识别并中文介绍！',
          '2. name（软件名称）：给出最准确、简洁的官方产品名（如 "Clash Verge Rev"、"Raycast"、"PotPlayer"、"Everything"），严禁包含 "GitHub -"、"官网"、"官方下载"、"首页" 等冗余词。',
          '3. summary（一句话核心用途，22~55字）：必须直白清晰地说出「这是什么软件 + 解决什么问题 + 最大亮点」，不要写空洞套话（例如写“Windows 下极速本地文件搜索引擎，毫秒级实时检索全盘文件”，而不是“一款实用高效的软件工具”）。',
          '4. description（Markdown 详细介绍，150~350字）：必须用换行符 \\n 分段，结构清晰包含：### 核心用途、### 主要亮点（3~4条具体功能点）、### 适用场景。',
          '5. categoryId（所属分类数字 ID）：必须严格从给定的「可选分类列表」中挑选最精准的一项！若存在匹配的 [二级分类]，优先选择更具体的 [二级分类] 而不是笼统的一级分类；同时输出对应的 categoryName。',
          '6. platforms：准确判断该软件实际支持的平台数组，仅限 "pc" (Windows/桌面端) / "ios" / "android" / "extension" (浏览器插件)，至少 1 项。',
          '7. 仅输出合法 JSON 对象，禁止包裹 markdown 代码块，禁止输出任何思考过程或额外文字。',
        ].join('\n');

        const userPrompt = [
          '请输出严格 JSON：',
          '{"name":"软件本名","summary":"22~55字直白说明核心用途的一句话介绍","description":"### 核心用途\\n...\\n\\n### 主要亮点\\n- ...\\n- ...\\n\\n### 适用场景\\n...","categoryId":123,"categoryName":"匹配分类名","platforms":["pc"],"tags":["开源","免费","效率"]}',
          '',
          `可选分类列表：\n${catListText}`,
          '',
          '待分析软件信息：',
          `- 用户输入名称: ${inputName || '（未填，请根据链接和页面内容准确识别软件官方名）'}`,
          `- 官网/项目链接: ${inputUrl || '（未填）'}`,
          `- 抓取页面标题: ${metaTitle || '无'}`,
          `- 抓取页面描述: ${metaDesc || '无'}`,
          pageExcerpt ? `- 页面正文摘录: ${pageExcerpt}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const aiRes = await safeFetch(
          chatUrl,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKeyRow.value}`,
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt },
              ],
              temperature: 0.2,
              max_tokens: 1500,
            }),
            signal: AbortSignal.timeout(25000),
          },
          0
        );

        if (!aiRes.ok) {
          const errSnippet = await getBoundedResponseText(aiRes, 2048).catch(() => '');
          fallbackReason = `AI 接口返回 HTTP ${aiRes.status}`;
          recordSystemLog({
            category: 'runtime',
            level: 'warn',
            action: 'software_ai_analyze',
            title: `软件 AI 分析降级 (${resolvedName})`,
            detail: `${fallbackReason} | 模型: ${model} | ${errSnippet.slice(0, 200)}`,
          });
          return { source: 'fallback', fallbackReason, result: fallbackResult };
        }

        const rawText = await getBoundedResponseText(aiRes, 256 * 1024);
        const aiJson = JSON.parse(rawText);
        const content: string = aiJson?.choices?.[0]?.message?.content || '';
        const parsedAi = parseLlmJsonSafely(content);
        if (!parsedAi) {
          fallbackReason = 'AI 返回格式非标准 JSON';
          recordSystemLog({
            category: 'runtime',
            level: 'warn',
            action: 'software_ai_analyze',
            title: `软件 AI 分析解析失败 (${resolvedName})`,
            detail: `模型: ${model} | 原始片段: ${content.slice(0, 240)}`,
          });
          return { source: 'fallback', fallbackReason, result: fallbackResult };
        }

        const validCatIds = new Set(categories.map((c) => c.id));
        let finalCatId: number | null = null;
        if (parsedAi.categoryId !== undefined && parsedAi.categoryId !== null && parsedAi.categoryId !== '') {
          const cid = Number(parsedAi.categoryId);
          if (Number.isInteger(cid) && validCatIds.has(cid)) {
            finalCatId = cid;
          }
        }
        if (finalCatId === null && typeof parsedAi.categoryName === 'string' && parsedAi.categoryName.trim()) {
          const rawCatName = parsedAi.categoryName.trim().toLowerCase();
          const leafName = rawCatName.split(/[/>｜|]/).pop()?.trim() || rawCatName;
          const byExact =
            categories.find((c) => c.fullPath.toLowerCase() === rawCatName) ||
            categories.find((c) => c.name.toLowerCase() === leafName) ||
            categories.find(
              (c) =>
                c.name.toLowerCase().includes(leafName) ||
                leafName.includes(c.name.toLowerCase())
            );
          if (byExact) finalCatId = byExact.id;
        }
        if (finalCatId === null) {
          // 结合 AI 新生成的名称与简介再次跑启发式匹配，大幅提高无 ID 时的命中率
          const aiContext = `${parsedAi.name || ''} ${parsedAi.summary || ''} ${parsedAi.description || ''} ${(parsedAi.tags || []).join(' ')}`;
          const secondHeuristic = matchCategoryHeuristic(aiContext, categories);
          finalCatId = secondHeuristic ? secondHeuristic.id : fallbackResult.categoryId;
        }
        const finalCat = categories.find((c) => c.id === finalCatId) || null;

        const aiPlatforms = Array.isArray(parsedAi.platforms)
          ? Array.from(
              new Set(
                parsedAi.platforms
                  .map((p: unknown) => String(p || '').toLowerCase().trim())
                  .filter((p: string): p is 'pc' | 'android' | 'ios' | 'extension' =>
                    p === 'pc' || p === 'android' || p === 'ios' || p === 'extension'
                  )
              )
            )
          : [];

        const aiTags = Array.isArray(parsedAi.tags)
          ? Array.from(
              new Set(
                parsedAi.tags
                  .map((t: unknown) => String(t || '').trim().replace(/^#/, '').slice(0, 20))
                  .filter(Boolean)
              )
            ).slice(0, 6)
          : fallbackResult.tags;

        const aiName =
          typeof parsedAi.name === 'string' && parsedAi.name.trim()
            ? parsedAi.name.trim().slice(0, 80)
            : fallbackResult.name;
        const aiSummary =
          typeof parsedAi.summary === 'string' && parsedAi.summary.trim()
            ? parsedAi.summary.trim().slice(0, 240)
            : fallbackResult.summary;
        const aiDescription =
          typeof parsedAi.description === 'string' && parsedAi.description.trim()
            ? parsedAi.description.replace(/\\n/g, '\n').trim().slice(0, 10000)
            : fallbackResult.description;

        return {
          source: 'ai',
          result: {
            name: aiName,
            summary: aiSummary,
            description: aiDescription,
            categoryId: finalCat ? finalCat.id : null,
            categoryName: finalCat ? finalCat.fullPath : null,
            platforms: aiPlatforms.length > 0 ? aiPlatforms : fallbackResult.platforms,
            tags: aiTags.length > 0 ? aiTags : fallbackResult.tags,
            icon: suggestedIcon,
          },
        };
      } catch (err: any) {
        fallbackReason = err?.message || 'AI 请求超时或网络异常';
        recordSystemLog({
          category: 'runtime',
          level: 'warn',
          action: 'software_ai_analyze',
          title: `软件 AI 分析异常 (${resolvedName})`,
          detail: fallbackReason,
        });
        return { source: 'fallback', fallbackReason, result: fallbackResult };
      }
    }
  );
}
