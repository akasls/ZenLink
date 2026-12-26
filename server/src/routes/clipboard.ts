import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { existsSync, mkdirSync } from 'fs';
import { resolve, extname } from 'path';
import dbHelper, { saveDatabase, DATA_DIR, getTrashRetentionDays } from '../db/index.js';
import { requireAdmin, optionalAuth, isAdminUser } from '../middleware/auth.js';
import { buildWeakEtag, matchesIfNoneMatch } from '../utils/cache.js';
import { createRateLimiter } from '../utils/rate-limit.js';
import { isSafeUrl, safeFetch, getBoundedResponseText } from '../services/meta-scraper.js';
import { saveClipboardAsset, openClipboardAssetStream, deleteClipboardAsset } from '../utils/s3.js';
import { decryptAtRest } from '../utils/crypto-at-rest.js';

const CLIPBOARD_DIR = resolve(DATA_DIR, 'clipboard');
if (!existsSync(CLIPBOARD_DIR)) {
  mkdirSync(CLIPBOARD_DIR, { recursive: true });
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_STORAGE_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[a-z0-9]{1,10})?$/i;
const SHARE_CODE_RE = /^[a-zA-Z0-9]{6,24}$/;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20MB
const MAX_ACTIVE_ITEMS = 500;
const CLIP_SHARE_COOKIE = 'clip_share_access';
const MAX_SSE_CLIENTS = 50;
const MAX_SSE_CLIENTS_PER_USER = 16;

interface ClipboardSseClient {
  reply: FastifyReply;
  userId: number;
  sid?: string;
  tokenVersion?: number;
  isApiKey?: boolean;
  apiKeyId?: string;
  expMs?: number;
}

const clipboardSseClients = new Set<ClipboardSseClient>();

function closeSseClient(client: ClipboardSseClient): void {
  clipboardSseClients.delete(client);
  if (!client.reply.raw.writableEnded && !client.reply.raw.destroyed) {
    try {
      client.reply.raw.end();
    } catch {}
  }
}

function isSseClientStillAuthorized(client: ClipboardSseClient): boolean {
  if (client.reply.raw.writableEnded || client.reply.raw.destroyed) return false;
  if (client.expMs && Date.now() >= client.expMs) return false;

  if (client.isApiKey && client.apiKeyId) {
    const keyRow = dbHelper.get(
      'SELECT is_active, expires_at, scopes FROM api_keys WHERE id = ? AND user_id = ?',
      [client.apiKeyId, client.userId]
    ) as { is_active?: number; expires_at?: string | null; scopes?: string } | undefined;
    if (!keyRow || !keyRow.is_active) return false;
    if (keyRow.expires_at) {
      const exp = new Date(keyRow.expires_at.endsWith('Z') ? keyRow.expires_at : `${keyRow.expires_at}Z`).getTime();
      if (Number.isFinite(exp) && exp <= Date.now()) return false;
    }
    try {
      const scopes = JSON.parse(keyRow.scopes || '[]');
      if (!Array.isArray(scopes) || !scopes.includes('clipboard:read')) return false;
    } catch {
      return false;
    }
    return true;
  }

  const userRow = dbHelper.get('SELECT token_version, role, disabled FROM users WHERE id = ?', [client.userId]) as
    | { token_version?: number; role?: string; disabled?: number }
    | undefined;
  if (!userRow) return false;
  if (Number(userRow.disabled || 0) === 1) return false;
  if (userRow.role === 'member') return false;
  if (client.tokenVersion !== undefined && Number(userRow.token_version || 1) !== Number(client.tokenVersion)) {
    return false;
  }
  if (client.sid) {
    const sessRow = dbHelper.get(
      'SELECT revoked_at, expires_at FROM user_sessions WHERE id = ? AND user_id = ?',
      [client.sid, client.userId]
    ) as { revoked_at?: string | null; expires_at?: string | null } | undefined;
    if (!sessRow || sessRow.revoked_at) return false;
    if (sessRow.expires_at) {
      const exp = new Date(sessRow.expires_at.endsWith('Z') ? sessRow.expires_at : `${sessRow.expires_at}Z`).getTime();
      if (Number.isFinite(exp) && exp <= Date.now()) return false;
    }
  }
  return true;
}

export function revokeClipboardSseConnections(opts: {
  userId?: number;
  sid?: string;
  exceptSid?: string;
  apiKeyId?: string;
}): number {
  let closed = 0;
  for (const client of Array.from(clipboardSseClients)) {
    if (opts.apiKeyId) {
      if (client.isApiKey && client.apiKeyId === opts.apiKeyId) {
        closeSseClient(client);
        closed++;
      }
      continue;
    }
    if (opts.userId !== undefined && client.userId !== opts.userId) continue;
    if (opts.sid) {
      if (client.sid === opts.sid) {
        closeSseClient(client);
        closed++;
      }
      continue;
    }
    if (opts.exceptSid) {
      if (!client.isApiKey && client.sid !== opts.exceptSid) {
        closeSseClient(client);
        closed++;
      }
      continue;
    }
    if (!client.isApiKey) {
      closeSseClient(client);
      closed++;
    }
  }
  return closed;
}

export function closeAllClipboardSseConnections(): number {
  let closed = 0;
  for (const client of Array.from(clipboardSseClients)) {
    closeSseClient(client);
    closed++;
  }
  return closed;
}

export function broadcastClipboardEvent(action: string, itemId?: string): void {
  if (clipboardSseClients.size === 0) return;
  const payload = `event: change\ndata: ${JSON.stringify({ action, itemId: itemId || null, ts: Date.now() })}\n\n`;
  for (const client of Array.from(clipboardSseClients)) {
    if (!isSseClientStillAuthorized(client)) {
      closeSseClient(client);
      continue;
    }
    try {
      client.reply.raw.write(payload);
    } catch {
      closeSseClient(client);
    }
  }
}

const SAFE_INLINE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
]);

export interface ClipboardAttachment {
  id: string;
  filename: string;
  storageKey: string;
  mimeType: string;
  size: number;
  isImage: boolean;
  url: string;
}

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
  deleteClipboardAsset(storageKey, CLIPBOARD_DIR);
}

function parseAttachments(raw: unknown): ClipboardAttachment[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((a) => a && typeof a.storageKey === 'string' && SAFE_STORAGE_KEY_RE.test(a.storageKey))
      .map((a) => ({
        id: String(a.id || a.storageKey),
        filename: String(a.filename || a.storageKey).slice(0, 160),
        storageKey: String(a.storageKey),
        mimeType: String(a.mimeType || 'application/octet-stream'),
        size: Number(a.size || 0),
        isImage: Boolean(a.isImage),
        url: `/api/clipboard/asset/${a.storageKey}`,
      }));
  } catch {
    return [];
  }
}

function removeItemPhysicalFiles(row: { storage_key?: string; attachments?: string }): void {
  if (row.storage_key) removePhysicalFile(row.storage_key);
  for (const att of parseAttachments(row.attachments)) {
    removePhysicalFile(att.storageKey);
  }
}

function computeExpiresAt(ttlMinutes?: number | null): string | null {
  if (ttlMinutes === undefined || ttlMinutes === null || ttlMinutes <= 0) return null;
  const clamped = Math.min(30 * 24 * 60, Math.max(5, Math.round(ttlMinutes)));
  return new Date(Date.now() + clamped * 60 * 1000).toISOString();
}

function generateShareCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

let lastClipboardPurgeMs = 0;
const CLIPBOARD_PURGE_THROTTLE_MS = 15_000;

export function purgeExpiredClipboardItems(force = false): number {
  const now = Date.now();
  if (!force && process.env.NODE_ENV !== 'test' && now - lastClipboardPurgeMs < CLIPBOARD_PURGE_THROTTLE_MS) {
    return 0;
  }
  lastClipboardPurgeMs = now;
  let removed = 0;

  // 1. 清理到达 TTL 过期时间的条目（单次批量删除，避免 N+1 DELETE 循环）
  const expRows = dbHelper.all(
    'SELECT id, storage_key, attachments, expires_at FROM clipboard_items WHERE expires_at IS NOT NULL'
  ) as Array<{ id: string; storage_key: string; attachments?: string; expires_at: string }>;
  const expiredVictims = expRows.filter((r) => {
    const expMs = new Date(r.expires_at).getTime();
    return Number.isFinite(expMs) && expMs <= now;
  });
  if (expiredVictims.length > 0) {
    for (const r of expiredVictims) {
      removeItemPhysicalFiles(r);
    }
    const placeholders = expiredVictims.map(() => '?').join(',');
    dbHelper.run(
      `DELETE FROM clipboard_items WHERE id IN (${placeholders})`,
      expiredVictims.map((r) => r.id)
    );
    removed += expiredVictims.length;
  }

  // 2. 清理回收站内超过系统设定保留天数的条目（单次批量删除）
  const days = getTrashRetentionDays();
  const trashRows = dbHelper.all(
    `SELECT id, storage_key, attachments FROM clipboard_items
      WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', '-' || ? || ' days')`,
    [days]
  ) as Array<{ id: string; storage_key: string; attachments?: string }>;
  if (trashRows.length > 0) {
    for (const r of trashRows) {
      removeItemPhysicalFiles(r);
    }
    const placeholders = trashRows.map(() => '?').join(',');
    dbHelper.run(
      `DELETE FROM clipboard_items WHERE id IN (${placeholders})`,
      trashRows.map((r) => r.id)
    );
    removed += trashRows.length;
  }

  if (removed > 0) saveDatabase();
  return removed;
}

function enforceClipboardQuota(): void {
  const cntRow = dbHelper.get('SELECT COUNT(*) as cnt FROM clipboard_items WHERE deleted_at IS NULL') as
    | { cnt?: number }
    | undefined;
  const total = Number(cntRow?.cnt || 0);
  if (total < MAX_ACTIVE_ITEMS) return;
  const overflow = total - MAX_ACTIVE_ITEMS + 1;
  const victims = dbHelper.all(
    'SELECT id, storage_key, attachments FROM clipboard_items WHERE deleted_at IS NULL AND is_pinned = 0 ORDER BY created_at ASC LIMIT ?',
    [overflow]
  ) as Array<{ id: string; storage_key: string; attachments?: string }>;
  if (victims.length > 0) {
    for (const v of victims) {
      removeItemPhysicalFiles(v);
    }
    const placeholders = victims.map(() => '?').join(',');
    dbHelper.run(
      `DELETE FROM clipboard_items WHERE id IN (${placeholders})`,
      victims.map((v) => v.id)
    );
  }
}

function serializeClipboardRow(row: any, forPublic = false) {
  const attachments = parseAttachments(row.attachments);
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
    deletedAt: row.deleted_at || null,
    createdAt: row.created_at,
    fileUrl: row.storage_key ? `/api/clipboard/file/${row.id}` : null,
    attachments,
    shareCode: forPublic ? undefined : (row.share_code || null),
    hasSharePassword: forPublic ? undefined : Boolean(row.share_password),
  };
}

const attachmentInputSchema = z.object({
  id: z.string().max(80).optional(),
  filename: z.string().min(1).max(160),
  storageKey: z.string().regex(SAFE_STORAGE_KEY_RE, '非法附件标识'),
  mimeType: z.string().max(100),
  size: z.number().int().min(0).max(MAX_UPLOAD_BYTES),
  isImage: z.boolean(),
});

const createTextSchema = z.object({
  content: z.string().max(200_000, '单条剪贴板文本最多 200KB').optional().default(''),
  title: z.string().trim().max(120).optional().default(''),
  ttlMinutes: z.number().int().min(0).max(30 * 24 * 60).optional().default(0), // 默认永不过期
  isPinned: z.boolean().optional().default(false),
  attachments: z.array(attachmentInputSchema).max(12).optional().default([]),
});

const updateItemSchema = z.object({
  title: z.string().trim().max(120).optional(),
  content: z.string().max(200_000).optional(),
  isPinned: z.boolean().optional(),
  ttlMinutes: z.number().int().min(0).max(30 * 24 * 60).nullable().optional(),
  expiresAt: z.string().max(64).nullable().optional(),
  attachments: z.array(attachmentInputSchema).max(12).optional(),
});

const shareConfigSchema = z.object({
  password: z.string().max(64).optional().default(''),
});

// 公开闪传读取与分享密码防爆破双维度限流（IP + ShareCode）
const publicGetRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60 * 1000 });
const verifyIpRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 5 * 60 * 1000 });
const verifyCodeRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 10 * 60 * 1000 });

function checkPublicGetRateLimit(ip: string): boolean {
  return publicGetRateLimiter.consume(ip, 60, 60 * 1000).allowed;
}

function checkVerifyRateLimit(ip: string, shareCode: string): boolean {
  const ipOk = verifyIpRateLimiter.consume(ip, 12, 5 * 60 * 1000).allowed;
  const codeOk = verifyCodeRateLimiter.consume(shareCode, 25, 10 * 60 * 1000).allowed;
  return ipOk && codeOk;
}

let cachedClipShareHmacKey: Buffer | null = null;

function getShareHmacKey(): Buffer {
  if (cachedClipShareHmacKey) return cachedClipShareHmacKey;
  const row = dbHelper.get("SELECT value FROM system_settings WHERE key = 'internal_clip_share_secret'") as
    | { value?: string }
    | undefined;
  let secret = String(row?.value || '').trim();
  if (secret.length < 32) {
    secret = crypto.randomBytes(32).toString('hex');
    dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('internal_clip_share_secret', ?)", [
      secret,
    ]);
    saveDatabase();
  }
  cachedClipShareHmacKey = crypto.createHash('sha256').update(`zenlink-clip-share:${secret}`).digest();
  return cachedClipShareHmacKey;
}

function signShareCookie(shareCode: string, ttlSeconds = 6 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${shareCode}.${exp}`;
  const sig = crypto.createHmac('sha256', getShareHmacKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function getAuthorizedShareCodeFromCookie(_fastify: FastifyInstance, request: FastifyRequest): string | null {
  try {
    const raw = (request.cookies as any)?.[CLIP_SHARE_COOKIE];
    if (!raw || typeof raw !== 'string') return null;
    const parts = raw.split('.');
    if (parts.length !== 3) return null;
    const [shareCode, expStr, sig] = parts;
    if (!SHARE_CODE_RE.test(shareCode)) return null;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
    const expected = crypto.createHmac('sha256', getShareHmacKey()).update(`${shareCode}.${expStr}`).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return shareCode;
  } catch {}
  return null;
}

const CLIPBOARD_SELECT_COLS =
  'id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at, deleted_at, created_at, share_code, share_password, attachments';

function escapeSqlLike(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

export default async function clipboardRoutes(fastify: FastifyInstance): Promise<void> {
  // 后台每 5 分钟自动清理过期剪贴板条目与超期回收站
  if (process.env.NODE_ENV !== 'test') {
    const timer = setInterval(() => {
      try {
        purgeExpiredClipboardItems();
      } catch {}
    }, 5 * 60 * 1000);
    if (timer.unref) timer.unref();
  }

  // 0.5 跨设备闪传实时同步 SSE 事件流（基于 HttpOnly Cookie / Bearer 鉴权，禁止 Query 传 token）
  fastify.get('/api/clipboard/events', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const preUser = (request.user || {}) as { userId?: number };
    const preUserId = Number(preUser.userId || 0);
    if (clipboardSseClients.size >= MAX_SSE_CLIENTS) {
      return reply.status(429).send({ error: '当前实时同步连接数已达上限，请稍后重试' });
    }
    let userSseCount = 0;
    for (const c of clipboardSseClients) {
      if (c.userId === preUserId) userSseCount++;
    }
    if (userSseCount >= MAX_SSE_CLIENTS_PER_USER) {
      return reply.status(429).send({ error: '当前账号实时同步连接数已达上限，请关闭多余标签页后重试' });
    }
    const existingHeaders = reply.getHeaders();
    for (const [k, v] of Object.entries(existingHeaders)) {
      if (v !== undefined) {
        reply.raw.setHeader(k, v as any);
      }
    }
    reply.raw.setHeader('X-Content-Type-Options', 'nosniff');
    reply.raw.setHeader('X-Frame-Options', 'SAMEORIGIN');
    reply.raw.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.raw.setHeader('Content-Security-Policy', "default-src 'none'");
    if (request.protocol === 'https') {
      reply.raw.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    reply.raw.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.setHeader('X-Accel-Buffering', 'no');
    reply.hijack();
    reply.raw.flushHeaders();

    const q = (request.query || {}) as { once?: string };
    try {
      reply.raw.write(`event: ready\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
    } catch {
      return;
    }

    if (q.once === '1') {
      try {
        reply.raw.end();
      } catch {}
      return;
    }

    const reqUser = (request.user || {}) as {
      userId?: number;
      sid?: string;
      tokenVersion?: number;
      isApiKey?: boolean;
      apiKeyId?: string;
      exp?: number;
    };
    const sseClient: ClipboardSseClient = {
      reply,
      userId: Number(reqUser.userId || 0),
      sid: reqUser.sid,
      tokenVersion: reqUser.tokenVersion,
      isApiKey: Boolean(reqUser.isApiKey),
      apiKeyId: reqUser.apiKeyId,
      expMs: typeof reqUser.exp === 'number' ? reqUser.exp * 1000 : undefined,
    };

    if (request.raw.destroyed || reply.raw.destroyed || reply.raw.writableEnded) {
      return;
    }

    clipboardSseClients.add(sseClient);
    let cleaned = false;
    const pingTimer = setInterval(() => {
      if (!isSseClientStillAuthorized(sseClient)) {
        cleanup();
        closeSseClient(sseClient);
        return;
      }
      try {
        reply.raw.write(': ping\n\n');
      } catch {
        cleanup();
        closeSseClient(sseClient);
      }
    }, 25_000);
    pingTimer.unref();

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearInterval(pingTimer);
      clipboardSseClients.delete(sseClient);
      request.raw.off('close', cleanup);
      reply.raw.off('close', cleanup);
      reply.raw.off('error', cleanup);
    };

    request.raw.once('close', cleanup);
    reply.raw.once('close', cleanup);
    reply.raw.once('error', cleanup);
  });

  // 0.6 生成闪传分享 / 文本二维码 DataURL（纯本地生成，零外部请求）
  const qrSchema = z.object({
    text: z.string().trim().min(1, '二维码内容不能为空').max(1500, '二维码内容不能超过 1500 字符'),
  });

  fastify.post('/api/clipboard/qr', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = qrSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '二维码参数无效' });
    }
    try {
      const dataUrl = await QRCode.toDataURL(parsed.data.text, {
        width: 220,
        margin: 1,
        errorCorrectionLevel: 'M',
      });
      return { dataUrl };
    } catch {
      return reply.status(500).send({ error: '二维码生成失败' });
    }
  });

  // 1. 获取云剪贴板有效列表（自动先清理过期项 + 下推 SQL 过滤与分页 + 版本化 ETag 304 协商缓存）
  fastify.get('/api/clipboard', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    purgeExpiredClipboardItems();
    const q = (request.query || {}) as { type?: string; search?: string; limit?: string; offset?: string };
    const search = String(q.search || '').trim().toLowerCase();
    const typeFilter = q.type === 'text' || q.type === 'image' || q.type === 'file' ? q.type : 'all';
    const rawLimit = q.limit !== undefined ? Number(q.limit) : 200;
    const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.trunc(rawLimit))) : 200;
    const rawOffset = q.offset !== undefined ? Number(q.offset) : 0;
    const offset = Number.isFinite(rawOffset) ? Math.min(5000, Math.max(0, Math.trunc(rawOffset))) : 0;

    const etag = buildWeakEtag('clipboard', `${typeFilter}:${search}:${limit}:${offset}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    const conditions: string[] = [
      'deleted_at IS NULL',
      "(expires_at IS NULL OR datetime(expires_at) > datetime('now'))",
    ];
    const params: any[] = [];
    if (typeFilter === 'text') {
      conditions.push("type = 'text'");
    }
    if (search) {
      const pat = `%${escapeSqlLike(search)}%`;
      conditions.push(
        "(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(content) LIKE ? ESCAPE '\\' OR LOWER(filename) LIKE ? ESCAPE '\\' OR LOWER(attachments) LIKE ? ESCAPE '\\')"
      );
      params.push(pat, pat, pat, pat);
    }

    if (typeFilter === 'all' || typeFilter === 'text') {
      params.push(limit, offset);
      const rows = dbHelper.all(
        `SELECT ${CLIPBOARD_SELECT_COLS}
           FROM clipboard_items
          WHERE ${conditions.join(' AND ')}
          ORDER BY is_pinned DESC, created_at DESC
          LIMIT ? OFFSET ?`,
        params
      );
      return { items: rows.map((r) => serializeClipboardRow(r)) };
    }

    // image / file 需兼顾附件 JSON 内 isImage 语义，先用 SQL 关键词缩小范围后再精确匹配与切片
    const rows = dbHelper.all(
      `SELECT ${CLIPBOARD_SELECT_COLS}
         FROM clipboard_items
        WHERE ${conditions.join(' AND ')}
        ORDER BY is_pinned DESC, created_at DESC`,
      params
    );

    const items = rows
      .map((r) => serializeClipboardRow(r))
      .filter((item) => {
        if (typeFilter === 'image') {
          return item.type === 'image' || item.attachments.some((a) => a.isImage);
        }
        return item.type === 'file' || item.attachments.some((a) => !a.isImage);
      })
      .slice(offset, offset + limit);

    return { items };
  });

  // 1.5 回收站列表（版本化 ETag 304 协商缓存）
  fastify.get('/api/clipboard/trash', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    purgeExpiredClipboardItems();
    const etag = buildWeakEtag('clipboard', 'trash');
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const rows = dbHelper.all(
      `SELECT ${CLIPBOARD_SELECT_COLS}
         FROM clipboard_items
        WHERE deleted_at IS NOT NULL
        ORDER BY deleted_at DESC
        LIMIT 500`
    );
    return { items: rows.map((r) => serializeClipboardRow(r)), retentionDays: getTrashRetentionDays() };
  });

  // 2. 新建文本 / Markdown / 图文混排消息（默认永不过期）
  fastify.post('/api/clipboard', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = createTextSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const { content, title, ttlMinutes, isPinned, attachments } = parsed.data;
    if (!content.trim() && attachments.length === 0) {
      return reply.status(400).send({ error: '内容与附件不能同时为空' });
    }
    purgeExpiredClipboardItems();
    enforceClipboardQuota();

    const id = crypto.randomUUID();
    const expiresAt = computeExpiresAt(ttlMinutes);
    const normalizedAttachments: ClipboardAttachment[] = attachments.map((a) => ({
      id: a.id || a.storageKey,
      filename: a.filename,
      storageKey: a.storageKey,
      mimeType: a.mimeType,
      size: a.size,
      isImage: a.isImage,
      url: `/api/clipboard/asset/${a.storageKey}`,
    }));
    const size =
      Buffer.byteLength(content, 'utf8') + normalizedAttachments.reduce((acc, a) => acc + a.size, 0);

    dbHelper.run(
      `INSERT INTO clipboard_items (id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at, attachments)
       VALUES (?, 'text', ?, ?, '', '', 'text/markdown', ?, ?, ?, ?)`,
      [id, title, content, size, isPinned ? 1 : 0, expiresAt, JSON.stringify(normalizedAttachments)]
    );
    saveDatabase();
    broadcastClipboardEvent('created', id);

    const row = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    return reply.status(201).send({ item: serializeClipboardRow(row) });
  });

  // 2.5 上传待附带图片/文件资源（供编辑框图文混排使用）
  fastify.post(
    '/api/clipboard/upload-asset',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const file = await (request as any).file();
      if (!file) {
        return reply.status(400).send({ error: '请选择要上传的图片或文件' });
      }
      const buf: Buffer = await file.toBuffer();
      if (!buf || buf.length === 0) {
        return reply.status(400).send({ error: '文件内容为空' });
      }
      if (buf.length > MAX_UPLOAD_BYTES) {
        return reply.status(413).send({ error: '单个文件大小不能超过 20MB' });
      }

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
      try {
        await saveClipboardAsset(storageKey, buf, mime, CLIPBOARD_DIR);
      } catch {
        return reply.status(500).send({ error: '保存附件失败，请检查存储空间后重试' });
      }

      const asset: ClipboardAttachment = {
        id,
        filename: origName,
        storageKey,
        mimeType: mime,
        size: buf.length,
        isImage,
        url: `/api/clipboard/asset/${storageKey}`,
      };
      return reply.status(201).send({ asset });
    }
  );

  // 3. 直接上传独立图片 / 文件至云剪贴板（兼容旧调用与扩展，默认永不过期）
  fastify.post('/api/clipboard/upload', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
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
    const ttlNum = q.ttlMinutes !== undefined ? Number(q.ttlMinutes) : 0;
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
    try {
      await saveClipboardAsset(storageKey, buf, mime, CLIPBOARD_DIR);
    } catch {
      return reply.status(500).send({ error: '保存闪传文件失败，请检查存储空间后重试' });
    }

    const expiresAt = computeExpiresAt(Number.isFinite(ttlNum) ? ttlNum : 0);
    try {
      dbHelper.run(
        `INSERT INTO clipboard_items (id, type, title, content, filename, storage_key, mime_type, size, is_pinned, expires_at)
         VALUES (?, ?, ?, '', ?, ?, ?, ?, 0, ?)`,
        [id, isImage ? 'image' : 'file', title || origName, origName, storageKey, mime, buf.length, expiresAt]
      );
    } catch (err) {
      removePhysicalFile(storageKey);
      throw err;
    }
    saveDatabase();
    broadcastClipboardEvent('created', id);

    const row = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    return reply.status(201).send({ item: serializeClipboardRow(row) });
  });

  // 3.5 AI 智能整理编辑框文本为清晰 Markdown
  fastify.post(
    '/api/clipboard/ai-organize',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const schema = z.object({ content: z.string().min(1, '请先输入要整理的文本').max(50_000) });
      const parsed = schema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const raw = parsed.data.content.trim();
      const fallbackOrganized = raw
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .split('\n')
        .map((line) => line.replace(/[ \t]+$/g, ''))
        .join('\n')
        .trim();

      if (process.env.NODE_ENV === 'test') {
        return { source: 'fallback', content: fallbackOrganized };
      }

      try {
        const apiKeyRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'") as { value?: string } | undefined;
        const aiApiKey = decryptAtRest(apiKeyRow?.value || '');
        if (!aiApiKey) {
          return { source: 'fallback', content: fallbackOrganized };
        }
        const baseUrlRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'base_url'") as { value?: string } | undefined;
        const writingModelRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'writing_model'") as { value?: string } | undefined;
        const modelRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'model'") as { value?: string } | undefined;
        const availableRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'available_models'") as { value?: string } | undefined;

        let availableList: string[] = [];
        try {
          if (availableRow?.value) availableList = JSON.parse(availableRow.value);
        } catch {}

        const cleanBaseUrl = (baseUrlRow?.value || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
        const chatUrl = cleanBaseUrl.endsWith('/chat/completions')
          ? cleanBaseUrl
          : cleanBaseUrl.endsWith('/v1')
            ? `${cleanBaseUrl}/chat/completions`
            : `${cleanBaseUrl}/v1/chat/completions`;
        const model = writingModelRow?.value?.trim() || modelRow?.value?.trim() || availableList[0] || '';
        if (!model || !isSafeUrl(chatUrl)) {
          return { source: 'fallback', content: fallbackOrganized };
        }

        const aiRes = await safeFetch(
          chatUrl,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${aiApiKey}`,
            },
            body: JSON.stringify({
              model,
              messages: [
                {
                  role: 'system',
                  content:
                    '你是一个极简高效的 Markdown 文本整理助手。请将用户发来的杂乱剪贴板内容整理为清晰、易读、结构化的 Markdown（合理使用标题、无序列表、代码块），严格保留原文中的所有 URL、图片链接 ![...](...)、账号参数和关键数据，不要凭空编造内容，也不要输出多余寒暄，直接输出整理后的 Markdown 正文。',
                },
                { role: 'user', content: raw },
              ],
              temperature: 0.2,
              max_tokens: 2048,
            }),
            signal: AbortSignal.timeout(20000),
          },
          0
        );
        if (!aiRes.ok) {
          return { source: 'fallback', content: fallbackOrganized };
        }
        const text = await getBoundedResponseText(aiRes, 256 * 1024);
        const json = JSON.parse(text);
        const out = String(json?.choices?.[0]?.message?.content || '').trim();
        if (!out) return { source: 'fallback', content: fallbackOrganized };
        return { source: 'ai', content: out };
      } catch {
        return { source: 'fallback', content: fallbackOrganized };
      }
    }
  );

  // 4. 鉴权/分享访问独立闪传文件（严格隔离防 XSS）
  fastify.get('/api/clipboard/file/:id', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const { download } = (request.query || {}) as { download?: string };
    const isAuth = isAdminUser(request.user);

    if (!UUID_REGEX.test(id)) {
      return reply.status(isAuth ? 400 : 401).send({ error: isAuth ? '无效的文件 ID' : '未授权访问' });
    }
    purgeExpiredClipboardItems();

    const row = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    const isExpired = Boolean(row?.expires_at && new Date(row.expires_at).getTime() <= Date.now());
    if (!row || isExpired || !row.storage_key || !SAFE_STORAGE_KEY_RE.test(row.storage_key)) {
      return reply.status(isAuth ? 404 : 401).send({ error: isAuth ? '文件不存在或已过期销毁' : '未授权访问' });
    }

    if (!isAuth) {
      if (row.deleted_at || !row.share_code) {
        return reply.status(401).send({ error: '未授权访问' });
      }
      if (row.share_password) {
        const authedCode = getAuthorizedShareCodeFromCookie(fastify, request);
        if (authedCode !== row.share_code) {
          return reply.status(401).send({ error: '需要分享密码验证' });
        }
      }
    }

    const asset = await openClipboardAssetStream(row.storage_key, CLIPBOARD_DIR);
    if (!asset) {
      return reply.status(404).send({ error: '文件不存在或已被清理' });
    }
    const isSafeImg = row.type === 'image' && SAFE_INLINE_IMAGE_MIMES.has(row.mime_type) && download !== '1';
    const safeDispName = String(row.filename || row.storage_key).replace(/[\r\n"]/g, '_');
    const asciiFallback = safeDispName.replace(/[^\x20-\x7E]/g, '_') || 'download';

    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, no-store')
      .header('Content-Length', String(asset.size));

    const payload = asset.kind === 'local' ? asset.stream : asset.buffer;
    if (asset.kind === 'local') {
      request.raw.once('close', () => {
        if (!asset.stream.destroyed) asset.stream.destroy();
      });
    }
    if (isSafeImg) {
      return reply.header('Content-Type', row.mime_type).send(payload);
    }

    return reply
      .header('Content-Type', 'application/octet-stream')
      .header(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeDispName)}`
      )
      .send(payload);
  });

  // 4.5 访问图文混排内联附件资源（鉴权或有效公开分享可见，严格沙箱防 XSS）
  fastify.get(
    '/api/clipboard/asset/:storageKey',
    { preHandler: [optionalAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { storageKey } = request.params as { storageKey: string };
      const { download } = (request.query || {}) as { download?: string };
      const isAuth = isAdminUser(request.user);

      if (!SAFE_STORAGE_KEY_RE.test(storageKey)) {
        return reply.status(isAuth ? 400 : 401).send({ error: isAuth ? '非法文件名' : '未授权访问' });
      }

      if (!isAuth) {
        purgeExpiredClipboardItems();
        const escapedKey = storageKey.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
        const sharedRows = dbHelper.all(
          `SELECT share_code, share_password, expires_at FROM clipboard_items
            WHERE deleted_at IS NULL
              AND share_code IS NOT NULL
              AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
              AND (attachments LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')`,
          [`%${escapedKey}%`, `%${escapedKey}%`]
        ) as Array<{ share_code?: string; share_password?: string | null; expires_at?: string | null }>;

        const activeShares = sharedRows.filter(
          (r) => r.share_code && (!r.expires_at || new Date(r.expires_at).getTime() > Date.now())
        );
        if (activeShares.length === 0) {
          return reply.status(401).send({ error: '未授权访问' });
        }
        const hasPublicShare = activeShares.some((r) => !r.share_password);
        if (!hasPublicShare) {
          const authedCode = getAuthorizedShareCodeFromCookie(fastify, request);
          const matched = activeShares.some((r) => authedCode && authedCode === r.share_code);
          if (!matched) {
            return reply.status(401).send({ error: '需要分享密码验证' });
          }
        }
      }

      const asset = await openClipboardAssetStream(storageKey, CLIPBOARD_DIR);
      if (!asset) {
        return reply.status(404).send({ error: '附件不存在或已过期销毁' });
      }
      const probeBuf = asset.kind === 'local' ? asset.headerBytes : asset.buffer;
      const { mime, isImage } = sniffClipboardMime(probeBuf, '', storageKey);
      const isSafeImg = isImage && SAFE_INLINE_IMAGE_MIMES.has(mime) && download !== '1';

      reply
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cache-Control', 'private, no-store')
        .header('Content-Length', String(asset.size));

      const payload = asset.kind === 'local' ? asset.stream : asset.buffer;
      if (asset.kind === 'local') {
        request.raw.once('close', () => {
          if (!asset.stream.destroyed) asset.stream.destroy();
        });
      }
      if (isSafeImg) {
        return reply.header('Content-Type', mime).send(payload);
      }
      return reply
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Disposition', `attachment; filename="${storageKey}"`)
        .send(payload);
    }
  );

  // 5. 公开分享管理（生成/更新/取消，支持可选密码）
  fastify.post(
    '/api/clipboard/:id/share',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的条目 ID' });
      const parsed = shareConfigSchema.safeParse(request.body || {});
      if (!parsed.success) return reply.status(400).send({ error: '分享参数无效' });

      const existing = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!existing) return reply.status(404).send({ error: '剪贴板条目不存在' });

      const rawPwd = parsed.data.password.trim();
      if (rawPwd && rawPwd.length < 4) {
        return reply.status(400).send({ error: '分享访问密码长度至少 4 位' });
      }

      const shareCode = existing.share_code || generateShareCode();
      const passwordHash = rawPwd ? await bcrypt.hash(rawPwd, 10) : null;

      dbHelper.run(
        'UPDATE clipboard_items SET share_code = ?, share_password = ? WHERE id = ?',
        [shareCode, passwordHash, id]
      );
      saveDatabase();
      broadcastClipboardEvent('shared', id);

      return { shareCode, hasPassword: Boolean(passwordHash) };
    }
  );

  fastify.delete(
    '/api/clipboard/:id/share',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的条目 ID' });
      dbHelper.run('UPDATE clipboard_items SET share_code = NULL, share_password = NULL WHERE id = ?', [id]);
      saveDatabase();
      broadcastClipboardEvent('unshared', id);
      return { success: true };
    }
  );

  // 5.5 匿名/公开查看云剪贴板分享（验密前绝不泄露内容，单 IP 频控防短码枚举）
  fastify.get('/api/clipboard/public/:code', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!checkPublicGetRateLimit(request.ip || 'unknown')) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' });
    }
    const { code } = request.params as { code: string };
    if (!SHARE_CODE_RE.test(code)) return reply.status(404).send({ error: '分享链接无效或已失效' });
    purgeExpiredClipboardItems();

    const row = dbHelper.get(
      'SELECT * FROM clipboard_items WHERE share_code = ? AND deleted_at IS NULL',
      [code]
    );
    if (!row || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) {
      return reply.status(404).send({ error: '分享链接不存在或已过期失效' });
    }

    if (row.share_password) {
      const authedCode = getAuthorizedShareCodeFromCookie(fastify, request);
      if (authedCode !== code) {
        return { needPassword: true, createdAt: row.created_at };
      }
    }

    return { needPassword: false, item: serializeClipboardRow(row, true) };
  });

  fastify.post('/api/clipboard/public/:code/verify', async (request: FastifyRequest, reply: FastifyReply) => {
    const { code } = request.params as { code: string };
    if (!SHARE_CODE_RE.test(code)) return reply.status(404).send({ error: '分享链接无效' });
    if (!checkVerifyRateLimit(request.ip || 'unknown', code)) {
      return reply.status(429).send({ error: '密码尝试次数过多，请稍后再试' });
    }
    const schema = z.object({ password: z.string().min(1).max(64) });
    const parsed = schema.safeParse(request.body || {});
    if (!parsed.success) return reply.status(400).send({ error: '请输入访问密码' });

    purgeExpiredClipboardItems();
    const row = dbHelper.get(
      'SELECT * FROM clipboard_items WHERE share_code = ? AND deleted_at IS NULL',
      [code]
    );
    if (!row || !row.share_password || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) {
      return reply.status(404).send({ error: '分享不存在、已过期或未设置密码' });
    }

    const ok = await bcrypt.compare(parsed.data.password.trim(), String(row.share_password));
    if (!ok) return reply.status(401).send({ error: '访问密码错误' });

    // Re-check DB state after async bcrypt.compare to guard against concurrent delete/unshare/password change/expiry
    const freshRow = dbHelper.get(
      'SELECT * FROM clipboard_items WHERE id = ? AND share_code = ? AND deleted_at IS NULL',
      [row.id, code]
    );
    if (
      !freshRow ||
      !freshRow.share_password ||
      freshRow.share_password !== row.share_password ||
      (freshRow.expires_at && new Date(freshRow.expires_at).getTime() <= Date.now())
    ) {
      return reply.status(404).send({ error: '分享已失效或密码已变更，请重试' });
    }

    const scopeToken = signShareCookie(code, 6 * 3600);
    reply.setCookie(CLIP_SHARE_COOKIE, scopeToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: request.protocol === 'https',
      path: '/',
      maxAge: 6 * 3600,
    });

    return { item: serializeClipboardRow(freshRow, true) };
  });

  // 6. 更新置顶状态、内容或有效期
  fastify.put('/api/clipboard/:id', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的条目 ID' });
    }
    const parsed = updateItemSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const existing = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '剪贴板条目不存在' });
    }

    const nextTitle = parsed.data.title !== undefined ? parsed.data.title : existing.title;
    const nextContent = parsed.data.content !== undefined ? parsed.data.content : existing.content;
    const nextPinned = parsed.data.isPinned !== undefined ? (parsed.data.isPinned ? 1 : 0) : existing.is_pinned;

    let nextExpires: string | null = existing.expires_at;
    if (parsed.data.expiresAt !== undefined) {
      if (parsed.data.expiresAt === null || parsed.data.expiresAt.trim() === '') {
        nextExpires = null;
      } else {
        const dt = new Date(parsed.data.expiresAt);
        if (Number.isNaN(dt.getTime())) {
          return reply.status(400).send({ error: '无效的到期时间格式' });
        }
        nextExpires = dt.toISOString();
      }
    } else if (parsed.data.ttlMinutes !== undefined) {
      nextExpires = computeExpiresAt(parsed.data.ttlMinutes);
    }

    let nextAttachmentsJson: string = existing.attachments || '[]';
    let nextSize: number = Number(existing.size || 0);
    if (parsed.data.attachments !== undefined) {
      const normalizedAttachments: ClipboardAttachment[] = parsed.data.attachments.map((a) => ({
        id: a.id || a.storageKey,
        filename: a.filename,
        storageKey: a.storageKey,
        mimeType: a.mimeType,
        size: a.size,
        isImage: a.isImage,
        url: `/api/clipboard/asset/${a.storageKey}`,
      }));
      nextAttachmentsJson = JSON.stringify(normalizedAttachments);
      nextSize =
        Buffer.byteLength(nextContent, 'utf8') +
        normalizedAttachments.reduce((acc, a) => acc + a.size, 0);
    } else if (parsed.data.content !== undefined && existing.type === 'text') {
      const existingAtts = parseAttachments(existing.attachments);
      nextSize =
        Buffer.byteLength(nextContent, 'utf8') +
        existingAtts.reduce((acc, a) => acc + a.size, 0);
    }

    dbHelper.run(
      'UPDATE clipboard_items SET title = ?, content = ?, is_pinned = ?, expires_at = ?, attachments = ?, size = ? WHERE id = ?',
      [nextTitle, nextContent, nextPinned, nextExpires, nextAttachmentsJson, nextSize, id]
    );
    saveDatabase();
    broadcastClipboardEvent('updated', id);

    const updated = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
    return { item: serializeClipboardRow(updated) };
  });

  // 7. 软删除单条记录至回收站（原子更新并立即吊销外链分享）
  fastify.delete('/api/clipboard/:id', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) {
      return reply.status(400).send({ error: '无效的条目 ID' });
    }
    const res = dbHelper.run(
      `UPDATE clipboard_items SET deleted_at = datetime('now'), share_code = NULL, share_password = NULL WHERE id = ? AND deleted_at IS NULL`,
      [id]
    );
    if (res.changes === 0) {
      return reply.status(404).send({ error: '剪贴板条目不存在' });
    }
    saveDatabase();
    broadcastClipboardEvent('deleted', id);
    return { success: true };
  });

  // 7.5 回收站恢复 / 彻底删除 / 清空回收站
  fastify.post(
    '/api/clipboard/:id/restore',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的条目 ID' });
      const existing = dbHelper.get('SELECT id FROM clipboard_items WHERE id = ? AND deleted_at IS NOT NULL', [id]);
      if (!existing) return reply.status(404).send({ error: '回收站中未找到该条目' });
      dbHelper.run('UPDATE clipboard_items SET deleted_at = NULL WHERE id = ?', [id]);
      saveDatabase();
      broadcastClipboardEvent('restored', id);
      const row = dbHelper.get('SELECT * FROM clipboard_items WHERE id = ?', [id]);
      return { success: true, item: serializeClipboardRow(row) };
    }
  );

  fastify.delete(
    '/api/clipboard/:id/permanent',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { id } = request.params as { id: string };
      if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的条目 ID' });
      const deletedRow = dbHelper.transaction(() => {
        const existing = dbHelper.get('SELECT id, storage_key, attachments FROM clipboard_items WHERE id = ?', [id]);
        if (!existing) return null;
        const delRes = dbHelper.run('DELETE FROM clipboard_items WHERE id = ?', [id]);
        return delRes.changes > 0 ? existing : null;
      });
      if (!deletedRow) return reply.status(404).send({ error: '条目不存在' });
      removeItemPhysicalFiles(deletedRow);
      saveDatabase();
      broadcastClipboardEvent('deleted', id);
      return { success: true };
    }
  );

  fastify.delete('/api/clipboard/trash', { preHandler: [requireAdmin] }, async () => {
    const rows = dbHelper.transaction(() => {
      const victims = dbHelper.all(
        'SELECT id, storage_key, attachments FROM clipboard_items WHERE deleted_at IS NOT NULL'
      ) as Array<{ id: string; storage_key: string; attachments?: string }>;
      if (victims.length > 0) {
        dbHelper.run('DELETE FROM clipboard_items WHERE deleted_at IS NOT NULL');
      }
      return victims;
    });
    for (const r of rows) {
      removeItemPhysicalFiles(r);
    }
    saveDatabase();
    broadcastClipboardEvent('cleared');
    return { success: true, cleared: rows.length };
  });

  // 8. 清空所有非置顶条目（软删除移入回收站并吊销分享）
  fastify.delete('/api/clipboard', { preHandler: [requireAdmin] }, async () => {
    const res = dbHelper.run(
      `UPDATE clipboard_items
          SET deleted_at = datetime('now'), share_code = NULL, share_password = NULL
        WHERE deleted_at IS NULL AND is_pinned = 0`
    );
    saveDatabase();
    broadcastClipboardEvent('cleared');
    return { success: true, cleared: res.changes };
  });
}
