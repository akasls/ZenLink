import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import {
  requireAdmin,
  API_KEY_PREFIX,
  ALL_API_SCOPES,
  VALID_API_SCOPE_SET,
  hashApiKey,
  type ApiKeyScope,
} from '../middleware/auth.js';
import { recordAuditLog } from '../services/audit-service.js';
import { revokeClipboardSseConnections } from './clipboard.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_API_KEYS = 50;

const scopeArraySchema = z
  .array(z.string().refine((s) => VALID_API_SCOPE_SET.has(s), '包含无效的权限标识'))
  .min(1, '请至少勾选一项接口权限')
  .max(ALL_API_SCOPES.length)
  .transform((arr) => Array.from(new Set(arr)) as ApiKeyScope[]);

const createApiKeySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '请输入 API Key 名称')
    .max(60, '名称最多 60 字')
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v), '名称不能包含控制字符'),
  scopes: scopeArraySchema,
  expiresInDays: z.number().int().min(0).max(3650).nullable().optional().default(0),
});

const updateApiKeySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '名称不能为空')
    .max(60, '名称最多 60 字')
    .refine((v) => !/[\x00-\x1f\x7f]/.test(v), '名称不能包含控制字符')
    .optional(),
  scopes: scopeArraySchema.optional(),
  isActive: z.boolean().optional(),
  expiresInDays: z.number().int().min(0).max(3650).nullable().optional(),
});

function serializeApiKeyRow(row: any) {
  let scopes: string[] = [];
  try {
    const parsed = JSON.parse(row.scopes || '[]');
    if (Array.isArray(parsed)) scopes = parsed.filter((s) => VALID_API_SCOPE_SET.has(s));
  } catch {}
  return {
    id: String(row.id),
    name: String(row.name || ''),
    keyPrefix: String(row.key_prefix || ''),
    scopes,
    isActive: Number(row.is_active) === 1,
    expiresAt: row.expires_at || null,
    lastUsedAt: row.last_used_at || null,
    lastUsedIp: String(row.last_used_ip || ''),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function computeExpiresAtFromDays(days?: number | null): string | null {
  if (!days || days <= 0) return null;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export default async function apiKeysRoutes(fastify: FastifyInstance): Promise<void> {
  // 1. 列出所有 API Key（脱敏，绝不返回明文或哈希）
  fastify.get(
    '/api/api-keys',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if ((request as any).apiKey) {
        return reply.status(403).send({ error: '禁止使用 API Key 管理密钥' });
      }
      const userId = (request.user as any).userId;
      const rows = dbHelper.all(
        `SELECT id, name, key_prefix, scopes, is_active, expires_at, last_used_at, last_used_ip, created_at, updated_at
           FROM api_keys
          WHERE user_id = ?
          ORDER BY created_at DESC`,
        [userId]
      );
      return {
        keys: rows.map(serializeApiKeyRow),
        availableScopes: ALL_API_SCOPES,
      };
    }
  );

  // 2. 生成新 API Key（仅创建响应一次性返回 plainKey）
  fastify.post(
    '/api/api-keys',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if ((request as any).apiKey) {
        return reply.status(403).send({ error: '禁止使用 API Key 创建密钥' });
      }
      const parsed = createApiKeySchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
      }

      const userId = (request.user as any).userId;
      const username = (request.user as any).username || 'admin';
      const countRow = dbHelper.get('SELECT COUNT(*) AS cnt FROM api_keys WHERE user_id = ?', [userId]) as
        | { cnt?: number }
        | undefined;
      if (Number(countRow?.cnt || 0) >= MAX_API_KEYS) {
        return reply.status(400).send({ error: `最多支持创建 ${MAX_API_KEYS} 个 API Key` });
      }

      const id = crypto.randomUUID();
      const rawSecret = crypto.randomBytes(24).toString('hex');
      const plainKey = `${API_KEY_PREFIX}${rawSecret}`;
      const keyPrefix = `${API_KEY_PREFIX}${rawSecret.slice(0, 8)}...${rawSecret.slice(-4)}`;
      const keyHash = hashApiKey(plainKey);
      const expiresAt = computeExpiresAtFromDays(parsed.data.expiresInDays);

      dbHelper.run(
        `INSERT INTO api_keys (id, user_id, name, key_prefix, key_hash, scopes, is_active, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [id, userId, parsed.data.name, keyPrefix, keyHash, JSON.stringify(parsed.data.scopes), expiresAt]
      );
      saveDatabase();

      recordAuditLog({
        action: 'api_key_create',
        status: 'success',
        actor: username,
        ip: request.ip,
        detail: `创建 API Key「${parsed.data.name}」(${keyPrefix})，权限: ${parsed.data.scopes.join(', ')}`,
      });

      const created = dbHelper.get('SELECT * FROM api_keys WHERE id = ?', [id]);
      return reply.status(201).send({
        key: serializeApiKeyRow(created),
        plainKey,
      });
    }
  );

  // 3. 更新 API Key（名称 / 权限 / 启停 / 过期时间）
  fastify.put(
    '/api/api-keys/:id',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if ((request as any).apiKey) {
        return reply.status(403).send({ error: '禁止使用 API Key 修改密钥' });
      }
      const { id } = request.params as { id: string };
      if (!UUID_REGEX.test(id)) {
        return reply.status(400).send({ error: '无效的 API Key ID' });
      }
      const parsed = updateApiKeySchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数验证失败' });
      }

      const userId = (request.user as any).userId;
      const username = (request.user as any).username || 'admin';
      const existing = dbHelper.get('SELECT * FROM api_keys WHERE id = ? AND user_id = ?', [id, userId]);
      if (!existing) {
        return reply.status(404).send({ error: 'API Key 不存在' });
      }

      const d = parsed.data;
      const nextName = d.name ?? existing.name;
      const nextScopes = d.scopes ? JSON.stringify(d.scopes) : existing.scopes;
      const nextActive = d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.is_active;
      const nextExpiresAt =
        d.expiresInDays !== undefined ? computeExpiresAtFromDays(d.expiresInDays) : existing.expires_at;

      dbHelper.run(
        `UPDATE api_keys
            SET name = ?, scopes = ?, is_active = ?, expires_at = ?, updated_at = datetime('now')
          WHERE id = ? AND user_id = ?`,
        [nextName, nextScopes, nextActive, nextExpiresAt, id, userId]
      );
      saveDatabase();

      recordAuditLog({
        action: 'api_key_update',
        status: 'success',
        actor: username,
        ip: request.ip,
        detail: `更新 API Key「${nextName}」(${existing.key_prefix})，状态: ${nextActive ? '启用' : '禁用'}`,
      });

      const updated = dbHelper.get('SELECT * FROM api_keys WHERE id = ?', [id]);
      let nextScopesList: string[] = [];
      try {
        const parsedScopes = JSON.parse(String(updated?.scopes || '[]'));
        if (Array.isArray(parsedScopes)) nextScopesList = parsedScopes;
      } catch {}
      if (!updated?.is_active || !nextScopesList.includes('clipboard:read')) {
        revokeClipboardSseConnections({ apiKeyId: id });
      }
      return { key: serializeApiKeyRow(updated) };
    }
  );

  // 4. 删除 / 吊销 API Key
  fastify.delete(
    '/api/api-keys/:id',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if ((request as any).apiKey) {
        return reply.status(403).send({ error: '禁止使用 API Key 删除密钥' });
      }
      const { id } = request.params as { id: string };
      if (!UUID_REGEX.test(id)) {
        return reply.status(400).send({ error: '无效的 API Key ID' });
      }
      const userId = (request.user as any).userId;
      const username = (request.user as any).username || 'admin';
      const existing = dbHelper.get('SELECT * FROM api_keys WHERE id = ? AND user_id = ?', [id, userId]);
      if (!existing) {
        return reply.status(404).send({ error: 'API Key 不存在' });
      }

      dbHelper.run('DELETE FROM api_keys WHERE id = ? AND user_id = ?', [id, userId]);
      revokeClipboardSseConnections({ apiKeyId: id });
      saveDatabase();

      recordAuditLog({
        action: 'api_key_delete',
        status: 'success',
        actor: username,
        ip: request.ip,
        detail: `吊销并删除 API Key「${existing.name}」(${existing.key_prefix})`,
      });

      return { success: true };
    }
  );
}
