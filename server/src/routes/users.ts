import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth, requireAdmin, isAdminUser } from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit-service.js';
import { createRateLimiter } from '../utils/rate-limit.js';
import { isSafeImageSettingUrl } from '../services/settings-sanitizers.js';
import { revokeClipboardSseConnections } from './clipboard.js';

const WEAK_PASSWORDS = new Set([
  '12345678',
  '123456789',
  'password',
  'admin123',
  'admin1234',
  'qwerty123',
  'zenlink123',
]);

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/;

const createUserSchema = z.object({
  username: z.string().trim().regex(USERNAME_RE, '用户名需为 3~32 位字母、数字、下划线或短横线'),
  password: z.string().min(8, '密码至少需要 8 位').max(200),
  displayName: z.string().trim().max(40).optional().default(''),
  role: z.enum(['member', 'admin']).optional().default('member'),
});

const updateUserSchema = z.object({
  displayName: z.string().trim().max(40).optional(),
  role: z.enum(['member', 'admin']).optional(),
  disabled: z.boolean().optional(),
  newPassword: z.string().min(8, '新密码至少需要 8 位').max(200).optional(),
});

const socialLinkSchema = z.object({
  label: z.string().trim().min(1).max(32),
  url: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine(
      (v) =>
        !/[\x00-\x1f\x7f"'<>\\\s]/.test(v) &&
        (/^https?:\/\//i.test(v) || /^mailto:[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/i.test(v)),
      '链接仅支持合法的 http://、https:// 或 mailto: 邮箱地址'
    ),
  icon: z.string().trim().max(32).optional().default('globe'),
});

const profileUpdateSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(SLUG_RE, '主页标识需为 3~32 位小写字母、数字或短横线，且首尾不能为短横线'),
  enabled: z.boolean().optional().default(false),
  display_name: z.string().trim().max(60).optional().default(''),
  bio: z.string().trim().max(240).optional().default(''),
  avatar_url: z
    .string()
    .trim()
    .max(2048)
    .refine((v) => !v || isSafeImageSettingUrl(v), '头像地址不合法')
    .optional()
    .default(''),
  theme: z.enum(['glass', 'minimal', 'gradient', 'aurora']).optional().default('glass'),
  social_links: z.array(socialLinkSchema).max(12).optional().default([]),
  featured_category_ids: z.array(z.number().int().positive()).max(12).optional().default([]),
  show_public_bookmarks: z.boolean().optional().default(true),
});

function serializeProfileRow(row: any, fallbackSlug = '', fallbackName = '') {
  if (!row) {
    return {
      slug: fallbackSlug,
      enabled: false,
      display_name: fallbackName,
      bio: '',
      avatar_url: '',
      theme: 'glass' as const,
      social_links: [] as Array<{ label: string; url: string; icon: string }>,
      featured_category_ids: [] as number[],
      show_public_bookmarks: true,
    };
  }
  let socialLinks: Array<{ label: string; url: string; icon: string }> = [];
  let featuredIds: number[] = [];
  try {
    const parsed = JSON.parse(row.social_links || '[]');
    if (Array.isArray(parsed)) socialLinks = parsed;
  } catch {}
  try {
    const parsed = JSON.parse(row.featured_category_ids || '[]');
    if (Array.isArray(parsed)) featuredIds = parsed.filter((n) => Number.isInteger(n) && n > 0);
  } catch {}
  return {
    slug: String(row.slug || fallbackSlug),
    enabled: Number(row.enabled) === 1,
    display_name: String(row.display_name || ''),
    bio: String(row.bio || ''),
    avatar_url: String(row.avatar_url || ''),
    theme: ['glass', 'minimal', 'gradient', 'aurora'].includes(String(row.theme))
      ? String(row.theme)
      : 'glass',
    social_links: socialLinks,
    featured_category_ids: featuredIds,
    show_public_bookmarks: row.show_public_bookmarks === undefined ? true : Number(row.show_public_bookmarks) === 1,
  };
}

function defaultSlugFromUsername(username: string, userId: number): string {
  const cleaned = String(username || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  if (SLUG_RE.test(cleaned)) return cleaned;
  return `user-${userId}`;
}

const publicProfileLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });

export default async function usersRoutes(fastify: FastifyInstance): Promise<void> {
  // ==================== 管理员子账号管理 ====================

  fastify.get('/api/users', { preHandler: [requireAdmin] }, async () => {
    const users = dbHelper.all(
      `SELECT id, username, display_name, role, disabled, totp_enabled, webauthn_enabled, created_at
         FROM users
        ORDER BY id ASC`
    );
    return {
      users: users.map((u: any) => ({
        id: Number(u.id),
        username: String(u.username),
        display_name: String(u.display_name || ''),
        role: u.role === 'member' ? 'member' : 'admin',
        disabled: Number(u.disabled) === 1,
        totp_enabled: Number(u.totp_enabled) === 1,
        webauthn_enabled: Number(u.webauthn_enabled) === 1,
        created_at: String(u.created_at || ''),
      })),
    };
  });

  fastify.post('/api/users', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = createUserSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
    }
    const { username, password, displayName, role } = parsed.data;
    if (WEAK_PASSWORDS.has(password.toLowerCase())) {
      return reply.status(400).send({ error: '密码过于简单，请使用更强的密码' });
    }
    const dup = dbHelper.get('SELECT id FROM users WHERE lower(username) = lower(?)', [username]);
    if (dup) {
      return reply.status(409).send({ error: '用户名已存在' });
    }

    const hash = await bcrypt.hash(password, 12);
    const res = dbHelper.run(
      `INSERT INTO users (username, password_hash, display_name, role, disabled, must_change_password)
       VALUES (?, ?, ?, ?, 0, 0)`,
      [username, hash, displayName || username, role]
    );
    saveDatabase();

    recordAuditLog({
      action: 'user_create',
      status: 'success',
      actor: (request as any).user?.username || 'admin',
      ip: request.ip,
      detail: `创建${role === 'admin' ? '管理员' : '子账号'}「${username}」`,
    });

    const created = dbHelper.get(
      'SELECT id, username, display_name, role, disabled, totp_enabled, webauthn_enabled, created_at FROM users WHERE id = ?',
      [res.lastInsertRowid]
    );
    return reply.status(201).send({
      user: {
        ...created,
        disabled: Number(created?.disabled) === 1,
        totp_enabled: Number(created?.totp_enabled) === 1,
        webauthn_enabled: Number(created?.webauthn_enabled) === 1,
      },
    });
  });

  fastify.put('/api/users/:id', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const numId = Number((request.params as { id: string }).id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的用户 ID' });
    }
    const parsed = updateUserSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
    }
    const target = dbHelper.get('SELECT * FROM users WHERE id = ?', [numId]);
    if (!target) {
      return reply.status(404).send({ error: '用户不存在' });
    }

    const caller = (request as any).user;
    const { displayName, role, disabled, newPassword } = parsed.data;

    if (disabled === true && numId === caller.userId) {
      return reply.status(400).send({ error: '不能禁用当前登录账号' });
    }
    if (role === 'member' && numId === caller.userId) {
      return reply.status(400).send({ error: '不能降级当前登录账号权限' });
    }

    if ((disabled === true || role === 'member') && target.role !== 'member') {
      const activeAdmins = dbHelper.get(
        `SELECT COUNT(*) AS cnt FROM users WHERE (role IS NULL OR role != 'member') AND COALESCE(disabled, 0) = 0 AND id != ?`,
        [numId]
      ) as { cnt?: number } | undefined;
      if (Number(activeAdmins?.cnt || 0) === 0) {
        return reply.status(400).send({ error: '必须保留至少一个活跃管理员账号' });
      }
    }

    if (newPassword && WEAK_PASSWORDS.has(newPassword.toLowerCase())) {
      return reply.status(400).send({ error: '新密码过于简单，请使用更强的密码' });
    }

    const fields: string[] = [];
    const values: any[] = [];
    let revokeSessions = false;

    if (displayName !== undefined) {
      fields.push('display_name = ?');
      values.push(displayName);
    }
    if (role !== undefined) {
      fields.push('role = ?');
      values.push(role);
      if (role === 'member' && target.role !== 'member') {
        revokeSessions = true;
      }
    }
    if (disabled !== undefined) {
      fields.push('disabled = ?');
      values.push(disabled ? 1 : 0);
      if (disabled) revokeSessions = true;
    }
    if (newPassword) {
      const hash = await bcrypt.hash(newPassword, 12);
      fields.push('password_hash = ?', 'must_change_password = 0');
      values.push(hash);
      revokeSessions = true;
    }
    if (revokeSessions) {
      fields.push('token_version = COALESCE(token_version, 1) + 1');
    }

    if (fields.length === 0) {
      return reply.status(400).send({ error: '没有需要更新的字段' });
    }

    values.push(numId);
    dbHelper.transaction(() => {
      dbHelper.run(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, values);
      if (revokeSessions) {
        dbHelper.run(`UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`, [numId]);
      }
    });
    saveDatabase();
    if (revokeSessions) {
      revokeClipboardSseConnections({ userId: numId });
    }

    recordAuditLog({
      action: 'user_update',
      status: 'success',
      actor: caller?.username || 'admin',
      ip: request.ip,
      detail: `更新用户「${target.username}」${newPassword ? '（已重置密码）' : ''}${disabled === true ? '（已禁用）' : disabled === false ? '（已启用）' : ''}`,
    });

    const updated = dbHelper.get(
      'SELECT id, username, display_name, role, disabled, totp_enabled, webauthn_enabled, created_at FROM users WHERE id = ?',
      [numId]
    );
    return {
      user: {
        ...updated,
        disabled: Number(updated?.disabled) === 1,
        totp_enabled: Number(updated?.totp_enabled) === 1,
        webauthn_enabled: Number(updated?.webauthn_enabled) === 1,
      },
    };
  });

  fastify.delete('/api/users/:id', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const numId = Number((request.params as { id: string }).id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的用户 ID' });
    }
    const caller = (request as any).user;
    if (numId === caller.userId) {
      return reply.status(400).send({ error: '不能删除当前登录账号' });
    }
    const target = dbHelper.get('SELECT id, username, role FROM users WHERE id = ?', [numId]);
    if (!target) {
      return reply.status(404).send({ error: '用户不存在' });
    }
    if (target.role !== 'member') {
      const otherAdmins = dbHelper.get(
        `SELECT COUNT(*) AS cnt FROM users WHERE (role IS NULL OR role != 'member') AND COALESCE(disabled, 0) = 0 AND id != ?`,
        [numId]
      ) as { cnt?: number } | undefined;
      if (Number(otherAdmins?.cnt || 0) === 0) {
        return reply.status(400).send({ error: '必须保留至少一个活跃管理员账号' });
      }
    }

    dbHelper.transaction(() => {
      dbHelper.run('DELETE FROM note_shares WHERE note_id IN (SELECT id FROM notes WHERE owner_id = ?)', [numId]);
      dbHelper.run('DELETE FROM note_revisions WHERE note_id IN (SELECT id FROM notes WHERE owner_id = ?)', [numId]);
      dbHelper.run('DELETE FROM notes WHERE owner_id = ?', [numId]);
      dbHelper.run('DELETE FROM note_categories WHERE owner_id = ?', [numId]);
      dbHelper.run('DELETE FROM bookmarks WHERE owner_id = ?', [numId]);
      dbHelper.run('DELETE FROM categories WHERE owner_id = ?', [numId]);
      dbHelper.run('DELETE FROM user_preferences WHERE user_id = ?', [numId]);
      dbHelper.run('DELETE FROM public_profiles WHERE user_id = ?', [numId]);
      dbHelper.run('DELETE FROM user_sessions WHERE user_id = ?', [numId]);
      dbHelper.run('DELETE FROM api_keys WHERE user_id = ?', [numId]);
      dbHelper.run('DELETE FROM users WHERE id = ?', [numId]);
    });
    saveDatabase();
    revokeClipboardSseConnections({ userId: numId });

    recordAuditLog({
      action: 'user_delete',
      status: 'success',
      actor: caller?.username || 'admin',
      ip: request.ip,
      detail: `删除用户「${target.username}」及其独立数据`,
    });

    return { success: true };
  });

  // ==================== 公开个人主页（Linktree / 对外导航页） ====================

  fastify.get('/api/profile/me', { preHandler: [requireAuth] }, async (request: FastifyRequest) => {
    const caller = (request as any).user;
    const row = dbHelper.get('SELECT * FROM public_profiles WHERE user_id = ?', [caller.userId]);
    const userRow = dbHelper.get('SELECT username, display_name FROM users WHERE id = ?', [caller.userId]);
    return {
      profile: serializeProfileRow(
        row,
        defaultSlugFromUsername(userRow?.username || caller.username, caller.userId),
        String(userRow?.display_name || userRow?.username || '')
      ),
    };
  });

  fastify.put('/api/profile/me', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = profileUpdateSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
    }
    const caller = (request as any).user;
    const d = parsed.data;

    const dup = dbHelper.get(
      'SELECT user_id FROM public_profiles WHERE slug = ? AND user_id != ?',
      [d.slug, caller.userId]
    );
    if (dup) {
      return reply.status(409).send({ error: '该主页标识已被占用，请更换' });
    }

    const existing = dbHelper.get('SELECT id FROM public_profiles WHERE user_id = ?', [caller.userId]);
    if (existing) {
      dbHelper.run(
        `UPDATE public_profiles
            SET slug = ?, enabled = ?, display_name = ?, bio = ?, avatar_url = ?, theme = ?,
                social_links = ?, featured_category_ids = ?, show_public_bookmarks = ?, updated_at = datetime('now')
          WHERE user_id = ?`,
        [
          d.slug,
          d.enabled ? 1 : 0,
          d.display_name,
          d.bio,
          d.avatar_url,
          d.theme,
          JSON.stringify(d.social_links),
          JSON.stringify(d.featured_category_ids),
          d.show_public_bookmarks ? 1 : 0,
          caller.userId,
        ]
      );
    } else {
      dbHelper.run(
        `INSERT INTO public_profiles
           (user_id, slug, enabled, display_name, bio, avatar_url, theme, social_links, featured_category_ids, show_public_bookmarks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          caller.userId,
          d.slug,
          d.enabled ? 1 : 0,
          d.display_name,
          d.bio,
          d.avatar_url,
          d.theme,
          JSON.stringify(d.social_links),
          JSON.stringify(d.featured_category_ids),
          d.show_public_bookmarks ? 1 : 0,
        ]
      );
    }
    saveDatabase();

    const updated = dbHelper.get('SELECT * FROM public_profiles WHERE user_id = ?', [caller.userId]);
    return { profile: serializeProfileRow(updated) };
  });

  fastify.get('/api/public/profile/:slug', async (request: FastifyRequest, reply: FastifyReply) => {
    const rate = publicProfileLimiter.consume(String(request.ip || 'unknown'), 60, 60_000);
    if (!rate.allowed) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' });
    }
    const slug = String((request.params as { slug?: string }).slug || '').trim().toLowerCase();
    if (!SLUG_RE.test(slug)) {
      return reply.status(404).send({ error: '主页不存在' });
    }

    const row = dbHelper.get(
      `SELECT p.*, u.role, u.disabled, u.username
         FROM public_profiles p
         INNER JOIN users u ON u.id = p.user_id
        WHERE p.slug = ? AND p.enabled = 1 AND COALESCE(u.disabled, 0) = 0`,
      [slug]
    );
    if (!row) {
      return reply.status(404).send({ error: '主页不存在或未开启公开访问' });
    }

    const profile = serializeProfileRow(row);
    const ownerIsAdmin = isAdminUser({ role: row.role });
    let categories: any[] = [];
    let bookmarks: any[] = [];

    if (profile.show_public_bookmarks) {
      const catRows = ownerIsAdmin
        ? dbHelper.all(
            `SELECT c.id, c.name, c.icon FROM categories c
              LEFT JOIN categories p ON c.parent_id = p.id
             WHERE c.is_private = 0 AND COALESCE(p.is_private, 0) = 0 AND (c.owner_id IS NULL OR c.owner_id = ?)
             ORDER BY c.sort_order ASC, c.created_at ASC LIMIT 50`,
            [row.user_id]
          )
        : dbHelper.all(
            `SELECT c.id, c.name, c.icon FROM categories c
              LEFT JOIN categories p ON c.parent_id = p.id
             WHERE c.is_private = 0 AND COALESCE(p.is_private, 0) = 0 AND c.owner_id = ?
             ORDER BY c.sort_order ASC, c.created_at ASC LIMIT 50`,
            [row.user_id]
          );

      const featuredSet = new Set(profile.featured_category_ids);
      categories = featuredSet.size > 0
        ? catRows.filter((c: any) => featuredSet.has(Number(c.id)))
        : catRows;

      const allowedCatIds = categories.map((c: any) => Number(c.id));
      if (featuredSet.size > 0 && allowedCatIds.length === 0) {
        bookmarks = [];
      } else {
        const ownerCond = ownerIsAdmin ? '(b.owner_id IS NULL OR b.owner_id = ?)' : 'b.owner_id = ?';
        let sql = `SELECT b.id, b.title, b.description, b.url, b.favicon, b.category_id
                     FROM bookmarks b
                     LEFT JOIN categories c ON b.category_id = c.id
                     LEFT JOIN categories p ON c.parent_id = p.id
                    WHERE b.deleted_at IS NULL
                      AND b.is_private = 0
                      AND COALESCE(c.is_private, 0) = 0
                      AND COALESCE(p.is_private, 0) = 0
                      AND ${ownerCond}`;
        const params: any[] = [row.user_id];
        if (featuredSet.size > 0) {
          const ph = allowedCatIds.map(() => '?').join(',');
          sql += ` AND b.category_id IN (${ph})`;
          params.push(...allowedCatIds);
        }
        sql += ' ORDER BY b.sort_order ASC, b.created_at DESC LIMIT 120';
        bookmarks = dbHelper.all(sql, params);
      }
    }

    return reply.header('Cache-Control', 'public, max-age=60').send({
      profile: {
        slug: profile.slug,
        display_name: profile.display_name || String(row.username || ''),
        bio: profile.bio,
        avatar_url: profile.avatar_url,
        theme: profile.theme,
        social_links: profile.social_links,
      },
      categories,
      bookmarks,
    });
  });
}
