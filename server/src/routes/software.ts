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

const platformEnum = z.enum(['pc', 'android', 'ios']);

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
    .max(3)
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
    p === 'pc' || p === 'android' || p === 'ios'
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
    if (plat === 'pc' || plat === 'android' || plat === 'ios') {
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

  function inferPlatformsHeuristic(text: string, rawUrl: string): Array<'pc' | 'android' | 'ios'> {
    const hay = `${text} ${rawUrl}`.toLowerCase();
    const out: Array<'pc' | 'android' | 'ios'> = [];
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
      if (/apps\.apple\.com/i.test(rawUrl)) out.push('ios');
      else if (/play\.google\.com/i.test(rawUrl)) out.push('android');
      else out.push('pc');
    }
    return Array.from(new Set(out));
  }

  function matchCategoryHeuristic(
    text: string,
    cats: Array<{ id: number; name: string }>
  ): { id: number; name: string } | null {
    if (!cats.length) return null;
    const hay = text.toLowerCase();
    const rules: Array<{ keywords: RegExp; catMatch: RegExp }> = [
      { keywords: /(vscode|code|git|docker|ide|terminal|ssh|api|postman|cursor|python|node|dev|编程|开发|代码|终端)/i, catMatch: /(开发|编程)/ },
      { keywords: /(clash|v2ray|sing-box|shadowrocket|loon|surge|quantumult|vpn|proxy|tailscale|zerotier|代理|网络|抓包|测速)/i, catMatch: /(网络|代理)/ },
      { keywords: /(vlc|potplayer|iina|mpv|spotify|music|plex|emby|jellyfin|video|audio|影音|播放|音乐|视频|漫画|阅读)/i, catMatch: /(影音|娱乐|媒体)/ },
      { keywords: /(figma|photoshop|blender|canva|illustrator|snipaste|pixpin|design|draw|设计|修图|截图|绘图|创意)/i, catMatch: /(设计|创意)/ },
      { keywords: /(bitwarden|1password|keepass|veracrypt|auth|2fa|gpg|privacy|security|密码|安全|加密|隐私|杀毒)/i, catMatch: /(安全|隐私)/ },
      { keywords: /(notion|obsidian|raycast|alfred|typora|wps|office|todo|calendar|mail|办公|笔记|效率|文档|日程|待办)/i, catMatch: /(效率|办公)/ },
      { keywords: /(everything|7-zip|7zip|listary|powertoys|bandizip|uninstall|clean|disk|sync|工具|压缩|清理|磁盘|系统)/i, catMatch: /(系统|工具)/ },
    ];
    for (const rule of rules) {
      if (rule.keywords.test(hay)) {
        const hit = cats.find((c) => rule.catMatch.test(c.name));
        if (hit) return hit;
      }
    }
    // 兜底尝试按分类名直接包含匹配，最后回退到「其他精选」或首个分类
    const direct = cats.find((c) => c.name && hay.includes(c.name.toLowerCase()));
    if (direct) return direct;
    return cats.find((c) => /其他|精选/.test(c.name)) || cats[0];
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

      const categories = dbHelper.all(
        'SELECT id, name FROM software_categories ORDER BY sort_order ASC, id ASC'
      ) as Array<{ id: number; name: string }>;

      let metaTitle = '';
      let metaDesc = '';
      let suggestedIcon = '';
      if (inputUrl) {
        suggestedIcon = `/api/favicon?url=${encodeURIComponent(inputUrl)}`;
        if (process.env.NODE_ENV !== 'test') {
          try {
            const meta = await fetchSiteMeta(inputUrl);
            metaTitle = (meta.title || '').trim();
            metaDesc = (meta.description || '').trim();
          } catch {
            // 抓取失败不影响 AI/规则分析
          }
        }
      }

      const resolvedName =
        inputName ||
        metaTitle.split(/[-|–—·:：]/)[0].trim().slice(0, 60) ||
        (() => {
          try {
            return new URL(inputUrl).hostname.replace(/^www\./i, '');
          } catch {
            return '未命名软件';
          }
        })();

      const combinedContext = `${resolvedName} ${metaTitle} ${metaDesc} ${inputUrl}`;
      const heuristicCat = matchCategoryHeuristic(combinedContext, categories);
      const heuristicPlatforms = inferPlatformsHeuristic(combinedContext, inputUrl);

      const fallbackResult = {
        name: resolvedName,
        summary: (metaDesc || `${resolvedName} —— 实用精选软件推荐`).slice(0, 80),
        description: metaDesc
          ? `### 软件简介\n${metaDesc}\n\n### 推荐亮点\n- 界面简洁易用，适合日常高频使用\n- 建议前往官网获取最新稳定版本`
          : `### 软件简介\n**${resolvedName}** 是一款实用高效的软件工具。\n\n### 推荐亮点\n- 核心功能聚焦，上手成本低\n- 可在详情页补充自定义使用技巧与截图`,
        categoryId: heuristicCat ? heuristicCat.id : null,
        categoryName: heuristicCat ? heuristicCat.name : null,
        platforms: heuristicPlatforms,
        tags: heuristicCat ? [heuristicCat.name.slice(0, 8), '精选'] : ['精选'],
        icon: suggestedIcon,
      };

      // 测试环境或未配置 AI Key 时直接返回确定性智能兜底结果
      if (process.env.NODE_ENV === 'test') {
        return { source: 'fallback', result: fallbackResult };
      }

      try {
        const apiKeyRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'") as { value?: string } | undefined;
        if (!apiKeyRow?.value) {
          return { source: 'fallback', result: fallbackResult };
        }
        const baseUrlRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'base_url'") as { value?: string } | undefined;
        const bookmarkModelRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'bookmark_model'") as { value?: string } | undefined;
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
        const model = bookmarkModelRow?.value?.trim() || modelRow?.value?.trim() || availableList[0] || '';
        if (!model || !isSafeUrl(chatUrl)) {
          return { source: 'fallback', result: fallbackResult };
        }

        const catListText = categories.map((c) => `${c.id}: ${c.name}`).join('\n') || '（暂无分类）';
        const prompt = [
          '你是资深软件评测编辑。请根据用户提供的软件名称、官网链接及抓取到的页面元信息，生成中文软件推荐资料，并从给定的分类列表中挑选最匹配的一个分类。',
          '请严格输出合法的 JSON 对象（不要用 markdown 代码块包裹，不要输出多余说明），字段如下：',
          '{',
          '  "name": "规范简洁的软件名称（若已提供名称则保留或微调）",',
          '  "summary": "一句话亮点简介，15~45字，客观精炼",',
          '  "description": "Markdown 格式详细介绍，包含核心特点与适用场景，100~280字",',
          '  "categoryId": 分类数字ID（必须从下方列表选择，无合适则为 null）,',
          '  "platforms": ["pc" / "android" / "ios" 中该软件实际支持的平台，至少1个],',
          '  "tags": ["2~4个简短中文标签，如开源、免费、效率"]',
          '}',
          '',
          `可选分类列表：\n${catListText}`,
          '',
          `输入信息：\n- 软件名称: ${inputName || '（未填，请根据链接与元信息推断）'}\n- 链接: ${inputUrl || '（未填）'}\n- 页面标题: ${metaTitle || '无'}\n- 页面描述: ${metaDesc || '无'}`,
        ].join('\n');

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
              messages: [{ role: 'user', content: prompt }],
              temperature: 0.3,
              max_tokens: 700,
            }),
            signal: AbortSignal.timeout(15000),
          },
          0
        );

        if (!aiRes.ok) {
          return { source: 'fallback', result: fallbackResult };
        }

        const rawText = await getBoundedResponseText(aiRes, 128 * 1024);
        const aiJson = JSON.parse(rawText);
        let content: string = aiJson?.choices?.[0]?.message?.content || '';
        content = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          return { source: 'fallback', result: fallbackResult };
        }
        const parsedAi = JSON.parse(jsonMatch[0]);

        const validCatIds = new Set(categories.map((c) => c.id));
        let finalCatId: number | null = null;
        if (parsedAi.categoryId !== undefined && parsedAi.categoryId !== null) {
          const cid = Number(parsedAi.categoryId);
          if (Number.isInteger(cid) && validCatIds.has(cid)) {
            finalCatId = cid;
          }
        }
        if (finalCatId === null && typeof parsedAi.categoryName === 'string') {
          const byName = categories.find((c) => c.name === parsedAi.categoryName.trim());
          if (byName) finalCatId = byName.id;
        }
        if (finalCatId === null) {
          finalCatId = fallbackResult.categoryId;
        }
        const finalCat = categories.find((c) => c.id === finalCatId) || null;

        const aiPlatforms = Array.isArray(parsedAi.platforms)
          ? Array.from(
              new Set(
                parsedAi.platforms
                  .map((p: unknown) => String(p || '').toLowerCase().trim())
                  .filter((p: string): p is 'pc' | 'android' | 'ios' =>
                    p === 'pc' || p === 'android' || p === 'ios'
                  )
              )
            )
          : [];

        const aiTags = Array.isArray(parsedAi.tags)
          ? Array.from(
              new Set(
                parsedAi.tags
                  .map((t: unknown) => String(t || '').trim().slice(0, 20))
                  .filter(Boolean)
              )
            ).slice(0, 6)
          : fallbackResult.tags;

        return {
          source: 'ai',
          result: {
            name: typeof parsedAi.name === 'string' && parsedAi.name.trim() ? parsedAi.name.trim().slice(0, 80) : fallbackResult.name,
            summary: typeof parsedAi.summary === 'string' && parsedAi.summary.trim() ? parsedAi.summary.trim().slice(0, 240) : fallbackResult.summary,
            description:
              typeof parsedAi.description === 'string' && parsedAi.description.trim()
                ? parsedAi.description.trim().slice(0, 10000)
                : fallbackResult.description,
            categoryId: finalCat ? finalCat.id : null,
            categoryName: finalCat ? finalCat.name : null,
            platforms: aiPlatforms.length > 0 ? aiPlatforms : fallbackResult.platforms,
            tags: aiTags.length > 0 ? aiTags : fallbackResult.tags,
            icon: suggestedIcon,
          },
        };
      } catch {
        return { source: 'fallback', result: fallbackResult };
      }
    }
  );
}
