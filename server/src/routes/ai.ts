import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { dbHelper, saveDatabase } from '../db/index.js';
import { requireAdmin } from '../middleware/auth.js';
import { buildWeakEtag, matchesIfNoneMatch } from '../utils/cache.js';
import { isSafeUrl, safeFetch, getBoundedResponseBuffer, getBoundedResponseText } from '../services/meta-scraper.js';
import {
  hasExplicitReminderIntent,
  parseReminderFromNaturalText,
  buildAiReminderSystemPrompt,
  extractAndStripAiReminderTag,
  createReminderRecord,
  formatReminderTimeCn,
  type ReminderItem,
} from '../services/reminder-service.js';
import { randomUUID } from 'crypto';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';

function buildOpenAiEndpoint(rawBaseUrl: string, suffix: 'chat/completions' | 'models'): string {
  const clean = (rawBaseUrl || 'https://api.deepseek.com/v1').trim().replace(/\/+$/, '');
  if (suffix === 'chat/completions' && clean.endsWith('/chat/completions')) {
    return clean;
  }
  if (suffix === 'models' && clean.endsWith('/models')) {
    return clean;
  }
  return clean.endsWith('/v1') ? `${clean}/${suffix}` : `${clean}/v1/${suffix}`;
}

function getAiSettingsMap(): Record<string, string> {
  const rows = dbHelper.all('SELECT key, value FROM ai_settings');
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = row.key === 'api_key' ? decryptAtRest(row.value) : row.value;
  }
  return map;
}

function initSseResponse(request: FastifyRequest, reply: FastifyReply): void {
  // 继承 Fastify 已设置的 CORS 响应头并注入安全标头，避免 hijack/raw 绕过安全基线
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
}

function safeSseWrite(reply: FastifyReply, chunk: string): boolean {
  if (reply.raw.writableEnded || reply.raw.destroyed) return false;
  try {
    reply.raw.write(chunk);
    return true;
  } catch {
    return false;
  }
}

function safeSseEnd(reply: FastifyReply, emitDone = true): void {
  if (reply.raw.writableEnded || reply.raw.destroyed) return;
  try {
    if (emitDone) {
      reply.raw.write('data: [DONE]\n\n');
    }
    reply.raw.end();
  } catch {}
}

const aiSettingsUpdateSchema = z.object({
  api_key: z.string().max(512).optional(),
  base_url: z.string().max(1024).optional(),
  model: z.string().max(200).optional(),
  writing_model: z.string().max(200).optional(),
  bookmark_model: z.string().max(200).optional(),
  extension_model: z.string().max(200).optional(),
  system_prompt: z.string().max(20000).optional(),
  available_models: z.union([z.array(z.string().max(200)).max(500), z.string().max(50000)]).optional(),
  all_models: z.union([z.array(z.string().max(200)).max(1000), z.string().max(100000)]).optional(),
  temperature: z.union([z.number(), z.string()]).optional(),
  top_p: z.union([z.number(), z.string()]).optional(),
  max_tokens: z.union([z.number(), z.string()]).optional(),
  reasoning_mode: z.union([z.boolean(), z.string()]).optional(),
});

const aiFetchModelsSchema = z.object({
  base_url: z.string().max(1024).optional(),
  api_key: z.string().max(512).optional(),
});

const aiProjectUpdateSchema = z.object({
  name: z.string().trim().min(1, '项目名称不能为空').max(100).optional(),
  icon: z.string().max(100).optional(),
  description: z.string().max(500).optional(),
});

const aiConversationUpdateSchema = z.object({
  title: z.string().max(200).optional(),
  role_id: z.string().max(100).optional(),
  model: z.string().max(200).optional(),
  icon: z.string().max(100).optional(),
  project_id: z.string().max(100).nullable().optional(),
  is_pinned: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
  is_archived: z.union([z.boolean(), z.number().int().min(0).max(1)]).optional(),
});

const aiMessageUpdateSchema = z.object({
  content: z.string().max(500000).optional(),
});

const aiChatRequestSchema = z.object({
  conversation_id: z.string().max(128).optional().nullable(),
  message: z.string().max(200000),
  stream: z.boolean().optional().default(true),
  custom_prompt: z.string().max(20000).optional().nullable(),
  model: z.string().max(200).optional().nullable(),
  role_id: z.string().max(100).optional().nullable(),
  temperature: z.number().finite().min(0).max(2).optional(),
  top_p: z.number().finite().min(0).max(1).optional(),
  max_tokens: z.number().int().min(1).max(200000).optional(),
  is_private: z.boolean().optional().default(false),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant', 'system']),
        content: z.string().max(100000),
      })
    )
    .max(50)
    .optional()
    .default([]),
  scene: z.string().max(50).optional(),
  note_ids: z.array(z.number().int().positive()).max(5).optional().default([]),
  auto_knowledge_search: z.boolean().optional().default(false),
});

interface KnowledgeSourceItem {
  type: 'note' | 'bookmark';
  id: number;
  title: string;
  url?: string;
}

function escapeSqlLike(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

const KB_STOP_WORDS = new Set([
  '请问', '帮我', '一下', '怎么', '如何', '什么', '为什么', '有没有', '关于', '以及', '可以', '给我', '总结', '查找', '搜索', '检索', '知识库', '笔记', '书签', 'the', 'and', 'for', 'with', 'how', 'what', 'why', 'about',
]);

function extractKnowledgeKeywords(message: string): string[] {
  const clean = String(message || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .trim();
  if (!clean) return [];

  const tokens = clean
    .split(/[\s,，。！？?!;；:：()（）\[\]【】"'“”‘’/\\|<>《》+-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && t.length <= 40 && !KB_STOP_WORDS.has(t.toLowerCase()));

  const deduped: string[] = [];
  for (const t of tokens) {
    const low = t.toLowerCase();
    if (!deduped.some((x) => x.toLowerCase() === low)) {
      deduped.push(t);
    }
    if (deduped.length >= 5) break;
  }

  // 对纯中文无空格长问句兜底提取 2~4 字核心词段
  if (deduped.length === 1 && deduped[0].length > 12) {
    const raw = deduped[0];
    const subParts = raw
      .split(/(?:怎么|如何|什么|为什么|有没有|关于|帮我|请问|一下|的|吗|呢|了|是|在|里|中)/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && s.length <= 20 && !KB_STOP_WORDS.has(s.toLowerCase()));
    if (subParts.length > 0) {
      return Array.from(new Set(subParts)).slice(0, 5);
    }
    return [raw.slice(0, 12)];
  }
  return deduped;
}

function buildFocusedSnippet(rawText: string, keywords: string[], maxLen = 1400): string {
  const text = String(rawText || '').trim();
  if (text.length <= maxLen) return text;
  const lower = text.toLowerCase();
  let bestPos = -1;
  for (const kw of keywords) {
    const idx = lower.indexOf(kw.toLowerCase());
    if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
      bestPos = idx;
    }
  }
  if (bestPos <= 200) return text.slice(0, maxLen) + '…';
  const start = Math.max(0, bestPos - 240);
  const end = Math.min(text.length, start + maxLen);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

function retrievePersonalKnowledgeContext(
  message: string,
  excludeNoteIds: number[]
): { contextBlock: string; sources: KnowledgeSourceItem[] } {
  const keywords = extractKnowledgeKeywords(message);
  if (keywords.length === 0) return { contextBlock: '', sources: [] };

  const noteConds: string[] = [];
  const noteParams: any[] = [];
  for (const kw of keywords) {
    const pat = `%${escapeSqlLike(kw)}%`;
    noteConds.push("(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')");
    noteParams.push(pat, pat, pat);
  }
  const excludeSet = new Set(excludeNoteIds);
  const candidateNotes = dbHelper.all(
    `SELECT id, title, content, tags, updated_at
       FROM notes
      WHERE deleted_at IS NULL AND COALESCE(is_encrypted, 0) = 0 AND (${noteConds.join(' OR ')})
      ORDER BY is_pinned DESC, updated_at DESC
      LIMIT 20`,
    noteParams
  ) as Array<{ id: number; title: string; content: string; tags: string; updated_at: string }>;

  const scoredNotes = candidateNotes
    .filter((n) => !excludeSet.has(n.id))
    .map((n) => {
      const titleLow = String(n.title || '').toLowerCase();
      const tagsLow = String(n.tags || '').toLowerCase();
      const contentLow = String(n.content || '').toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        const k = kw.toLowerCase();
        if (titleLow.includes(k)) score += 6;
        if (tagsLow.includes(k)) score += 4;
        if (contentLow.includes(k)) score += 2;
      }
      return { note: n, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const bmConds: string[] = [];
  const bmParams: any[] = [];
  for (const kw of keywords) {
    const pat = `%${escapeSqlLike(kw)}%`;
    bmConds.push("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')");
    bmParams.push(pat, pat, pat);
  }
  const candidateBookmarks = dbHelper.all(
    `SELECT id, title, url, description
       FROM bookmarks
      WHERE deleted_at IS NULL AND (${bmConds.join(' OR ')})
      ORDER BY sort_order ASC, id DESC
      LIMIT 16`,
    bmParams
  ) as Array<{ id: number; title: string; url: string; description: string }>;

  const scoredBookmarks = candidateBookmarks
    .map((b) => {
      const titleLow = String(b.title || '').toLowerCase();
      const descLow = String(b.description || '').toLowerCase();
      const urlLow = String(b.url || '').toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        const k = kw.toLowerCase();
        if (titleLow.includes(k)) score += 5;
        if (descLow.includes(k)) score += 3;
        if (urlLow.includes(k)) score += 2;
      }
      return { bm: b, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const sources: KnowledgeSourceItem[] = [];
  const blocks: string[] = [];
  let budget = 7500;

  for (const { note } of scoredNotes) {
    if (budget <= 0) break;
    const snippet = buildFocusedSnippet(note.content || '', keywords, Math.min(1500, budget));
    budget -= snippet.length;
    sources.push({ type: 'note', id: note.id, title: note.title || '未命名笔记' });
    blocks.push(`### [个人笔记 #${note.id}] 《${note.title || '未命名笔记'}》\n${snippet}`);
  }

  if (scoredBookmarks.length > 0) {
    const bmLines = scoredBookmarks.map(({ bm }) => {
      sources.push({ type: 'bookmark', id: bm.id, title: bm.title || bm.url, url: bm.url });
      const desc = bm.description ? ` — ${String(bm.description).slice(0, 120)}` : '';
      return `- [${bm.title || bm.url}](${bm.url})${desc}`;
    });
    blocks.push(`### [个人书签收藏]\n${bmLines.join('\n')}`);
  }

  if (blocks.length === 0) return { contextBlock: '', sources: [] };
  const contextBlock = `\n\n[自动检索到的用户个人知识库上下文（如与问题相关请优先参考并说明出处，若不相关可忽略）]\n${blocks.join('\n\n---\n\n')}`;
  return { contextBlock, sources };
}

const aiWritingRequestSchema = z.object({
  action: z.string().max(50).optional().default('continue'),
  content: z.string().max(200000).optional().default(''),
  context: z.string().max(100000).optional().default(''),
  instruction: z.string().max(5000).optional().default(''),
  model: z.string().max(200).optional().nullable(),
});

export default async function aiRoutes(fastify: FastifyInstance) {
  // 1. 获取 AI 配置（需要登录鉴权，杜绝未授权敏感配置暴露）
  fastify.get('/api/ai/settings', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const settingsRows = dbHelper.all('SELECT key, value FROM ai_settings');
    const settings: Record<string, any> = {
      api_key: '',
      base_url: 'https://api.deepseek.com/v1',
      model: '',
      writing_model: '',
      bookmark_model: '',
      extension_model: '',
      system_prompt: '你是一个知识渊博、高效简洁的智能全能助理。你精通各种编程语言、工具推荐、效率技巧以及文章写作。',
      available_models: [],
      temperature: 0.7,
      top_p: 0.95,
      max_tokens: 4096,
      reasoning_mode: false,
    };
    for (const row of settingsRows) {
      if (row.key === 'api_key') {
        const plainKey = decryptAtRest(row.value);
        settings.has_api_key = plainKey ? 'true' : 'false';
        // 掩码显示 key
        settings.api_key_masked = plainKey ? `${plainKey.slice(0, 4)}••••••••${plainKey.slice(-4)}` : '';
      } else if (row.key === 'all_models') {
        try {
          settings.all_models = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
        } catch {
          settings.all_models = [];
        }
      } else if (row.key === 'available_models') {
        try {
          settings.available_models = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
        } catch {
          settings.available_models = [];
        }
      } else if (row.key === 'temperature' || row.key === 'top_p' || row.key === 'max_tokens') {
        settings[row.key] = Number(row.value);
      } else if (row.key === 'reasoning_mode') {
        settings[row.key] = row.value === 'true' || row.value === true;
      } else {
        settings[row.key] = row.value;
      }
    }
    if (!settings.model || !String(settings.model).trim()) {
      settings.model = (settings.available_models && settings.available_models[0]) || '';
    }
    if (settings.writing_model === undefined || settings.writing_model === null) {
      settings.writing_model = '';
    }
    if (settings.bookmark_model === undefined || settings.bookmark_model === null) {
      settings.bookmark_model = '';
    }
    if (settings.extension_model === undefined || settings.extension_model === null) {
      settings.extension_model = '';
    }
    return reply.send({ settings });
  });

  // 2. 更新 AI 配置（需要登录 + Zod 长度约束）
  fastify.post('/api/ai/settings', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = aiSettingsUpdateSchema.parse(request.body || {});
    const { api_key, base_url, model, writing_model, bookmark_model, extension_model, system_prompt, available_models, all_models, temperature, top_p, max_tokens, reasoning_mode } = body;

    const hasNewPlainKey = api_key !== undefined && !String(api_key).trim().includes('••••');
    const aiUpdates: Array<[string, string]> = [];
    if (base_url !== undefined) {
      const cleanUrl = String(base_url).trim();
      if (cleanUrl && !isSafeUrl(cleanUrl)) {
        return reply.status(400).send({ error: 'AI 接口地址 (base_url) 不合法或属于受保护的私有网段/环回地址' });
      }
      if (cleanUrl && !hasNewPlainKey) {
        const prevUrlRow = dbHelper.get('SELECT value FROM ai_settings WHERE key = ?', ['base_url']);
        const prevKeyRow = dbHelper.get('SELECT value FROM ai_settings WHERE key = ?', ['api_key']);
        const prevUrl = String(prevUrlRow?.value || '').trim();
        const hasStoredKey = Boolean(prevKeyRow?.value && String(prevKeyRow.value).trim());
        if (prevUrl && hasStoredKey) {
          let sameOrigin = false;
          try {
            sameOrigin = new URL(prevUrl).origin === new URL(cleanUrl).origin;
          } catch {}
          if (!sameOrigin) {
            return reply.status(400).send({ error: '更改 AI 接口域名时请重新输入 API Key，禁止将旧密钥跨源发送到新域名' });
          }
        }
      }
      aiUpdates.push(['base_url', cleanUrl]);
    }
    if (hasNewPlainKey) {
      const cleanKey = String(api_key).trim();
      aiUpdates.push(['api_key', encryptAtRest(cleanKey)]);
    }
    if (model !== undefined) {
      aiUpdates.push(['model', String(model)]);
    }
    if (writing_model !== undefined) {
      aiUpdates.push(['writing_model', String(writing_model)]);
    }
    if (bookmark_model !== undefined) {
      aiUpdates.push(['bookmark_model', String(bookmark_model)]);
    }
    if (extension_model !== undefined) {
      aiUpdates.push(['extension_model', String(extension_model)]);
    }
    if (system_prompt !== undefined) {
      aiUpdates.push(['system_prompt', String(system_prompt)]);
    }
    if (all_models !== undefined) {
      const allStr = typeof all_models === 'string' ? all_models : JSON.stringify(all_models);
      aiUpdates.push(['all_models', allStr]);
    }
    if (available_models !== undefined) {
      const modelsStr = typeof available_models === 'string' ? available_models : JSON.stringify(available_models);
      aiUpdates.push(['available_models', modelsStr]);
    }
    if (temperature !== undefined) {
      const t = Number(temperature);
      if (Number.isFinite(t) && t >= 0 && t <= 2) {
        aiUpdates.push(['temperature', String(t)]);
      }
    }
    if (top_p !== undefined) {
      const p = Number(top_p);
      if (Number.isFinite(p) && p >= 0 && p <= 1) {
        aiUpdates.push(['top_p', String(p)]);
      }
    }
    if (max_tokens !== undefined) {
      const m = Math.floor(Number(max_tokens));
      if (Number.isFinite(m) && m >= 1 && m <= 200000) {
        aiUpdates.push(['max_tokens', String(m)]);
      }
    }
    if (reasoning_mode !== undefined) {
      const enabled = reasoning_mode === true || reasoning_mode === 'true' || reasoning_mode === '1';
      aiUpdates.push(['reasoning_mode', String(enabled)]);
    }

    if (aiUpdates.length > 0) {
      dbHelper.transaction(() => {
        for (const [k, v] of aiUpdates) {
          dbHelper.run('INSERT OR REPLACE INTO ai_settings (key, value) VALUES (?, ?)', [k, v]);
        }
      });
      saveDatabase();
    }
    return reply.send({ success: true });
  });

  // 2.1 一键在线读取大模型列表（严防将已保存 API Key 外发到不同的自定义 base_url 源）
  fastify.post('/api/ai/fetch-models', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = aiFetchModelsSchema.parse(request.body || {});
    const savedBaseRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'base_url'");
    const savedBaseUrl = (savedBaseRow?.value || 'https://api.deepseek.com/v1').trim();

    let baseUrl = body.base_url?.trim() || savedBaseUrl;
    let apiKey = body.api_key?.trim() || '';

    const targetUrl = buildOpenAiEndpoint(baseUrl || 'https://api.deepseek.com/v1', 'models');

    if (!isSafeUrl(targetUrl)) {
      return reply.status(400).send({ error: '目标 AI 接口地址不合法或属于受保护的私有网段/环回地址' });
    }

    if (!apiKey || apiKey.includes('••••')) {
      // 仅当目标源与已保存的 base_url 同源时，才允许复用数据库中的已存 API Key，防止密钥外泄至第三方地址
      let sameOriginAsSaved = false;
      try {
        sameOriginAsSaved = new URL(targetUrl).origin === new URL(savedBaseUrl).origin;
      } catch {}
      if (!sameOriginAsSaved) {
        return reply.status(400).send({ error: '切换新的 API Base URL 时请显式提供对应的 API Key（禁止将已存密钥发送至其他域）' });
      }
      const row = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'");
      apiKey = decryptAtRest(row?.value || '');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await safeFetch(targetUrl, {
        headers: {
          'Authorization': `Bearer ${apiKey}`,
        },
        signal: controller.signal,
      }, 0);

      if (!res.ok) {
        const txt = await getBoundedResponseText(res, 16 * 1024);
        return reply.status(res.status).send({ error: `接口响应异常 (${res.status}): ${txt.slice(0, 150)}` });
      }

      const buf = await getBoundedResponseBuffer(res, 2 * 1024 * 1024);
      const data: any = JSON.parse(buf.toString('utf8'));
      let models: string[] = [];
      if (Array.isArray(data.data)) {
        models = data.data.map((m: any) => m.id).filter(Boolean);
      } else if (Array.isArray(data.models)) {
        models = data.models.map((m: any) => m.name || m.id || m).filter(Boolean);
      }

      models = Array.from(new Set(models)).sort();
      if (models.length === 0) {
        return reply.status(400).send({ error: '未能从返回数据中解析到可用模型列表' });
      }

      return reply.send({ models });
    } catch (err: any) {
      const reason = err?.name === 'AbortError' ? '请求超时' : '无法连接到目标 AI 服务';
      return reply.status(502).send({ error: `获取模型列表失败: ${reason}` });
    } finally {
      clearTimeout(timer);
    }
  });

  // 2.1 获取所有项目（版本化 ETag 304 协商缓存）
  fastify.get('/api/ai/projects', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const etag = buildWeakEtag('ai', 'projects');
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const projects = dbHelper.all(
      'SELECT id, name, icon, description, created_at, updated_at FROM ai_projects ORDER BY updated_at DESC, created_at DESC LIMIT 500'
    );
    return reply.send({ projects });
  });

  // 2.2 创建项目
  fastify.post('/api/ai/projects', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = (request.body as any) || {};
    const id = randomUUID();
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    if (!name) {
      return reply.status(400).send({ error: '项目名称不能为空' });
    }
    const icon = typeof body.icon === 'string' ? body.icon.slice(0, 100) : 'pi pi-folder';
    const description = typeof body.description === 'string' ? body.description.slice(0, 500) : '';
    const now = new Date().toISOString();

    dbHelper.run(
      'INSERT INTO ai_projects (id, name, icon, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, name, icon, description, now, now]
    );
    saveDatabase();
    const proj = dbHelper.get('SELECT * FROM ai_projects WHERE id = ?', [id]);
    return reply.status(201).send({ project: proj });
  });

  // 2.3 更新项目（单条 SQL 合并更新）
  fastify.put('/api/ai/projects/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const { name, icon, description } = aiProjectUpdateSchema.parse(request.body || {});
    const now = new Date().toISOString();

    const fields: string[] = [];
    const values: any[] = [];
    if (name !== undefined) { fields.push('name = ?'); values.push(name); }
    if (icon !== undefined) { fields.push('icon = ?'); values.push(icon); }
    if (description !== undefined) { fields.push('description = ?'); values.push(description); }

    const existingProj = dbHelper.get('SELECT id FROM ai_projects WHERE id = ?', [id]);
    if (!existingProj) {
      return reply.status(404).send({ error: '项目不存在' });
    }
    if (fields.length > 0) {
      fields.push('updated_at = ?');
      values.push(now, id);
      dbHelper.run(`UPDATE ai_projects SET ${fields.join(', ')} WHERE id = ?`, values);
      saveDatabase();
    }
    const proj = dbHelper.get('SELECT * FROM ai_projects WHERE id = ?', [id]);
    return reply.send({ success: true, project: proj });
  });

  // 2.4 删除项目（同时将所属会话的 project_id 清空）
  fastify.delete('/api/ai/projects/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    dbHelper.run('UPDATE ai_conversations SET project_id = NULL WHERE project_id = ?', [id]);
    dbHelper.run('DELETE FROM ai_projects WHERE id = ?', [id]);
    saveDatabase();
    return reply.send({ success: true });
  });

  // 3. 获取所有会话（置顶优先、按最新活动时间倒序排序 + 版本化 ETag 304 协商缓存）
  fastify.get('/api/ai/conversations', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { project_id, is_archived } = (request.query as any) || {};
    const etag = buildWeakEtag('ai', `convs:${project_id || ''}:${is_archived ?? ''}`);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    let sql = 'SELECT id, title, model, role_id, icon, project_id, is_pinned, is_archived, created_at, updated_at FROM ai_conversations';
    const params: any[] = [];
    const where: string[] = [];
    if (project_id) {
      where.push('project_id = ?');
      params.push(project_id);
    }
    if (is_archived !== undefined) {
      where.push('is_archived = ?');
      params.push(Number(is_archived));
    }
    if (where.length > 0) {
      sql += ' WHERE ' + where.join(' AND ');
    }
    sql += ' ORDER BY is_pinned DESC, updated_at DESC, created_at DESC LIMIT 1000';
    const conversations = dbHelper.all(sql, params);
    return reply.send({ conversations });
  });

  // 4. 创建新会话
  fastify.post('/api/ai/conversations', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = (request.body as any) || {};
    const id = randomUUID();
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 200) : '新对话';
    const defaultModelRow = dbHelper.get('SELECT value FROM ai_settings WHERE key = ?', ['model']);
    const model = typeof body.model === 'string' && body.model ? body.model : (defaultModelRow?.value || '');
    const role_id = typeof body.role_id === 'string' && body.role_id ? body.role_id : 'default';
    const icon = typeof body.icon === 'string' ? body.icon : '';
    const project_id = typeof body.project_id === 'string' && body.project_id ? body.project_id : null;
    const is_pinned = body.is_pinned ? 1 : 0;
    const is_archived = body.is_archived ? 1 : 0;
    const now = new Date().toISOString();

    dbHelper.run(
      'INSERT INTO ai_conversations (id, title, model, role_id, icon, project_id, is_pinned, is_archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, title, model, role_id, icon, project_id, is_pinned, is_archived, now, now]
    );
    saveDatabase();

    const conv = dbHelper.get('SELECT * FROM ai_conversations WHERE id = ?', [id]);
    return reply.status(201).send({ conversation: conv });
  });

  // 4.1 更新会话（单条 SQL 合并更新：标题 / 角色 / 模型 / 图标 / 项目归属 / 置顶 / 归档）
  fastify.put('/api/ai/conversations/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const { title, role_id, model, icon, project_id, is_pinned, is_archived } = aiConversationUpdateSchema.parse(request.body || {});
    const now = new Date().toISOString();

    const fields: string[] = [];
    const values: any[] = [];
    if (title !== undefined) { fields.push('title = ?'); values.push(title); }
    if (icon !== undefined) { fields.push('icon = ?'); values.push(icon); }
    if (role_id !== undefined) { fields.push('role_id = ?'); values.push(role_id); }
    if (model !== undefined) { fields.push('model = ?'); values.push(model); }
    if (project_id !== undefined) { fields.push('project_id = ?'); values.push(project_id || null); }
    if (is_pinned !== undefined) { fields.push('is_pinned = ?'); values.push(is_pinned ? 1 : 0); }
    if (is_archived !== undefined) { fields.push('is_archived = ?'); values.push(is_archived ? 1 : 0); }

    const existingConv = dbHelper.get('SELECT id FROM ai_conversations WHERE id = ?', [id]);
    if (!existingConv) {
      return reply.status(404).send({ error: '会话不存在' });
    }
    if (fields.length > 0) {
      fields.push('updated_at = ?');
      values.push(now, id);
      dbHelper.run(`UPDATE ai_conversations SET ${fields.join(', ')} WHERE id = ?`, values);
      saveDatabase();
    }
    const conv = dbHelper.get('SELECT * FROM ai_conversations WHERE id = ?', [id]);
    return reply.send({ success: true, conversation: conv });
  });

  // 4.5. AI 智能生成会话标题
  fastify.post('/api/ai/conversations/:id/generate-title', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const msgs = dbHelper.all(
      'SELECT role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 6',
      [id]
    );

    const conv = dbHelper.get('SELECT * FROM ai_conversations WHERE id = ?', [id]);
    if (!conv) {
      return reply.status(404).send({ error: '会话不存在' });
    }

    if (!msgs || msgs.length === 0) {
      return reply.send({ success: true, title: conv.title || '新对话' });
    }

    const settings = getAiSettingsMap();
    const apiKey = settings.api_key || '';
    const baseUrl = settings.base_url || 'https://api.deepseek.com/v1';
    const model = settings.model || '';

    if (apiKey && model) {
      try {
        const targetUrl = buildOpenAiEndpoint(baseUrl, 'chat/completions');

        const promptMessages = [
          {
            role: 'system',
            content:
              '你是一个会话标题提炼专家。请根据提供的对话内容，生成一个精准概括主题的简短标题（严格控制在12字以内，直接输出标题纯文本本身，绝对不要包含书名号、引号或任何多余解释）。你可以自主决定在标题最开头加上一个与主题贴切的Emoji表情（例如：💡 创业构想，🐍 Python爬虫，🎨 界面设计等），也可以不加。',
          },
          {
            role: 'user',
            content: `对话记录如下：\n${msgs.map((m: any) => `${m.role === 'user' ? '用户' : '助手'}: ${m.content.slice(0, 300)}`).join('\n')}\n\n请输出标题：`,
          },
        ];

        if (!isSafeUrl(targetUrl)) {
          throw new Error('AI 服务目标地址受保护');
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
          const res = await safeFetch(targetUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              messages: promptMessages,
              temperature: 0.5,
              max_tokens: 60,
              stream: false,
            }),
            signal: controller.signal,
          }, 0);

          if (res.ok) {
            const buf = await getBoundedResponseBuffer(res, 2 * 1024 * 1024);
      const data: any = JSON.parse(buf.toString('utf8'));
            let title = data.choices?.[0]?.message?.content?.trim() || '';
            title = title.replace(/^["'《「『【]+|["'》」』】]+$/g, '').trim();
            if (title.length > 20) title = title.slice(0, 20);
            if (title) {
              dbHelper.run('UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ?', [
                title,
                new Date().toISOString(),
                id,
              ]);
              saveDatabase();
              return reply.send({ success: true, title });
            }
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch (err) {
        // AI 请求超时或异常，平滑降级
      }
    }

    // 降级兜底：提取首条用户消息
    const firstUserMsg = msgs.find((m: any) => m.role === 'user')?.content || '新对话';
    const fallbackTitle = firstUserMsg.replace(/[\r\n]/g, ' ').trim().slice(0, 14) || '新对话';
    dbHelper.run('UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ?', [
      fallbackTitle,
      new Date().toISOString(),
      id,
    ]);
    saveDatabase();
    return reply.send({ success: true, title: fallbackTitle });
  });

  // 5. 删除会话（事务原子化）
  fastify.delete('/api/ai/conversations/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const delRes = dbHelper.transaction(() => {
      dbHelper.run('DELETE FROM ai_messages WHERE conversation_id = ?', [id]);
      return dbHelper.run('DELETE FROM ai_conversations WHERE id = ?', [id]);
    });
    if (delRes.changes > 0) saveDatabase();
    return reply.send({ success: true });
  });

  // 6. 清空所有会话（事务原子化）
  fastify.post('/api/ai/conversations/clear', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    dbHelper.transaction(() => {
      dbHelper.run('DELETE FROM ai_messages');
      dbHelper.run('DELETE FROM ai_conversations');
    });
    saveDatabase();
    return reply.send({ success: true });
  });

  // 7. 获取某会话的消息历史（版本化 ETag 304 协商缓存 + 可选游标分页）
  fastify.get('/api/ai/conversations/:id/messages', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const q = (request.query || {}) as { limit?: string; beforeId?: string };
    const hasPagination = q.limit !== undefined || q.beforeId !== undefined;
    const rawLimit = q.limit !== undefined ? Number(q.limit) : NaN;
    const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.trunc(rawLimit))) : 100;
    const rawBefore = q.beforeId !== undefined ? Number(q.beforeId) : NaN;
    const beforeId = Number.isInteger(rawBefore) && rawBefore > 0 ? rawBefore : null;

    const etagKey = hasPagination ? `messages:${id}:${limit}:${beforeId ?? ''}` : `messages:${id}`;
    const etag = buildWeakEtag('ai', etagKey);
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    if (hasPagination) {
      const conditions = ['conversation_id = ?'];
      const params: any[] = [id];
      if (beforeId !== null) {
        conditions.push('id < ?');
        params.push(beforeId);
      }
      params.push(limit + 1);
      const rows = dbHelper.all(
        `SELECT id, conversation_id, role, content, created_at
           FROM ai_messages
          WHERE ${conditions.join(' AND ')}
          ORDER BY id DESC
          LIMIT ?`,
        params
      );
      const hasMore = rows.length > limit;
      const messages = (hasMore ? rows.slice(0, limit) : rows).reverse();
      return reply.send({ messages, hasMore });
    }

    const messages = dbHelper.all(
      `SELECT id, conversation_id, role, content, created_at
         FROM ai_messages
        WHERE conversation_id = ?
        ORDER BY id ASC
        LIMIT 1000`,
      [id]
    );
    return reply.send({ messages });
  });

  // 7.1 编辑某条消息
  fastify.put('/api/ai/messages/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的消息 ID' });
    }
    const { content } = aiMessageUpdateSchema.parse(request.body || {});
    const existingMsg = dbHelper.get('SELECT id FROM ai_messages WHERE id = ?', [numId]);
    if (!existingMsg) {
      return reply.status(404).send({ error: '消息不存在' });
    }
    if (content !== undefined) {
      dbHelper.run('UPDATE ai_messages SET content = ? WHERE id = ?', [content, numId]);
      saveDatabase();
    }
    const msg = dbHelper.get('SELECT * FROM ai_messages WHERE id = ?', [numId]);
    return reply.send({ success: true, message: msg });
  });

  // 7.2 删除某条消息
  fastify.delete('/api/ai/messages/:id', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的消息 ID' });
    }
    const delRes = dbHelper.run('DELETE FROM ai_messages WHERE id = ?', [numId]);
    if (delRes.changes > 0) saveDatabase();
    return reply.send({ success: true });
  });

  // 7.3 截断会话：删除某条消息及其之后的所有消息 (用于编辑历史提问重新生成)
  fastify.delete('/api/ai/conversations/:id/messages-from/:messageId', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { id, messageId } = request.params as { id: string; messageId: string };
    const numMsgId = Number(messageId);
    if (!Number.isInteger(numMsgId) || numMsgId <= 0) {
      return reply.status(400).send({ error: '无效的消息 ID' });
    }
    dbHelper.run('DELETE FROM ai_messages WHERE conversation_id = ? AND id >= ?', [id, numMsgId]);
    saveDatabase();
    return reply.send({ success: true });
  });

  // 8. 流式对话接口 (SSE / Streaming Completion，支持私密模式不留痕)
  fastify.post('/api/ai/chat', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = aiChatRequestSchema.safeParse(request.body || {});
    if (!parsedBody.success) {
      return reply.status(400).send({ error: parsedBody.error.issues[0]?.message || '请求参数无效' });
    }
    const body = parsedBody.data;
    let {
      conversation_id,
      message,
      custom_prompt,
      model: requestModel,
      role_id,
      temperature,
      top_p,
      max_tokens,
      is_private,
      history: clientHistory,
      scene,
      note_ids,
      auto_knowledge_search,
    } = body;

    if (!message.trim()) {
      return reply.status(400).send({ error: '消息内容不能为空' });
    }

    const now = new Date().toISOString();

    if (!is_private) {
      // 若无会话 ID，自动新建一个会话
      let conversation: any = null;
      if (conversation_id) {
        conversation = dbHelper.get('SELECT * FROM ai_conversations WHERE id = ?', [conversation_id]);
      }

      if (!conversation) {
        conversation_id = randomUUID();
        const title = message.trim().slice(0, 20) + (message.length > 20 ? '...' : '');
        dbHelper.run(
          'INSERT INTO ai_conversations (id, title, model, role_id, icon, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [conversation_id, title, requestModel || '', role_id || 'default', '💬', now, now]
        );
      } else {
        // 无论是否是新会话，只要发送消息就刷新 updated_at 与 role_id
        const title = conversation.title === '新对话'
          ? (message.trim().slice(0, 20) + (message.length > 20 ? '...' : ''))
          : conversation.title;

        dbHelper.run(
          'UPDATE ai_conversations SET title = ?, updated_at = ?, role_id = COALESCE(?, role_id), model = COALESCE(?, model) WHERE id = ?',
          [title, now, role_id || null, requestModel || null, conversation_id]
        );
      }

      // 保存用户消息
      const userMsgTime = new Date().toISOString();
      dbHelper.run(
        'INSERT INTO ai_messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)',
        [conversation_id, 'user', message, userMsgTime]
      );
      saveDatabase();
    } else {
      if (!conversation_id) {
        conversation_id = 'private_' + randomUUID();
      }
    }

    // 一次读取全部 AI 设置（消除 N+1 单条查询）
    const aiCfg = getAiSettingsMap();
    const apiKey = aiCfg.api_key || process.env.OPENAI_API_KEY || '';
    const baseUrl = aiCfg.base_url || process.env.OPENAI_BASE_URL || 'https://api.deepseek.com/v1';

    // 浏览器插件模型解析规则：如果标记了 scene === 'extension' 且未显式指定覆盖模型，优先采用插件专属模型，未设置则跟随全局默认模型
    const extensionModel = (aiCfg.extension_model || '').trim();
    const globalDefaultModel = (aiCfg.model || '').trim();
    let model = typeof requestModel === 'string' ? requestModel.trim() : '';
    if (scene === 'extension') {
      model = model || extensionModel || globalDefaultModel;
    } else if (!model) {
      model = globalDefaultModel;
    }

    const baseSystemPrompt = custom_prompt || aiCfg.system_prompt || '你是一个知识渊博、高效简洁的智能全能助理。';
    const hasReminderIntent = hasExplicitReminderIntent(message);
    let systemPrompt = hasReminderIntent ? `${baseSystemPrompt}${buildAiReminderSystemPrompt()}` : baseSystemPrompt;

    // 挂载用户 @ 引用的个人笔记上下文（最多 5 篇，单篇上限 6000 字，总上下文上限 18000 字）
    if (Array.isArray(note_ids) && note_ids.length > 0) {
      const uniqueIds = Array.from(new Set(note_ids)).slice(0, 5);
      const placeholders = uniqueIds.map(() => '?').join(',');
      const noteRows = dbHelper.all(
        `SELECT id, title, content, tags, updated_at FROM notes WHERE id IN (${placeholders}) AND COALESCE(is_encrypted, 0) = 0`,
        uniqueIds
      ) as Array<{ id: number; title: string; content: string; tags: string; updated_at: string }>;

      if (noteRows.length > 0) {
        let remaining = 18000;
        const blocks: string[] = [];
        for (const nr of noteRows) {
          if (remaining <= 0) break;
          const bodySnippet = String(nr.content || '').slice(0, Math.min(6000, remaining));
          remaining -= bodySnippet.length;
          blocks.push(`### 笔记 #${nr.id}《${nr.title || '未命名笔记'}》\n${bodySnippet}`);
        }
        if (blocks.length > 0) {
          systemPrompt += `\n\n[用户引用的个人笔记上下文（请优先基于以下笔记内容回答、总结或续写，若未提及请如实说明）]\n${blocks.join('\n\n---\n\n')}`;
        }
      }
    }

    // 轻量免依赖个人知识库自动检索（RAG）：按关键词召回 Top 笔记片段与书签注入上下文
    let knowledgeSources: KnowledgeSourceItem[] = [];
    if (auto_knowledge_search) {
      const kb = retrievePersonalKnowledgeContext(message, Array.isArray(note_ids) ? note_ids : []);
      if (kb.contextBlock) {
        systemPrompt += kb.contextBlock;
        knowledgeSources = kb.sources;
      }
    }

    let messages: any[] = [];
    if (is_private) {
      const hist = Array.isArray(clientHistory) ? clientHistory.slice(-20) : [];
      messages = [
        { role: 'system', content: systemPrompt },
        ...hist
          .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .map((m: any) => ({ role: m.role, content: m.content })),
        { role: 'user', content: message },
      ];
    } else {
      // 取该会话最近 20 条历史消息（先按 id DESC 取最新 20 条，再正序排列）
      const history = dbHelper.all(
        'SELECT role, content FROM (SELECT id, role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 20) ORDER BY id ASC',
        [conversation_id]
      );
      messages = [
        { role: 'system', content: systemPrompt },
        ...history.map((m: any) => ({ role: m.role, content: m.content })),
      ];
    }

    // 继承 CORS 与安全标头并建立 SSE 双向流
    initSseResponse(request, reply);
    if (knowledgeSources.length > 0) {
      safeSseWrite(reply, `data: ${JSON.stringify({ conversation_id, knowledge_sources: knowledgeSources })}\n\n`);
    }
    let clientClosed = false;
    const upstreamAbortController = new AbortController();
    request.raw.on('close', () => {
      clientClosed = true;
      if (!upstreamAbortController.signal.aborted) {
        upstreamAbortController.abort();
      }
    });

    const createReminderIfIntended = (rawAiOutput: string): { cleanText: string; createdReminder: ReminderItem | null; appendSummary: string } => {
      const { cleanText, parsedInput } = extractAndStripAiReminderTag(rawAiOutput);
      const inputToCreate = parsedInput || (hasReminderIntent ? parseReminderFromNaturalText(message) : null);
      if (!inputToCreate) {
        return { cleanText, createdReminder: null, appendSummary: '' };
      }
      try {
        const created = createReminderRecord(inputToCreate);
        const typeLabel = created.type === 'subscription' ? '订阅续费提醒' : '待办提醒';
        const timeStr = created.due_at ? formatReminderTimeCn(created.due_at) : '未指定时间';
        const priceStr =
          created.type === 'subscription' && created.price !== null
            ? ` · ${created.currency} ${created.price}`
            : '';
        const appendSummary = `\n\n> ✅ 已为你快速创建${typeLabel}：**${created.title}**（${timeStr}${priceStr}）`;
        return { cleanText, createdReminder: created, appendSummary };
      } catch {
        return { cleanText, createdReminder: null, appendSummary: '' };
      }
    };

    // 如果用户配置了 API Key 且指定了有效模型，调用真实大模型接口
    if (apiKey && model) {
      const streamTimer = setTimeout(() => upstreamAbortController.abort(), 180_000);
      try {
        const targetUrl = buildOpenAiEndpoint(baseUrl, 'chat/completions');

        const llmPayload: any = {
          model,
          messages,
          stream: true,
        };
        if (typeof temperature === 'number') llmPayload.temperature = temperature;
        if (typeof top_p === 'number') llmPayload.top_p = top_p;
        if (typeof max_tokens === 'number' && max_tokens > 0) llmPayload.max_tokens = max_tokens;

        if (!isSafeUrl(targetUrl)) {
          const errData = `AI 服务地址被拦截: 目标地址属于受保护的私有网段/环回地址`;
          safeSseWrite(reply, `data: ${JSON.stringify({ text: errData, conversation_id })}\n\n`);
          safeSseEnd(reply, true);
          return;
        }

        const response = await safeFetch(targetUrl, {
          method: 'POST',
          signal: upstreamAbortController.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(llmPayload),
        }, 0);
        if (!response.ok) {
          const errText = (await getBoundedResponseText(response, 16 * 1024)).slice(0, 300);
          const errData = `AI 服务响应错误 (${response.status}): ${errText}`;
          safeSseWrite(reply, `data: ${JSON.stringify({ text: errData, conversation_id })}\n\n`);
          safeSseEnd(reply, true);
          return;
        }

        const reader = response.body?.getReader();
        const decoder = new TextDecoder('utf-8');
        let fullAiText = '';
        let sentDone = false;
        let heldTail = '';

        const emitVisibleDelta = (delta: string) => {
          if (!delta) return;
          fullAiText += delta;
          if (!hasReminderIntent) {
            safeSseWrite(reply, `data: ${JSON.stringify({ text: delta, conversation_id })}\n\n`);
            return;
          }
          // 存在提醒意图时，截留可能开始于 "<!--" 的隐式结构化标签，避免前端闪烁输出原始注释
          const combined = heldTail + delta;
          const markerStart = combined.indexOf('<!--');
          if (markerStart !== -1) {
            const visiblePart = combined.slice(0, markerStart);
            heldTail = combined.slice(markerStart);
            if (visiblePart) {
              safeSseWrite(reply, `data: ${JSON.stringify({ text: visiblePart, conversation_id })}\n\n`);
            }
          } else {
            const partialIdx = combined.lastIndexOf('<');
            if (partialIdx !== -1 && combined.length - partialIdx <= 10) {
              const visiblePart = combined.slice(0, partialIdx);
              heldTail = combined.slice(partialIdx);
              if (visiblePart) {
                safeSseWrite(reply, `data: ${JSON.stringify({ text: visiblePart, conversation_id })}\n\n`);
              }
            } else {
              heldTail = '';
              safeSseWrite(reply, `data: ${JSON.stringify({ text: combined, conversation_id })}\n\n`);
            }
          }
        };

        const processSseLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) return;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === '[DONE]') {
            sentDone = true;
            return;
          }
          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed.choices?.[0]?.delta?.content || '';
            if (delta) {
              emitVisibleDelta(delta);
            }
          } catch {}
        };

    const MAX_AI_STREAM_CHARS = 512 * 1024;
    if (reader) {
      let buffer = '';
      try {
        while (true) {
          if (clientClosed) {
            try { await reader.cancel(); } catch {}
            break;
          }
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          if (buffer.length > 65536) {
            buffer = buffer.slice(-65536);
          }
          for (const line of lines) {
            processSseLine(line);
          }
          if (fullAiText.length >= MAX_AI_STREAM_CHARS) {
            try { await reader.cancel(); } catch {}
            break;
          }
        }
        if (!clientClosed) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            for (const line of buffer.split('\n')) {
              processSseLine(line);
            }
          }
        }
      } finally {
        try { reader.releaseLock(); } catch {}
      }
    }

        // 处理末尾缓存片段 + 解析/入库待办或订阅提醒
        let savedText = fullAiText;
        if (hasReminderIntent) {
          const { cleanText, createdReminder, appendSummary } = createReminderIfIntended(fullAiText);
          if (heldTail && !/<!--\s*ZENLINK_REMINDER/i.test(heldTail)) {
            safeSseWrite(reply, `data: ${JSON.stringify({ text: heldTail, conversation_id })}\n\n`);
          }
          if (createdReminder) {
            safeSseWrite(
              reply,
              `data: ${JSON.stringify({
                text: appendSummary,
                conversation_id,
                created_reminder: createdReminder,
              })}\n\n`
            );
            savedText = `${cleanText}${appendSummary}`;
          } else {
            savedText = cleanText;
          }
        }

        // 保存完整 AI 回复（私密模式不落库）
        if (savedText && !is_private) {
          dbHelper.run(
            'INSERT INTO ai_messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)',
            [conversation_id, 'assistant', savedText, new Date().toISOString()]
          );
          dbHelper.run('UPDATE ai_conversations SET updated_at = ? WHERE id = ?', [
            new Date().toISOString(),
            conversation_id,
          ]);
          saveDatabase();
        }

        safeSseEnd(reply, true);
      } catch (err: any) {
        if (!clientClosed) {
          const reason = err?.name === 'AbortError' ? '响应超时' : '上游服务连接失败';
          safeSseWrite(reply, `data: ${JSON.stringify({ text: `\n\n[连接大模型 API 异常: ${reason}]`, conversation_id })}\n\n`);
          safeSseEnd(reply, true);
        }
      } finally {
        clearTimeout(streamTimer);
      }
    } else {
      // 未配置 API Key 或模型时：若命中待办/提醒意图，直接确定性解析并真实写入数据库
      if (hasReminderIntent) {
        const parsed = parseReminderFromNaturalText(message);
        if (parsed) {
          let createdReminder: ReminderItem | null = null;
          let fullReply = '';
          try {
            createdReminder = createReminderRecord(parsed);
            const typeLabel = createdReminder.type === 'subscription' ? '订阅续费提醒' : '待办提醒';
            const timeStr = createdReminder.due_at ? formatReminderTimeCn(createdReminder.due_at) : '未指定时间';
            const priceStr =
              createdReminder.type === 'subscription' && createdReminder.price !== null
                ? `\n- **费用周期**：${createdReminder.currency} ${createdReminder.price} / ${createdReminder.billing_cycle}`
                : '';
            fullReply = `✅ 已为你创建**${typeLabel}**「${createdReminder.title}」。\n\n- **提醒时间**：${timeStr}${priceStr}\n\n> 🔔 到期后将按系统设置自动通过 Telegram / Bark 推送通知，你也可以在左侧「待办提醒」随时管理或修改。`;
          } catch (err: any) {
            fullReply = `创建待办失败：${err?.message || '请提供更清晰的标题或时间'}`;
          }

          if (!clientClosed) {
            safeSseWrite(
              reply,
              `data: ${JSON.stringify({
                text: fullReply,
                conversation_id,
                created_reminder: createdReminder || undefined,
              })}\n\n`
            );
          }

          if (!is_private && fullReply) {
            dbHelper.run(
              'INSERT INTO ai_messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)',
              [conversation_id, 'assistant', fullReply, new Date().toISOString()]
            );
            dbHelper.run('UPDATE ai_conversations SET updated_at = ? WHERE id = ?', [
              new Date().toISOString(),
              conversation_id,
            ]);
            saveDatabase();
          }

          safeSseEnd(reply, true);
          return;
        }
      }

      // 普通未配置模型时的引导回复
      const mockResponses = generateMockResponse(message);
      let fullMockText = '';

      for (const chunk of mockResponses) {
        if (clientClosed) break;
        fullMockText += chunk;
        if (!safeSseWrite(reply, `data: ${JSON.stringify({ text: chunk, conversation_id })}\n\n`)) break;
        await new Promise(r => setTimeout(r, 45));
      }

      if (!is_private && fullMockText) {
        dbHelper.run(
          'INSERT INTO ai_messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)',
          [conversation_id, 'assistant', fullMockText, new Date().toISOString()]
        );
        dbHelper.run('UPDATE ai_conversations SET updated_at = ? WHERE id = ?', [
          new Date().toISOString(),
          conversation_id,
        ]);
        saveDatabase();
      }

      safeSseEnd(reply, true);
    }
  });

  // 9. 笔记专享 AI 智能写作协同助手 (流式 SSE)
  fastify.post('/api/ai/writing-assistant', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedBody = aiWritingRequestSchema.safeParse(request.body || {});
    if (!parsedBody.success) {
      return reply.status(400).send({ error: parsedBody.error.issues[0]?.message || '请求参数无效' });
    }
    const { action, content, context, instruction, model: requestModel } = parsedBody.data;

    if (!content && !context && action !== 'continue') {
      return reply.status(400).send({ error: '内容不能为空' });
    }

    // 一次读取 AI 配置
    const aiCfg = getAiSettingsMap();
    const apiKey = aiCfg.api_key || process.env.OPENAI_API_KEY || '';
    const baseUrl = aiCfg.base_url || process.env.OPENAI_BASE_URL || 'https://api.deepseek.com/v1';
    const model = (typeof requestModel === 'string' && requestModel.trim()) || (aiCfg.writing_model || '').trim() || (aiCfg.model || '').trim() || '';

    const { system, userInstruction } = getWritingPrompt(action, instruction);
    const userMessageContent = context
      ? `${userInstruction}\n\n【前文背景】:\n${context}\n\n【待处理文本】:\n${content}`
      : `${userInstruction}\n\n${content}`;

    initSseResponse(request, reply);
    let clientClosed = false;
    const controller = new AbortController();
    request.raw.on('close', () => {
      clientClosed = true;
      if (!controller.signal.aborted) {
        controller.abort();
      }
    });

    if (apiKey && model) {
      const timer = setTimeout(() => controller.abort(), 120_000);
      try {
        const targetUrl = buildOpenAiEndpoint(baseUrl, 'chat/completions');

        if (!isSafeUrl(targetUrl)) {
          safeSseWrite(reply, `data: ${JSON.stringify({ error: `AI 服务地址被拦截: 目标地址属于受保护的私有网段/环回地址` })}\n\n`);
          safeSseEnd(reply, true);
          return;
        }

        const upstreamRes = await safeFetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: userMessageContent },
            ],
            stream: true,
          }),
          signal: controller.signal,
        }, 0);

        if (!upstreamRes.ok) {
          const errBody = (await getBoundedResponseText(upstreamRes, 16 * 1024)).slice(0, 300);
          safeSseWrite(reply, `data: ${JSON.stringify({ error: `大模型请求异常 (${upstreamRes.status}): ${errBody}` })}\n\n`);
          safeSseEnd(reply, true);
          return;
        }

        const reader = upstreamRes.body?.getReader();
        const decoder = new TextDecoder('utf-8');
        let sentDone = false;

        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) return;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === '[DONE]') {
            if (!sentDone) {
              sentDone = true;
              safeSseWrite(reply, 'data: [DONE]\n\n');
            }
            return;
          }
          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed.choices?.[0]?.delta?.content || '';
            if (delta) {
              safeSseWrite(reply, `data: ${JSON.stringify({ text: delta })}\n\n`);
            }
          } catch {}
        };

        const MAX_WRITING_STREAM_BYTES = 512 * 1024;
        if (reader) {
          let buffer = '';
          let totalBytes = 0;
          try {
            while (true) {
              if (clientClosed) {
                try { await reader.cancel(); } catch {}
                break;
              }
              const { done, value } = await reader.read();
              if (done) break;
              totalBytes += value?.byteLength || 0;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              if (buffer.length > 65536) {
                buffer = buffer.slice(-65536);
              }
              for (const line of lines) {
                processLine(line);
              }
              if (totalBytes >= MAX_WRITING_STREAM_BYTES) {
                try { await reader.cancel(); } catch {}
                break;
              }
            }
            if (!clientClosed) {
              buffer += decoder.decode();
              if (buffer.trim()) {
                for (const line of buffer.split('\n')) {
                  processLine(line);
                }
              }
            }
          } finally {
            try { reader.releaseLock(); } catch {}
          }
        }
        safeSseEnd(reply, !sentDone);
      } catch (err: any) {
        if (!clientClosed) {
          const reason = err?.name === 'AbortError' ? '响应超时' : '上游服务连接失败';
          safeSseWrite(reply, `data: ${JSON.stringify({ error: `生成中断或失败: ${reason}` })}\n\n`);
          safeSseEnd(reply, true);
        }
      } finally {
        clearTimeout(timer);
      }
    } else {
      // 模拟智能写作助手回复
      const mockChunks = generateMockWritingResponse(action, content, instruction);
      for (const chunk of mockChunks) {
        if (clientClosed) break;
        if (!safeSseWrite(reply, `data: ${JSON.stringify({ text: chunk })}\n\n`)) break;
        await new Promise(r => setTimeout(r, 20));
      }
      safeSseEnd(reply, true);
    }
  });
}

function getWritingPrompt(action: string, instruction?: string): { system: string; userInstruction: string } {
  switch (action) {
    case 'continue':
      return {
        system: '你是一个专业的写作续写专家。请根据用户提供的上文内容，自然流畅地接着构思并续写后续内容。请直接输出续写的正文文本，不要包含任何客套话、解释或前缀说明。保持与上文的语言风格、语气和格式一致。',
        userInstruction: '请接着以下内容继续往下写：',
      };
    case 'polish':
      return {
        system: '你是一个顶级文字润色编辑。请对用户的文本进行专业润色，优化语句表达、消除错别字和语病，使行文更加优雅、流畅、清晰。请直接输出润色后的完整文本，不要输出任何多余的解释、修改说明或前后对比。',
        userInstruction: '请润色优化以下文字：',
      };
    case 'summarize':
      return {
        system: '你是一个高效的内容提炼专家。请为用户的文章/笔记提炼一份清晰的核心摘要与 Markdown 结构化要点大纲。直接输出摘要和大纲内容，使用 Markdown 格式。',
        userInstruction: '请为以下内容提取摘要与结构化要点大纲：',
      };
    case 'title':
      return {
        system: '你是一个专业的标题起名专家。请阅读用户提供的笔记内容，为其提炼一个简明扼要、高度概括的标题（通常在 4 到 15 个字之间）。直接输出标题文本本身，不要带书名号、引号或任何解释说明。',
        userInstruction: '请为以下内容提炼一个最佳标题：',
      };
    case 'translate':
      return {
        system: '你是一个精通多语言的专业翻译家。若输入是中文请翻译为地道自然的英文；若输入是英文或其他语言请翻译为地道流畅的中文。直接输出翻译结果，不要输出任何解释或注记。',
        userInstruction: '请翻译以下内容：',
      };
    case 'expand':
      return {
        system: '你是一个深度内容创作专家。请在忠实于原文核心观点的前提下，对用户的文本进行扩写，丰富论据、细节、逻辑链条和实际案例。直接输出扩写后的文本，保持清晰结构。',
        userInstruction: '请扩写以下内容，丰富细节和要点：',
      };
    case 'shorten':
      return {
        system: '你是一个极致精简的文字编辑。请在保留全部关键信息的前提下，大幅精简压缩用户文本，剔除冗词赘字，直击核心。直接输出精简后的文本。',
        userInstruction: '请精简以下内容：',
      };
    case 'to_table':
      return {
        system: '你是一个数据结构化专家。请将用户文本中的属性、数据或对比要点整理为排版规范整齐的 Markdown 表格。直接输出 Markdown 表格，不要包含其他解释。',
        userInstruction: '请将以下内容整理为 Markdown 规范表格：',
      };
    case 'to_tasks':
      return {
        system: '你是一个项目管理与行动力专家。请从用户文本中提炼出所有可执行的行动项与待办事项，输出为标准的 Markdown `- [ ] ` 待办任务清单。直接输出任务清单。',
        userInstruction: '请从以下内容提炼为 `- [ ] ` 待办清单：',
      };
    case 'tags':
      return {
        system: '你是一个专业的文章与笔记标签分类专家。请阅读用户提供的文章标题和内容，为其生成 2 到 4 个最切合主题、简短精准的文章标签。请直接以 JSON 字符串数组格式输出（例如：["技术", "Vue3", "前端"]），不要输出任何 markdown 格式包裹、解释、书名号或任何多余文字。',
        userInstruction: '请为以下笔记内容提取 2 到 4 个关键标签（仅返回 JSON 数组）：',
      };
    case 'title_and_tags':
      return {
        system: '你是一个专业的文章与笔记提炼专家。请阅读用户提供的笔记正文，为其提炼一个简明扼要的标题（4到15字）以及2到4个最相关的关键文章标签。请严格直接以标准 JSON 对象格式输出（例如：{"title": "高效协作工作流指南", "tags": ["架构设计", "知识库", "效率提升"]}），不要包含任何 markdown 标记、解释或多余字符。',
        userInstruction: '请为以下笔记内容生成最佳标题与标签（仅返回标准 JSON 对象）：',
      };
    case 'custom':
    default:
      return {
        system: '你是一个高效、精准的智能写作助手。请严格按照用户的具体要求对文本进行处理。直接输出处理后的结果，不要包含任何多余的废话。',
        userInstruction: instruction ? `要求：${instruction}\n\n内容：` : '请处理以下内容：',
      };
  }
}

function generateMockWritingResponse(action: string, content: string, instruction?: string): string[] {
  let full = '';
  switch (action) {
    case 'continue':
      full = '\n\n结合上述规划，接下来的实施步骤应当聚焦于核心模块的解耦与性能压测。首先，通过引入响应式数据流与本地持久化缓存，确保在弱网或离线状态下的交互可用性；其次，对高频变更事件建立自适应防抖机制，从而在保障用户操作平滑度的同时最大化减轻服务器吞吐负载。';
      break;
    case 'polish':
      full = content.trim() ? `✨ 润色优化后：\n${content.replace(/的/g, '之').replace(/很/g, '极为')}\n\n通过对句式结构的重新梳理，强化了段落之间的逻辑递进关系，行文更具专业度与说服力。` : '暂无待润色内容。';
      break;
    case 'summarize':
      full = `### 📋 核心要点与大纲概览\n\n- **核心主旨**：围绕高效敏捷的数字化工作流展开系统化构建。\n- **关键行动项**：\n  1. 完成核心业务逻辑与 UI 层的解耦优化；\n  2. 建立端到端的数据一致性同步与安全加密通道；\n  3. 完善异常处理与无缝降级策略。\n\n> 💡 *提示*：在系统设置配置 API Key 即可体验完整云端深度大模型！`;
      break;
    case 'title':
      full = '高效工程架构与沉浸式协作指南';
      break;
    case 'translate':
      full = content.trim() ? `【翻译结果】\nAn efficient, clean, and modern workspace designed for seamless cross-device productivity and structured knowledge management.` : 'Please provide content to translate.';
      break;
    case 'expand':
      full = `${content}\n\n此外，从工程落地与最佳实践的维度深入考量，我们还需要关注以下关键支撑点：\n1. **容错机制与边界防护**：对所有外部输入与异步调用建立完善的超时拦截与回滚策略；\n2. **用户体验与感知性能**：通过骨架屏与打字机动效提升主观响应速度；\n3. **多端协同一致性**：依托轻量级序列化协议保障跨设备流转的一致性。`;
      break;
    case 'shorten':
      full = content.slice(0, Math.max(30, Math.floor(content.length / 2))) + '...（核心已提炼）';
      break;
    case 'to_table':
      full = `\n| 维度 | 特性指标 | 实施状态 |\n| :--- | :--- | :--- |\n| 交互体验 | 丝滑流式响应 | ✅ 已就绪 |\n| 数据安全 | 端到端加密与防泄漏 | ✅ 已完成 |\n| 多端适配 | 响应式双栏与抽屉 | ✅ 已优化 |\n`;
      break;
    case 'to_tasks':
      full = `\n- [ ] 审查并确认核心模块边界与依赖\n- [ ] 验证端到端流式数据流与网络容错\n- [ ] 完成全量单元测试与打包构建\n`;
      break;
    case 'tags':
      full = '["前端开发", "知识库", "效率提升"]';
      break;
    case 'title_and_tags':
      full = '{"title": "高效数字化工作流构建指南", "tags": ["架构设计", "知识库", "效率工具"]}';
      break;
    case 'custom':
    default:
      full = `已根据指令「${instruction || '智能处理'}」完成处理：\n\n${content}\n\n> 💡 系统已针对当前笔记上下文完成针对性重构。`;
      break;
  }

  const chunks: string[] = [];
  for (let i = 0; i < full.length; i += 3) {
    chunks.push(full.slice(i, i + 3));
  }
  return chunks;
}

function generateMockResponse(prompt: string): string[] {
  const p = prompt.toLowerCase();
  let full = '';

  if (p.includes('总结') || p.includes('书签') || p.includes('网站')) {
    full = `### 🌐 网站智能解析与推荐\n\n针对你提及的内容，为你整理如下核心概览：\n\n1. **核心价值**：提供高效、敏捷的在线服务体系，大幅提升日常工作流效率。\n2. **同类优质工具推荐**：\n   - **Devv.ai / Perplexity**：新一代 AI 搜索引擎\n   - **v0.dev**：UI 界面生成与原型构建\n   - **DeepSeek**：高性价比推理与代码大模型\n\n> 💡 *提示*：你可以在「系统设置」中配置你自己的 **DeepSeek / OpenAI API Key**，即可开启完整大模型实时联网推理能力！点击右上角可将此回复一键转存为在线笔记。`;
  } else if (p.includes('代码') || p.includes('vue') || p.includes('js') || p.includes('python')) {
    full = `### 💻 编程与代码实现示例\n\n为你提供一份高效、干净的代码实现：\n\n\`\`\`typescript\n// 示例：轻量异步流式请求处理器\nexport async function streamChat(prompt: string, onChunk: (text: string) => void) {\n  const res = await fetch('/api/ai/chat', {\n    method: 'POST',\n    headers: { 'Content-Type': 'application/json' },\n    body: JSON.stringify({ message: prompt }),\n  });\n  \n  const reader = res.body?.getReader();\n  const decoder = new TextDecoder();\n  \n  while (reader) {\n    const { done, value } = await reader.read();\n    if (done) break;\n    onChunk(decoder.decode(value));\n  }\n}\n\`\`\`\n\n- 代码遵循现代 ES2022+ 规范，结构轻量且无冗余依赖。`;
  } else {
    full = `你好！我是 **ZenLink 智能助理** 🤖。\n\n我支持与当前站点的 **网址导航**、**在线笔记** 和 **AI 对话** 深度联动：\n\n- 🔍 **书签解析**：在添加书签时使用 AI 智能提取网站标题与中文简介。\n- 📝 **灵感记录**：随时点击操作栏将对话一键转存为在线 Markdown 笔记。\n- ✨ **写作协同**：在在线笔记编辑器内随时呼出润色、续写、摘要与翻译助手。\n\n> ⚙️ **配置提示**：前往左下角 **「系统设置」** 填入你的 DeepSeek / OpenAI API Key，即可接入最新云端大模型！`;
  }

  // 分块切片模拟流式打字机
  const chunks: string[] = [];
  for (let i = 0; i < full.length; i += 3) {
    chunks.push(full.slice(i, i + 3));
  }
  return chunks;
}
