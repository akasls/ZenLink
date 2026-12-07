import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { dbHelper, saveDatabase } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { getStorageSettings, saveStorageSettings, testR2Connection } from '../utils/s3.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion } from '../utils/cache.js';

function isSafeImageSettingUrl(val: string): boolean {
  const v = val.trim();
  if (!v) return true;
  if (/[\r\n"')]/.test(v)) return false;
  if (v.startsWith('/') && !v.startsWith('//')) return true;
  if (/^https?:\/\//i.test(v)) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v)) {
    return true;
  }
  return false;
}

const ALLOWED_SIDEBAR_MODULES = ['home', 'ai', 'notes', 'snippets', 'imgbed', 'openlist', 'reminders', 'clipboard'] as const;
const DEFAULT_SIDEBAR_ORDER = JSON.stringify(ALLOWED_SIDEBAR_MODULES);

const DEFAULT_SEARCH_ENGINES = [
  { id: 'google', name: '谷歌', url: 'https://www.google.com/search?q=' },
  { id: 'bing', name: '必应', url: 'https://cn.bing.com/search?q=' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/search?q=' },
];
const DEFAULT_SEARCH_ENGINES_JSON = JSON.stringify(DEFAULT_SEARCH_ENGINES);

function isValidSearchEngineUrl(raw: string): boolean {
  const v = raw.trim();
  if (!v || v.length > 500 || /[\r\n"'<>]/.test(v) || !/^https?:\/\//i.test(v)) return false;
  try {
    const parsed = new URL(v.replace(/\{q\}/g, 'test'));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeSearchEngines(raw: unknown): string | null {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
      else return null;
    } catch {
      return null;
    }
  } else {
    return null;
  }
  if (list.length === 0 || list.length > 10) return null;
  const seen = new Set<string>();
  const clean: Array<{ id: string; name: string; url: string }> = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') return null;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id) || seen.has(id)) return null;
    if (!name || name.length > 20) return null;
    if (!isValidSearchEngineUrl(url)) return null;
    seen.add(id);
    clean.push({ id, name, url });
  }
  return clean.length > 0 ? JSON.stringify(clean) : null;
}

function sanitizeSidebarModuleOrder(raw: unknown): string | null {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
      else return null;
    } catch {
      return null;
    }
  } else {
    return null;
  }
  const allowedSet = new Set<string>(ALLOWED_SIDEBAR_MODULES);
  const deduped: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && allowedSet.has(item) && !deduped.includes(item)) {
      deduped.push(item);
    }
  }
  for (const m of ALLOWED_SIDEBAR_MODULES) {
    if (!deduped.includes(m)) deduped.push(m);
  }
  return JSON.stringify(deduped);
}

const settingsUpdateSchema = z.object({
  site_name: z.string().max(100).optional(),
  site_logo: z.string().max(100000).refine(isSafeImageSettingUrl, '站点 Logo URL 格式不合法').optional(),
  site_desc: z.string().max(300).optional(),
  default_engine: z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/, '默认搜索引擎标识不合法').optional(),
  search_engines: z.union([
    z.string().max(8000),
    z.array(z.object({
      id: z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/),
      name: z.string().trim().min(1).max(20),
      url: z.string().trim().min(1).max(500),
    })).min(1).max(10),
  ]).optional(),
  search_bg_mode: z.enum(['dynamic', 'custom_image']).optional(),
  search_bg_image: z.string().max(2048).refine(isSafeImageSettingUrl, '背景图 URL 格式不合法').optional(),
  theme_primary_color: z.string().max(32).regex(/^#[0-9a-fA-F]{3,8}$/, '主题色格式不合法').optional(),
  enable_ai: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  enable_notes: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  enable_snippets: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  enable_imgbed: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  enable_openlist: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  enable_reminders: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  enable_clipboard: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  sidebar_module_order: z.union([z.string().max(500), z.array(z.string().max(32)).max(20)]).optional(),
  trash_retention_days: z.union([z.number().int().min(1).max(365), z.string().regex(/^\d{1,3}$/)]).optional(),
  bookmark_view_mode: z.enum(['comfortable', 'compact', 'list']).optional(),
  imgbed_webp_enabled: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  imgbed_webp_quality: z.union([z.number().min(0.5).max(1), z.string().regex(/^(0\.\d{1,2}|1(\.0{1,2})?)$/)]).optional(),
  imgbed_webp_max_dimension: z.union([z.number().int().min(0).max(8192), z.string().regex(/^\d{1,4}$/)]).optional(),
});

const storageSettingsSchema = z.object({
  storage_type: z.enum(['local', 'r2']).optional(),
  r2_account_id: z.string().max(128).optional(),
  r2_access_key_id: z.string().max(256).optional(),
  r2_secret_access_key: z.string().max(512).optional(),
  r2_bucket_name: z.string().max(128).optional(),
  r2_public_domain: z.string().max(512).optional(),
});

export default async function settingsRoutes(fastify: FastifyInstance) {
  // 确保 system_settings 表存在
  dbHelper.exec(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  const PUBLIC_SETTING_KEYS = new Set([
    'site_name',
    'site_desc',
    'site_logo',
    'default_engine',
    'search_engines',
    'search_bg_mode',
    'search_bg_image',
    'theme_primary_color',
    'enable_ai',
    'enable_notes',
    'enable_snippets',
    'enable_imgbed',
    'enable_openlist',
    'enable_reminders',
    'enable_clipboard',
    'public_imgbed_enabled',
    'openlist_public_enabled',
    'sidebar_module_order',
    'trash_retention_days',
    'bookmark_view_mode',
    'imgbed_webp_enabled',
    'imgbed_webp_quality',
    'imgbed_webp_max_dimension',
    'preferred_login_method',
  ]);

  let cachedPublicSettingsVersion = -1;
  let cachedPublicSettingsPayload: { settings: Record<string, string> } | null = null;

  // 1. 获取公开站点设置（严格白名单过滤 + ETag 304 协商缓存 + 版本化内存热缓存）
  fastify.get('/api/settings', async (request: FastifyRequest, reply: FastifyReply) => {
    const etag = buildWeakEtag('settings', 'public');
    reply.header('ETag', etag);
    reply.header('Cache-Control', 'no-cache');
    if (request.headers['if-none-match'] === etag) {
      return reply.status(304).send();
    }

    const currentVer = getCacheVersion('settings');
    if (cachedPublicSettingsPayload && cachedPublicSettingsVersion === currentVer) {
      return reply.send(cachedPublicSettingsPayload);
    }

    const rows = dbHelper.all('SELECT key, value FROM system_settings');
    const settings: Record<string, string> = {
      site_name: 'ZenLink',
      site_desc: '简洁高效的个人网址导航与知识工作台',
      site_logo: '',
      default_engine: 'google',
      search_engines: DEFAULT_SEARCH_ENGINES_JSON,
      search_bg_mode: 'dynamic',
      search_bg_image: '',
      theme_primary_color: '#18181b',
      enable_ai: 'true',
      enable_notes: 'true',
      enable_snippets: 'true',
      enable_imgbed: 'true',
      enable_openlist: 'true',
      enable_reminders: 'true',
      enable_clipboard: 'true',
      public_imgbed_enabled: 'false',
      openlist_public_enabled: 'false',
      sidebar_module_order: DEFAULT_SIDEBAR_ORDER,
      trash_retention_days: '30',
      bookmark_view_mode: 'comfortable',
      imgbed_webp_enabled: 'true',
      imgbed_webp_quality: '0.85',
      imgbed_webp_max_dimension: '2048',
      preferred_login_method: 'password',
    };
    let tgLoginEnabled = false;
    for (const row of rows) {
      if (row.key === 'tg_login_enabled' && row.value === 'true') {
        tgLoginEnabled = true;
      }
      if (PUBLIC_SETTING_KEYS.has(row.key)) {
        settings[row.key] = row.value;
      }
    }
    settings.sidebar_module_order = sanitizeSidebarModuleOrder(settings.sidebar_module_order) || DEFAULT_SIDEBAR_ORDER;
    if (settings.preferred_login_method === 'telegram' && !tgLoginEnabled) {
      settings.preferred_login_method = 'password';
    }
    const payload = { settings };
    cachedPublicSettingsVersion = currentVer;
    cachedPublicSettingsPayload = payload;
    return reply.send(payload);
  });

  // 2. 保存站点设置（需要管理员登录）
  fastify.post('/api/settings', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const body = settingsUpdateSchema.parse(request.body || {});
    const {
      site_name,
      site_logo,
      site_desc,
      default_engine,
      search_engines,
      search_bg_mode,
      search_bg_image,
      theme_primary_color,
      enable_ai,
      enable_notes,
      enable_snippets,
      enable_imgbed,
      enable_openlist,
      enable_reminders,
      enable_clipboard,
      sidebar_module_order,
      trash_retention_days,
      bookmark_view_mode,
      imgbed_webp_enabled,
      imgbed_webp_quality,
      imgbed_webp_max_dimension,
    } = body;

    if (site_name !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['site_name', String(site_name)]);
    }
    if (site_logo !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['site_logo', String(site_logo).trim()]);
    }
    if (site_desc !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['site_desc', String(site_desc)]);
    }
    if (default_engine !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['default_engine', String(default_engine)]);
    }
    if (search_engines !== undefined) {
      const cleanEngines = sanitizeSearchEngines(search_engines);
      if (!cleanEngines) {
        return reply.status(400).send({ error: '搜索引擎配置不合法，请确保每项包含名称与有效的 http(s) 地址（1~10 项）' });
      }
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['search_engines', cleanEngines]);
    }
    if (search_bg_mode !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['search_bg_mode', String(search_bg_mode)]);
    }
    if (search_bg_image !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['search_bg_image', String(search_bg_image).trim()]);
    }
    if (theme_primary_color !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['theme_primary_color', String(theme_primary_color)]);
    }
    if (enable_ai !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['enable_ai', String(enable_ai)]);
    }
    if (enable_notes !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['enable_notes', String(enable_notes)]);
    }
    if (enable_snippets !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['enable_snippets', String(enable_snippets)]);
    }
    if (enable_imgbed !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['enable_imgbed', String(enable_imgbed)]);
    }
    if (enable_openlist !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['enable_openlist', String(enable_openlist)]);
    }
    if (enable_reminders !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['enable_reminders', String(enable_reminders)]);
    }
    if (enable_clipboard !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['enable_clipboard', String(enable_clipboard)]);
    }
    if (sidebar_module_order !== undefined) {
      const cleanOrder = sanitizeSidebarModuleOrder(sidebar_module_order);
      if (!cleanOrder) {
        return reply.status(400).send({ error: '侧边栏模块排序格式不合法' });
      }
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['sidebar_module_order', cleanOrder]);
    }
    if (trash_retention_days !== undefined) {
      const days = Number(trash_retention_days);
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        return reply.status(400).send({ error: '回收站保留天数必须在 1~365 天之间' });
      }
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['trash_retention_days', String(days)]);
    }
    if (bookmark_view_mode !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['bookmark_view_mode', bookmark_view_mode]);
    }
    if (imgbed_webp_enabled !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['imgbed_webp_enabled', String(imgbed_webp_enabled)]);
    }
    if (imgbed_webp_quality !== undefined) {
      const q = Number(imgbed_webp_quality);
      if (Number.isFinite(q) && q >= 0.5 && q <= 1) {
        dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['imgbed_webp_quality', String(Number(q.toFixed(2)))]);
      }
    }
    if (imgbed_webp_max_dimension !== undefined) {
      const dim = Number(imgbed_webp_max_dimension);
      if (Number.isInteger(dim) && dim >= 0 && dim <= 8192) {
        dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['imgbed_webp_max_dimension', String(dim)]);
      }
    }

    bumpCacheVersion('settings');
    saveDatabase();
    return reply.send({ success: true });
  });

  // 3. 获取存储设置 (需要管理员鉴权)
  fastify.get('/api/storage/settings', { preHandler: requireAuth }, async () => {
    const config = getStorageSettings();
    return {
      ...config,
      r2_secret_access_key: config.r2_secret_access_key ? '••••••••••••••••' : '',
    };
  });

  // 4. 保存存储设置 (需要管理员鉴权)
  fastify.post('/api/storage/settings', { preHandler: requireAuth }, async (request, reply) => {
    const body = storageSettingsSchema.parse(request.body || {});
    try {
      saveStorageSettings(body);
      return { success: true };
    } catch (err: any) {
      return reply.status(400).send({ error: err.message || '存储配置无效' });
    }
  });

  // 5. 测试 Cloudflare R2 存储桶连通性 (需要管理员鉴权)
  fastify.post('/api/storage/test', { preHandler: requireAuth }, async (request) => {
    const body = storageSettingsSchema.parse(request.body || {});
    const result = await testR2Connection(body);
    return result;
  });
}
