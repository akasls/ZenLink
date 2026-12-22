import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { z } from 'zod';
import dbHelper, { saveDatabase, getTrashRetentionDays } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { isSafeUrl, safeFetch, getBoundedResponseText } from '../services/meta-scraper.js';
import { decryptAtRest } from '../utils/crypto-at-rest.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHELL_LANGUAGES = new Set(['bash', 'sh', 'shell', 'zsh', 'fish', 'powershell', 'ps1']);
const NEXTERM_FAIL_LIMIT_PER_MIN = 30;
const nextermFailRateMap = new Map<string, { count: number; resetAt: number }>();

const nextermRateCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of nextermFailRateMap.entries()) {
    if (v.resetAt <= now) nextermFailRateMap.delete(k);
  }
}, 5 * 60_000);
nextermRateCleanupTimer.unref();

function isNextermRateLimited(ip: string): boolean {
  const rec = nextermFailRateMap.get(ip);
  if (!rec) return false;
  if (rec.resetAt <= Date.now()) {
    nextermFailRateMap.delete(ip);
    return false;
  }
  return rec.count >= NEXTERM_FAIL_LIMIT_PER_MIN;
}

function recordNextermAuthFail(ip: string): boolean {
  const now = Date.now();
  if (nextermFailRateMap.size > 2000) {
    for (const [k, v] of nextermFailRateMap.entries()) {
      if (v.resetAt <= now) nextermFailRateMap.delete(k);
    }
    if (nextermFailRateMap.size > 2000) nextermFailRateMap.clear();
  }
  const rec = nextermFailRateMap.get(ip);
  if (!rec || rec.resetAt <= now) {
    nextermFailRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  rec.count++;
  return rec.count >= NEXTERM_FAIL_LIMIT_PER_MIN;
}

const snippetCreateSchema = z.object({
  title: z.string().trim().min(1, '请输入片段标题').max(120),
  category: z.enum(['command', 'code', 'prompt', 'sql', 'config', 'other']).optional().default('command'),
  language: z.string().trim().max(32).optional().default('bash'),
  description: z.string().trim().max(300).optional().default(''),
  content: z.string().min(1, '片段内容不能为空').max(100000),
  tags: z.array(z.string().trim().max(40)).max(20).optional().default([]),
  is_pinned: z.boolean().optional().default(false),
  nexterm_type: z.enum(['auto', 'snippet', 'script', 'none']).optional().default('auto'),
  os_filter: z.string().trim().max(200).optional().default(''),
});

const snippetUpdateSchema = z.object({
  title: z.string().trim().min(1, '请输入片段标题').max(120).optional(),
  category: z.enum(['command', 'code', 'prompt', 'sql', 'config', 'other']).optional(),
  language: z.string().trim().max(32).optional(),
  description: z.string().trim().max(300).optional(),
  content: z.string().min(1, '片段内容不能为空').max(100000).optional(),
  tags: z.array(z.string().trim().max(40)).max(20).optional(),
  is_pinned: z.boolean().optional(),
  nexterm_type: z.enum(['auto', 'snippet', 'script', 'none']).optional(),
  os_filter: z.string().trim().max(200).optional(),
});

const nextermSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  resetToken: z.boolean().optional(),
});

const snippetAiAssistSchema = z.object({
  mode: z.enum(['generate', 'optimize', 'nexterm']).default('generate'),
  prompt: z.string().trim().max(2000).optional().default(''),
  content: z.string().max(100000).optional().default(''),
  title: z.string().trim().max(120).optional().default(''),
  category: z.enum(['command', 'code', 'prompt', 'sql', 'config', 'other']).optional().default('command'),
  language: z.string().trim().max(32).optional().default('bash'),
});

function getSystemSetting(key: string): string {
  const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [key]) as { value?: string } | undefined;
  return typeof row?.value === 'string' ? row.value : '';
}

function getOrCreateNextermSourceToken(): string {
  const existing = getSystemSetting('internal_nexterm_source_token').trim();
  if (/^[0-9a-f]{32,64}$/i.test(existing)) return existing;
  const fresh = crypto.randomBytes(20).toString('hex');
  dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
    'internal_nexterm_source_token',
    fresh,
  ]);
  saveDatabase();
  return fresh;
}

function timingSafeTokenEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

let lastSnippetTrashPurgeMs = 0;
const SNIPPET_TRASH_PURGE_THROTTLE_MS = 5 * 60 * 1000;

function purgeExpiredSnippetTrash(force = false): number {
  const now = Date.now();
  if (!force && process.env.NODE_ENV !== 'test' && now - lastSnippetTrashPurgeMs < SNIPPET_TRASH_PURGE_THROTTLE_MS) {
    return 0;
  }
  lastSnippetTrashPurgeMs = now;
  const days = getTrashRetentionDays();
  const res = dbHelper.run(
    `DELETE FROM snippets WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', '-' || ? || ' days')`,
    [days]
  );
  if (res.changes > 0) saveDatabase();
  return res.changes;
}

/**
 * 解析片段在 Nexterm Source 中的导出类型：'script' | 'snippet' | null
 */
export function resolveNextermExportKind(row: {
  category?: string;
  language?: string;
  content?: string;
  nexterm_type?: string;
}): 'script' | 'snippet' | null {
  const explicit = String(row.nexterm_type || 'auto').toLowerCase();
  if (explicit === 'none') return null;
  if (explicit === 'script') return 'script';
  if (explicit === 'snippet') return 'snippet';

  const cat = String(row.category || 'command');
  const lang = String(row.language || 'bash').toLowerCase();
  const content = String(row.content || '');
  if (cat === 'command') {
    if (content.startsWith('#!') || content.includes('@NEXTERM:') || content.includes('\n')) {
      return 'script';
    }
    return 'snippet';
  }
  if (cat === 'code' && SHELL_LANGUAGES.has(lang)) {
    return 'script';
  }
  return null;
}

function resolveNextermExt(kind: 'script' | 'snippet', language: string): string {
  const lang = String(language || '').toLowerCase();
  if (kind === 'script') {
    if (lang === 'powershell' || lang === 'ps1') return '.ps1';
    if (lang === 'zsh') return '.zsh';
    if (lang === 'fish') return '.fish';
    if (lang === 'bash') return '.bash';
    return '.sh';
  }
  if (lang === 'cmd' || lang === 'bat') return '.cmd';
  return '.snippet';
}

function stripDuplicateMetaHeaders(raw: string): { shebang: string; body: string } {
  const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
  let shebang = '';
  let idx = 0;
  if (lines[0]?.startsWith('#!')) {
    shebang = lines[0];
    idx = 1;
  }
  while (idx < lines.length && /^#\s*@(name|description|os)\s*:/i.test(lines[idx])) {
    idx++;
  }
  return { shebang, body: lines.slice(idx).join('\n') };
}

/**
 * 生成严格符合 Nexterm source.js 规范的文件内容与 MD5 哈希
 */
export function buildNextermExportEntry(row: {
  id: string;
  title: string;
  category?: string;
  language?: string;
  description?: string;
  content: string;
  nexterm_type?: string;
  os_filter?: string;
}): {
  kind: 'script' | 'snippet';
  path: string;
  fileContent: string;
  hash: string;
} | null {
  const kind = resolveNextermExportKind(row);
  if (!kind) return null;

  const ext = resolveNextermExt(kind, row.language || 'bash');
  const folder = kind === 'script' ? 'scripts' : 'snippets';
  const path = `${folder}/${row.id}${ext}`;

  const cleanName = String(row.title || 'Untitled').replace(/[\r\n]+/g, ' ').trim();
  const cleanDesc = String(row.description || '').replace(/[\r\n]+/g, ' ').trim();
  const cleanOs = String(row.os_filter || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');

  const { shebang, body } = stripDuplicateMetaHeaders(row.content || '');
  const headerLines: string[] = [];
  if (kind === 'script' && shebang) {
    headerLines.push(shebang);
  }
  headerLines.push(`# @name: ${cleanName}`);
  if (cleanDesc) {
    headerLines.push(`# @description: ${cleanDesc}`);
  }
  if (cleanOs) {
    headerLines.push(`# @os: ${cleanOs}`);
  }

  const trimmedBody = kind === 'snippet' ? body.trim() : body;
  const fileContent = `${headerLines.join('\n')}\n${trimmedBody}`;
  const hash = crypto.createHash('md5').update(fileContent, 'utf8').digest('hex');

  return { kind, path, fileContent, hash };
}

function serializeSnippet(row: any) {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags || '[]');
    if (Array.isArray(parsed)) tags = parsed;
  } catch {}
  const effectiveNextermKind = resolveNextermExportKind(row);
  return {
    id: row.id,
    title: row.title,
    category: row.category || 'command',
    language: row.language || 'bash',
    description: row.description || '',
    content: row.content || '',
    tags,
    is_pinned: Boolean(row.is_pinned),
    nexterm_type: (row.nexterm_type || 'auto') as 'auto' | 'snippet' | 'script' | 'none',
    nexterm_effective_kind: effectiveNextermKind,
    os_filter: row.os_filter || '',
    source_url: row.source_url || '',
    deleted_at: row.deleted_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function escapeLike(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function parseAiSnippetResponse(
  rawText: string,
  fallback: { title: string; category: string; language: string; mode: string }
): {
  title?: string;
  description?: string;
  language?: string;
  category?: string;
  os_filter?: string;
  nexterm_type?: 'auto' | 'snippet' | 'script' | 'none';
  content: string;
} {
  const trimmed = String(rawText || '').trim();
  const jsonFence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = jsonFence ? jsonFence[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const obj = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      if (obj && typeof obj.content === 'string' && obj.content.trim()) {
        const allowedCats = new Set(['command', 'code', 'prompt', 'sql', 'config', 'other']);
        const allowedNt = new Set(['auto', 'snippet', 'script', 'none']);
        return {
          title: typeof obj.title === 'string' ? obj.title.trim().slice(0, 120) : undefined,
          description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 300) : undefined,
          language: typeof obj.language === 'string' ? obj.language.trim().slice(0, 32) : fallback.language,
          category: typeof obj.category === 'string' && allowedCats.has(obj.category) ? obj.category : fallback.category,
          os_filter: typeof obj.os_filter === 'string' ? obj.os_filter.trim().slice(0, 200) : undefined,
          nexterm_type:
            typeof obj.nexterm_type === 'string' && allowedNt.has(obj.nexterm_type)
              ? (obj.nexterm_type as 'auto' | 'snippet' | 'script' | 'none')
              : fallback.mode === 'nexterm'
                ? 'script'
                : undefined,
          content: obj.content.replace(/\r\n/g, '\n').trim(),
        };
      }
    } catch {}
  }

  // Fallback: extract code fence or raw content
  const codeFence = trimmed.match(/```[a-z0-9_-]*\n([\s\S]*?)```/i);
  const content = (codeFence ? codeFence[1] : trimmed).replace(/\r\n/g, '\n').trim();
  return {
    title: fallback.title || undefined,
    language: fallback.language,
    category: fallback.category,
    nexterm_type: fallback.mode === 'nexterm' ? 'script' : undefined,
    content,
  };
}

export default async function snippetRoutes(fastify: FastifyInstance): Promise<void> {
  // 1. 获取片段列表（自动过滤回收站，支持分类、Nexterm 类型与关键词检索 + 版本化 ETag 304）
  fastify.get('/api/snippets', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    purgeExpiredSnippetTrash();
    const { category, search, nextermKind } = (request.query || {}) as {
      category?: string;
      search?: string;
      nextermKind?: string;
    };
    const scope = `${category || ''}:${search || ''}:${nextermKind || ''}`;
    const etag = buildWeakEtag('snippets', scope);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const conds: string[] = ['deleted_at IS NULL'];
    const params: any[] = [];
    if (category && category !== 'all') {
      conds.push('category = ?');
      params.push(category);
    }
    if (search && search.trim()) {
      const pat = `%${escapeLike(search.trim().slice(0, 100))}%`;
      conds.push(
        "(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\' OR os_filter LIKE ? ESCAPE '\\')"
      );
      params.push(pat, pat, pat, pat, pat);
    }
    const where = `WHERE ${conds.join(' AND ')}`;
    const rows = dbHelper.all(`SELECT * FROM snippets ${where} ORDER BY is_pinned DESC, updated_at DESC`, params);
    let snippets = rows.map(serializeSnippet);
    if (nextermKind === 'script' || nextermKind === 'snippet') {
      snippets = snippets.filter((s) => s.nexterm_effective_kind === nextermKind);
    }
    const trashRow = dbHelper.get('SELECT COUNT(*) AS cnt FROM snippets WHERE deleted_at IS NOT NULL') as { cnt?: number } | undefined;
    return { snippets, trashCount: Number(trashRow?.cnt || 0) };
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
      `INSERT INTO snippets (id, title, category, language, description, content, tags, is_pinned, nexterm_type, os_filter, source_url, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', NULL)`,
      [
        id,
        d.title,
        d.category,
        d.language || 'bash',
        d.description || '',
        d.content,
        JSON.stringify(d.tags.filter(Boolean)),
        d.is_pinned ? 1 : 0,
        d.nexterm_type || 'auto',
        d.os_filter || '',
      ]
    );
    saveDatabase();
    const row = dbHelper.get('SELECT * FROM snippets WHERE id = ?', [id]);
    return reply.status(201).send({ snippet: serializeSnippet(row) });
  });

  // ==================== 3. 片段回收站（软删除 / 恢复 / 彻底删除 / 清空） ====================

  fastify.get('/api/snippets/trash', { preHandler: [requireAuth] }, async () => {
    purgeExpiredSnippetTrash();
    const rows = dbHelper.all(
      'SELECT * FROM snippets WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'
    );
    return {
      snippets: rows.map(serializeSnippet),
      retentionDays: getTrashRetentionDays(),
    };
  });

  fastify.post('/api/snippets/:id/restore', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的片段 ID' });
    const existing = dbHelper.get('SELECT * FROM snippets WHERE id = ? AND deleted_at IS NOT NULL', [id]);
    if (!existing) return reply.status(404).send({ error: '回收站中未找到该片段' });
    dbHelper.run("UPDATE snippets SET deleted_at = NULL, updated_at = datetime('now') WHERE id = ?", [id]);
    saveDatabase();
    const row = dbHelper.get('SELECT * FROM snippets WHERE id = ?', [id]);
    return { snippet: serializeSnippet(row) };
  });

  fastify.delete('/api/snippets/:id/permanent', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的片段 ID' });
    const res = dbHelper.run('DELETE FROM snippets WHERE id = ? AND deleted_at IS NOT NULL', [id]);
    if (res.changes === 0) return reply.status(404).send({ error: '回收站中未找到该片段' });
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/snippets/trash', { preHandler: [requireAuth] }, async () => {
    const res = dbHelper.run('DELETE FROM snippets WHERE deleted_at IS NOT NULL');
    if (res.changes > 0) saveDatabase();
    return { success: true, deleted: res.changes };
  });

  // ==================== 4. AI 生成与优化脚本（仅管理员会话） ====================

  fastify.post('/api/snippets/ai-assist', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = snippetAiAssistSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const { mode, prompt, content, title, category, language } = parsed.data;
    if (mode === 'generate' && !prompt) {
      return reply.status(400).send({ error: '请输入要生成的脚本或命令需求描述' });
    }
    if ((mode === 'optimize' || mode === 'nexterm') && !content.trim() && !prompt) {
      return reply.status(400).send({ error: '请先填写待优化的脚本内容或补充优化要求' });
    }

    const apiKeyRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'") as { value?: string } | undefined;
    const aiApiKey = decryptAtRest(apiKeyRow?.value || '').trim();
    if (!aiApiKey) {
      return reply.status(400).send({ error: '尚未配置 AI 服务，请先在「系统设置 → AI 配置」填写 API Key' });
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
    if (!model) {
      return reply.status(400).send({ error: '尚未选择默认 AI 模型，请先在「系统设置 → AI 配置」中选择模型' });
    }
    if (!isSafeUrl(chatUrl)) {
      return reply.status(400).send({ error: 'AI 接口地址不合法（禁止访问内网/环回地址）' });
    }

    const modeInstructions: Record<'generate' | 'optimize' | 'nexterm', string> = {
      generate:
        '根据用户需求生成高质量、生产可用的命令、脚本或代码片段。需要用户输入的可变参数请用 {{参数名:默认值}} 占位符表示。',
      optimize:
        '对现有脚本/命令进行深度优化：补全错误处理（如 set -euo pipefail）、参数校验、幂等性与简洁中文注释，合理提取可复用变量为 {{参数名:默认值}}，修正潜在安全隐患。',
      nexterm:
        '将现有内容改写或生成为标准 Nexterm 交互式运维脚本：包含 #!/usr/bin/env bash、set -euo pipefail，并使用 @NEXTERM:STEP "步骤名称" 划分执行阶段，需要用户交互输入时使用 @NEXTERM:INPUT VAR_NAME "提示词" "默认值"。',
    };

    const systemPrompt = [
      '你是资深运维与软件工程师，擅长编写清晰、健壮、可直接运行的 Shell/PowerShell/SQL/代码片段。',
      modeInstructions[mode],
      '请严格只返回一个 JSON 对象（不要输出多余解释文字），格式如下：',
      '{"title":"简洁中文标题(20字内)","description":"一句话用途说明(60字内)","category":"command|code|prompt|sql|config|other","language":"bash|powershell|python|sql|yaml|dockerfile|json|text","os_filter":"适用系统如 Ubuntu, Debian（如不限则留空）","nexterm_type":"auto|script|snippet|none","content":"完整脚本正文"}',
    ].join('\n');

    const userParts: string[] = [];
    if (title) userParts.push(`当前标题：${title}`);
    if (category) userParts.push(`当前类型：${category}（语言：${language}）`);
    if (prompt) userParts.push(`用户需求：${prompt}`);
    if (content.trim()) userParts.push(`当前脚本内容：\n\`\`\`${language}\n${content}\n\`\`\``);

    try {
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
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userParts.join('\n\n') },
            ],
            temperature: 0.25,
            max_tokens: 3000,
          }),
          signal: AbortSignal.timeout(45_000),
        },
        0
      );
      const rawBody = await getBoundedResponseText(aiRes, 512 * 1024);
      let json: any = null;
      try { json = JSON.parse(rawBody); } catch {}
      if (!aiRes.ok) {
        return reply.status(502).send({
          error: json?.error?.message || `AI 接口请求失败 (HTTP ${aiRes.status})`,
        });
      }
      const replyText = String(json?.choices?.[0]?.message?.content || '').trim();
      if (!replyText) {
        return reply.status(502).send({ error: 'AI 返回内容为空，请重试' });
      }
      const result = parseAiSnippetResponse(replyText, { title, category, language, mode });
      if (!result.content) {
        return reply.status(502).send({ error: '未能解析 AI 生成的脚本内容，请重试' });
      }
      return { success: true, model, result };
    } catch {
      return reply.status(502).send({ error: '调用 AI 脚本助手失败，请检查 AI 接口配置与网络连通性' });
    }
  });

  // 5. 更新片段
  fastify.put('/api/snippets/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的片段 ID' });
    const parsed = snippetUpdateSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }
    const existing = dbHelper.get('SELECT * FROM snippets WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!existing) return reply.status(404).send({ error: '片段不存在' });
    const d = parsed.data;
    dbHelper.run(
      `UPDATE snippets
          SET title = ?, category = ?, language = ?, description = ?, content = ?, tags = ?, is_pinned = ?, nexterm_type = ?, os_filter = ?, updated_at = datetime('now')
        WHERE id = ?`,
      [
        d.title ?? existing.title,
        d.category ?? existing.category,
        d.language ?? existing.language,
        d.description ?? existing.description,
        d.content ?? existing.content,
        d.tags !== undefined ? JSON.stringify(d.tags.filter(Boolean)) : existing.tags,
        d.is_pinned !== undefined ? (d.is_pinned ? 1 : 0) : existing.is_pinned,
        d.nexterm_type ?? existing.nexterm_type ?? 'auto',
        d.os_filter ?? existing.os_filter ?? '',
        id,
      ]
    );
    saveDatabase();
    const row = dbHelper.get('SELECT * FROM snippets WHERE id = ?', [id]);
    return { snippet: serializeSnippet(row) };
  });

  // 6. 软删除片段（移入回收站）
  fastify.delete('/api/snippets/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    if (!UUID_REGEX.test(id)) return reply.status(400).send({ error: '无效的片段 ID' });
    const res = dbHelper.run("UPDATE snippets SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL", [id]);
    if (res.changes === 0) return reply.status(404).send({ error: '片段不存在' });
    saveDatabase();
    return { success: true };
  });

  // ==================== 7. Nexterm (gnmyt/Nexterm) Custom Source 订阅接入 ====================

  // 7.1 读取 Nexterm 订阅源配置（仅管理员会话，支持版本化 ETag 304）
  fastify.get('/api/snippets/nexterm-settings', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const etag = buildWeakEtag('snippets', `nexterm:s${getCacheVersion('settings')}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const token = getOrCreateNextermSourceToken();
    const enabled = getSystemSetting('nexterm_source_enabled') === 'true';
    const rows = dbHelper.all(
      'SELECT id, title, category, language, description, content, nexterm_type, os_filter FROM snippets WHERE deleted_at IS NULL'
    );
    let scriptCount = 0;
    let snippetCount = 0;
    for (const r of rows) {
      const k = resolveNextermExportKind(r);
      if (k === 'script') scriptCount++;
      else if (k === 'snippet') snippetCount++;
    }
    return {
      enabled,
      token,
      sourcePath: `/api/snippets/nexterm/${token}`,
      scriptCount,
      snippetCount,
    };
  });

  // 7.2 更新 Nexterm 订阅源开关或重置密钥（仅管理员会话，事务原子化）
  fastify.post('/api/snippets/nexterm-settings', { preHandler: [requireAuth] }, async (request: FastifyRequest) => {
    const body = nextermSettingsSchema.parse(request.body || {});
    let token = getOrCreateNextermSourceToken();
    dbHelper.transaction(() => {
      if (body.resetToken) {
        token = crypto.randomBytes(20).toString('hex');
        dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
          'internal_nexterm_source_token',
          token,
        ]);
      }
      if (body.enabled !== undefined) {
        dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
          'nexterm_source_enabled',
          body.enabled ? 'true' : 'false',
        ]);
      }
    });
    saveDatabase();
    const enabled = getSystemSetting('nexterm_source_enabled') === 'true';
    return {
      success: true,
      enabled,
      token,
      sourcePath: `/api/snippets/nexterm/${token}`,
    };
  });

  // 7.3 Nexterm Custom Source 索引端点：GET /api/snippets/nexterm/:token/NTINDEX
  fastify.get('/api/snippets/nexterm/:token/NTINDEX', async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = request.ip || 'unknown';
    if (isNextermRateLimited(ip)) {
      return reply.status(429).type('text/plain; charset=utf-8').send('Too Many Requests');
    }
    const { token } = request.params as { token: string };
    const enabled = getSystemSetting('nexterm_source_enabled') === 'true';
    const expected = getSystemSetting('internal_nexterm_source_token').trim();
    if (!enabled || !expected || !timingSafeTokenEqual(token, expected)) {
      if (recordNextermAuthFail(ip)) {
        return reply.status(429).type('text/plain; charset=utf-8').send('Too Many Requests');
      }
      return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }

    const rows = dbHelper.all(
      'SELECT id, title, category, language, description, content, nexterm_type, os_filter FROM snippets WHERE deleted_at IS NULL ORDER BY is_pinned DESC, updated_at DESC'
    );
    const lines: string[] = ['# ZenLink Nexterm Custom Source Index'];
    for (const row of rows) {
      const entry = buildNextermExportEntry(row);
      if (entry) {
        lines.push(`${entry.path}@${entry.hash}`);
      }
    }

    return reply
      .header('Cache-Control', 'no-cache')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .type('text/plain; charset=utf-8')
      .send(lines.join('\n') + '\n');
  });

  // 7.4 Nexterm Custom Source 文件端点：GET /api/snippets/nexterm/:token/:folder/:filename
  fastify.get('/api/snippets/nexterm/:token/:folder/:filename', async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = request.ip || 'unknown';
    if (isNextermRateLimited(ip)) {
      return reply.status(429).type('text/plain; charset=utf-8').send('Too Many Requests');
    }
    const { token, folder, filename } = request.params as {
      token: string;
      folder: string;
      filename: string;
    };
    const enabled = getSystemSetting('nexterm_source_enabled') === 'true';
    const expected = getSystemSetting('internal_nexterm_source_token').trim();
    if (!enabled || !expected || !timingSafeTokenEqual(token, expected)) {
      if (recordNextermAuthFail(ip)) {
        return reply.status(429).type('text/plain; charset=utf-8').send('Too Many Requests');
      }
      return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }
    if (folder !== 'scripts' && folder !== 'snippets') {
      return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }

    const dotIdx = filename.lastIndexOf('.');
    if (dotIdx <= 0) {
      return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }
    const id = filename.slice(0, dotIdx);
    if (!UUID_REGEX.test(id)) {
      return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }

    const row = dbHelper.get(
      'SELECT id, title, category, language, description, content, nexterm_type, os_filter FROM snippets WHERE id = ? AND deleted_at IS NULL',
      [id]
    );
    if (!row) {
      return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }

    const entry = buildNextermExportEntry(row);
    if (!entry || entry.path !== `${folder}/${filename}`) {
      return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }

    return reply
      .header('Cache-Control', 'no-cache')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .type('text/plain; charset=utf-8')
      .send(entry.fileContent);
  });
}
