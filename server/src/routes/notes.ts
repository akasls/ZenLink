import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import { promisify } from 'util';
import dbHelper, { saveDatabase, getTrashRetentionDays, DATA_DIR } from '../db/index.js';
import { requireAuth as authenticate, isAdminUser, verifyToken } from '../middleware/auth.js';
import { buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { uploadFileBuffer, getStorageSettings, getR2Client } from '../utils/s3.js';
import { isSafeUrl } from '../services/meta-scraper.js';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { resolve, dirname, basename, sep } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, mkdirSync, createReadStream, promises as fsPromises } from 'fs';

const scryptAsync = promisify(crypto.scrypt);

async function hashSharePassword(pwd: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(pwd, salt, 32)) as Buffer;
  return `$scrypt$${salt}$${derived.toString('hex')}`;
}

function isShareActive(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return true;
  const ts = new Date(expiresAt.endsWith('Z') ? expiresAt : expiresAt + 'Z').getTime();
  return Number.isFinite(ts) && ts > Date.now();
}

let publicShareAttachCache: { version: number; map: Map<string, Array<string | null>> } | null = null;
const NOTE_ATTACH_REF_RE = /\/api\/notes\/(?:raw|download)\/([a-zA-Z0-9._%+-]{1,240})/g;

function getPublicShareAttachmentExpires(filename: string): Array<string | null> | undefined {
  const ver = getCacheVersion('notes');
  if (!publicShareAttachCache || publicShareAttachCache.version !== ver) {
    const map = new Map<string, Array<string | null>>();
    const rows = dbHelper.all(
      "SELECT s.expires_at, n.content FROM note_shares s JOIN notes n ON s.note_id = n.id WHERE n.deleted_at IS NULL AND (s.password IS NULL OR s.password = '')"
    ) as Array<{ expires_at?: string | null; content?: string }>;
    for (const r of rows) {
      const content = String(r.content || '');
      if (!content) continue;
      const exp = r.expires_at ?? null;
      NOTE_ATTACH_REF_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = NOTE_ATTACH_REF_RE.exec(content)) !== null) {
        const rawName = m[1];
        const names = [rawName];
        try {
          const dec = decodeURIComponent(rawName);
          if (dec !== rawName) names.push(dec);
        } catch {}
        for (const name of names) {
          let arr = map.get(name);
          if (!arr) {
            arr = [];
            map.set(name, arr);
          }
          arr.push(exp);
        }
      }
    }
    publicShareAttachCache = { version: ver, map };
  }
  return publicShareAttachCache.map.get(filename);
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = process.env.ZENLINK_DATA_DIR
  ? resolve(DATA_DIR, 'uploads')
  : (existsSync(resolve(__dirname, '../../data/uploads'))
    ? resolve(__dirname, '../../data/uploads')
    : (existsSync(resolve(__dirname, '../../../data/uploads'))
      ? resolve(__dirname, '../../../data/uploads')
      : resolve(__dirname, '../../data/uploads')));

if (!existsSync(UPLOAD_DIR)) {
  mkdirSync(UPLOAD_DIR, { recursive: true });
}
export default async function noteRoutes(fastify: FastifyInstance) {
  // 确保 notes 表存在 sort_order 列与 tags 列
  try {
    dbHelper.run('ALTER TABLE notes ADD COLUMN sort_order INTEGER DEFAULT 0');
  } catch {}
  try {
    dbHelper.run('ALTER TABLE notes ADD COLUMN tags TEXT DEFAULT "[]"');
  } catch {}

  // ==================== 笔记分类 (兼容旧数据) ====================

  // 获取所有笔记分类（版本化 ETag 304；按用户隔离）
  fastify.get('/api/note-categories', { preHandler: [authenticate] }, async (request, reply) => {
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const etag = buildWeakEtag('notes', admin ? 'note-categories' : `note-categories:${caller.userId}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const categories = admin
      ? dbHelper.all('SELECT * FROM note_categories WHERE (owner_id IS NULL OR owner_id = ?) ORDER BY sort_order ASC, id ASC', [caller.userId])
      : dbHelper.all('SELECT * FROM note_categories WHERE owner_id = ? ORDER BY sort_order ASC, id ASC', [caller.userId]);
    return { categories };
  });

  const reorderSchema = z.object({
    ids: z.array(z.number().int().positive()).max(5000),
  });

  // 批量更新笔记分类排序
  fastify.put('/api/note-categories/reorder', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = reorderSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数无效' });
    }
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    dbHelper.transaction(() => {
      parsed.data.ids.forEach((catId, index) => {
        if (admin) {
          dbHelper.run('UPDATE note_categories SET sort_order = ? WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)', [index, catId, caller.userId]);
        } else {
          dbHelper.run('UPDATE note_categories SET sort_order = ? WHERE id = ? AND owner_id = ?', [index, catId, caller.userId]);
        }
      });
    });
    saveDatabase();
    return { success: true };
  });

  // 创建笔记分类
  const noteCategorySchema = z.object({
    name: z.string().trim().min(1, '分类名称不能为空').max(50),
    icon: z.string().max(100).optional(),
  });

  fastify.post('/api/note-categories', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = noteCategorySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '分类名称不能为空' });
    }
    const { name, icon } = parsed.data;

    const caller = (request as any).user;
    const ownerId = isAdminUser(caller) ? null : caller.userId;
    const result = dbHelper.run(
      'INSERT INTO note_categories (name, icon, owner_id) VALUES (?, ?, ?)',
      [name, icon || 'pi pi-folder', ownerId]
    );
    saveDatabase();

    const category = dbHelper.get('SELECT * FROM note_categories WHERE id = ?', [result.lastInsertRowid]);
    return { category };
  });

  // 更新笔记分类
  const updateNoteCategorySchema = z.object({
    name: z.string().trim().min(1).max(50).optional(),
    icon: z.string().max(100).optional(),
    sortOrder: z.number().int().optional(),
  });

  fastify.put('/api/note-categories/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的分类 ID' });
    }
    const { name, icon, sortOrder } = updateNoteCategorySchema.parse(request.body || {});

    const existing = dbHelper.get('SELECT * FROM note_categories WHERE id = ?', [numId]);
    if (!existing) return reply.status(404).send({ error: '分类不存在' });
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人笔记分类' });
    }

    dbHelper.run(
      'UPDATE note_categories SET name = ?, icon = ?, sort_order = ? WHERE id = ?',
      [name || existing.name, icon || existing.icon, sortOrder ?? existing.sort_order, numId]
    );
    saveDatabase();

    const category = dbHelper.get('SELECT * FROM note_categories WHERE id = ?', [numId]);
    return { category };
  });

  // 删除笔记分类（事务原子化）
  fastify.delete('/api/note-categories/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的分类 ID' });
    }
    const existing = dbHelper.get('SELECT id, owner_id FROM note_categories WHERE id = ?', [numId]);
    if (!existing) return reply.status(404).send({ error: '分类不存在' });
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人笔记分类' });
    }
    dbHelper.transaction(() => {
      dbHelper.run('UPDATE notes SET category_id = NULL WHERE category_id = ?', [numId]);
      dbHelper.run('DELETE FROM note_categories WHERE id = ?', [numId]);
    });
    saveDatabase();
    return { success: true };
  });

  // ==================== 笔记标签与笔记 ====================

  // 获取所有使用中的笔记标签及其文章数量（版本化 ETag 304）
  fastify.get('/api/notes/tags', { preHandler: [authenticate] }, async (request, reply) => {
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const etag = buildWeakEtag('notes', admin ? 'note-tags' : `note-tags:${caller.userId}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const rows = admin
      ? dbHelper.all('SELECT tags FROM notes WHERE deleted_at IS NULL AND (owner_id IS NULL OR owner_id = ?) AND tags IS NOT NULL AND tags != "" AND tags != "[]"', [caller.userId])
      : dbHelper.all('SELECT tags FROM notes WHERE deleted_at IS NULL AND owner_id = ? AND tags IS NOT NULL AND tags != "" AND tags != "[]"', [caller.userId]);
    const tagCountMap = new Map<string, number>();
    for (const row of rows) {
      let list: string[] = [];
      try {
        list = typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags;
      } catch {
        list = String(row.tags).split(',').map((s: string) => s.trim()).filter(Boolean);
      }
      if (Array.isArray(list)) {
        for (const t of list) {
          const clean = String(t).trim();
          if (clean) {
            tagCountMap.set(clean, (tagCountMap.get(clean) || 0) + 1);
          }
        }
      }
    }
    const tags = Array.from(tagCountMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
    return { tags };
  });

  // 获取所有笔记 (支持根据 tag 筛选、search 检索、summary 轻量模式与有界分页 limit/offset)
  fastify.get('/api/notes', { preHandler: [authenticate] }, async (request, reply) => {
    const { categoryId, tag, search, summary, limit, offset } = request.query as {
      categoryId?: string;
      tag?: string;
      search?: string;
      summary?: string;
      limit?: string;
      offset?: string;
    };

    const rawLimit = limit !== undefined && String(limit).trim() !== '' ? Number(limit) : 500;
    const safeLimit = Number.isFinite(rawLimit) ? Math.min(2000, Math.max(1, Math.trunc(rawLimit))) : 500;
    const rawOffset = offset !== undefined && String(offset).trim() !== '' ? Number(offset) : 0;
    const safeOffset = Number.isFinite(rawOffset) ? Math.min(100000, Math.max(0, Math.trunc(rawOffset))) : 0;

    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const scope = `${admin ? 'a' : `m${caller.userId}`}:${categoryId || ''}:${tag || ''}:${search || ''}:${summary || ''}:${safeLimit}:${safeOffset}`;
    const etag = buildWeakEtag('notes', scope);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    const selectCols = summary === '1'
      ? 'id, title, substr(content, 1, 240) as content, category_id, is_pinned, sort_order, tags, COALESCE(is_encrypted, 0) as is_encrypted, created_at, updated_at'
      : '*';
    let sql = `SELECT ${selectCols} FROM notes`;
    const params: any[] = [];
    const conditions: string[] = ['deleted_at IS NULL'];
    if (admin) {
      conditions.push('(owner_id IS NULL OR owner_id = ?)');
      params.push(caller.userId);
    } else {
      conditions.push('owner_id = ?');
      params.push(caller.userId);
    }

    if (categoryId) {
      const catNum = Number(categoryId);
      if (!Number.isInteger(catNum) || catNum <= 0) {
        return { notes: [] };
      }
      conditions.push('category_id = ?');
      params.push(catNum);
    }
    if (tag && tag.trim()) {
      conditions.push('instr(tags, ?) > 0');
      params.push(tag.trim());
    }
    if (search && search.trim()) {
      const escaped = search.trim().replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
      const pat = `%${escaped}%`;
      conditions.push("(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')");
      params.push(pat, pat, pat);
    }

    if (conditions.length) {
      sql += ' WHERE ' + conditions.join(' AND ');
    }
    sql += ' ORDER BY is_pinned DESC, sort_order ASC, updated_at DESC LIMIT ? OFFSET ?';
    params.push(safeLimit, safeOffset);

    const rawNotes = dbHelper.all(sql, params);
    const trimmedTag = tag?.trim() || '';
    const notes = rawNotes
      .map((n: any) => {
        let parsedTags: string[] = [];
        try {
          parsedTags = typeof n.tags === 'string' ? JSON.parse(n.tags) : (n.tags || []);
        } catch {
          parsedTags = n.tags ? String(n.tags).split(',').map((s: string) => s.trim()).filter(Boolean) : [];
        }
        return {
          ...n,
          tags: parsedTags,
        };
      })
      .filter((n: any) => !trimmedTag || (Array.isArray(n.tags) && n.tags.includes(trimmedTag)));

    return { notes };
  });

  // 批量更新笔记排序
  fastify.put('/api/notes/reorder', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = reorderSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数无效' });
    }
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    dbHelper.transaction(() => {
      parsed.data.ids.forEach((noteId, index) => {
        if (admin) {
          dbHelper.run('UPDATE notes SET sort_order = ? WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)', [index, noteId, caller.userId]);
        } else {
          dbHelper.run('UPDATE notes SET sort_order = ? WHERE id = ? AND owner_id = ?', [index, noteId, caller.userId]);
        }
      });
    });
    saveDatabase();
    return { success: true };
  });

  // ==================== 笔记 30 天回收站（软删除 / 恢复 / 彻底删除） ====================

  let lastNoteTrashPurgeMs = 0;
  const NOTE_TRASH_PURGE_THROTTLE_MS = 5 * 60 * 1000;

  function purgeExpiredNoteTrash(force = false): number {
    const now = Date.now();
    if (!force && process.env.NODE_ENV !== 'test' && now - lastNoteTrashPurgeMs < NOTE_TRASH_PURGE_THROTTLE_MS) {
      return 0;
    }
    lastNoteTrashPurgeMs = now;
    const days = getTrashRetentionDays();
    const res = dbHelper.run(
      `DELETE FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', '-' || ? || ' days')`,
      [days]
    );
    if (res.changes > 0) saveDatabase();
    return res.changes;
  }

  fastify.get('/api/notes/trash', { preHandler: [authenticate] }, async (request, reply) => {
    purgeExpiredNoteTrash();
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const etag = buildWeakEtag('notes', admin ? 'trash' : `trash:${caller.userId}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const raw = admin
      ? dbHelper.all(
          `SELECT id, title, substr(content, 1, 200) as content, category_id, tags, deleted_at, updated_at
           FROM notes WHERE deleted_at IS NOT NULL AND (owner_id IS NULL OR owner_id = ?) ORDER BY deleted_at DESC LIMIT 500`,
          [caller.userId]
        )
      : dbHelper.all(
          `SELECT id, title, substr(content, 1, 200) as content, category_id, tags, deleted_at, updated_at
           FROM notes WHERE deleted_at IS NOT NULL AND owner_id = ? ORDER BY deleted_at DESC LIMIT 500`,
          [caller.userId]
        );
    const notes = raw.map((n: any) => {
      let parsedTags: string[] = [];
      try {
        parsedTags = typeof n.tags === 'string' ? JSON.parse(n.tags) : (n.tags || []);
      } catch {}
      return { ...n, tags: parsedTags };
    });
    return { notes };
  });

  fastify.post('/api/notes/:id/restore', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的笔记 ID' });
    }
    const existing = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NOT NULL', [numId]);
    if (!existing) return reply.status(404).send({ error: '回收站中未找到该笔记' });
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人笔记' });
    }

    let catId = existing.category_id;
    if (catId != null) {
      const catOk = dbHelper.get('SELECT id FROM note_categories WHERE id = ?', [catId]);
      if (!catOk) catId = null;
    }
    dbHelper.run(
      `UPDATE notes SET deleted_at = NULL, category_id = ?, updated_at = datetime('now') WHERE id = ?`,
      [catId, numId]
    );
    saveDatabase();
    const note = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    let parsedTags: string[] = [];
    try {
      parsedTags = JSON.parse(note.tags || '[]');
    } catch {}
    return { success: true, note: { ...note, tags: parsedTags } };
  });

  fastify.delete('/api/notes/:id/permanent', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的笔记 ID' });
    }
    const existing = dbHelper.get('SELECT id, owner_id FROM notes WHERE id = ? AND deleted_at IS NOT NULL', [numId]);
    if (!existing) return reply.status(404).send({ error: '回收站中未找到该笔记' });
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人笔记' });
    }
    const res = dbHelper.transaction(() => {
      dbHelper.run('DELETE FROM note_shares WHERE note_id = ?', [numId]);
      dbHelper.run('DELETE FROM note_revisions WHERE note_id = ?', [numId]);
      return dbHelper.run('DELETE FROM notes WHERE id = ? AND deleted_at IS NOT NULL', [numId]);
    });
    if (res.changes === 0) return reply.status(404).send({ error: '回收站中未找到该笔记' });
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/notes/trash', { preHandler: [authenticate] }, async (request) => {
    const caller = (request as any).user;
    const ownerCond = isAdminUser(caller) ? '(owner_id IS NULL OR owner_id = ?)' : 'owner_id = ?';
    const res = dbHelper.transaction(() => {
      dbHelper.run(`DELETE FROM note_shares WHERE note_id IN (SELECT id FROM notes WHERE deleted_at IS NOT NULL AND ${ownerCond})`, [caller.userId]);
      dbHelper.run(`DELETE FROM note_revisions WHERE note_id IN (SELECT id FROM notes WHERE deleted_at IS NOT NULL AND ${ownerCond})`, [caller.userId]);
      return dbHelper.run(`DELETE FROM notes WHERE deleted_at IS NOT NULL AND ${ownerCond}`, [caller.userId]);
    });
    if (res.changes > 0) saveDatabase();
    return { success: true, deleted: res.changes };
  });

  // ==================== 笔记历史版本快照（最近 10 个版本） ====================

  function saveNoteRevisionSnapshot(noteId: number, oldTitle: string, oldContent: string) {
    try {
      dbHelper.run(
        `INSERT INTO note_revisions (note_id, title, content) VALUES (?, ?, ?)`,
        [noteId, String(oldTitle || ''), String(oldContent || '')]
      );
      dbHelper.run(
        `DELETE FROM note_revisions WHERE note_id = ? AND id NOT IN (SELECT id FROM note_revisions WHERE note_id = ? ORDER BY id DESC LIMIT 10)`,
        [noteId, noteId]
      );
    } catch {}
  }

  fastify.get('/api/notes/:id/revisions', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的笔记 ID' });
    }
    const caller = (request as any).user;
    const existing = dbHelper.get('SELECT id, owner_id FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    if (!existing) return reply.status(404).send({ error: '笔记不存在' });
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权访问他人笔记历史' });
    }
    const etag = buildWeakEtag('notes', `rev:${caller.userId}:${numId}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const revisions = dbHelper.all(
      `SELECT id, note_id, title, content, created_at FROM note_revisions WHERE note_id = ? ORDER BY id DESC LIMIT 10`,
      [numId]
    );
    return { revisions };
  });

  fastify.post('/api/notes/:id/revisions/:revId/restore', { preHandler: [authenticate] }, async (request, reply) => {
    const { id, revId } = request.params as { id: string; revId: string };
    const numId = Number(id);
    const numRevId = Number(revId);
    if (!Number.isInteger(numId) || numId <= 0 || !Number.isInteger(numRevId) || numRevId <= 0) {
      return reply.status(400).send({ error: '无效的 ID 参数' });
    }
    const existing = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    if (!existing) return reply.status(404).send({ error: '笔记不存在' });
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人笔记' });
    }
    const rev = dbHelper.get('SELECT * FROM note_revisions WHERE id = ? AND note_id = ?', [numRevId, numId]);
    if (!rev) return reply.status(404).send({ error: '历史快照不存在' });

    // 恢复前将当前内容也存一份快照防止回滚误操作（事务原子化）
    dbHelper.transaction(() => {
      if (existing.title !== rev.title || existing.content !== rev.content) {
        saveNoteRevisionSnapshot(numId, existing.title, existing.content);
      }
      dbHelper.run(
        `UPDATE notes SET title = ?, content = ?, updated_at = datetime('now') WHERE id = ?`,
        [rev.title, rev.content, numId]
      );
    });
    saveDatabase();
    const note = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    let parsedTags: string[] = [];
    try {
      parsedTags = JSON.parse(note.tags || '[]');
    } catch {}
    return { success: true, note: { ...note, tags: parsedTags } };
  });

  // 获取单个笔记（版本化 ETag 304）
  fastify.get('/api/notes/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的笔记 ID' });
    }
    const caller = (request as any).user;
    const note = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    if (!note) return reply.status(404).send({ error: '笔记不存在' });
    if (!isAdminUser(caller) && note.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权查看他人笔记' });
    }
    const etag = buildWeakEtag('notes', `one:${caller.userId}:${numId}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    let parsedTags: string[] = [];
    try {
      parsedTags = typeof note.tags === 'string' ? JSON.parse(note.tags) : (note.tags || []);
    } catch {
      parsedTags = note.tags ? String(note.tags).split(',').map((s: string) => s.trim()).filter(Boolean) : [];
    }
    return { note: { ...note, tags: parsedTags } };
  });

  const createNoteSchema = z.object({
    title: z.string().max(200).optional(),
    content: z.string().max(2000000).optional(),
    categoryId: z.number().int().positive().optional().nullable(),
    tags: z.union([z.array(z.string().max(50)).max(50), z.string().max(500)]).optional(),
    isEncrypted: z.boolean().optional().default(false),
  });

  // 创建笔记
  fastify.post('/api/notes', { preHandler: [authenticate] }, async (request, reply) => {
    const { title, content, categoryId, tags, isEncrypted } = createNoteSchema.parse(request.body || {});
    if (isEncrypted && content && !content.startsWith('$zlk_e2ee$v1$')) {
      return reply.status(400).send({ error: '端到端加密笔记正文必须为前端加密密文格式' });
    }

    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    if (categoryId) {
      const catExists = dbHelper.get('SELECT id, owner_id FROM note_categories WHERE id = ?', [categoryId]);
      if (!catExists) {
        return reply.status(400).send({ error: '指定的笔记分类不存在' });
      }
      if (!admin && catExists.owner_id !== caller.userId) {
        return reply.status(403).send({ error: '无权写入他人笔记分类' });
      }
    }

    let tagsStr = '[]';
    if (Array.isArray(tags)) {
      tagsStr = JSON.stringify(tags.map(t => String(t).trim()).filter(Boolean));
    } else if (typeof tags === 'string' && tags.trim()) {
      tagsStr = JSON.stringify(tags.split(',').map(s => s.trim()).filter(Boolean));
    }

    const result = dbHelper.run(
      'INSERT INTO notes (title, content, category_id, tags, is_encrypted, owner_id) VALUES (?, ?, ?, ?, ?, ?)',
      [title || '未命名笔记', content || '', categoryId || null, tagsStr, isEncrypted ? 1 : 0, admin ? null : caller.userId]
    );
    saveDatabase();

    const note = dbHelper.get('SELECT * FROM notes WHERE id = ?', [result.lastInsertRowid]);
    let parsedTags: string[] = [];
    try {
      parsedTags = JSON.parse(note.tags || '[]');
    } catch {
      parsedTags = [];
    }
    return { note: { ...note, tags: parsedTags } };
  });

  const importMarkdownSchema = z.object({
    categoryId: z.number().int().positive().optional().nullable(),
    files: z
      .array(
        z.object({
          filename: z.string().trim().min(1).max(200),
          content: z.string().max(500000),
        })
      )
      .min(1, '请至少选择一个 Markdown 文件')
      .max(100, '单次最多批量导入 100 篇笔记'),
  });

  function parseMarkdownFrontmatter(
    raw: string,
    fallbackFilename: string
  ): { title: string; tags: string[]; content: string } {
    let body = String(raw || '').replace(/^\uFEFF/, '');
    let fmTitle = '';
    const fmTags: string[] = [];

    const fmMatch = body.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if (fmMatch) {
      const fmBlock = fmMatch[1];
      body = body.slice(fmMatch[0].length);
      const lines = fmBlock.split(/\r?\n/);
      let inTagsList = false;
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        if (inTagsList) {
          const itemMatch = line.match(/^-\s+(.+)$/);
          if (itemMatch) {
            const cleaned = itemMatch[1].replace(/^["'#]+|["']+$/g, '').trim();
            if (cleaned) fmTags.push(cleaned.slice(0, 40));
            continue;
          }
          inTagsList = false;
        }
        const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
        if (!kv) continue;
        const key = kv[1].toLowerCase();
        const val = kv[2].trim();
        if (key === 'title' && val) {
          fmTitle = val.replace(/^["']|["']$/g, '').trim().slice(0, 180);
        } else if (key === 'tags' || key === 'tag') {
          if (!val) {
            inTagsList = true;
          } else if (val.startsWith('[') && val.endsWith(']')) {
            val
              .slice(1, -1)
              .split(',')
              .map((s) => s.replace(/^[\s"'#]+|[\s"']+$/g, '').trim())
              .filter(Boolean)
              .forEach((t) => fmTags.push(t.slice(0, 40)));
          } else {
            val
              .split(/[,，]/)
              .map((s) => s.replace(/^[\s"'#]+|[\s"']+$/g, '').trim())
              .filter(Boolean)
              .forEach((t) => fmTags.push(t.slice(0, 40)));
          }
        }
      }
    }

    const baseTitle = fallbackFilename
      .replace(/\.(md|markdown|txt)$/i, '')
      .trim()
      .slice(0, 180);
    const h1Match = !fmTitle ? body.match(/^\s*#\s+(.{1,120})/m) : null;
    const finalTitle = (fmTitle || (h1Match ? h1Match[1].trim() : '') || baseTitle || '未命名笔记').slice(0, 180);
    const uniqueTags = Array.from(new Set(fmTags)).slice(0, 20);
    return { title: finalTitle, tags: uniqueTags, content: body.trimStart() };
  }

  // 批量导入 Markdown 文件（自动解析 YAML Frontmatter 的 title 与 tags，适配 Obsidian / Typora 迁移）
  fastify.post('/api/notes/import-markdown', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = importMarkdownSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '导入参数无效' });
    }
    const caller = (request as any).user;
    const admin = isAdminUser(caller);
    const { categoryId, files } = parsed.data;
    if (categoryId) {
      const catExists = dbHelper.get('SELECT id, owner_id FROM note_categories WHERE id = ?', [categoryId]);
      if (!catExists) {
        return reply.status(400).send({ error: '指定的笔记分类不存在' });
      }
      if (!admin && catExists.owner_id !== caller.userId) {
        return reply.status(403).send({ error: '无权导入到他人笔记分类' });
      }
    }

    const createdIds: number[] = [];
    let skipped = 0;
    dbHelper.transaction(() => {
      for (const f of files) {
        const cleanName = basename(f.filename).trim();
        if (!cleanName) {
          skipped++;
          continue;
        }
        const meta = parseMarkdownFrontmatter(f.content, cleanName);
        if (!meta.content.trim() && !meta.title.trim()) {
          skipped++;
          continue;
        }
        const res = dbHelper.run(
          'INSERT INTO notes (title, content, category_id, tags, owner_id) VALUES (?, ?, ?, ?, ?)',
          [meta.title, meta.content, categoryId || null, JSON.stringify(meta.tags), caller.userId]
        );
        if (res.lastInsertRowid) {
          createdIds.push(Number(res.lastInsertRowid));
        }
      }
    });
    saveDatabase();

    const importedNotes = createdIds.length
      ? dbHelper
          .all(
            `SELECT * FROM notes WHERE id IN (${createdIds.map(() => '?').join(',')}) ORDER BY id DESC`,
            createdIds
          )
          .map((n: any) => {
            let parsedTags: string[] = [];
            try {
              parsedTags = JSON.parse(n.tags || '[]');
            } catch {}
            return { ...n, tags: parsedTags };
          })
      : [];

    return reply.status(201).send({
      imported: importedNotes.length,
      skipped,
      notes: importedNotes,
    });
  });

  const updateNoteSchema = z.object({
    title: z.string().max(200).optional(),
    content: z.string().max(2000000).optional(),
    categoryId: z.number().int().positive().optional().nullable(),
    isPinned: z.union([z.number().int().min(0).max(1), z.boolean()]).optional(),
    tags: z.union([z.array(z.string().max(50)).max(50), z.string().max(500)]).optional(),
    isEncrypted: z.boolean().optional(),
  });

  // 更新笔记
  fastify.put('/api/notes/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的笔记 ID' });
    }
    const { title, content, categoryId, isPinned, tags, isEncrypted } = updateNoteSchema.parse(request.body || {});

    const existing = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    if (!existing) return reply.status(404).send({ error: '笔记不存在' });
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人笔记' });
    }

    const nextEncrypted = isEncrypted !== undefined ? (isEncrypted ? 1 : 0) : (existing.is_encrypted ? 1 : 0);
    const nextContentCheck = content ?? existing.content;
    if (nextEncrypted === 1 && nextContentCheck && !String(nextContentCheck).startsWith('$zlk_e2ee$v1$')) {
      return reply.status(400).send({ error: '端到端加密笔记正文必须为前端加密密文格式' });
    }

    if (categoryId !== undefined && categoryId !== null) {
      const catExists = dbHelper.get('SELECT id, owner_id FROM note_categories WHERE id = ?', [categoryId]);
      if (!catExists) {
        return reply.status(400).send({ error: '指定的笔记分类不存在' });
      }
      if (!isAdminUser(caller) && catExists.owner_id !== caller.userId) {
        return reply.status(403).send({ error: '无权写入他人笔记分类' });
      }
    }

    let finalTagsStr = existing.tags || '[]';
    if (tags !== undefined) {
      if (Array.isArray(tags)) {
        finalTagsStr = JSON.stringify(tags.map(t => String(t).trim()).filter(Boolean));
      } else if (typeof tags === 'string') {
        finalTagsStr = JSON.stringify(tags.split(',').map(s => s.trim()).filter(Boolean));
      }
    }

    const pinnedVal = isPinned !== undefined ? (isPinned ? 1 : 0) : existing.is_pinned;
    const nextTitle = title ?? existing.title;
    const nextContent = content ?? existing.content;

    // 标题或正文发生实质修改时自动留存历史快照（事务原子化：确保快照/清理分享/更新笔记一致性）
    dbHelper.transaction(() => {
      if (nextEncrypted === 1 && !existing.is_encrypted) {
        dbHelper.run('DELETE FROM note_revisions WHERE note_id = ?', [numId]);
        dbHelper.run('DELETE FROM note_shares WHERE note_id = ?', [numId]);
      } else if (
        nextEncrypted === 0 &&
        (nextTitle !== existing.title || nextContent !== existing.content) &&
        (String(existing.title || '').trim() !== '' || String(existing.content || '').trim() !== '')
      ) {
        saveNoteRevisionSnapshot(numId, existing.title, existing.content);
      }

      dbHelper.run(
        `UPDATE notes SET title = ?, content = ?, category_id = ?, is_pinned = ?, tags = ?, is_encrypted = ?, updated_at = datetime('now') WHERE id = ?`,
        [
          nextTitle,
          nextContent,
          categoryId !== undefined ? categoryId : existing.category_id,
          pinnedVal,
          finalTagsStr,
          nextEncrypted,
          numId,
        ]
      );
    });
    saveDatabase();

    const note = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    let parsedTags: string[] = [];
    try {
      parsedTags = JSON.parse(note.tags || '[]');
    } catch {
      parsedTags = [];
    }
    return { note: { ...note, tags: parsedTags } };
  });

  // 删除笔记（撤销公开分享并软删除移入 30 天回收站）
  fastify.delete('/api/notes/:id', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的笔记 ID' });
    }
    const existing = dbHelper.get('SELECT id, owner_id FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '笔记不存在或已删除' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权操作他人笔记' });
    }
    const delChanges = dbHelper.transaction(() => {
      const delRes = dbHelper.run(`UPDATE notes SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL`, [numId]);
      if (delRes.changes > 0) {
        dbHelper.run('DELETE FROM note_shares WHERE note_id = ?', [numId]);
      }
      return delRes.changes;
    });
    if (delChanges === 0) {
      return reply.status(404).send({ error: '笔记不存在或已删除' });
    }
    saveDatabase();
    return { success: true };
  });

  // ==================== 笔记加密与限时分享 ====================
  dbHelper.exec(`
    CREATE TABLE IF NOT EXISTS note_shares (
      id TEXT PRIMARY KEY,
      note_id INTEGER NOT NULL,
      password TEXT,
      expires_at TEXT,
      burn_after_reading INTEGER NOT NULL DEFAULT 0,
      views_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
    );
  `);

  const createShareSchema = z.object({
    password: z
      .string()
      .max(64)
      .refine((v) => !v.trim() || v.trim().length >= 4, {
        message: '提取密码至少需要 4 位字符',
      })
      .optional(),
    expire_hours: z.number().finite().min(0).max(87600).optional(),
    burn_after_reading: z.boolean().optional(),
  });

  // 创建笔记分享
  fastify.post('/api/notes/:id/share', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的笔记 ID' });
    }
    const note = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);

    if (!note) {
      return reply.status(404).send({ error: '笔记不存在' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && note.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权分享他人笔记' });
    }
    if (note.is_encrypted) {
      return reply.status(400).send({ error: '端到端加密笔记禁止创建公开外链分享，请先在本地解密后再分享' });
    }

    const { password, expire_hours, burn_after_reading } = createShareSchema.parse(request.body || {});

    const chars = 'abcdefghijkmnpqrstuvwxyz23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let shareCode = '';
    for (let i = 0; i < 8; i++) {
      shareCode += chars.charAt(crypto.randomInt(0, chars.length));
    }

    let expiresAt: string | null = null;
    if (expire_hours && expire_hours > 0) {
      const d = new Date(Date.now() + expire_hours * 3600 * 1000);
      expiresAt = d.toISOString();
    }

    const cleanPassword = password ? password.trim() : '';
    const storedPassword = cleanPassword ? await hashSharePassword(cleanPassword) : null;

    dbHelper.run(
      'INSERT INTO note_shares (id, note_id, password, expires_at, burn_after_reading) VALUES (?, ?, ?, ?, ?)',
      [shareCode, numId, storedPassword, expiresAt, burn_after_reading ? 1 : 0]
    );
    saveDatabase();

    return {
      share: {
        id: shareCode,
        has_password: !!cleanPassword,
        password: cleanPassword || undefined,
        expires_at: expiresAt,
        burn_after_reading: !!burn_after_reading,
      },
    };
  });

  // 获取笔记的分享列表（脱敏 password 敏感字段，仅返回 has_password）
  fastify.get('/api/notes/:id/shares', { preHandler: [authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的笔记 ID' });
    }
    const note = dbHelper.get('SELECT id, owner_id FROM notes WHERE id = ? AND deleted_at IS NULL', [numId]);
    if (!note) {
      return reply.status(404).send({ error: '笔记不存在' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && note.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权查看他人笔记分享' });
    }
    const rawShares = dbHelper.all(
      'SELECT id, note_id, password, expires_at, burn_after_reading, views_count, created_at FROM note_shares WHERE note_id = ? ORDER BY created_at DESC',
      [numId]
    );
    const shares = rawShares.map((s: any) => ({
      id: s.id,
      note_id: s.note_id,
      has_password: !!(s.password && s.password.trim()),
      expires_at: s.expires_at,
      burn_after_reading: !!s.burn_after_reading,
      views_count: s.views_count,
      created_at: s.created_at,
    }));
    return { shares };
  });

  // 获取当前用户可见的所有生效中笔记公开分享总览（供笔记顶栏「公开分享管理」弹窗使用）
  fastify.get('/api/notes/shares/all', { preHandler: [authenticate] }, async (request) => {
    const caller = (request as any).user;
    const ownerCond = isAdminUser(caller) ? '(n.owner_id IS NULL OR n.owner_id = ?)' : 'n.owner_id = ?';
    const rawShares = dbHelper.all(
      `SELECT s.id, s.note_id, s.password, s.expires_at, s.burn_after_reading, s.views_count, s.created_at,
              n.title AS note_title
         FROM note_shares s
         JOIN notes n ON s.note_id = n.id
        WHERE n.deleted_at IS NULL AND ${ownerCond}
        ORDER BY s.created_at DESC`,
      [caller.userId]
    );
    const now = Date.now();
    const shares = rawShares
      .filter((s: any) => {
        if (!s.expires_at) return true;
        const ts = new Date(String(s.expires_at).endsWith('Z') ? s.expires_at : `${s.expires_at}Z`).getTime();
        return Number.isFinite(ts) && ts > now;
      })
      .map((s: any) => ({
        id: String(s.id),
        note_id: Number(s.note_id),
        note_title: String(s.note_title || '未命名笔记'),
        has_password: !!(s.password && String(s.password).trim()),
        expires_at: s.expires_at || null,
        burn_after_reading: !!s.burn_after_reading,
        views_count: Number(s.views_count || 0),
        created_at: s.created_at,
      }));
    return { shares };
  });

  // 撤销笔记分享
  fastify.delete('/api/notes/shares/:code', { preHandler: [authenticate] }, async (request, reply) => {
    const { code } = request.params as { code: string };
    if (!code || !/^[a-zA-Z0-9_-]{4,64}$/.test(code)) {
      return reply.status(400).send({ error: '无效的分享码' });
    }
    const existing = dbHelper.get(
      `SELECT s.id, n.owner_id FROM note_shares s JOIN notes n ON s.note_id = n.id WHERE s.id = ?`,
      [code]
    );
    if (!existing) {
      return reply.status(404).send({ error: '分享不存在' });
    }
    const caller = (request as any).user;
    if (!isAdminUser(caller) && existing.owner_id !== caller.userId) {
      return reply.status(403).send({ error: '无权撤销他人笔记分享' });
    }
    dbHelper.run('DELETE FROM note_shares WHERE id = ?', [code]);
    saveDatabase();
    return { success: true };
  });

  // ==================== 笔记附件上传与文件处理 (复用统一存储配置：本地 / Cloudflare R2) ====================
  function sniffSafeMimeType(buffer: Buffer, claimedMime: string, fileName: string): string {
    const ext = fileName.split('.').pop()?.toLowerCase() || '';
    // 魔数识别常见安全位图与 PDF
    if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return 'image/png';
    }
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
    if (buffer.length >= 6 && (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a')) {
      return 'image/gif';
    }
    if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
      return 'image/webp';
    }
    if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === '%PDF') {
      return 'application/pdf';
    }
    const headText = buffer.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
    // 禁止将 HTML/SVG/脚本伪装成安全图片 MIME
    if (
      headText.startsWith('<!doctype html') ||
      headText.startsWith('<html') ||
      headText.startsWith('<svg') ||
      headText.includes('<svg') ||
      headText.includes('<script') ||
      headText.includes('<foreignobject')
    ) {
      return 'application/octet-stream';
    }
    const normalizedClaimed = String(claimedMime || '').toLowerCase().split(';')[0].trim();
    if (
      ['svg', 'html', 'htm', 'xhtml', 'xml', 'mhtml', 'js', 'mjs', 'cjs'].includes(ext) ||
      ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'application/javascript', 'text/javascript'].includes(normalizedClaimed)
    ) {
      return 'application/octet-stream';
    }
    return normalizedClaimed || 'application/octet-stream';
  }

  // 上传附件/图片
  fastify.post('/api/notes/upload', { preHandler: [authenticate] }, async (request, reply) => {
    const data = await (request as any).file();
    if (!data) {
      return reply.status(400).send({ error: '没有上传文件' });
    }

    const caller = (request as any).user;
    const buffer = await data.toBuffer();
    const fileName = data.filename || 'note_attachment.bin';
    const mimeType = sniffSafeMimeType(buffer, data.mimetype || 'application/octet-stream', fileName);

    const keyPrefix = isAdminUser(caller) ? undefined : `u${caller.userId}`;
    const uploaded = await uploadFileBuffer(buffer, fileName, mimeType, keyPrefix ? { keyPrefix } : undefined);
    return {
      success: true,
      file: {
        ...uploaded,
        url: uploaded.storage === 'r2' && uploaded.url.startsWith('http')
          ? uploaded.url
          : `/api/notes/raw/${uploaded.path}`,
        downloadUrl: `/api/notes/download/${uploaded.path}?name=${encodeURIComponent(fileName)}`,
      },
    };
  });

  const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
  const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]{1,255}$/;

  /**
   * 检查附件访问权限：仅允许管理员、附件归属成员本人、站点公开资源、已验证密码的分享会话或有效无密码公开分享访问
   */
  async function checkAttachmentAccess(request: FastifyRequest, safeFile: string): Promise<{ allowed: boolean; isAuthed: boolean }> {
    const user = await verifyToken(request);
    if (isAdminUser(user)) return { allowed: true, isAuthed: true };

    const rawPathRef = `/api/notes/raw/${safeFile}`;
    const downloadPathRef = `/api/notes/download/${safeFile}`;

    // 普通成员仅允许访问自己上传的附件（带 u<userId>- 前缀）或自己名下活跃笔记引用的附件
    if (user) {
      if (safeFile.startsWith(`u${user.userId}-`)) {
        return { allowed: true, isAuthed: true };
      }
      try {
        const ownNoteRef = dbHelper.get(
          'SELECT 1 FROM notes WHERE owner_id = ? AND deleted_at IS NULL AND (instr(content, ?) > 0 OR instr(content, ?) > 0) LIMIT 1',
          [user.userId, rawPathRef, downloadPathRef]
        );
        if (ownNoteRef) return { allowed: true, isAuthed: true };
      } catch {}
    }

    // 检查是否为公开站点设置（如站点 Logo 或背景图）
    try {
      const isPublicSetting = dbHelper.get(
        "SELECT 1 FROM system_settings WHERE (key = 'site_logo' OR key = 'search_bg_image') AND (value = ? OR instr(value, ?) > 0)",
        [rawPathRef, rawPathRef]
      );
      if (isPublicSetting) return { allowed: true, isAuthed: false };
    } catch {}

    // 检查是否持有已通过密码校验的分享签名 Cookie（解决加密/阅后即焚分享内嵌图片 401 裂图；普通分享强绑定 shareCode 且必须生效中，笔记未被移入回收站）
    try {
      const shareCookie = (request as any).cookies?.share_access;
      if (shareCookie && typeof shareCookie === 'string') {
        const decoded = request.server.jwt.verify<{
          shareNoteId?: number;
          shareCode?: string;
          burned?: boolean;
          scope?: string;
        }>(shareCookie, { algorithms: ['HS256'] } as any);
        if (decoded?.scope === 'share_attachment' && typeof decoded.shareNoteId === 'number') {
          if (decoded.burned === true) {
            const matchedNote = dbHelper.get(
              'SELECT 1 FROM notes WHERE id = ? AND deleted_at IS NULL AND (instr(content, ?) > 0 OR instr(content, ?) > 0)',
              [decoded.shareNoteId, rawPathRef, downloadPathRef]
            );
            if (matchedNote) return { allowed: true, isAuthed: false };
          } else {
            const boundCode = typeof decoded.shareCode === 'string' && decoded.shareCode ? decoded.shareCode : null;
            const activeShares = dbHelper.all(
              `SELECT s.expires_at
                 FROM note_shares s
                 JOIN notes n ON s.note_id = n.id
                WHERE n.id = ?
                  AND n.deleted_at IS NULL
                  AND (? IS NULL OR s.id = ?)
                  AND (instr(n.content, ?) > 0 OR instr(n.content, ?) > 0)`,
              [decoded.shareNoteId, boundCode, boundCode, rawPathRef, downloadPathRef]
            );
            if (activeShares.some((s: any) => isShareActive(s.expires_at))) {
              return { allowed: true, isAuthed: false };
            }
          }
        }
      }
    } catch {}

    // 检查是否属于当前生效中的无密码公开笔记分享（按 notes 版本号构建 O(1) 索引缓存，实时校验 ISO 过期时间戳）
    try {
      const expiresList = getPublicShareAttachmentExpires(safeFile);
      if (expiresList && expiresList.some((exp) => isShareActive(exp))) {
        return { allowed: true, isAuthed: false };
      }
    } catch {}

    return { allowed: false, isAuthed: false };
  }

  const SAFE_INLINE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/gif',
    'image/webp',
    'image/x-icon',
    'application/pdf',
    'text/plain',
    'text/markdown',
  ]);

  function applyAttachmentSecurityHeaders(reply: FastifyReply, rawContentType: string, ext: string): string {
    const baseMime = (rawContentType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    if (ext === 'svg' || ext === 'svgz' || baseMime === 'image/svg+xml') {
      reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
      return 'image/svg+xml';
    }
    if (['html', 'htm', 'xhtml', 'xml', 'mhtml', 'js', 'mjs', 'cjs'].includes(ext) || baseMime.includes('html') || baseMime.includes('javascript') || baseMime.includes('xml')) {
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
      reply.header('Content-Disposition', 'attachment');
      return 'application/octet-stream';
    }
    if (SAFE_INLINE_MIMES.has(baseMime)) {
      reply.header('Content-Security-Policy', "default-src 'none'");
      return rawContentType;
    }
    reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    return 'application/octet-stream';
  }

  // 获取文件原始内容 (用于图片预览/直接内嵌)
  fastify.get('/api/notes/raw/:filename', async (request, reply) => {
    const { filename } = request.params as { filename: string };
    const safeFile = basename(filename);

    if (WINDOWS_RESERVED.test(safeFile) || safeFile.includes('..') || !SAFE_FILENAME_REGEX.test(safeFile)) {
      return reply.status(400).send({ error: '无效的文件名' });
    }

    const access = await checkAttachmentAccess(request, safeFile);
    if (!access.allowed) {
      return reply.status(401).send({ error: '未授权访问附件，请先登录' });
    }

    const ext = safeFile.split('.').pop()?.toLowerCase() || '';
    const cacheHeader = access.isAuthed
      ? 'private, max-age=86400'
      : 'private, no-cache, no-store, must-revalidate';

    const config = getStorageSettings();
    if (config.storage_type === 'r2' && config.r2_bucket_name) {
      if (config.r2_public_domain) {
        const domain = config.r2_public_domain.trim().replace(/\/+$/, '');
        if (isSafeUrl(domain)) {
          return reply.redirect(`${domain}/${encodeURIComponent(safeFile)}`);
        }
      }

      const client = getR2Client(config);
      if (client) {
        try {
          const cmd = new GetObjectCommand({
            Bucket: config.r2_bucket_name.trim(),
            Key: safeFile,
          });
          const res = await client.send(cmd);
          const safeContentType = applyAttachmentSecurityHeaders(reply, res.ContentType || 'application/octet-stream', ext);
          reply.header('Content-Type', safeContentType);
          reply.header('Cache-Control', cacheHeader);
          return reply.send(res.Body);
        } catch {}
      }
    }

    const filePath = resolve(UPLOAD_DIR, safeFile);
    if (!filePath.startsWith(UPLOAD_DIR + sep)) {
      return reply.status(404).send({ error: '文件不存在' });
    }
    let fileStat;
    try {
      fileStat = await fsPromises.stat(filePath);
    } catch {
      return reply.status(404).send({ error: '文件不存在' });
    }
    if (!fileStat.isFile()) {
      return reply.status(404).send({ error: '文件不存在' });
    }

    const etag = `W/"${fileStat.size.toString(16)}-${Math.trunc(fileStat.mtimeMs).toString(16)}"`;
    reply.header('ETag', etag);
    reply.header('Cache-Control', cacheHeader);
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    const mimeTypes: Record<string, string> = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      svg: 'image/svg+xml',
      pdf: 'application/pdf',
      txt: 'text/plain; charset=utf-8',
      md: 'text/markdown; charset=utf-8',
    };

    const rawContentType = mimeTypes[ext] || 'application/octet-stream';
    const contentType = applyAttachmentSecurityHeaders(reply, rawContentType, ext);
    const stream = createReadStream(filePath);
    return reply
      .header('Content-Type', contentType)
      .header('Content-Length', String(fileStat.size))
      .send(stream);
  });

  // 下载附件文件
  fastify.get('/api/notes/download/:filename', async (request, reply) => {
    const { filename } = request.params as { filename: string };
    const { name } = request.query as { name?: string };
    const safeFile = basename(filename);

    if (WINDOWS_RESERVED.test(safeFile) || safeFile.includes('..') || !SAFE_FILENAME_REGEX.test(safeFile)) {
      return reply.status(400).send({ error: '无效的文件名' });
    }

    const access = await checkAttachmentAccess(request, safeFile);
    if (!access.allowed) {
      return reply.status(401).send({ error: '未授权下载附件，请先登录' });
    }

    const downloadName = String(name || safeFile).replace(/[\r\n"]/g, '_');
    const asciiFallback = downloadName.replace(/[^\x20-\x7E]/g, '_') || 'download';
    const contentDisp = `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`;

    const config = getStorageSettings();
    if (config.storage_type === 'r2' && config.r2_bucket_name) {
      if (config.r2_public_domain) {
        const domain = config.r2_public_domain.trim().replace(/\/+$/, '');
        if (isSafeUrl(domain)) {
          return reply.redirect(`${domain}/${encodeURIComponent(safeFile)}`);
        }
      }

      const client = getR2Client(config);
      if (client) {
        try {
          const cmd = new GetObjectCommand({
            Bucket: config.r2_bucket_name.trim(),
            Key: safeFile,
          });
          const res = await client.send(cmd);
          reply
            .header('Content-Type', 'application/octet-stream')
            .header('Content-Disposition', contentDisp)
            .header('Content-Security-Policy', "default-src 'none'; sandbox")
            .header('Cache-Control', 'private, no-cache, no-store, must-revalidate');
          return reply.send(res.Body);
        } catch {
          return reply.status(404).send({ error: '无法从 R2 读取文件' });
        }
      }
    }

    const localFile = resolve(UPLOAD_DIR, safeFile);
    if (!localFile.startsWith(UPLOAD_DIR + sep)) {
      return reply.status(404).send({ error: '本地文件已被删除' });
    }
    let dlStat;
    try {
      dlStat = await fsPromises.stat(localFile);
    } catch {
      return reply.status(404).send({ error: '本地文件已被删除' });
    }
    if (!dlStat.isFile()) {
      return reply.status(404).send({ error: '本地文件已被删除' });
    }

    const stream = createReadStream(localFile);
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Length', String(dlStat.size))
      .header('Content-Disposition', contentDisp)
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, no-cache, no-store, must-revalidate')
      .send(stream);
  });

}
