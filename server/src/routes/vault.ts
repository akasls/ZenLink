import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth, type JwtPayload } from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit-service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const E2EE_PREFIX = '$zlk_e2ee$v1$';

function isValidCiphertext(s: string): boolean {
  if (!s.startsWith(E2EE_PREFIX)) return false;
  const parts = s.slice(E2EE_PREFIX.length).split('$');
  return parts.length === 2 && parts[0].length >= 12 && parts[1].length >= 16;
}

const setupVaultSchema = z.object({
  salt: z.string().min(12).max(128),
  verifier: z.string().min(20).max(1000).refine(isValidCiphertext, '校验密文格式不合法'),
  iterations: z.number().int().min(100_000).max(1_000_000).default(210_000),
  confirmReset: z.boolean().optional().default(false),
});

const vaultItemCreateSchema = z.object({
  category: z.enum(['general', 'credential', 'totp', 'recovery', 'note']).optional().default('general'),
  title_cipher: z.string().min(20).max(4000).refine(isValidCiphertext, '标题必须为前端 E2EE 密文'),
  payload_cipher: z.string().min(20).max(200000).refine(isValidCiphertext, '正文必须为前端 E2EE 密文'),
  is_pinned: z.boolean().optional().default(false),
});

const vaultItemUpdateSchema = z.object({
  category: z.enum(['general', 'credential', 'totp', 'recovery', 'note']).optional(),
  title_cipher: z.string().min(20).max(4000).refine(isValidCiphertext, '标题必须为前端 E2EE 密文').optional(),
  payload_cipher: z.string().min(20).max(200000).refine(isValidCiphertext, '正文必须为前端 E2EE 密文').optional(),
  is_pinned: z.boolean().optional(),
});

function requireAdminSession(request: FastifyRequest, reply: FastifyReply): boolean {
  const user = request.user as JwtPayload | undefined;
  if (!user || user.isApiKey) {
    reply.status(403).send({ error: '零知识加密保险箱仅限管理员登录会话访问，严禁通过 API Key 调用' });
    return false;
  }
  return true;
}

export default async function vaultRoutes(fastify: FastifyInstance): Promise<void> {
  // 1. 获取保险箱元数据（仅返回盐值、迭代次数与前端密文校验哨兵，永不触碰主口令）
  fastify.get('/api/vault/meta', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!requireAdminSession(request, reply)) return;
    const rows = dbHelper.all('SELECT key, value FROM vault_meta') as Array<{ key: string; value: string }>;
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;
    const initialized = Boolean(map.salt && map.verifier);
    return {
      initialized,
      salt: map.salt || null,
      verifier: map.verifier || null,
      iterations: Number(map.iterations) || 210_000,
    };
  });

  // 2. 初始化或重置零知识保险箱主口令元数据（重置会清空旧密文条目）
  fastify.post('/api/vault/setup', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!requireAdminSession(request, reply)) return;
    const parsed = setupVaultSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '保险箱参数不合法' });
    }
    const existing = dbHelper.get("SELECT value FROM vault_meta WHERE key = 'verifier'");
    if (existing && !parsed.data.confirmReset) {
      return reply.status(409).send({ error: '保险箱已初始化，如需重置请显式确认（重置将清空旧密文条目）' });
    }

    dbHelper.transaction(() => {
      if (existing && parsed.data.confirmReset) {
        dbHelper.run('DELETE FROM vault_items');
      }
      dbHelper.run("INSERT OR REPLACE INTO vault_meta (key, value, updated_at) VALUES ('salt', ?, datetime('now'))", [
        parsed.data.salt,
      ]);
      dbHelper.run("INSERT OR REPLACE INTO vault_meta (key, value, updated_at) VALUES ('verifier', ?, datetime('now'))", [
        parsed.data.verifier,
      ]);
      dbHelper.run(
        "INSERT OR REPLACE INTO vault_meta (key, value, updated_at) VALUES ('iterations', ?, datetime('now'))",
        [String(parsed.data.iterations)]
      );
    });
    saveDatabase();

    recordAuditLog({
      action: existing ? 'vault_reset' : 'vault_setup',
      status: 'success',
      actor: (request.user as JwtPayload).username,
      ip: request.ip || 'unknown',
      detail: existing ? '重置零知识加密保险箱主口令并清空旧条目' : '初始化零知识端到端加密保险箱',
    });

    return {
      success: true,
      initialized: true,
      salt: parsed.data.salt,
      verifier: parsed.data.verifier,
      iterations: parsed.data.iterations,
    };
  });

  // 3. 获取全部加密保险箱条目（仅密文）
  fastify.get('/api/vault/items', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!requireAdminSession(request, reply)) return;
    const rows = dbHelper.all(
      `SELECT id, category, title_cipher, payload_cipher, is_pinned, created_at, updated_at
         FROM vault_items
        ORDER BY is_pinned DESC, updated_at DESC`
    );
    return {
      items: rows.map((r: any) => ({
        ...r,
        is_pinned: Boolean(r.is_pinned),
      })),
    };
  });

  // 4. 新建加密保险箱条目
  fastify.post('/api/vault/items', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!requireAdminSession(request, reply)) return;
    const parsed = vaultItemCreateSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const id = crypto.randomUUID();
    dbHelper.run(
      `INSERT INTO vault_items (id, category, title_cipher, payload_cipher, is_pinned) VALUES (?, ?, ?, ?, ?)`,
      [id, parsed.data.category, parsed.data.title_cipher, parsed.data.payload_cipher, parsed.data.is_pinned ? 1 : 0]
    );
    saveDatabase();
    const item = dbHelper.get('SELECT * FROM vault_items WHERE id = ?', [id]);
    return reply.status(201).send({ item: { ...item, is_pinned: Boolean(item.is_pinned) } });
  });

  // 5. 更新加密保险箱条目
  fastify.put('/api/vault/items/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!requireAdminSession(request, reply)) return;
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的条目 ID' });
    const parsed = vaultItemUpdateSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const existing = dbHelper.get('SELECT * FROM vault_items WHERE id = ?', [id]);
    if (!existing) return reply.status(404).send({ error: '保险箱条目不存在' });

    dbHelper.run(
      `UPDATE vault_items
          SET category = ?, title_cipher = ?, payload_cipher = ?, is_pinned = ?, updated_at = datetime('now')
        WHERE id = ?`,
      [
        parsed.data.category ?? existing.category,
        parsed.data.title_cipher ?? existing.title_cipher,
        parsed.data.payload_cipher ?? existing.payload_cipher,
        parsed.data.is_pinned !== undefined ? (parsed.data.is_pinned ? 1 : 0) : existing.is_pinned,
        id,
      ]
    );
    saveDatabase();
    const item = dbHelper.get('SELECT * FROM vault_items WHERE id = ?', [id]);
    return { item: { ...item, is_pinned: Boolean(item.is_pinned) } };
  });

  // 6. 删除加密保险箱条目
  fastify.delete('/api/vault/items/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!requireAdminSession(request, reply)) return;
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的条目 ID' });
    dbHelper.run('DELETE FROM vault_items WHERE id = ?', [id]);
    saveDatabase();
    return { success: true };
  });
}
