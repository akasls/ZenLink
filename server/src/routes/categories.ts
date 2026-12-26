import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth, optionalAuth, isAdminUser } from '../middleware/auth.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';

export default async function categoryRoutes(fastify: FastifyInstance): Promise<void> {
  // 分类列表版本化内存热缓存
  let cachedCatVersion = -1;
  const categoryListHotCache = new Map<string, any[]>();

  // --- 获取分类列表 ---

  fastify.get('/api/categories', { preHandler: [optionalAuth] }, async (request, reply) => {
    const user = (request as any).user;
    const isAdmin = isAdminUser(user);
    const isMember = Boolean(user && !isAdmin);
    const scopeKey = isAdmin ? `admin:${user.userId}` : isMember ? `member:${user.userId}` : 'public';
    const etag = buildWeakEtag('categories', scopeKey);
    reply.header('ETag', etag);
    reply.header('Vary', 'Cookie, Authorization');
    reply.header('Cache-Control', user ? 'private, no-cache' : 'public, max-age=60, must-revalidate');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    const ver = getCacheVersion('categories');
    if (cachedCatVersion !== ver) {
      categoryListHotCache.clear();
      cachedCatVersion = ver;
    }
    const cached = categoryListHotCache.get(scopeKey);
    if (cached) {
      return { categories: cached };
    }

    let sql = 'SELECT c.* FROM categories c';
    let params: any[] = [];
    if (isAdmin) {
      sql += ' WHERE (c.owner_id IS NULL OR c.owner_id = ?)';
      params = [user.userId];
    } else if (isMember) {
      sql += ' LEFT JOIN categories p ON c.parent_id = p.id WHERE (c.owner_id = ?) OR (c.is_private = 0 AND COALESCE(p.is_private, 0) = 0 AND (c.owner_id IS NULL OR c.owner_id = 1))';
      params = [user.userId];
    } else {
      sql += ' LEFT JOIN categories p ON c.parent_id = p.id WHERE c.is_private = 0 AND COALESCE(p.is_private, 0) = 0 AND (c.owner_id IS NULL OR c.owner_id = 1)';
    }
    sql += ' ORDER BY c.sort_order ASC, c.created_at ASC';

    const categories = dbHelper.all(sql, params);
    if (categoryListHotCache.size >= 32) {
      const oldest = categoryListHotCache.keys().next().value;
      if (oldest) categoryListHotCache.delete(oldest);
    }
    categoryListHotCache.set(scopeKey, categories);
    return { categories };
  });

  // --- 创建分类 ---

  const createCategorySchema = z.object({
    name: z.string().trim().min(1, '分类名称不能为空').max(50),
    icon: z.string().max(100).optional().default('pi pi-folder'),
    isPrivate: z.boolean().optional().default(false),
    parentId: z.number().int().positive().optional().nullable(),
  });

  fastify.post('/api/categories', { preHandler: [requireAuth] }, async (request, reply) => {
    try {
      const body = createCategorySchema.parse(request.body);

      const caller = (request as any).user;
      const admin = isAdminUser(caller);

      if (body.parentId) {
        const parent = dbHelper.get('SELECT id, parent_id, owner_id FROM categories WHERE id = ?', [body.parentId]);
        if (!parent) {
          return reply.status(400).send({ error: '指定的上级分类不存在' });
        }
        if (!admin && parent.owner_id !== caller.userId) {
          return reply.status(403).send({ error: '无权在他人分类下创建子分类' });
        }
        if (parent.parent_id !== null) {
          return reply.status(400).send({ error: '最多支持两级分类嵌套，不能在二级分类下继续建子分类' });
        }
      }

      const maxSort = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM categories');
      const sortOrder = (maxSort?.max_sort || 0) + 1;

      const ownerId = admin ? null : caller.userId;
      const result = dbHelper.run(
        'INSERT INTO categories (name, icon, is_private, parent_id, sort_order, owner_id) VALUES (?, ?, ?, ?, ?, ?)',
        [body.name, body.icon, body.isPrivate ? 1 : 0, body.parentId || null, sortOrder, ownerId]
      );

      bumpCacheVersion('categories');
      saveDatabase();

      const category = dbHelper.get('SELECT * FROM categories WHERE id = ?', [result.lastInsertRowid]);
      return reply.status(201).send({ category });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.status(400).send({ error: '参数验证失败', details: error.issues });
      }
      throw error;
    }
  });

  // --- 更新分类 ---

  const updateCategorySchema = z.object({
    name: z.string().trim().min(1).max(50).optional(),
    icon: z.string().max(100).optional(),
    isPrivate: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
    parentId: z.number().int().positive().optional().nullable(),
  });

  fastify.put('/api/categories/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的分类 ID' });
    }
    const existing = dbHelper.get('SELECT * FROM categories WHERE id = ?', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '分类不存在' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人分类' });
    }

    const body = updateCategorySchema.parse(request.body);
    if (body.parentId !== undefined && body.parentId !== null) {
      if (body.parentId === numId) {
        return reply.status(400).send({ error: '不能将分类设为自身的上级分类' });
      }
      const parent = dbHelper.get('SELECT id, parent_id, owner_id FROM categories WHERE id = ?', [body.parentId]);
      if (!parent) {
        return reply.status(400).send({ error: '指定的上级分类不存在' });
      }
      if (!isAdminUser(caller) && parent.owner_id !== caller.userId) {
        return reply.status(403).send({ error: '无权将分类移动到他人分类下' });
      }
      // 防止循环引用与超过两级嵌套
      if (parent.parent_id !== null) {
        return reply.status(400).send({ error: '不能将分类移动到二级分类下或形成循环引用' });
      }
      const hasChildren = dbHelper.get('SELECT 1 FROM categories WHERE parent_id = ? LIMIT 1', [numId]);
      if (hasChildren) {
        return reply.status(400).send({ error: '该分类下包含子分类，不能降级为二级分类' });
      }
    }

    const fields: string[] = [];
    const values: any[] = [];

    if (body.name !== undefined) { fields.push('name = ?'); values.push(body.name); }
    if (body.icon !== undefined) { fields.push('icon = ?'); values.push(body.icon); }
    if (body.isPrivate !== undefined) { fields.push('is_private = ?'); values.push(body.isPrivate ? 1 : 0); }
    if (body.sortOrder !== undefined) { fields.push('sort_order = ?'); values.push(body.sortOrder); }
    if (body.parentId !== undefined) { fields.push('parent_id = ?'); values.push(body.parentId); }

    if (fields.length === 0) {
      return reply.status(400).send({ error: '没有需要更新的字段' });
    }

    fields.push("updated_at = datetime('now')");
    values.push(numId);

    dbHelper.run(`UPDATE categories SET ${fields.join(', ')} WHERE id = ?`, values);
    bumpCacheVersion('categories');
    saveDatabase();

    const category = dbHelper.get('SELECT * FROM categories WHERE id = ?', [numId]);
    return { category };
  });

  // --- 批量更新分类排序 ---

  const reorderCategoriesSchema = z.object({
    ids: z.array(z.number().int().positive()).max(5000),
  });

  fastify.put('/api/categories/reorder', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = reorderCategoriesSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数无效' });
    }
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    dbHelper.transaction(() => {
      parsed.data.ids.forEach((catId, index) => {
        if (admin) {
          dbHelper.run('UPDATE categories SET sort_order = ? WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)', [index + 1, catId, caller.userId]);
        } else {
          dbHelper.run('UPDATE categories SET sort_order = ? WHERE id = ? AND owner_id = ?', [index + 1, catId, caller.userId]);
        }
      });
    });
    bumpCacheVersion('categories');
    saveDatabase();
    return { success: true };
  });

  // --- 删除分类 ---

  fastify.delete('/api/categories/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的分类 ID' });
    }

    const existing = dbHelper.get('SELECT id, owner_id FROM categories WHERE id = ?', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '分类不存在' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人分类' });
    }

    // 原子化将分类下的书签移到"未分类"、子分类提升为顶级分类并删除该分类
    const result = dbHelper.transaction(() => {
      dbHelper.run('UPDATE bookmarks SET category_id = NULL WHERE category_id = ?', [numId]);
      dbHelper.run('UPDATE categories SET parent_id = NULL WHERE parent_id = ?', [numId]);
      return dbHelper.run('DELETE FROM categories WHERE id = ?', [numId]);
    });
    if (result.changes === 0) {
      return reply.status(404).send({ error: '分类不存在' });
    }
    bumpCacheVersion('categories');
    bumpCacheVersion('bookmarks');
    saveDatabase();

    return { success: true };
  });
}
