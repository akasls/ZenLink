import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAdmin, type ApiKeyScope, type JwtPayload } from '../middleware/auth.js';
import { bumpCacheVersion } from '../utils/cache.js';
import { createRateLimiter } from '../utils/rate-limit.js';
import { recordSystemLog } from '../services/system-log-service.js';
import { createReminderRecord, parseReminderFromNaturalText } from '../services/reminder-service.js';
import { broadcastClipboardEvent } from './clipboard.js';

const mcpCallLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
const mcpWriteLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });

interface McpToolDef {
  name: string;
  description: string;
  requiredScope: ApiKeyScope | 'any_read';
  inputSchema: Record<string, any>;
}

const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'zenlink_search',
    description: '在 ZenLink 中跨模块搜索书签、笔记、待办订阅、闪传与代码片段（严格按当前 API Key 权限过滤，自动跳过端到端加密笔记正文）',
    requiredScope: 'any_read',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: '搜索关键词' },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 6, description: '每类最多返回条数' },
      },
    },
  },
  {
    name: 'zenlink_list_bookmarks',
    description: '列出或按关键词筛选 ZenLink 书签导航',
    requiredScope: 'bookmarks:read',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '可选筛选关键词' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
  {
    name: 'zenlink_create_bookmark',
    description: '新增一条书签到 ZenLink 导航',
    requiredScope: 'bookmarks:write',
    inputSchema: {
      type: 'object',
      required: ['title', 'url'],
      properties: {
        title: { type: 'string', description: '书签标题' },
        url: { type: 'string', description: '以 http:// 或 https:// 开头的网址' },
        description: { type: 'string', description: '可选简介' },
        categoryId: { type: 'integer', description: '可选分类 ID' },
        isPrivate: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'zenlink_list_notes',
    description: '列出 ZenLink 云笔记摘要列表（端到端加密笔记不暴露密文正文）',
    requiredScope: 'notes:read',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '可选搜索关键词' },
        tag: { type: 'string', description: '可选标签名' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
  {
    name: 'zenlink_get_note',
    description: '按 ID 获取单篇非加密笔记的完整 Markdown 正文',
    requiredScope: 'notes:read',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'integer', description: '笔记 ID' },
      },
    },
  },
  {
    name: 'zenlink_create_note',
    description: '创建一篇新的 ZenLink Markdown 笔记',
    requiredScope: 'notes:write',
    inputSchema: {
      type: 'object',
      required: ['title', 'content'],
      properties: {
        title: { type: 'string', description: '笔记标题' },
        content: { type: 'string', description: 'Markdown 正文' },
        tags: { type: 'array', items: { type: 'string' }, description: '标签数组' },
      },
    },
  },
  {
    name: 'zenlink_list_reminders',
    description: '列出待办事项与订阅续费提醒',
    requiredScope: 'reminders:read',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['pending', 'completed', 'all'], default: 'pending' },
        type: { type: 'string', enum: ['todo', 'subscription', 'all'], default: 'all' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
  {
    name: 'zenlink_create_reminder',
    description: '新建待办事项或订阅续费提醒（支持自然语言 text 或结构化字段）',
    requiredScope: 'reminders:write',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '自然语言描述，如“明天下午3点开会”或“每月15号续费 iCloud 21元”' },
        title: { type: 'string', description: '结构化标题（未提供 text 时必填）' },
        type: { type: 'string', enum: ['todo', 'subscription'], default: 'todo' },
        due_at: { type: 'string', description: 'ISO8601 或 YYYY-MM-DD 到期时间' },
        price: { type: 'number', description: '订阅价格' },
        currency: { type: 'string', default: 'CNY' },
      },
    },
  },
  {
    name: 'zenlink_list_clipboard',
    description: '列出跨设备云剪贴板 / 闪传条目',
    requiredScope: 'clipboard:read',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '可选搜索词' },
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 15 },
      },
    },
  },
  {
    name: 'zenlink_create_clipboard',
    description: '发送一段文本到 ZenLink 跨设备闪传（实时通过 SSE 同步到在线设备）',
    requiredScope: 'clipboard:write',
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        content: { type: 'string', description: '要同步的文本内容' },
        title: { type: 'string', description: '可选标题' },
        ttlMinutes: { type: 'integer', minimum: 0, maximum: 43200, default: 0, description: '0 表示永不过期' },
      },
    },
  },
  {
    name: 'zenlink_list_snippets',
    description: '列出参数化代码 / 命令 / Prompt 片段库',
    requiredScope: 'notes:read',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '可选关键词' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
    },
  },
];

function escapeLike(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function hasScope(user: JwtPayload, required: ApiKeyScope | 'any_read'): boolean {
  if (!user.isApiKey) return true;
  const scopes = user.apiKeyScopes || [];
  if (required === 'any_read') {
    return (
      scopes.includes('bookmarks:read') ||
      scopes.includes('notes:read') ||
      scopes.includes('reminders:read') ||
      scopes.includes('clipboard:read')
    );
  }
  return scopes.includes(required);
}

function jsonRpcResult(id: any, result: any) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function jsonRpcError(id: any, code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolTextResult(data: any, isError = false) {
  return {
    content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export default async function mcpRoutes(fastify: FastifyInstance): Promise<void> {
  // Streamable HTTP MCP Server 端点（JSON-RPC 2.0，复用现有 JWT 或 zlk_ API Key 细粒度鉴权）
  fastify.post('/api/mcp', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user as JwtPayload;
    const body = request.body as any;

    if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return reply.status(400).send(jsonRpcError(body?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 request'));
    }

    const { id, method, params = {} } = body;

    if (method === 'initialize') {
      return reply.send(
        jsonRpcResult(id, {
          protocolVersion: '2025-03-26',
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: 'zenlink-mcp',
            version: '1.0.0',
          },
        })
      );
    }

    if (method === 'notifications/initialized') {
      return reply.status(202).send();
    }

    if (method === 'ping') {
      return reply.send(jsonRpcResult(id, {}));
    }

    if (method === 'tools/list') {
      const allowedTools = MCP_TOOLS.filter((t) => hasScope(user, t.requiredScope)).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
      return reply.send(jsonRpcResult(id, { tools: allowedTools }));
    }

    if (method === 'tools/call') {
      const toolName = typeof params?.name === 'string' ? params.name : '';
      const args = (params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, any>;
      const def = MCP_TOOLS.find((t) => t.name === toolName);
      if (!def) {
        return reply.send(jsonRpcError(id, -32601, `Unknown tool: ${toolName}`));
      }
      if (!hasScope(user, def.requiredScope)) {
        return reply.send(jsonRpcError(id, -32003, `Forbidden: API Key lacks required scope (${def.requiredScope})`));
      }

      const actorKey = user.isApiKey && user.apiKeyId ? `key:${user.apiKeyId}` : `uid:${user.userId}:${request.ip}`;
      const callLimit = mcpCallLimiter.consume(actorKey, 120, 60_000);
      if (!callLimit.allowed) {
        reply.header('Retry-After', String(callLimit.retryAfterSec));
        return reply.status(429).send(jsonRpcError(id, -32029, `MCP tool call rate limit exceeded; retry after ${callLimit.retryAfterSec}s`));
      }

      const isWriteTool = def.requiredScope.endsWith(':write');
      if (isWriteTool) {
        const writeLimit = mcpWriteLimiter.consume(actorKey, 30, 60_000);
        if (!writeLimit.allowed) {
          reply.header('Retry-After', String(writeLimit.retryAfterSec));
          return reply.status(429).send(jsonRpcError(id, -32029, `MCP write tool rate limit exceeded; retry after ${writeLimit.retryAfterSec}s`));
        }
      }

      const logWriteAudit = (failed: boolean) => {
        if (!isWriteTool) return;
        recordSystemLog({
          category: 'runtime',
          level: failed ? 'warn' : 'info',
          action: 'mcp_tool_write',
          title: `MCP 写入调用: ${toolName}`,
          detail: `actor=${actorKey} ip=${request.ip} scope=${def.requiredScope}`,
        });
      };

      try {
        switch (toolName) {
          case 'zenlink_search': {
            const q = String(args.query || '').trim().slice(0, 100);
            const limit = Math.min(20, Math.max(1, Number(args.limit) || 6));
            if (!q) return reply.send(jsonRpcResult(id, toolTextResult({ query: '', results: {} })));
            const pat = `%${escapeLike(q)}%`;
            const results: Record<string, any[]> = {};

            if (hasScope(user, 'bookmarks:read')) {
              results.bookmarks = dbHelper.all(
                `SELECT id, title, url, description FROM bookmarks
                  WHERE deleted_at IS NULL AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')
                  ORDER BY sort_order ASC, id DESC LIMIT ?`,
                [pat, pat, pat, limit]
              );
            }
            if (hasScope(user, 'notes:read')) {
              results.notes = dbHelper
                .all(
                  `SELECT id, title, substr(content, 1, 220) AS snippet, tags, COALESCE(is_encrypted, 0) AS is_encrypted, updated_at
                     FROM notes
                    WHERE deleted_at IS NULL
                      AND (title LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\' OR (COALESCE(is_encrypted, 0) = 0 AND content LIKE ? ESCAPE '\\'))
                    ORDER BY is_pinned DESC, updated_at DESC LIMIT ?`,
                  [pat, pat, pat, limit]
                )
                .map((n: any) => ({
                  id: n.id,
                  title: n.title,
                  snippet: n.is_encrypted ? '[端到端加密笔记，MCP 不可读取密文]' : n.snippet,
                  is_encrypted: Boolean(n.is_encrypted),
                  updated_at: n.updated_at,
                }));
              results.snippets = dbHelper.all(
                `SELECT id, title, category, language, description, substr(content, 1, 200) AS preview
                   FROM snippets
                  WHERE deleted_at IS NULL
                    AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')
                  ORDER BY is_pinned DESC, updated_at DESC LIMIT ?`,
                [pat, pat, pat, limit]
              );
            }
            if (hasScope(user, 'reminders:read')) {
              results.reminders = dbHelper.all(
                `SELECT id, type, title, status, due_at, price, currency FROM reminders
                  WHERE title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
                  ORDER BY due_at ASC LIMIT ?`,
                [pat, pat, limit]
              );
            }
            if (hasScope(user, 'clipboard:read')) {
              results.clipboard = dbHelper.all(
                `SELECT id, type, title, substr(content, 1, 220) AS preview, created_at FROM clipboard_items
                  WHERE deleted_at IS NULL AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
                    AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')
                  ORDER BY is_pinned DESC, created_at DESC LIMIT ?`,
                [pat, pat, limit]
              );
            }
            return reply.send(jsonRpcResult(id, toolTextResult({ query: q, results })));
          }

          case 'zenlink_list_bookmarks': {
            const q = String(args.query || '').trim().slice(0, 100);
            const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
            const rows = q
              ? dbHelper.all(
                  `SELECT id, title, url, description, category_id, is_private FROM bookmarks
                    WHERE deleted_at IS NULL AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')
                    ORDER BY sort_order ASC, id DESC LIMIT ?`,
                  [`%${escapeLike(q)}%`, `%${escapeLike(q)}%`, `%${escapeLike(q)}%`, limit]
                )
              : dbHelper.all(
                  `SELECT id, title, url, description, category_id, is_private FROM bookmarks
                    WHERE deleted_at IS NULL ORDER BY sort_order ASC, id DESC LIMIT ?`,
                  [limit]
                );
            return reply.send(jsonRpcResult(id, toolTextResult({ count: rows.length, bookmarks: rows })));
          }

          case 'zenlink_create_bookmark': {
            const title = String(args.title || '').trim().slice(0, 100);
            const url = String(args.url || '').trim().slice(0, 2048);
            const description = String(args.description || '').trim().slice(0, 500);
            if (!title || !/^https?:\/\//i.test(url)) {
              return reply.send(jsonRpcResult(id, toolTextResult('书签标题不能为空，且 URL 必须以 http:// 或 https:// 开头', true)));
            }
            let catId: number | null = null;
            if (args.categoryId !== undefined && args.categoryId !== null) {
              const cid = Number(args.categoryId);
              if (Number.isInteger(cid) && cid > 0 && dbHelper.get('SELECT id FROM categories WHERE id = ?', [cid])) {
                catId = cid;
              }
            }
            const res = dbHelper.run(
              `INSERT INTO bookmarks (title, description, url, category_id, is_private) VALUES (?, ?, ?, ?, ?)`,
              [title, description, url, catId, args.isPrivate ? 1 : 0]
            );
            bumpCacheVersion('bookmarks');
            saveDatabase();
            const created = dbHelper.get('SELECT id, title, url, description, category_id, is_private FROM bookmarks WHERE id = ?', [
              res.lastInsertRowid,
            ]);
            logWriteAudit(false);
            return reply.send(jsonRpcResult(id, toolTextResult({ created })));
          }

          case 'zenlink_list_notes': {
            const q = String(args.query || '').trim().slice(0, 100);
            const tag = String(args.tag || '').trim().slice(0, 40);
            const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
            const conds = ['deleted_at IS NULL'];
            const qParams: any[] = [];
            if (q) {
              const pat = `%${escapeLike(q)}%`;
              conds.push("(title LIKE ? ESCAPE '\\' OR (COALESCE(is_encrypted, 0) = 0 AND content LIKE ? ESCAPE '\\'))");
              qParams.push(pat, pat);
            }
            if (tag) {
              conds.push("tags LIKE ? ESCAPE '\\'");
              qParams.push(`%"${escapeLike(tag)}"%`);
            }
            qParams.push(limit);
            const rows = dbHelper
              .all(
                `SELECT id, title, substr(content, 1, 200) AS snippet, tags, COALESCE(is_encrypted, 0) AS is_encrypted, updated_at
                   FROM notes WHERE ${conds.join(' AND ')}
                  ORDER BY is_pinned DESC, updated_at DESC LIMIT ?`,
                qParams
              )
              .map((n: any) => ({
                id: n.id,
                title: n.title,
                snippet: n.is_encrypted ? '[端到端加密笔记]' : n.snippet,
                is_encrypted: Boolean(n.is_encrypted),
                updated_at: n.updated_at,
              }));
            return reply.send(jsonRpcResult(id, toolTextResult({ count: rows.length, notes: rows })));
          }

          case 'zenlink_get_note': {
            const nid = Number(args.id);
            if (!Number.isInteger(nid) || nid <= 0) {
              return reply.send(jsonRpcResult(id, toolTextResult('无效的笔记 ID', true)));
            }
            const note = dbHelper.get(
              'SELECT id, title, content, tags, COALESCE(is_encrypted, 0) AS is_encrypted, updated_at FROM notes WHERE id = ? AND deleted_at IS NULL',
              [nid]
            );
            if (!note) return reply.send(jsonRpcResult(id, toolTextResult('笔记不存在', true)));
            if (note.is_encrypted) {
              return reply.send(
                jsonRpcResult(id, toolTextResult('该笔记已启用前端零知识端到端加密，服务端与 MCP 无法读取明文正文', true))
              );
            }
            return reply.send(jsonRpcResult(id, toolTextResult({ note })));
          }

          case 'zenlink_create_note': {
            const title = String(args.title || '').trim().slice(0, 200) || '未命名笔记';
            const content = String(args.content || '').slice(0, 500000);
            const tags = Array.isArray(args.tags)
              ? args.tags.map((t: any) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 20)
              : [];
            const res = dbHelper.run('INSERT INTO notes (title, content, tags) VALUES (?, ?, ?)', [
              title,
              content,
              JSON.stringify(tags),
            ]);
            saveDatabase();
            const created = dbHelper.get('SELECT id, title, tags, created_at FROM notes WHERE id = ?', [res.lastInsertRowid]);
            logWriteAudit(false);
            return reply.send(jsonRpcResult(id, toolTextResult({ created })));
          }

          case 'zenlink_list_reminders': {
            const status = args.status === 'completed' || args.status === 'all' ? args.status : 'pending';
            const type = args.type === 'todo' || args.type === 'subscription' ? args.type : 'all';
            const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
            const conds: string[] = [];
            const rParams: any[] = [];
            if (status !== 'all') {
              conds.push('status = ?');
              rParams.push(status);
            }
            if (type !== 'all') {
              conds.push('type = ?');
              rParams.push(type);
            }
            rParams.push(limit);
            const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
            const rows = dbHelper.all(
              `SELECT id, type, title, status, priority, due_at, billing_cycle, price, currency FROM reminders ${where} ORDER BY due_at ASC LIMIT ?`,
              rParams
            );
            return reply.send(jsonRpcResult(id, toolTextResult({ count: rows.length, reminders: rows })));
          }

          case 'zenlink_create_reminder': {
            const rawText = String(args.text || '').trim();
            if (rawText) {
              const parsed = parseReminderFromNaturalText(rawText);
              const created = createReminderRecord(
                parsed || {
                  type: args.type === 'subscription' ? 'subscription' : 'todo',
                  title: rawText.slice(0, 120),
                  source: 'ai',
                }
              );
              logWriteAudit(false);
              return reply.send(jsonRpcResult(id, toolTextResult({ created })));
            }
            const title = String(args.title || '').trim().slice(0, 120);
            if (!title) {
              logWriteAudit(true);
              return reply.send(jsonRpcResult(id, toolTextResult('请提供 text 或 title', true)));
            }
            const created = createReminderRecord({
              type: args.type === 'subscription' ? 'subscription' : 'todo',
              title,
              due_at: typeof args.due_at === 'string' ? args.due_at : null,
              price: typeof args.price === 'number' && Number.isFinite(args.price) ? args.price : null,
              currency: typeof args.currency === 'string' ? args.currency.slice(0, 8) : 'CNY',
              source: 'ai',
            });
            logWriteAudit(false);
            return reply.send(jsonRpcResult(id, toolTextResult({ created })));
          }

          case 'zenlink_list_clipboard': {
            const q = String(args.query || '').trim().slice(0, 100);
            const limit = Math.min(30, Math.max(1, Number(args.limit) || 15));
            const rows = q
              ? dbHelper.all(
                  `SELECT id, type, title, substr(content, 1, 500) AS content, is_pinned, expires_at, created_at
                     FROM clipboard_items
                    WHERE deleted_at IS NULL AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
                      AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')
                    ORDER BY is_pinned DESC, created_at DESC LIMIT ?`,
                  [`%${escapeLike(q)}%`, `%${escapeLike(q)}%`, limit]
                )
              : dbHelper.all(
                  `SELECT id, type, title, substr(content, 1, 500) AS content, is_pinned, expires_at, created_at
                     FROM clipboard_items
                    WHERE deleted_at IS NULL AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
                    ORDER BY is_pinned DESC, created_at DESC LIMIT ?`,
                  [limit]
                );
            return reply.send(jsonRpcResult(id, toolTextResult({ count: rows.length, items: rows })));
          }

          case 'zenlink_create_clipboard': {
            const content = String(args.content || '').slice(0, 200000);
            if (!content.trim()) {
              return reply.send(jsonRpcResult(id, toolTextResult('闪传内容不能为空', true)));
            }
            const title = String(args.title || '').trim().slice(0, 120);
            const ttl = Math.min(43200, Math.max(0, Number(args.ttlMinutes) || 0));
            const expiresAt = ttl > 0 ? new Date(Date.now() + ttl * 60_000).toISOString() : null;
            const clipId = crypto.randomUUID();
            dbHelper.run(
              `INSERT INTO clipboard_items (id, type, title, content, size, is_pinned, expires_at) VALUES (?, 'text', ?, ?, ?, 0, ?)`,
              [clipId, title, content, Buffer.byteLength(content, 'utf8'), expiresAt]
            );
            saveDatabase();
            broadcastClipboardEvent('created', clipId);
            logWriteAudit(false);
            return reply.send(jsonRpcResult(id, toolTextResult({ id: clipId, title, expiresAt })));
          }

          case 'zenlink_list_snippets': {
            const q = String(args.query || '').trim().slice(0, 100);
            const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));
            const rows = q
              ? dbHelper.all(
                  `SELECT id, title, category, language, description, content, tags FROM snippets
                    WHERE deleted_at IS NULL
                      AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')
                    ORDER BY is_pinned DESC, updated_at DESC LIMIT ?`,
                  [`%${escapeLike(q)}%`, `%${escapeLike(q)}%`, `%${escapeLike(q)}%`, limit]
                )
              : dbHelper.all(
                  `SELECT id, title, category, language, description, content, tags FROM snippets
                    WHERE deleted_at IS NULL
                    ORDER BY is_pinned DESC, updated_at DESC LIMIT ?`,
                  [limit]
                );
            return reply.send(jsonRpcResult(id, toolTextResult({ count: rows.length, snippets: rows })));
          }

          default:
            return reply.send(jsonRpcError(id, -32601, `Unknown tool: ${toolName}`));
        }
      } catch (err: any) {
        logWriteAudit(true);
        return reply.send(jsonRpcResult(id, toolTextResult(err?.message || 'Tool execution failed', true)));
      }
    }

    return reply.send(jsonRpcError(id, -32601, `Method not found: ${method}`));
  });
}
