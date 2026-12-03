import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from 'fs';
import { resolve, sep, extname } from 'path';
import dbHelper, { saveDatabase, DATA_DIR } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';

const CLIPBOARD_DIR = resolve(DATA_DIR, 'clipboard');
if (!existsSync(CLIPBOARD_DIR)) {
  mkdirSync(CLIPBOARD_DIR, { recursive: true });
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_STORAGE_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[a-z0-9]{1,10})?$/i;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20MB
const MAX_ACTIVE_ITEMS = 500;

const SAFE_INLINE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
]);

function sniffClipboardMime(buffer: Buffer, claimedMime: string, filename: string): { mime: string; isImage: boolean } {
  const ext = extname(filename || '').toLowerCase().replace(/^\./, '');
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mime: 'image/png', isImage: true };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', isImage: true };
  }
  if (
    buffer.length >= 6 &&
    (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return { mime: 'image/gif', isImage: true };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', isImage: true };
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === '%PDF') {
    return { mime: 'application/pdf', isImage: false };
  }
  // 禁止 HTML / SVG / 脚本伪装成安全图片内联渲染
  const head = buffer.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
  if (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<svg') ||
    head.includes('<script') ||
    ['html', 'htm', 'xhtml', 'svg', 'svgz', 'xml', 'mhtml', 'js', 'mjs', 'cjs'].includes(ext)
  ) {
    return { mime: 'application/octet-stream', isImage: false };
  }
  const baseClaimed = String(claimedMime || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  if (SAFE_INLINE_IMAGE_MIMES.has(baseClaimed)) {
    return { mime: baseClaimed, isImage: true };
  }
  return { mime: 'application/octet-stream', isImage: false };
}

function removePhysicalFile(storageKey: string): void {
  if (!storageKey || !SAFE_STORAGE_KEY_RE.test(storageKey)) return;
  const full = resolve(CLIPBOARD_DIR, storageKey);
  if (!full.startsWith(CLIPBOARD_DIR + sep)) return;
  try {
    if (existsSync(full)) unlinkSync(full);
  } catch {}
}

function computeExpiresAt(ttlMinutes?: number | null): string | null {
  if (ttlMinutes === undefined || ttlMinutes === null || ttlMinutes <= 0) return null;
  const clamped = Math.min(30 * 24 * 60, Math.max(5, Math.round(ttlMinutes)));
  return new Date(Date.now() + clamped * 60 * 1000).toISOString();
}

export function purgeExpiredClipboardItems(): number {
  const rows = dbHelper.all(
    'SELECT id, storage_key, expires_at FROM clipboard_items WHERE expires_at IS NOT NULL'
  ) as Array<{ id: string; storage_key: string; expires_at: string }>;
  const now = Date.now();
  let removed = 0;
  for (const r of rows) {
    const expMs = new Date(r.expires_at).getTime();
    if (Number.isFinite(expMs) && expMs <= now) {
      if (r.storage_key) removePhysicalFile(r.storage_key);
      dbHelper.run('DELETE FROM clipboard_items WHERE id = ?', [r.id]);
      removed++;
    }
  }
  if (removed > 0) saveDatabase();
  return removed;
}

function enforceClipboardQuota(): void {
  const cntRow = dbHelper.get('SELECT COUNT(*) as cnt FROM clipboard_items') as { cnt?: number } | undefined;
  const total = Number(cntRow?.cnt || 0);
  if (total < MAX_ACTIVE_ITEMS) return;
  const overflow = total - MAX_ACTIVE_ITEMS + 1;
  const victims = dbHelper.all(
    'SELECT id, storage_key FROM clipboard_items WHERE is_pinned = 0 ORDER BY created_at ASC LIMIT ?',
    [overflow]
  ) as Array<{ id: string; storage_key: string }>;
  for (const v of victims) {
    if (v.storage_key) removePhysicalFile(v.storage_key);
    dbHelper.run('DELETE FROM clipboard_items WHERE id = ?', [v.id]);
  }
}

function serializeClipboardRow(row: any) {
  return {
    id: String(row.id),
    type: row.type === 'image' || row.type === 'file' ? row.type : 'text',
    title: String(row.title || ''),
    content: String(row.content || ''),
    filename: String(row.filename || ''),
    mimeType: String(row.mime_type || ''),
    size: Number(row.size || 0),
    isPinned: !!row.is_pinned,
    expiresAt: row.expires_at || null,
    createdAt: row.created_at,
    fileUrl: row.storage_key ? `/api/clipboard/file/${row.id}` : null,
  };
}

const createTextSchema = z.object({
  content: z.string().min(1, '内容不能为空').max(200_000, '单条剪贴板文本最多 200KB'),
  title: z.string().trim().max(120).optional().default(''),
  ttlMinutes: z.number().int().min(0).max(30 * 24 * 60).optional().default(1440),
  isPinned: z.boolean().optional().default(false),
});

const updateItemSchema = z.object({
  title: z.string().trim().max(120).optional(),
  isPinned: z.boolean().optional(),
  ttlMinutes: z.number().int().min(0).max(30 * 24 * 60).nullable().optional(),
});

export default async function clipboardRoutes(fastify: FastifyInstance): Promise<void> {
  // 后台每 5 分钟自动清理过期剪贴板条目与临时文件
  if (process.env.NODE_ENV !== 'test') {
    const timer = setInterval(() => {
      try {
        purgeExpiredClipboardItems();
      } catch {}
    }, 5 * 60 * 1000);
    if (timer.unref) timer.unref();
  }

  // 1. 获取云剪贴板列表（自动先清理过期项）
  fastify.get('/api/clipboard', { preHandler: [requireAuth] }, async (request: FastifyRequest) => {
    purgeExpiredClipboardItems();
    const q = (request.query || {}) as { type?: string; search?: string };
    const rows = dbHelper.all(
      'SELECT * FROM clipboard_items ORDER BY is_pinned DESC, created_at DESC'
    );
    const search = String(q.search || '').trim().toLowerCase();
    const typeFilter = q.type === 'text' || q.type === 'image' || q.type === 'file' ? q.type : 'all';

    const items = rows
      .map(serializeClipboardRow)
      .filter((item) => {
        if (typeFilter !== 'all' && item.type !== typeFilter) return false;
        if (!search) return true;
        return (
          item.title.toLowerCase().includes(search) ||
          item.content.toLowerCase().includes(search) ||
          item.filename.toLowerCase().includes(search)
        );
      });

    return { items };
  });

  // 2. 新建文本 / 代码片段
  fastify.post('/api/clipboard', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = createTextSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    purgeExpiredClipboardItems();
    enforceClipboardQuota();

    const { content, title, ttlMinutes, isPinned } = parsed.data;
    const id = crypto.randomUUID();
    const expiresAt = computeExpiresAt(ttlMinutes);
    const size = Buffer.byteLength(content, 'utf8');

    dbHelper.run(
      `INSERT INTO clipboard_items (id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at)
       VALUES (?, 'text', ?, ?, '', '', 'text/plain', ?, ?, ?)`,
      [id, title, content, size, isPinned ? 1 : 0, expiresAt]
    );
    saveDatabase();

    const row = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    return reply.status(201).send({ item: serializeClipboardRow(row) });
  });

  // 3. 上传临时图片 / 文件至云剪贴板
  fastify.post('/api/clipboard/upload', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const file = await (request as any).file();
    if (!file) {
      return reply.status(400).send({ error: '请选择要上传的图片或文件' });
    }
    const buf: Buffer = await file.toBuffer();
    if (!buf || buf.length === 0) {
      return reply.status(400).send({ error: '文件内容为空' });
    }
    if (buf.length > MAX_UPLOAD_BYTES) {
      return reply.status(413).send({ error: '单个闪传文件大小不能超过 20MB' });
    }

    purgeExpiredClipboardItems();
    enforceClipboardQuota();

    const q = (request.query || {}) as { ttlMinutes?: string; title?: string };
    const ttlNum = q.ttlMinutes !== undefined ? Number(q.ttlMinutes) : 1440;
    const title = String(q.title || '').trim().slice(0, 120);

    const origName = String(file.filename || 'clipboard_file.bin').replace(/[\r\n\\/:*?"<>|]/g, '_').slice(0, 160);
    const { mime, isImage } = sniffClipboardMime(buf, file.mimetype || '', origName);
    const rawExt = extname(origName).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
    const safeExt =
      isImage && rawExt
        ? rawExt
        : rawExt && !['.html', '.htm', '.xhtml', '.svg', '.svgz', '.js', '.mjs', '.cjs'].includes(rawExt)
        ? rawExt
        : '.bin';

    const id = crypto.randomUUID();
    const storageKey = `${id}${safeExt}`;
    const targetPath = resolve(CLIPBOARD_DIR, storageKey);
    if (!targetPath.startsWith(CLIPBOARD_DIR + sep)) {
      return reply.status(400).send({ error: '文件路径非法' });
    }

    if (!existsSync(CLIPBOARD_DIR)) {
      mkdirSync(CLIPBOARD_DIR, { recursive: true });
    }
    writeFileSync(targetPath, buf, { mode: 0o600 });

    const expiresAt = computeExpiresAt(Number.isFinite(ttlNum) ? ttlNum : 1440);
    dbHelper.run(
      `INSERT INTO clipboard_items (id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, 0, ?)`,
      [id, isImage ? 'image' : 'file', title || origName, origName, storageKey, mime, buf.length, expiresAt]
    );
    saveDatabase();

    const row = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    return reply.status(201).send({ item: serializeClipboardRow(row) });
  });

  // 4. 鉴权访问/下载闪传文件（严格隔离防 XSS）
  fastify.get('/api/clipboard/file/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const { download } = (request.query || {}) as { download?: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的文件 ID' });
    }
    purgeExpiredClipboardItems();

    const row = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    if (!row || !row.storage_key || !SAFE_STORAGE_KEY_RE.test(row.storage_key)) {
      return reply.status(404).send({ error: '文件不存在或已过期销毁' });
    }

    const fullPath = resolve(CLIPBOARD_DIR, row.storage_key);
    if (!fullPath.startsWith(CLIPBOARD_DIR + sep) || !existsSync(fullPath)) {
      return reply.status(404).send({ error: '本地文件不存在或已被清理' });
    }

    const data = readFileSync(fullPath);
    const isSafeImg = row.type === 'image' && SAFE_INLINE_IMAGE_MIMES.has(row.mime_type) && download !== '1';
    const safeDispName = String(row.filename || row.storage_key).replace(/[\r\n"]/g, '_');
    const asciiFallback = safeDispName.replace(/[^\x20-\x7E]/g, '_') || 'download';

    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, no-store');

    if (isSafeImg) {
      return reply.header('Content-Type', row.mime_type).send(data);
    }

    return reply
      .header('Content-Type', 'application/octet-stream')
      .header(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeDispName)}`
      )
      .send(data);
  });

  // 5. 更新置顶状态、标题或有效期
  fastify.put('/api/clipboard/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的条目 ID' });
    }
    const parsed = updateItemSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const existing = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '剪贴板条目不存在' });
    }

    const nextTitle = parsed.data.title !== undefined ? parsed.data.title : existing.title;
    const nextPinned = parsed.data.isPinned !== undefined ? (parsed.data.isPinned ? 1 : 0) : existing.is_pinned;
    const nextExpires =
      parsed.data.ttlMinutes !== undefined ? computeExpiresAt(parsed.data.ttlMinutes) : existing.expires_at;

    dbHelper.run(
      'UPDATE clipboard_items SET title = ?, is_pinned = ?, expires_at = ? WHERE id = ?',
      [nextTitle, nextPinned, nextExpires, id]
    );
    saveDatabase();

    const updated = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    return { item: serializeClipboardRow(updated) };
  });

  // 6. 删除单条记录及文件
  fastify.delete('/api/clipboard/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的条目 ID' });
    }
    const existing = dbHelper.get('SELECT id, storage_key FROM clipboard_items WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '剪贴板条目不存在' });
    }
    if (existing.storage_key) removePhysicalFile(existing.storage_key);
    dbHelper.run('DELETE FROM clipboard_items WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });

  // 7. 清空所有非置顶临时条目
  fastify.delete('/api/clipboard', { preHandler: [requireAuth] }, async () => {
    const rows = dbHelper.all('SELECT id, storage_key FROM clipboard_items WHERE is_pinned = 0') as Array<{
      id: string;
      storage_key: string;
    }>;
    for (const r of rows) {
      if (r.storage_key) removePhysicalFile(r.storage_key);
    }
    dbHelper.run('DELETE FROM clipboard_items WHERE is_pinned = 0');
    saveDatabase();
    return { success: true, cleared: rows.length };
  });
}
