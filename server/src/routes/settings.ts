import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import crypto from 'crypto';
import { dbHelper, saveDatabase, DATA_DIR } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { getStorageSettings, saveStorageSettings, testR2Connection } from '../utils/s3.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion } from '../utils/cache.js';
import { safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from '../services/meta-scraper.js';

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

const DEFAULT_WALLPAPER_CONFIG = {
  mode: 'preset',
  presetId: 'mist-ridge',
  bingIndex: 0,
  customUrl: '',
  solidColor: '#111318',
  blur: 4,
  overlayOpacity: 24,
  rotationMode: 'fixed',
  rotationIntervalMinutes: 30,
  rotationSource: 'all',
  adaptiveColor: true,
  clockEnabled: true,
  clockShowSeconds: false,
  clock24h: true,
  clockShowDate: true,
  clockStyle: 'classic',
  clockSize: 'md',
  searchStyle: 'rounded',
  searchWidth: 'normal',
  homeBookmarkStyle: 'icons',
  showWidgets: true,
};
const DEFAULT_WALLPAPER_CONFIG_JSON = JSON.stringify(DEFAULT_WALLPAPER_CONFIG);

function sanitizeWallpaperConfig(raw: unknown): string | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    if (raw.length > 8192) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;

  const mode = ['preset', 'bing', 'custom_url', 'uploaded', 'solid'].includes(String(obj.mode || ''))
    ? String(obj.mode)
    : DEFAULT_WALLPAPER_CONFIG.mode;
  const presetId = typeof obj.presetId === 'string' && /^[a-z0-9_-]{1,40}$/i.test(obj.presetId)
    ? obj.presetId
    : DEFAULT_WALLPAPER_CONFIG.presetId;
  const bingIdxNum = Number(obj.bingIndex);
  const bingIndex = Number.isInteger(bingIdxNum) && bingIdxNum >= 0 && bingIdxNum <= 7 ? bingIdxNum : 0;
  const customUrlRaw = typeof obj.customUrl === 'string' ? obj.customUrl.trim() : '';
  if (customUrlRaw && (customUrlRaw.length > 2048 || !isSafeImageSettingUrl(customUrlRaw))) {
    return null;
  }
  const solidColorRaw = typeof obj.solidColor === 'string' ? obj.solidColor.trim() : DEFAULT_WALLPAPER_CONFIG.solidColor;
  const solidColor = /^#[0-9a-fA-F]{3,8}$/.test(solidColorRaw) ? solidColorRaw : DEFAULT_WALLPAPER_CONFIG.solidColor;
  const blurNum = Number(obj.blur);
  const blur = Number.isFinite(blurNum) ? Math.min(32, Math.max(0, Math.round(blurNum))) : DEFAULT_WALLPAPER_CONFIG.blur;
  const opacityNum = Number(obj.overlayOpacity);
  const overlayOpacity = Number.isFinite(opacityNum) ? Math.min(85, Math.max(0, Math.round(opacityNum))) : DEFAULT_WALLPAPER_CONFIG.overlayOpacity;
  const rotationMode = ['fixed', 'random_on_load', 'interval'].includes(String(obj.rotationMode || ''))
    ? String(obj.rotationMode)
    : DEFAULT_WALLPAPER_CONFIG.rotationMode;
  const rotIntervalNum = Number(obj.rotationIntervalMinutes);
  const rotationIntervalMinutes = [5, 15, 30, 60, 1440].includes(rotIntervalNum)
    ? rotIntervalNum
    : DEFAULT_WALLPAPER_CONFIG.rotationIntervalMinutes;
  const rotationSource = ['all', 'bing', 'presets'].includes(String(obj.rotationSource || ''))
    ? String(obj.rotationSource)
    : DEFAULT_WALLPAPER_CONFIG.rotationSource;
  const clockStyle = ['classic', 'editorial', 'mono', 'split'].includes(String(obj.clockStyle || ''))
    ? String(obj.clockStyle)
    : DEFAULT_WALLPAPER_CONFIG.clockStyle;
  const clockSize = ['sm', 'md', 'lg'].includes(String(obj.clockSize || ''))
    ? String(obj.clockSize)
    : DEFAULT_WALLPAPER_CONFIG.clockSize;
  const searchStyle = ['pill', 'rounded', 'minimal'].includes(String(obj.searchStyle || ''))
    ? String(obj.searchStyle)
    : DEFAULT_WALLPAPER_CONFIG.searchStyle;
  const searchWidth = ['compact', 'normal', 'wide'].includes(String(obj.searchWidth || ''))
    ? String(obj.searchWidth)
    : DEFAULT_WALLPAPER_CONFIG.searchWidth;
  const homeBookmarkStyle = ['icons', 'cards', 'compact', 'list'].includes(String(obj.homeBookmarkStyle || ''))
    ? String(obj.homeBookmarkStyle)
    : DEFAULT_WALLPAPER_CONFIG.homeBookmarkStyle;

  return JSON.stringify({
    mode,
    presetId,
    bingIndex,
    customUrl: customUrlRaw,
    solidColor,
    blur,
    overlayOpacity,
    rotationMode,
    rotationIntervalMinutes,
    rotationSource,
    adaptiveColor: obj.adaptiveColor !== false,
    clockEnabled: obj.clockEnabled !== false,
    clockShowSeconds: Boolean(obj.clockShowSeconds),
    clock24h: obj.clock24h !== false,
    clockShowDate: obj.clockShowDate !== false,
    clockStyle,
    clockSize,
    searchStyle,
    searchWidth,
    homeBookmarkStyle,
    showWidgets: obj.showWidgets !== false,
  });
}

function sanitizeDesktopLayout(raw: unknown): string | null {
  let list: unknown[] | null = null;
  if (typeof raw === 'string') {
    if (raw.length > 32768) return null;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return null;
    }
  } else if (Array.isArray(raw)) {
    list = raw;
  }
  if (!list || list.length > 36) return null;

  const allowedSizes = new Set(['1x1', '2x1', '4x1', '2x2', '4x2', 'full']);
  const seenIds = new Set<string>();
  const clean: Array<{ id: string; pluginId: string; size: string; config: Record<string, unknown> }> = [];

  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const pluginId = typeof obj.pluginId === 'string' ? obj.pluginId.trim() : '';
    const size = typeof obj.size === 'string' && allowedSizes.has(obj.size) ? obj.size : '2x2';
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(id) || seenIds.has(id)) continue;
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(pluginId)) continue;
    seenIds.add(id);

    const safeConfig: Record<string, unknown> = {};
    if (obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)) {
      const entries = Object.entries(obj.config as Record<string, unknown>).slice(0, 20);
      for (const [k, v] of entries) {
        if (!/^[a-zA-Z0-9_-]{1,32}$/.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (typeof v === 'string') safeConfig[k] = v.slice(0, 8000);
        else if (typeof v === 'number' && Number.isFinite(v)) safeConfig[k] = v;
        else if (typeof v === 'boolean') safeConfig[k] = v;
        else if (Array.isArray(v)) {
          safeConfig[k] = v.slice(0, 16).filter((x) => typeof x === 'string' || typeof x === 'number').map((x) => typeof x === 'string' ? x.slice(0, 120) : x);
        }
      }
    }
    clean.push({ id, pluginId, size, config: safeConfig });
  }
  return JSON.stringify(clean);
}

function sanitizeEnabledPlugins(raw: unknown): string | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    if (raw.length > 4096) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;

  const clean: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(obj).slice(0, 64)) {
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    clean[k] = Boolean(v);
  }
  return JSON.stringify(clean);
}

function detectWallpaperImageType(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: 'png', mime: 'image/png' };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return { ext: 'gif', mime: 'image/gif' };
  }
  // WEBP
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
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
  wallpaper_config: z.union([z.string().max(8192), z.record(z.string(), z.unknown())]).optional(),
  desktop_layout: z.union([z.string().max(32768), z.array(z.unknown()).max(36)]).optional(),
  enabled_plugins: z.union([z.string().max(4096), z.record(z.string(), z.boolean())]).optional(),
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
    'wallpaper_config',
    'desktop_layout',
    'enabled_plugins',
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
      wallpaper_config: DEFAULT_WALLPAPER_CONFIG_JSON,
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
      wallpaper_config,
      desktop_layout,
      enabled_plugins,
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
    if (wallpaper_config !== undefined) {
      const cleanWp = sanitizeWallpaperConfig(wallpaper_config);
      if (!cleanWp) {
        return reply.status(400).send({ error: '壁纸配置格式或图片地址不合法' });
      }
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['wallpaper_config', cleanWp]);
    }
    if (desktop_layout !== undefined) {
      const cleanLayout = sanitizeDesktopLayout(desktop_layout);
      if (!cleanLayout) {
        return reply.status(400).send({ error: '桌面模块布局格式不合法' });
      }
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['desktop_layout', cleanLayout]);
    }
    if (enabled_plugins !== undefined) {
      const cleanPlugins = sanitizeEnabledPlugins(enabled_plugins);
      if (!cleanPlugins) {
        return reply.status(400).send({ error: '插件启用配置格式不合法' });
      }
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['enabled_plugins', cleanPlugins]);
    }

    bumpCacheVersion('settings');
    saveDatabase();
    return reply.send({ success: true });
  });

  // 2.1 上传自定义壁纸（仅管理员，魔数校验 PNG/JPEG/WebP/GIF，最大 10MB）
  const WALLPAPER_DIR = join(DATA_DIR, 'wallpapers');
  fastify.post('/api/settings/wallpaper/upload', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const file = await request.file();
    if (!file) {
      return reply.status(400).send({ error: '请选择要上传的壁纸图片' });
    }
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const MAX_WALLPAPER_BYTES = 10 * 1024 * 1024;
    for await (const chunk of file.file) {
      totalBytes += chunk.length;
      if (totalBytes > MAX_WALLPAPER_BYTES) {
        return reply.status(413).send({ error: '壁纸文件过大，最大支持 10MB' });
      }
      chunks.push(chunk);
    }
    const buf = Buffer.concat(chunks);
    const detected = detectWallpaperImageType(buf);
    if (!detected) {
      return reply.status(400).send({ error: '仅支持 PNG、JPEG、WebP 或 GIF 格式图片' });
    }
    await mkdir(WALLPAPER_DIR, { recursive: true });
    const filename = `${crypto.randomBytes(16).toString('hex')}.${detected.ext}`;
    await writeFile(join(WALLPAPER_DIR, filename), buf);
    return reply.send({
      success: true,
      url: `/api/settings/wallpaper/${filename}`,
      mime: detected.mime,
      size: buf.length,
    });
  });

  // 2.2 访问已上传壁纸（严格文件名白名单正则，杜绝路径穿越）
  fastify.get('/api/settings/wallpaper/:filename', async (request: FastifyRequest, reply: FastifyReply) => {
    const { filename } = request.params as { filename?: string };
    if (!filename || !/^[a-f0-9]{16,64}\.(png|jpg|jpeg|webp|gif)$/i.test(filename)) {
      return reply.status(400).send({ error: '非法文件名' });
    }
    const filePath = join(WALLPAPER_DIR, filename);
    const ext = filename.split('.').pop()?.toLowerCase();
    const mimeMap: Record<string, string> = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
    };
    let data: Buffer;
    try {
      data = await readFile(filePath);
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return reply.status(404).send({ error: '壁纸不存在' });
      }
      return reply.status(500).send({ error: '读取壁纸失败' });
    }
    return reply
      .header('Content-Type', mimeMap[ext || ''] || 'application/octet-stream')
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .send(data);
  });

  // 2.3 Bing 每日壁纸列表与同源代理（严格走 safeFetch + 内存缓存 + 固定下标白名单 0~7，零 SSRF 风险且支持前端 Canvas 自适应取色）
  interface BingFeedItem {
    index: number;
    title: string;
    copyright: string;
    date: string;
    rawUrl: string;
    rawThumbUrl: string;
  }
  let bingFeedCache: { expiresAt: number; items: BingFeedItem[] } | null = null;
  const bingImageBufCache = new Map<string, { expiresAt: number; buf: Buffer; mime: string }>();

  async function loadBingFeed(): Promise<BingFeedItem[]> {
    const now = Date.now();
    if (bingFeedCache && bingFeedCache.expiresAt > now) {
      return bingFeedCache.items;
    }
    try {
      const res = await safeFetch('https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN', {
        headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
      });
      if (!res.ok) return bingFeedCache?.items || [];
      const text = await getBoundedResponseText(res, 256 * 1024);
      const parsed = JSON.parse(text);
      const images = Array.isArray(parsed?.images) ? parsed.images.slice(0, 8) : [];
      const items: BingFeedItem[] = [];
      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        const urlPart = typeof img?.url === 'string' ? img.url : '';
        if (!urlPart.startsWith('/th?')) continue;
        const basePart = typeof img?.urlbase === 'string' && img.urlbase.startsWith('/th?') ? img.urlbase : '';
        const rawUrl = `https://cn.bing.com${basePart ? `${basePart}_1920x1080.jpg` : urlPart}`;
        const rawThumbUrl = `https://cn.bing.com${basePart ? `${basePart}_480x360.jpg` : urlPart}`;
        items.push({
          index: items.length,
          title: String(img?.title || `Bing 每日壁纸 #${i + 1}`).slice(0, 80),
          copyright: String(img?.copyright || '').slice(0, 160),
          date: String(img?.startdate || '').slice(0, 16),
          rawUrl,
          rawThumbUrl,
        });
      }
      if (items.length > 0) {
        bingFeedCache = { expiresAt: now + 2 * 60 * 60 * 1000, items };
      }
      return items;
    } catch {
      return bingFeedCache?.items || [];
    }
  }

  fastify.get('/api/settings/wallpapers/bing', async (_request: FastifyRequest, reply: FastifyReply) => {
    const items = await loadBingFeed();
    return reply
      .header('Cache-Control', 'public, max-age=1800')
      .send({
        items: items.map((it) => ({
          index: it.index,
          title: it.title,
          copyright: it.copyright,
          date: it.date,
          imageUrl: `/api/settings/wallpapers/bing-image/${it.index}`,
          thumbUrl: `/api/settings/wallpapers/bing-image/${it.index}?thumb=1`,
        })),
      });
  });

  fastify.get('/api/settings/wallpapers/bing-image/:index', async (request: FastifyRequest, reply: FastifyReply) => {
    const { index } = request.params as { index?: string };
    const { thumb } = request.query as { thumb?: string };
    if (!index || !/^[0-7]$/.test(index)) {
      return reply.status(400).send({ error: '无效的 Bing 壁纸索引' });
    }
    const idx = Number(index);
    const isThumb = thumb === '1';
    const cacheKey = `${idx}:${isThumb ? 't' : 'f'}`;
    const now = Date.now();
    const hit = bingImageBufCache.get(cacheKey);
    if (hit && hit.expiresAt > now) {
      return reply
        .header('Content-Type', hit.mime)
        .header('Cache-Control', 'public, max-age=7200')
        .header('X-Content-Type-Options', 'nosniff')
        .send(hit.buf);
    }

    const items = await loadBingFeed();
    const item = items[idx];
    if (!item) {
      return reply.status(404).send({ error: 'Bing 壁纸暂不可用' });
    }
    try {
      const targetUrl = isThumb ? item.rawThumbUrl : item.rawUrl;
      const res = await safeFetch(targetUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
      });
      if (!res.ok) {
        return reply.status(502).send({ error: '获取 Bing 壁纸失败' });
      }
      const buf = await getBoundedResponseBuffer(res, 6 * 1024 * 1024);
      const detected = detectWallpaperImageType(buf);
      const mime = detected?.mime || 'image/jpeg';
      if (bingImageBufCache.size >= 24) {
        const oldest = bingImageBufCache.keys().next().value;
        if (oldest) bingImageBufCache.delete(oldest);
      }
      bingImageBufCache.set(cacheKey, { expiresAt: now + 2 * 60 * 60 * 1000, buf, mime });
      return reply
        .header('Content-Type', mime)
        .header('Cache-Control', 'public, max-age=7200')
        .header('X-Content-Type-Options', 'nosniff')
        .send(buf);
    } catch {
      return reply.status(502).send({ error: '拉取 Bing 壁纸超时' });
    }
  });

  // 2.6 天气数据安全代理（Open-Meteo 免费公开源，服务端 safeFetch + 15 分钟缓存，零 SSRF）
  const weatherCache = new Map<string, { expiresAt: number; data: any }>();

  const WMO_DESC: Record<number, { text: string; icon: string }> = {
    0: { text: '晴', icon: 'sun' },
    1: { text: '晴间多云', icon: 'partly-cloudy' },
    2: { text: '多云', icon: 'partly-cloudy' },
    3: { text: '阴', icon: 'cloudy' },
    45: { text: '雾', icon: 'fog' },
    48: { text: '冻雾', icon: 'fog' },
    51: { text: '毛毛雨', icon: 'drizzle' },
    53: { text: '小雨', icon: 'drizzle' },
    55: { text: '细雨', icon: 'rain' },
    61: { text: '小雨', icon: 'rain' },
    63: { text: '中雨', icon: 'rain' },
    65: { text: '大雨', icon: 'heavy-rain' },
    66: { text: '冻雨', icon: 'rain' },
    67: { text: '强冻雨', icon: 'heavy-rain' },
    71: { text: '小雪', icon: 'snow' },
    73: { text: '中雪', icon: 'snow' },
    75: { text: '大雪', icon: 'snow' },
    77: { text: '雪粒', icon: 'snow' },
    80: { text: '阵雨', icon: 'rain' },
    81: { text: '强阵雨', icon: 'heavy-rain' },
    82: { text: '暴雨', icon: 'heavy-rain' },
    85: { text: '阵雪', icon: 'snow' },
    86: { text: '暴雪', icon: 'snow' },
    95: { text: '雷阵雨', icon: 'storm' },
    96: { text: '雷阵雨伴冰雹', icon: 'storm' },
    99: { text: '强雷暴', icon: 'storm' },
  };

  function describeWmo(code: number): { text: string; icon: string } {
    return WMO_DESC[code] || { text: '多云', icon: 'partly-cloudy' };
  }

  function windDirLabel(deg: number): string {
    const dirs = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
    return dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  }

  function windScale(kmh: number): string {
    if (kmh < 1) return '0级';
    if (kmh < 6) return '1级';
    if (kmh < 12) return '2级';
    if (kmh < 20) return '3级';
    if (kmh < 29) return '4级';
    if (kmh < 39) return '5级';
    if (kmh < 50) return '6级';
    if (kmh < 62) return '7级';
    return '8级+';
  }

  function aqiInfo(aqi: number | null): { value: number; level: string; advice: string } {
    const v = aqi != null && Number.isFinite(aqi) ? Math.round(aqi) : 28;
    if (v <= 50) return { value: v, level: '优', advice: '空气清新，非常适合户外活动与开窗通风。' };
    if (v <= 100) return { value: v, level: '良', advice: '空气质量良好，各类人群均可正常户外活动。' };
    if (v <= 150) return { value: v, level: '轻度污染', advice: '敏感人群请适当减少长时间户外剧烈运动。' };
    if (v <= 200) return { value: v, level: '中度污染', advice: '建议减少户外停留，外出可佩戴口罩。' };
    return { value: v, level: '重度污染', advice: '尽量室内活动并开启空气净化设备。' };
  }

  fastify.get('/api/settings/weather', async (request: FastifyRequest, reply: FastifyReply) => {
    const q = (request.query || {}) as { city?: string };
    const cityRaw = (q.city || '北京').trim();
    if (!cityRaw || cityRaw.length > 40 || !/^[\u4e00-\u9fa5a-zA-Z0-9\s,·-]+$/.test(cityRaw)) {
      return reply.status(400).send({ error: '无效的城市名称' });
    }

    const cacheKey = cityRaw.toLowerCase();
    const now = Date.now();
    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return reply.header('Cache-Control', 'public, max-age=600').send(cached.data);
    }

    try {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityRaw)}&count=1&language=zh&format=json`;
      const geoRes = await safeFetch(geoUrl, { headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' } });
      if (!geoRes.ok) {
        return reply.status(502).send({ error: '城市地理查询失败' });
      }
      const geoBuf = await getBoundedResponseBuffer(geoRes, 256 * 1024);
      const geoJson = JSON.parse(geoBuf.toString('utf8'));
      const loc = Array.isArray(geoJson?.results) && geoJson.results[0] ? geoJson.results[0] : null;
      if (!loc || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) {
        return reply.status(404).send({ error: `未找到城市「${cityRaw}」` });
      }

      const lat = Number(loc.latitude);
      const lon = Number(loc.longitude);
      const forecastUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,is_day` +
        `&hourly=temperature_2m,weather_code,precipitation_probability,wind_speed_10m` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max` +
        `&timezone=auto&forecast_days=7`;
      const aqiUrl =
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5&timezone=auto`;

      const [fcRes, aqiRes] = await Promise.all([
        safeFetch(forecastUrl, { headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' } }),
        safeFetch(aqiUrl, { headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' } }).catch(() => null),
      ]);

      if (!fcRes.ok) {
        return reply.status(502).send({ error: '气象预报服务暂不可用' });
      }
      const fcJson = JSON.parse((await getBoundedResponseBuffer(fcRes, 512 * 1024)).toString('utf8'));
      let aqiVal: number | null = null;
      if (aqiRes && aqiRes.ok) {
        try {
          const aqiJson = JSON.parse((await getBoundedResponseBuffer(aqiRes, 128 * 1024)).toString('utf8'));
          if (Number.isFinite(aqiJson?.current?.us_aqi)) {
            aqiVal = Number(aqiJson.current.us_aqi);
          }
        } catch {}
      }

      const cur = fcJson.current || {};
      const curDesc = describeWmo(Number(cur.weather_code ?? 0));
      const aqi = aqiInfo(aqiVal);
      const daily = fcJson.daily || {};
      const hourlyRaw = fcJson.hourly || {};

      // Slice 24 hours starting from current local hour
      const curTimeStr = String(cur.time || '');
      const curHourPrefix = curTimeStr.slice(0, 13);
      const hourlyTimes: string[] = Array.isArray(hourlyRaw.time) ? hourlyRaw.time : [];
      let startIdx = hourlyTimes.findIndex((t) => t.startsWith(curHourPrefix));
      if (startIdx < 0) startIdx = 0;

      const hourly = hourlyTimes.slice(startIdx, startIdx + 24).map((t, i) => {
        const idx = startIdx + i;
        const w = describeWmo(Number(hourlyRaw.weather_code?.[idx] ?? 0));
        return {
          time: `${t.slice(11, 13)}时`,
          temp: Math.round(Number(hourlyRaw.temperature_2m?.[idx] ?? 0)),
          code: Number(hourlyRaw.weather_code?.[idx] ?? 0),
          text: w.text,
          icon: w.icon,
          precipProb: Math.round(Number(hourlyRaw.precipitation_probability?.[idx] ?? 0)),
          windSpeed: Math.round(Number(hourlyRaw.wind_speed_10m?.[idx] ?? 0)),
        };
      });

      const dailyTimes: string[] = Array.isArray(daily.time) ? daily.time : [];
      const dailyList = dailyTimes.slice(0, 7).map((d, i) => {
        const w = describeWmo(Number(daily.weather_code?.[i] ?? 0));
        return {
          date: d,
          label: d.slice(5),
          code: Number(daily.weather_code?.[i] ?? 0),
          text: w.text,
          icon: w.icon,
          tempMax: Math.round(Number(daily.temperature_2m_max?.[i] ?? 0)),
          tempMin: Math.round(Number(daily.temperature_2m_min?.[i] ?? 0)),
          precipProb: Math.round(Number(daily.precipitation_probability_max?.[i] ?? 0)),
        };
      });

      const sunriseRaw = String(daily.sunrise?.[0] || '');
      const sunsetRaw = String(daily.sunset?.[0] || '');

      const payload = {
        city: String(loc.name || cityRaw),
        region: [loc.admin1, loc.country].filter(Boolean).join(' · '),
        updatedAt: curTimeStr ? curTimeStr.replace('T', ' ').slice(5, 16) : '',
        current: {
          temp: Math.round(Number(cur.temperature_2m ?? 0)),
          feelsLike: Math.round(Number(cur.apparent_temperature ?? cur.temperature_2m ?? 0)),
          humidity: Math.round(Number(cur.relative_humidity_2m ?? 0)),
          pressure: Math.round(Number(cur.surface_pressure ?? 1013)),
          precipitation: Number(Number(cur.precipitation ?? 0).toFixed(1)),
          windSpeed: Math.round(Number(cur.wind_speed_10m ?? 0)),
          windDir: windDirLabel(Number(cur.wind_direction_10m ?? 0)),
          windScale: windScale(Number(cur.wind_speed_10m ?? 0)),
          code: Number(cur.weather_code ?? 0),
          text: curDesc.text,
          icon: curDesc.icon,
          isDay: cur.is_day !== 0,
          tempMax: dailyList[0]?.tempMax ?? Math.round(Number(cur.temperature_2m ?? 0)),
          tempMin: dailyList[0]?.tempMin ?? Math.round(Number(cur.temperature_2m ?? 0)),
          sunrise: sunriseRaw.includes('T') ? sunriseRaw.split('T')[1].slice(0, 5) : '06:30',
          sunset: sunsetRaw.includes('T') ? sunsetRaw.split('T')[1].slice(0, 5) : '18:00',
          aqi: aqi.value,
          aqiLevel: aqi.level,
          advice: aqi.advice,
        },
        hourly,
        daily: dailyList,
      };

      if (weatherCache.size >= 32) {
        const oldest = weatherCache.keys().next().value;
        if (oldest) weatherCache.delete(oldest);
      }
      weatherCache.set(cacheKey, { expiresAt: now + 15 * 60 * 1000, data: payload });
      return reply.header('Cache-Control', 'public, max-age=600').send(payload);
    } catch {
      return reply.status(502).send({ error: '拉取天气数据超时，请稍后重试' });
    }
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
