import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import dbHelper from '../db/index.js';
import { optionalAuth, isAdminUser } from '../middleware/auth.js';
import { buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { createRateLimiter } from '../utils/rate-limit.js';

const searchRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });

function checkSearchRateLimit(key: string, limit: number): boolean {
  return searchRateLimiter.consume(key, limit).allowed;
}

function escapeLike(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function buildServerSnippet(rawText: string, keyword: string, maxLen = 84): string {
  const clean = String(rawText || '')
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' [图片] ')
    .replace(/[#*`>\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (!keyword) return clean.slice(0, maxLen);
  const idx = clean.toLowerCase().indexOf(keyword.toLowerCase());
  if (idx === -1) return clean.slice(0, maxLen);
  const half = Math.floor((maxLen - keyword.length) / 2);
  const start = Math.max(0, idx - half);
  const end = Math.min(clean.length, start + maxLen);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

export default async function searchRoutes(fastify: FastifyInstance): Promise<void> {
  // 统一跨模块按需全文检索接口（未登录仅检索公开书签，内置单 IP 窗口限流防刷库）
  fastify.get('/api/search', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const caller = (request as any).user;
    const isLoggedIn = Boolean(caller);
    const isAdmin = isLoggedIn && isAdminUser(caller);
    const isMember = isLoggedIn && !isAdmin;
    const rateKey = `${isLoggedIn ? 'auth' : 'anon'}:${request.ip || 'unknown'}`;
    if (!checkSearchRateLimit(rateKey, isLoggedIn ? 180 : 60)) {
      return reply.status(429).send({ error: '检索过于频繁，请稍后再试' });
    }

    const queryObj = (request.query || {}) as { q?: string; limit?: string };
    const rawQ = String(queryObj.q || '').trim().slice(0, 100);
    const rawLimit = queryObj.limit !== undefined && String(queryObj.limit).trim() !== '' ? Number(queryObj.limit) : 6;
    const limit = Number.isFinite(rawLimit) ? Math.min(10, Math.max(1, Math.trunc(rawLimit))) : 6;

    if (!rawQ) {
      return {
        query: '',
        bookmarks: [],
        notes: [],
        snippets: [],
        reminders: [],
        clipboard: [],
        imgbed: [],
      };
    }

    const searchVer = isAdmin
      ? `admin:${caller.userId}:b${getCacheVersion('bookmarks')}:c${getCacheVersion('categories')}:n${getCacheVersion('notes')}:sn${getCacheVersion('snippets')}:r${getCacheVersion('reminders')}:cl${getCacheVersion('clipboard')}:im${getCacheVersion('imgbed')}`
      : isMember
        ? `member:${caller.userId}:b${getCacheVersion('bookmarks')}:c${getCacheVersion('categories')}:n${getCacheVersion('notes')}`
        : `pub:b${getCacheVersion('bookmarks')}:c${getCacheVersion('categories')}`;
    const etag = buildWeakEtag('bookmarks', `search:${searchVer}:${limit}:${rawQ}`);
    reply.header('ETag', etag).header('Vary', 'Cookie, Authorization').header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    const likePattern = `%${escapeLike(rawQ)}%`;

    // 1. 书签检索（严格按角色与 owner_id 隔离，杜绝跨用户私有书签泄露）
    const bookmarkRows = isAdmin
      ? dbHelper.all(
          `SELECT id, title, url, description, is_private
             FROM bookmarks
            WHERE deleted_at IS NULL
              AND (owner_id IS NULL OR owner_id = ?)
              AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')
            ORDER BY sort_order ASC, id DESC
            LIMIT ?`,
          [caller.userId, likePattern, likePattern, likePattern, Math.max(limit, 8)]
        )
      : isMember
        ? dbHelper.all(
            `SELECT b.id, b.title, b.url, b.description, b.is_private
               FROM bookmarks b
               LEFT JOIN categories c ON b.category_id = c.id
               LEFT JOIN categories p ON c.parent_id = p.id
              WHERE b.deleted_at IS NULL
                AND (
                  b.owner_id = ?
                  OR (b.is_private = 0 AND COALESCE(c.is_private, 0) = 0 AND COALESCE(p.is_private, 0) = 0 AND (b.owner_id IS NULL OR b.owner_id = 1))
                )
                AND (b.title LIKE ? ESCAPE '\\' OR b.description LIKE ? ESCAPE '\\' OR b.url LIKE ? ESCAPE '\\')
              ORDER BY b.sort_order ASC, b.id DESC
              LIMIT ?`,
            [caller.userId, likePattern, likePattern, likePattern, Math.max(limit, 8)]
          )
        : dbHelper.all(
            `SELECT b.id, b.title, b.url, b.description, b.is_private
               FROM bookmarks b
               LEFT JOIN categories c ON b.category_id = c.id
               LEFT JOIN categories p ON c.parent_id = p.id
              WHERE b.deleted_at IS NULL
                AND b.is_private = 0
                AND (b.category_id IS NULL OR (COALESCE(c.is_private, 0) = 0 AND COALESCE(p.is_private, 0) = 0))
                AND (b.owner_id IS NULL OR b.owner_id = 1)
                AND (b.title LIKE ? ESCAPE '\\' OR b.description LIKE ? ESCAPE '\\' OR b.url LIKE ? ESCAPE '\\')
              ORDER BY b.sort_order ASC, b.id DESC
              LIMIT ?`,
            [likePattern, likePattern, likePattern, Math.max(limit, 8)]
          );

    const bookmarks = bookmarkRows.map((b: any) => ({
      id: b.id,
      title: b.title || b.url,
      url: b.url,
      description: b.description || '',
      snippet: buildServerSnippet(b.description || b.url, rawQ, 76),
    }));

    if (!isLoggedIn) {
      return {
        query: rawQ,
        bookmarks,
        notes: [],
        snippets: [],
        reminders: [],
        clipboard: [],
        imgbed: [],
      };
    }

    // 2. 笔记全文检索（按 owner_id 隔离，并跳过端到端加密笔记正文）
    const noteOwnerCond = isAdmin ? '(owner_id IS NULL OR owner_id = ?)' : 'owner_id = ?';
    const noteRows = dbHelper.all(
      `SELECT id, title, content, category_id, tags, updated_at, COALESCE(is_encrypted, 0) AS is_encrypted
         FROM notes
        WHERE deleted_at IS NULL
          AND ${noteOwnerCond}
          AND (
            title LIKE ? ESCAPE '\\'
            OR tags LIKE ? ESCAPE '\\'
            OR (COALESCE(is_encrypted, 0) = 0 AND content LIKE ? ESCAPE '\\')
          )
        ORDER BY is_pinned DESC, updated_at DESC
        LIMIT ?`,
      [caller.userId, likePattern, likePattern, likePattern, limit]
    );
    const notes = noteRows.map((n: any) => ({
      id: n.id,
      title: n.title || '未命名笔记',
      snippet: n.is_encrypted ? '🔒 端到端加密笔记（打开后在本地解密查阅）' : (buildServerSnippet(n.content || '', rawQ, 82) || '空白笔记'),
      category_id: n.category_id ?? null,
      is_encrypted: Boolean(n.is_encrypted),
      updated_at: n.updated_at || '',
    }));

    // 成员账号仅返回书签与自身笔记检索结果，禁止泄露管理员工作台数据（片段/待办/闪传/图床）
    if (isMember) {
      return {
        query: rawQ,
        bookmarks,
        notes,
        snippets: [],
        reminders: [],
        clipboard: [],
        imgbed: [],
      };
    }

    // 2.5 代码片段库全文检索（回车直接复制）
    const snippetRows = dbHelper.all(
      `SELECT id, title, category, language, description, content, tags
         FROM snippets
        WHERE deleted_at IS NULL
          AND (
            title LIKE ? ESCAPE '\\'
            OR description LIKE ? ESCAPE '\\'
            OR content LIKE ? ESCAPE '\\'
            OR tags LIKE ? ESCAPE '\\'
          )
        ORDER BY is_pinned DESC, updated_at DESC
        LIMIT ?`,
      [likePattern, likePattern, likePattern, likePattern, limit]
    );
    const snippets = snippetRows.map((s: any) => ({
      id: s.id,
      title: s.title || '未命名片段',
      category: s.category || 'command',
      language: s.language || 'bash',
      snippet: buildServerSnippet(s.description || s.content || '', rawQ, 80) || s.language || '代码片段',
      copyContent: String(s.content || '').slice(0, 20000),
    }));

    // 3. 待办与订阅检索
    const remRows = dbHelper.all(
      `SELECT id, title, notes, type, status, due_at
         FROM reminders
        WHERE title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
        ORDER BY CASE WHEN status = 'completed' THEN 1 ELSE 0 END ASC, due_at ASC
        LIMIT ?`,
      [likePattern, likePattern, limit]
    );
    const reminders = remRows.map((r: any) => ({
      id: r.id,
      title: r.title,
      type: r.type === 'subscription' ? 'subscription' : 'todo',
      status: r.status === 'completed' ? 'completed' : 'pending',
      snippet: r.notes
        ? buildServerSnippet(r.notes, rawQ, 72)
        : (r.type === 'subscription' ? '订阅续费' : '待办事项'),
      due_at: r.due_at || null,
    }));

    // 4. 云剪贴板（闪传）全文检索
    const clipRows = dbHelper.all(
      `SELECT id, type, title, content, filename
         FROM clipboard_items
        WHERE deleted_at IS NULL
          AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
          AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR filename LIKE ? ESCAPE '\\')
        ORDER BY is_pinned DESC, created_at DESC
        LIMIT ?`,
      [likePattern, likePattern, likePattern, limit]
    );
    const clipboard = clipRows.map((c: any) => ({
      id: c.id,
      type: c.type,
      title: c.title || (c.type === 'text' ? String(c.content || '').slice(0, 40) : c.filename),
      filename: c.filename || '',
      snippet: c.type === 'text' ? buildServerSnippet(c.content || '', rawQ, 80) : '点击打开闪传',
      copyContent: c.type === 'text' ? String(c.content || '').slice(0, 20000) : '',
    }));

    // 5. 图床图片检索
    const imgRows = dbHelper.all(
      `SELECT i.id, i.filename, i.url, c.name AS category_name
         FROM image_host_items i
         LEFT JOIN image_host_categories c ON i.category_id = c.id
        WHERE i.deleted_at IS NULL
          AND (i.filename LIKE ? ESCAPE '\\' OR COALESCE(c.name, '') LIKE ? ESCAPE '\\')
        ORDER BY i.created_at DESC
        LIMIT ?`,
      [likePattern, likePattern, limit]
    );
    const imgbed = imgRows.map((img: any) => ({
      id: img.id,
      filename: img.filename || '图床图片',
      category_name: img.category_name || '',
      failover_url: img.id ? `/api/imgbed/v/${img.id}` : img.url,
    }));

    return {
      query: rawQ,
      bookmarks,
      notes,
      snippets,
      reminders,
      clipboard,
      imgbed,
    };
  });
}
