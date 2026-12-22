import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import dbHelper from '../db/index.js';
import { optionalAuth } from '../middleware/auth.js';
import { buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { listCustomPluginMetas } from './plugins.js';

const ALLOWED_SIDEBAR_MODULES = ['home', 'ai', 'notes', 'snippets', 'imgbed', 'openlist', 'reminders', 'clipboard'] as const;
const DEFAULT_SIDEBAR_ORDER = JSON.stringify(ALLOWED_SIDEBAR_MODULES);
const DEFAULT_SEARCH_ENGINES_JSON = JSON.stringify([
  { id: 'google', name: '谷歌', url: 'https://www.google.com/search?q=' },
  { id: 'bing', name: '必应', url: 'https://cn.bing.com/search?q=' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/search?q=' },
]);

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
  'ytmusic_public_enabled',
  'cinema_public_enabled',
  'sidebar_module_order',
  'trash_retention_days',
  'bookmark_view_mode',
  'imgbed_webp_enabled',
  'imgbed_webp_quality',
  'imgbed_webp_max_dimension',
  'preferred_login_method',
  'wallpaper_config',
  'desktop_layout',
  'enabled_plugins',
]);

function sanitizeSidebarOrder(raw: unknown): string {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {}
  }
  const allowed = new Set<string>(ALLOWED_SIDEBAR_MODULES);
  const out: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && allowed.has(item) && !out.includes(item)) out.push(item);
  }
  for (const m of ALLOWED_SIDEBAR_MODULES) {
    if (!out.includes(m)) out.push(m);
  }
  return JSON.stringify(out);
}

function loadPublicSettings(): Record<string, string> {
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
    ytmusic_public_enabled: 'true',
    cinema_public_enabled: 'true',
    sidebar_module_order: DEFAULT_SIDEBAR_ORDER,
    trash_retention_days: '30',
    bookmark_view_mode: 'comfortable',
    imgbed_webp_enabled: 'true',
    imgbed_webp_quality: '0.85',
    imgbed_webp_max_dimension: '2048',
    preferred_login_method: 'password',
    wallpaper_config: '',
    desktop_layout: '',
    enabled_plugins: '{}',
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
  settings.sidebar_module_order = sanitizeSidebarOrder(settings.sidebar_module_order);
  if (settings.preferred_login_method === 'telegram' && !tgLoginEnabled) {
    settings.preferred_login_method = 'password';
  }
  return settings;
}

export default async function bootstrapRoutes(fastify: FastifyInstance): Promise<void> {
  let cachedBootstrapVer = '';
  const bootstrapHotCache = new Map<string, { user: Record<string, any> | null; settings: Record<string, string>; categories: any[]; bookmarks: any[]; plugins: any[] }>();

  /**
   * 首页首屏单次聚合初始化接口：一次 RTT 返回 user + settings + categories + bookmarks + plugins
   * 严格遵循公开/私有数据隔离、版本化内存热缓存（<0.5ms 命中）与 ETag 304 协商缓存
   */
  fastify.get('/api/bootstrap', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const authPayload = (request as any).user as { userId?: number; tokenVersion?: number } | undefined;
    const isLoggedIn = Boolean(authPayload && typeof authPayload.userId === 'number');

    const dataVer = `u${getCacheVersion('users')}:s${getCacheVersion('settings')}:c${getCacheVersion('categories')}:b${getCacheVersion('bookmarks')}:p${getCacheVersion('plugins')}`;
    const cacheKey = isLoggedIn ? `auth:${authPayload!.userId}:v${authPayload!.tokenVersion ?? 1}` : 'public';
    const etag = buildWeakEtag('bookmarks', `bootstrap:${cacheKey}:${dataVer}`);
    reply.header('ETag', etag);
    reply.header('Vary', 'Cookie, Authorization');
    reply.header('Cache-Control', isLoggedIn ? 'private, no-cache' : 'public, max-age=60, must-revalidate');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    if (cachedBootstrapVer !== dataVer) {
      bootstrapHotCache.clear();
      cachedBootstrapVer = dataVer;
    }
    const hotHit = bootstrapHotCache.get(cacheKey);
    if (hotHit) {
      return reply.send(hotHit);
    }

    let user: Record<string, any> | null = null;
    if (isLoggedIn) {
      const row = dbHelper.get(
        'SELECT id, username, totp_enabled, webauthn_enabled, must_change_password, created_at FROM users WHERE id = ?',
        [authPayload!.userId]
      );
      if (row) {
        user = {
          ...row,
          must_change_password: !!row.must_change_password,
        };
      }
    }

    const settings = loadPublicSettings();

    const catSql = isLoggedIn
      ? 'SELECT c.id, c.name, c.icon, c.sort_order, c.is_private, c.parent_id FROM categories c ORDER BY c.sort_order ASC, c.created_at ASC'
      : 'SELECT c.id, c.name, c.icon, c.sort_order, c.is_private, c.parent_id FROM categories c LEFT JOIN categories p ON c.parent_id = p.id WHERE c.is_private = 0 AND COALESCE(p.is_private, 0) = 0 ORDER BY c.sort_order ASC, c.created_at ASC';
    const categories = dbHelper.all(catSql);

    const bmSql = isLoggedIn
      ? 'SELECT id, title, description, url, backup_url, favicon, category_id, is_private, sort_order, status, last_check_at FROM bookmarks WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at DESC LIMIT 5000'
      : `SELECT b.id, b.title, b.description, b.url, b.backup_url, b.favicon, b.category_id, b.is_private, b.sort_order, b.status
           FROM bookmarks b
           LEFT JOIN categories c ON b.category_id = c.id
           LEFT JOIN categories p ON c.parent_id = p.id
          WHERE b.deleted_at IS NULL
            AND b.is_private = 0
            AND COALESCE(c.is_private, 0) = 0
            AND COALESCE(p.is_private, 0) = 0
          ORDER BY b.sort_order ASC, b.created_at DESC
          LIMIT 1000`;
    const bookmarks = dbHelper.all(bmSql);

    const plugins = listCustomPluginMetas();
    const payload = { user, settings, categories, bookmarks, plugins };
    if (bootstrapHotCache.size >= 8) {
      const oldest = bootstrapHotCache.keys().next().value;
      if (oldest) bootstrapHotCache.delete(oldest);
    }
    bootstrapHotCache.set(cacheKey, payload);
    return reply.send(payload);
  });
}
