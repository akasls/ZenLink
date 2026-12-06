import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const snippetCreateSchema = z.object({
  title: z.string().trim().min(1, '请输入片段标题').max(120),
  category: z.enum(['command', 'code', 'prompt', 'sql', 'config', 'other']).optional().default('command'),
  language: z.string().trim().max(32).optional().default('bash'),
  description: z.string().trim().max(300).optional().default(''),
  content: z.string().min(1, '片段内容不能为空').max(100000),
  tags: z.array(z.string().trim().max(40)).max(20).optional().default([]),
  is_pinned: z.boolean().optional().default(false),
});

const snippetUpdateSchema = snippetCreateSchema.partial();

function serializeSnippet(row: any) {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags || '[]');
    if (Array.isArray(parsed)) tags = parsed;
  } catch {}
  return {
    id: row.id,
    title: row.title,
    category: row.category || 'command',
    language: row.language || 'bash',
    description: row.description || '',
    content: row.content || '',
    tags,
    is_pinned: Boolean(row.is_pinned),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function escapeLike(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export default async function snippetRoutes(fastify: FastifyInstance): Promise<void> {
  // 1. 获取片段列表（支持分类与关键词检索）
  fastify.get('/api/snippets', { preHandler: [requireAuth] }, async (request: FastifyRequest) => {
    const { category, search } = (request.query || {}) as { category?: string; search?: string };
    const conds: string[] = [];
    const params: any[] = [];
    if (category && category !== 'all') {
      conds.push('category = ?');
      params.push(category);
    }
    if (search && search.trim()) {
      const pat = `%${escapeLike(search.trim().slice(0, 100))}%`;
      conds.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat, pat);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = dbHelper.all(`SELECT * FROM snippets ${where} ORDER BY is_pinned DESC, updated_at DESC`, params);
    return { snippets: rows.map(serializeSnippet) };
  });

  // 2. 创建参数化片段
  fastify.post('/api/snippets', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = snippetCreateSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const d = parsed.data;
    const id = crypto.randomUUID();
    dbHelper.run(
      `INSERT INTO snippets (id, title, category, language, description, content, tags, is_pinned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        d.title,
        d.category,
        d.language || 'bash',
        d.description || '',
        d.content,
        JSON.stringify(d.tags.filter(Boolean)),
        d.is_pinned ? 1 : 0,
      ]
    );
    saveDatabase();
    const row = dbHelper.get('SELECT * FROM snippets WHERE id = ?', [id]);
    return reply.status(201).send({ snippet: serializeSnippet(row) });
  });

  // 3. 更新片段
  fastify.put('/api/snippets/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的片段 ID' });
    const parsed = snippetUpdateSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const existing = dbHelper.get('SELECT * FROM snippets WHERE id = ?', [id]);
    if (!existing) return reply.status(404).send({ error: '片段不存在' });
    const d = parsed.data;
    dbHelper.run(
      `UPDATE snippets
          SET title = ?, category = ?, language = ?, description = ?, content = ?, tags = ?, is_pinned = ?, updated_at = datetime('now')
        WHERE id = ?`,
      [
        d.title ?? existing.title,
        d.category ?? existing.category,
        d.language ?? existing.language,
        d.description ?? existing.description,
        d.content ?? existing.content,
        d.tags !== undefined ? JSON.stringify(d.tags.filter(Boolean)) : existing.tags,
        d.is_pinned !== undefined ? (d.is_pinned ? 1 : 0) : existing.is_pinned,
        id,
      ]
    );
    saveDatabase();
    const row = dbHelper.get('SELECT * FROM snippets WHERE id = ?', [id]);
    return { snippet: serializeSnippet(row) };
  });

  // 4. 删除片段
  fastify.delete('/api/snippets/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的片段 ID' });
    dbHelper.run('DELETE FROM snippets WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });
}
