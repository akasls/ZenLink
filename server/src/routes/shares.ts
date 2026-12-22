import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import dbHelper, { saveDatabase } from '../db/index.js';
import crypto from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(crypto.scrypt);

function safeTimingCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // 恒定耗时虚拟比对，避免因长度分支泄露时间信息
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

async function verifySharePassword(stored: string, input: string): Promise<boolean> {
  const cleanStored = stored.trim();
  const cleanInput = input.trim();
  if (cleanStored.startsWith('$scrypt$')) {
    const parts = cleanStored.split('$');
    if (parts.length !== 4) return false;
    const [, , salt, expectedHex] = parts;
    const derived = (await scryptAsync(cleanInput, salt, 32)) as Buffer;
    return safeTimingCompare(expectedHex, derived.toString('hex'));
  }
  return safeTimingCompare(cleanStored, cleanInput);
}

function isShareExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const ts = new Date(expiresAt.endsWith('Z') ? expiresAt : expiresAt + 'Z').getTime();
  return !Number.isFinite(ts) || ts < Date.now();
}

interface ShareAttempt {
  count: number;
  lockedUntil: number;
  lastAttempt: number;
}
const shareVerifyAttempts = new Map<string, ShareAttempt>();
const shareCodeAttempts = new Map<string, ShareAttempt>();
const shareGetRateLimits = new Map<string, { count: number; resetAt: number }>();
const SHARE_ATTEMPT_MAP_MAX = 5000;

function recordShareAttempt(store: Map<string, ShareAttempt>, key: string, nowTime: number, maxFails: number) {
  if (store.size >= SHARE_ATTEMPT_MAP_MAX && !store.has(key)) {
    for (const [k, v] of store.entries()) {
      if (v.lockedUntil < nowTime && nowTime - v.lastAttempt > 15 * 60 * 1000) store.delete(k);
    }
    if (store.size >= SHARE_ATTEMPT_MAP_MAX) {
      const oldest = store.keys().next().value;
      if (oldest) store.delete(oldest);
    }
  }
  const rec = store.get(key) || { count: 0, lockedUntil: 0, lastAttempt: nowTime };
  rec.count += 1;
  rec.lastAttempt = nowTime;
  if (rec.count >= maxFails) {
    rec.lockedUntil = nowTime + 15 * 60 * 1000;
  }
  store.set(key, rec);
}

function checkShareGetRateLimit(ip: string, limit = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  if (shareGetRateLimits.size > 2000) {
    for (const [k, v] of shareGetRateLimits.entries()) {
      if (v.resetAt <= now) shareGetRateLimits.delete(k);
    }
    if (shareGetRateLimits.size > 2000) shareGetRateLimits.clear();
  }
  const rec = shareGetRateLimits.get(ip);
  if (rec && rec.resetAt > now) {
    if (rec.count >= limit) return false;
    rec.count += 1;
    return true;
  }
  shareGetRateLimits.set(ip, { count: 1, resetAt: now + windowMs });
  return true;
}

// 定期清理过期的频控记录，防止内存泄漏
const shareCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, val] of shareVerifyAttempts.entries()) {
    if (val.lockedUntil < now && now - val.lastAttempt > 15 * 60 * 1000) {
      shareVerifyAttempts.delete(key);
    }
  }
  for (const [key, val] of shareCodeAttempts.entries()) {
    if (val.lockedUntil < now && now - val.lastAttempt > 15 * 60 * 1000) {
      shareCodeAttempts.delete(key);
    }
  }
  for (const [ip, rec] of shareGetRateLimits.entries()) {
    if (rec.resetAt < now) {
      shareGetRateLimits.delete(ip);
    }
  }
}, 60000);
shareCleanupTimer.unref();

export default async function shareRoutes(fastify: FastifyInstance) {
  function consumeNoteShareAtomically(
    code: string,
    expectedBurn?: boolean,
    expectedPassword?: string | null
  ):
    | { ok: true; note: any; isBurned: boolean }
    | { ok: false; status: 404 | 410; error: string } {
    return dbHelper.transaction(() => {
      const share = dbHelper.get('SELECT * FROM note_shares WHERE id = ?', [code]);
      if (!share) {
        return { ok: false as const, status: 404 as const, error: '分享链接不存在或已被销毁' };
      }
      if (isShareExpired(share.expires_at)) {
        return { ok: false as const, status: 410 as const, error: '该分享链接已过期失效' };
      }
      if (expectedPassword !== undefined && (share.password ?? null) !== expectedPassword) {
        return { ok: false as const, status: 404 as const, error: '分享密码已变更，请重试' };
      }
      const note = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [share.note_id]);
      if (!note) {
        return { ok: false as const, status: 404 as const, error: '原笔记已被删除' };
      }
      const isBurned = !!share.burn_after_reading;
      if (expectedBurn !== undefined && isBurned !== expectedBurn) {
        return { ok: false as const, status: 404 as const, error: '分享状态已变更，请重试' };
      }
      if (isBurned) {
        const delRes = dbHelper.run('DELETE FROM note_shares WHERE id = ? AND burn_after_reading = 1', [code]);
        if (delRes.changes === 0) {
          return { ok: false as const, status: 404 as const, error: '该阅后即焚分享链接已被查看并销毁' };
        }
      } else {
        const updRes = dbHelper.run('UPDATE note_shares SET views_count = views_count + 1 WHERE id = ?', [code]);
        if (updRes.changes === 0) {
          return { ok: false as const, status: 404 as const, error: '分享链接不存在或已被销毁' };
        }
      }
      return { ok: true as const, note, isBurned };
    });
  }

  // 1. 获取公开笔记分享内容元数据及公开正文（带 IP 滑动节流，防随机分享码扫描）
  fastify.get('/api/shares/:code', async (request: FastifyRequest<{ Params: { code: string } }>, reply: FastifyReply) => {
    const clientIp = request.ip || 'unknown';
    if (!checkShareGetRateLimit(clientIp, 60, 60_000)) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' });
    }
    const { code } = request.params;
    if (!code) {
      return reply.status(400).send({ error: '分享代码无效' });
    }

    // 检查笔记分享 (note_shares)
    const noteShare = dbHelper.get('SELECT * FROM note_shares WHERE id = ?', [code]);
    if (!noteShare) {
      return reply.status(404).send({ error: '分享链接不存在或已被销毁' });
    }

    if (isShareExpired(noteShare.expires_at)) {
      return reply.status(410).send({ error: '该分享链接已过期失效' });
    }

    const note = dbHelper.get('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL', [noteShare.note_id]);
    if (!note) {
      return reply.status(404).send({ error: '原笔记已被删除' });
    }

    // 如果有访问密码，返回需要密码保护（严禁在验密前泄露原笔记标题等敏感元数据）
    if (noteShare.password && noteShare.password.trim()) {
      return reply.send({
        need_password: true,
        type: 'note',
        title: null,
        file_name: null,
        file_size: null,
      });
    }

    // 无密码直接访问：事务内原子消费阅后即焚/递增阅读数（校验 note 未删、未过期及 changes === 1）
    const consumed = consumeNoteShareAtomically(code);
    if (!consumed.ok) {
      return reply.status(consumed.status).send({ error: consumed.error });
    }
    const { note: freshNote, isBurned } = consumed;
    saveDatabase();

    // 下发短期签名 HttpOnly Cookie 供该分享页面加载笔记内嵌图片/附件（阅后即焚缩短至 5 分钟，普通分享绑定 shareCode 随撤销即刻失效）
    const shareAccessToken = fastify.jwt.sign(
      isBurned
        ? ({ shareNoteId: freshNote.id, scope: 'share_attachment', burned: true } as any)
        : ({ shareNoteId: freshNote.id, shareCode: code, scope: 'share_attachment' } as any),
      { expiresIn: isBurned ? '5m' : '2h' }
    );
    reply.setCookie('share_access', shareAccessToken, {
      path: '/api/notes/',
      httpOnly: true,
      sameSite: 'lax',
      secure: request.protocol === 'https',
      maxAge: isBurned ? 300 : 2 * 3600,
    });

    let parsedTags: string[] = [];
    try {
      parsedTags = typeof freshNote.tags === 'string' ? JSON.parse(freshNote.tags) : (freshNote.tags || []);
    } catch {
      parsedTags = [];
    }

    return reply.send({
      need_password: false,
      is_burned: isBurned,
      transfer: {
        id: freshNote.id,
        type: 'note',
        title: freshNote.title,
        content: freshNote.content,
        tags: parsedTags,
        file_name: null,
        file_size: null,
        mime_type: null,
        file_url: null,
        created_at: freshNote.created_at,
      },
    });
  });

  // 2. 验证密码并提取分享内容
  fastify.post('/api/shares/:code/verify', { bodyLimit: 64 * 1024 }, async (request: FastifyRequest<{ Params: { code: string }; Body: { password?: string } }>, reply: FastifyReply) => {
    const { code } = request.params;
    const { password = '' } = (request.body as any) || {};
    const clientIp = request.ip || 'unknown';
    const rateLimitKey = `${clientIp}:${code}`;
    const nowTime = Date.now();

    // 频控检查：双维度防暴力破解（同 IP+分享码 5 次/15 分钟；跨出口按分享码全局 15 次/15 分钟，防止 CF 边缘 IP 轮换绕过）
    const attempt = shareVerifyAttempts.get(rateLimitKey);
    if (attempt && attempt.lockedUntil > nowTime) {
      const waitMin = Math.ceil((attempt.lockedUntil - nowTime) / 60000);
      return reply.status(429).send({ error: `密码错误次数过多，请 ${waitMin} 分钟后再试` });
    }
    const codeAttempt = shareCodeAttempts.get(code);
    if (codeAttempt && codeAttempt.lockedUntil > nowTime) {
      const waitMin = Math.ceil((codeAttempt.lockedUntil - nowTime) / 60000);
      return reply.status(429).send({ error: `该分享密码错误次数过多，请 ${waitMin} 分钟后再试` });
    }

    if (!code) {
      return reply.status(400).send({ error: '分享代码无效' });
    }

    // 检查笔记分享
    const noteShare = dbHelper.get('SELECT * FROM note_shares WHERE id = ?', [code]);
    if (!noteShare) {
      return reply.status(404).send({ error: '分享链接不存在或已被销毁' });
    }

    if (isShareExpired(noteShare.expires_at)) {
      return reply.status(410).send({ error: '该分享链接已过期失效' });
    }

    const inputPassword = typeof password === 'string' ? password : String(password ?? '');
    if (noteShare.password && !(await verifySharePassword(noteShare.password, inputPassword))) {
      recordShareAttempt(shareVerifyAttempts, rateLimitKey, nowTime, 5);
      recordShareAttempt(shareCodeAttempts, code, nowTime, 15);
      return reply.status(401).send({ error: '提取密码错误' });
    }

    // 验证成功，清除尝试计数
    shareVerifyAttempts.delete(rateLimitKey);
    shareCodeAttempts.delete(code);

    // 验证通过后在事务内重新校验分享未过期、未撤销、密码未变更、原笔记未删，并原子消费阅后即焚或递增计数
    const consumed = consumeNoteShareAtomically(code, !!noteShare.burn_after_reading, noteShare.password ?? null);
    if (!consumed.ok) {
      return reply.status(consumed.status).send({ error: consumed.error });
    }
    const { note, isBurned } = consumed;
    saveDatabase();

    // 下发短期签名 HttpOnly Cookie 供已验密用户安全加载该笔记内嵌图片/附件（阅后即焚缩短至 5 分钟，普通分享绑定 shareCode 随撤销即刻失效）
    const shareAccessToken = fastify.jwt.sign(
      isBurned
        ? ({ shareNoteId: note.id, scope: 'share_attachment', burned: true } as any)
        : ({ shareNoteId: note.id, shareCode: code, scope: 'share_attachment' } as any),
      { expiresIn: isBurned ? '5m' : '2h' }
    );
    reply.setCookie('share_access', shareAccessToken, {
      path: '/api/notes/',
      httpOnly: true,
      sameSite: 'lax',
      secure: request.protocol === 'https',
      maxAge: isBurned ? 300 : 2 * 3600,
    });

    let parsedTags: string[] = [];
    try {
      parsedTags = typeof note.tags === 'string' ? JSON.parse(note.tags) : (note.tags || []);
    } catch {
      parsedTags = [];
    }

    return reply.send({
      need_password: false,
      is_burned: isBurned,
      transfer: {
        id: note.id,
        type: 'note',
        title: note.title,
        content: note.content,
        tags: parsedTags,
        file_name: null,
        file_size: null,
        mime_type: null,
        file_url: null,
        created_at: note.created_at,
      },
    });
  });
}
