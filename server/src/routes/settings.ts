import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { createReadStream } from 'fs';
import { mkdir, stat, writeFile } from 'fs/promises';
import { join } from 'path';
import crypto from 'crypto';
import { dbHelper, saveDatabase, DATA_DIR } from '../db/index.js';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { getStorageSettings, saveStorageSettings, testR2Connection } from '../utils/s3.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion } from '../utils/cache.js';
import { fetchCityWeather, fetchWeatherByCoords, fetchWeatherByIp, WeatherServiceError } from '../services/weather-service.js';
import {
  detectWallpaperImageType,
  getBingWallpapers,
  getBingWallpaperImage,
  BingWallpaperError,
} from '../services/bing-wallpaper-service.js';
import { safeFetch, getBoundedResponseBuffer } from '../services/meta-scraper.js';
import {
  isSafeImageSettingUrl,
  DEFAULT_SIDEBAR_ORDER,
  DEFAULT_SEARCH_ENGINES_JSON,
  DEFAULT_WALLPAPER_CONFIG_JSON,
  sanitizeSearchEngines,
  sanitizeSidebarModuleOrder,
  sanitizeWallpaperConfig,
  sanitizeDesktopLayout,
  sanitizeEnabledPlugins,
} from '../services/settings-sanitizers.js';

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
  ytmusic_public_enabled: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
  cinema_public_enabled: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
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
      ytmusic_public_enabled: 'true',
      cinema_public_enabled: 'true',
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
      ytmusic_public_enabled,
      cinema_public_enabled,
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
    if (ytmusic_public_enabled !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['ytmusic_public_enabled', String(ytmusic_public_enabled)]);
    }
    if (cinema_public_enabled !== undefined) {
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['cinema_public_enabled', String(cinema_public_enabled)]);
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

  // 2.1.5 下载并本地缓存第三方壁纸（SSRF 安全校验 + 魔数校验 + SHA-256 去重，加速切换）
  const cacheWallpaperSchema = z.object({
    url: z.string().trim().max(2048).optional(),
    bingIndex: z.number().int().min(0).max(7).optional(),
  });

  fastify.post('/api/settings/wallpaper/cache', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = cacheWallpaperSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数不合法' });
    }
    const { url, bingIndex } = parsed.data;
    if (bingIndex === undefined && !url) {
      return reply.status(400).send({ error: '请提供壁纸 URL 或 Bing 索引' });
    }

    const findExisting = async (hashPrefix: string): Promise<string | null> => {
      for (const ext of ['jpg', 'webp', 'png', 'gif', 'jpeg']) {
        const candidate = `${hashPrefix}.${ext}`;
        try {
          await stat(join(WALLPAPER_DIR, candidate));
          return candidate;
        } catch {
          // continue
        }
      }
      return null;
    };

    try {
      await mkdir(WALLPAPER_DIR, { recursive: true });

      if (bingIndex !== undefined) {
        const dayStamp = new Date().toISOString().slice(0, 10);
        const hash = crypto.createHash('sha256').update(`bing:${dayStamp}:${bingIndex}`).digest('hex').slice(0, 32);
        const existing = await findExisting(hash);
        if (existing) {
          return reply.send({ success: true, url: `/api/settings/wallpaper/${existing}`, cached: true });
        }
        const { buf } = await getBingWallpaperImage(String(bingIndex), false);
        const detected = detectWallpaperImageType(buf);
        if (!detected) {
          return reply.status(400).send({ error: 'Bing 壁纸格式校验失败' });
        }
        const filename = `${hash}.${detected.ext}`;
        await writeFile(join(WALLPAPER_DIR, filename), buf);
        return reply.send({
          success: true,
          url: `/api/settings/wallpaper/${filename}`,
          mime: detected.mime,
          size: buf.length,
          cached: false,
        });
      }

      const targetUrl = (url || '').trim();
      if (!/^https?:\/\//i.test(targetUrl)) {
        return reply.status(400).send({ error: '仅支持缓存 HTTP/HTTPS 远程壁纸' });
      }
      const hash = crypto.createHash('sha256').update(`remote:${targetUrl}`).digest('hex').slice(0, 32);
      const existing = await findExisting(hash);
      if (existing) {
        return reply.send({ success: true, url: `/api/settings/wallpaper/${existing}`, cached: true });
      }

      const res = await safeFetch(targetUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        return reply.status(502).send({ error: `拉取壁纸失败（HTTP ${res.status}）` });
      }
      const buf = await getBoundedResponseBuffer(res, 10 * 1024 * 1024);
      const detected = detectWallpaperImageType(buf);
      if (!detected) {
        return reply.status(400).send({ error: '目标链接不是有效的图片格式' });
      }
      const filename = `${hash}.${detected.ext}`;
      await writeFile(join(WALLPAPER_DIR, filename), buf);
      return reply.send({
        success: true,
        url: `/api/settings/wallpaper/${filename}`,
        mime: detected.mime,
        size: buf.length,
        cached: false,
      });
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (/SSRF|私有|内网|协议|地址|非法|Blocked/i.test(msg)) {
        return reply.status(400).send({ error: msg || '禁止访问该壁纸地址' });
      }
      if (err instanceof BingWallpaperError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      return reply.status(502).send({ error: '缓存壁纸到本地失败，请稍后重试' });
    }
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
    let etag: string;
    let fileSize = 0;
    try {
      const st = await stat(filePath);
      fileSize = st.size;
      etag = `W/"wp-${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return reply.status(404).send({ error: '壁纸不存在' });
      }
      return reply.status(500).send({ error: '读取壁纸失败' });
    }
    reply
      .header('ETag', etag)
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff');
    if (request.headers['if-none-match'] === etag) {
      return reply.status(304).send();
    }
    return reply
      .header('Content-Type', mimeMap[ext || ''] || 'application/octet-stream')
      .header('Content-Length', String(fileSize))
      .send(createReadStream(filePath));
  });

  // 2.3 Bing 每日壁纸列表与同源代理（已抽离至 services/bing-wallpaper-service.ts）
  fastify.get('/api/settings/wallpapers/bing', async (_request: FastifyRequest, reply: FastifyReply) => {
    const items = await getBingWallpapers();
    const cacheHeader = items.length > 0 ? 'public, max-age=1800' : 'no-store';
    return reply.header('Cache-Control', cacheHeader).send({ items });
  });

  fastify.get('/api/settings/wallpapers/bing-image/:index', async (request: FastifyRequest, reply: FastifyReply) => {
    const { index } = request.params as { index?: string };
    const { thumb } = request.query as { thumb?: string };
    try {
      const { buf, mime } = await getBingWallpaperImage(index, thumb === '1');
      const etag = `W/"bing-${buf.length.toString(16)}-${crypto.createHash('sha1').update(buf.subarray(0, 4096)).digest('hex').slice(0, 12)}"`;
      reply
        .header('ETag', etag)
        .header('Cache-Control', 'public, max-age=7200')
        .header('X-Content-Type-Options', 'nosniff');
      if (request.headers['if-none-match'] === etag) {
        return reply.status(304).send();
      }
      return reply
        .header('Content-Type', mime)
        .send(buf);
    } catch (err) {
      if (err instanceof BingWallpaperError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      return reply.status(502).send({ error: '拉取 Bing 壁纸超时' });
    }
  });

  const weatherRateMap = new Map<string, { count: number; resetAt: number }>();
  const weatherForceCooldownMap = new Map<string, number>();
  const weatherRateCleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of weatherRateMap.entries()) {
      if (v.resetAt <= now) weatherRateMap.delete(k);
    }
    for (const [k, exp] of weatherForceCooldownMap.entries()) {
      if (exp <= now) weatherForceCooldownMap.delete(k);
    }
  }, 60_000);
  weatherRateCleanup.unref();

  // 2.6 天气数据安全代理（Open-Meteo 免费公开源，已抽离至 services/weather-service.ts）
  fastify.get('/api/settings/weather', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    const now = Date.now();
    if (weatherRateMap.size > 2000) weatherRateMap.clear();
    const rateRec = weatherRateMap.get(ip);
    if (!rateRec || rateRec.resetAt <= now) {
      weatherRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    } else if (rateRec.count >= 30) {
      return reply.status(429).header('Retry-After', '60').send({ error: '天气查询过于频繁，请稍后再试' });
    } else {
      rateRec.count++;
    }

    const q = (request.query || {}) as { city?: string; lat?: string; lon?: string; auto?: string; force?: string };
    let force = q.force === '1' || q.force === 'true';
    if (force && !request.user) {
      const nextAllowed = weatherForceCooldownMap.get(ip) || 0;
      if (nextAllowed > now) {
        force = false;
      } else {
        if (weatherForceCooldownMap.size > 2000) weatherForceCooldownMap.clear();
        weatherForceCooldownMap.set(ip, now + 60_000);
      }
    }
    try {
      if (q.auto === '1' || q.auto === 'true') {
        const clientIp = String(request.ip || '').trim();
        const payload = await fetchWeatherByIp(clientIp, force);
        return reply.header('Cache-Control', force ? 'no-cache' : 'private, max-age=600').send(payload);
      }
      if (q.lat !== undefined && q.lon !== undefined && q.lat !== '' && q.lon !== '') {
        const payload = await fetchWeatherByCoords(Number(q.lat), Number(q.lon));
        return reply.header('Cache-Control', 'public, max-age=600').send(payload);
      }
      const cityRaw = (q.city || '北京').trim();
      const payload = await fetchCityWeather(cityRaw, force);
      return reply.header('Cache-Control', force ? 'no-cache' : 'public, max-age=600').send(payload);
    } catch (err) {
      if (err instanceof WeatherServiceError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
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
