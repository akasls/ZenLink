import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import compress from '@fastify/compress';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'fs';
import { isIP } from 'net';
import crypto from 'crypto';
import { constants as zlibConstants } from 'zlib';

import dbHelper, { initDatabase, flushAndCloseDatabase, DATA_DIR } from './db/index.js';
import { seedDatabase, EPHEMERAL_INITIAL_PASSWORD_FILE } from './db/seed.js';
import {
  getCachedIndexHtml,
  setCachedIndexHtml,
  getCachedManifestJson,
  setCachedManifestJson,
} from './utils/cache.js';
import authRoutes from './routes/auth.js';
import bookmarkRoutes from './routes/bookmarks.js';
import categoryRoutes from './routes/categories.js';
import noteRoutes from './routes/notes.js';
import aiRoutes from './routes/ai.js';
import settingsRoutes from './routes/settings.js';
import shareRoutes from './routes/shares.js';
import imgbedRoutes from './routes/imgbed.js';
import reminderRoutes from './routes/reminders.js';
import backupRoutes, {
  startStorageCleanupScheduler,
  stopStorageCleanupScheduler,
  startAutoBackupScheduler,
  stopAutoBackupScheduler,
} from './routes/backup.js';
import clipboardRoutes, { closeAllClipboardSseConnections } from './routes/clipboard.js';
import logsRoutes from './routes/logs.js';
import apiKeysRoutes from './routes/api-keys.js';
import searchRoutes from './routes/search.js';
import snippetRoutes from './routes/snippets.js';
import mcpRoutes from './routes/mcp.js';
import openlistRoutes from './routes/openlist.js';
import bootstrapRoutes from './routes/bootstrap.js';
import pluginRoutes from './routes/plugins.js';
import ytmusicRoutes from './routes/ytmusic.js';
import cinemaRoutes from './routes/cinema.js';
import usersRoutes from './routes/users.js';
import automationsRoutes from './routes/automations.js';
import { startAutomationScheduler, stopAutomationScheduler } from './services/automation-service.js';
import { migratePlaintextSecretsAtRest } from './utils/crypto-at-rest.js';
import { recordSystemLog } from './services/system-log-service.js';
import { startReminderScheduler, stopReminderScheduler } from './services/reminder-service.js';
import { isSafeSvgDataUrl } from './services/settings-sanitizers.js';
import { createRateLimiter } from './utils/rate-limit.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// 初始化数据库（异步，需要加载 WASM）
await initDatabase();
const seedResult = seedDatabase();
migratePlaintextSecretsAtRest();

// 创建 Fastify 实例（收敛可信内网反代 IP，防 Slowloris 慢速连接，同时保留 SSE/AI 流式长连接能力）
const fastify = Fastify({
  logger: {
    level: process.env.NODE_ENV === 'test' ? 'error' : 'info',
  },
  trustProxy: ['127.0.0.1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '::1', 'fc00::/7'],
  connectionTimeout: 15_000,
  keepAliveTimeout: 65_000,
  requestTimeout: 0,
});

import { ZodError } from 'zod';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const GLOBAL_API_RATE_LIMIT = Math.max(120, Number(process.env.GLOBAL_API_RATE_LIMIT || 600));
const GLOBAL_API_RATE_MAX_ENTRIES = 5000;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00)/i;
const globalApiRateLimiter = createRateLimiter({
  maxEntries: GLOBAL_API_RATE_MAX_ENTRIES,
  defaultWindowMs: 60_000,
});

function hasSuspiciousDotSegments(pathStr: string): boolean {
  return (
    pathStr.includes('/../') ||
    pathStr.endsWith('/..') ||
    pathStr.includes('\\') ||
    pathStr.includes('\0') ||
    pathStr.includes('//') ||
    (pathStr.includes('/.') && pathStr.split('/').some((s) => s === '.' || s === '..'))
  );
}

function isIllegalRequestPath(pathname: string): boolean {
  if (hasSuspiciousDotSegments(pathname)) return true;
  const lower = pathname.toLowerCase();
  // 阻断编码空字节、编码反斜杠及编码点段穿越（同时保留单层 ..%2F 交由既有路由级防穿越测试处理）
  if (
    lower.includes('%00') ||
    lower.includes('%5c') ||
    lower.includes('%2e%2e') ||
    lower.includes('.%2e') ||
    lower.includes('%2e.')
  ) {
    return true;
  }
  if (lower.includes('%2e')) {
    const dotDecoded = pathname.replace(/%2e/gi, '.');
    if (dotDecoded.split('/').some((s) => s === '.' || s === '..')) return true;
  }
  // 多层解码阻断双重/三重编码穿越（%252e、%252f、%255c、%2500 等）
  let prev = pathname;
  for (let pass = 1; pass <= 3; pass++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(prev);
    } catch {
      if (pass === 1) return true;
      break;
    }
    if (decoded === prev) break;
    if (ENCODED_TRAVERSAL_RE.test(decoded)) return true;
    if (pass >= 2 && hasSuspiciousDotSegments(decoded)) return true;
    prev = decoded;
  }
  return false;
}

function isAllowedCrossOriginCheck(originOrReferer: string, request: any): boolean {
  let parsed: URL;
  try {
    parsed = new URL(originOrReferer);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (configuredOrigins.has(parsed.origin.toLowerCase())) return true;
  if (request.protocol === 'https' && parsed.protocol !== 'https:') return false;
  const { host: reqHost, hostname: reqHostname } = parseHostHeader(request.headers.host);
  const originHostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (reqHost && parsed.host.toLowerCase() === reqHost) return true;
  if (isDevOrTestEnv && isLoopbackHost(reqHostname) && isLoopbackHost(originHostname)) return true;
  return false;
}

// 全局路径穿越拦截、兜底 API 限流与 Cookie 写请求 CSRF 纵深防护
fastify.addHook('onRequest', async (request, reply) => {
  const rawUrl = request.raw.url || '';
  const pathname = rawUrl.split('?')[0];
  if (isIllegalRequestPath(pathname)) {
    return reply.status(400).send({ error: '非法路径请求' });
  }

  // 全局 API & WebDAV 兜底限流（每 IP 每分钟默认 600 次，防止未覆盖路由遭受扫库/慢速耗尽；健康检查与静态资源除外）
  if ((pathname.startsWith('/api/') && pathname !== '/api/health') || pathname === '/dav' || pathname.startsWith('/dav/')) {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    const decision = globalApiRateLimiter.consume(ip, GLOBAL_API_RATE_LIMIT, 60_000);
    reply.header('X-RateLimit-Limit', String(GLOBAL_API_RATE_LIMIT));
    reply.header('X-RateLimit-Remaining', String(decision.remaining));
    reply.header('X-RateLimit-Reset', String(Math.ceil(decision.resetAt / 1000)));
    if (!decision.allowed) {
      return reply
        .status(429)
        .header('Retry-After', String(decision.retryAfterSec))
        .send({ error: '请求过于频繁，请稍后再试' });
    }
  }

  // 纵深 CSRF 防护：仅携带 Cookie（无有效显式 Bearer / zlk_ API Key 头）的跨站写请求直接拒绝
  if (pathname.startsWith('/api/') && WRITE_METHODS.has(request.method.toUpperCase())) {
    const authHeader = typeof request.headers.authorization === 'string' ? request.headers.authorization.trim() : '';
    const apiKeyHeader = typeof request.headers['x-api-key'] === 'string' ? request.headers['x-api-key'].trim() : '';
    const hasExplicitAuth =
      (authHeader.startsWith('Bearer ') && authHeader.length > 7) ||
      apiKeyHeader.startsWith('zlk_');
    const rawCookie = String(request.headers.cookie || '');
    const hasSessionCookie = /(?:^|;\s*)(?:token|drive_share_[^=]+|share_access|clip_share_access)=/.test(rawCookie);
    if (!hasExplicitAuth && hasSessionCookie) {
      const fetchSite = String(request.headers['sec-fetch-site'] || '').trim().toLowerCase();
      if (fetchSite === 'cross-site') {
        return reply.status(403).send({ error: '跨站写入请求已被安全策略拦截' });
      }
      const origin = String(request.headers.origin || '').trim();
      const referer = String(request.headers.referer || '').trim();
      if (origin) {
        if (!isAllowedCrossOriginCheck(origin, request)) {
          return reply.status(403).send({ error: '跨站来源写入请求已被安全策略拦截' });
        }
      } else if (referer) {
        if (!isAllowedCrossOriginCheck(referer, request)) {
          return reply.status(403).send({ error: '跨站引荐写入请求已被安全策略拦截' });
        }
      } else if (fetchSite === 'same-site') {
        return reply.status(403).send({ error: '同站子域无来源写入请求已被安全策略拦截' });
      }
    }
  }
});

// 敏感/私有用户数据接口前缀：若路由未显式设置 Cache-Control，自动强制禁止代理与浏览器缓存
const NO_STORE_API_PREFIXES = [
  '/api/auth/',
  '/api/api-keys',
  '/api/backup',
  '/api/system-logs',
  '/api/storage',
  '/api/notes',
  '/api/note-categories',
  '/api/snippets',
  '/api/clipboard',
  '/api/reminders',
  '/api/mcp',
  '/api/plugins',
  '/api/openlist',
  '/api/imgbed',
  '/api/ai/settings',
  '/api/ytmusic/cookie',
];

// 全局现代安全标头（强化 CSP、HSTS、COOP、防嗅探、防点击劫持与敏感接口禁缓存）
fastify.addHook('onSend', async (request, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'SAMEORIGIN');
  reply.header('X-XSS-Protection', '1; mode=block');
  reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  reply.header('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  reply.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  reply.header('X-Permitted-Cross-Domain-Policies', 'none');
  if (!reply.hasHeader('content-security-policy')) {
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http: blob:; media-src 'self' https: http: blob:; connect-src 'self' ws: wss:; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self';"
    );
  }

  const reqPath = (request.raw.url || '').split('?')[0];
  if (
    reqPath.startsWith('/api/') &&
    !reply.hasHeader('cache-control') &&
    NO_STORE_API_PREFIXES.some((p) => reqPath.startsWith(p))
  ) {
    reply.header('Cache-Control', 'no-store');
    reply.header('Pragma', 'no-cache');
  }

  const isHttps = request.protocol === 'https';
  if (isHttps) {
    reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
});

// 全局异常处理：自动转换 Zod 参数验证错误为 400 状态码，默认脱敏 5xx 堆栈（仅开发/测试环境保留详情）
fastify.setErrorHandler((error, request, reply) => {
  if (error instanceof ZodError) {
    return reply.status(400).send({
      error: '参数验证失败',
      details: error.issues,
    });
  }
  const statusCode = (error as any)?.statusCode;
  const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
  if ((!statusCode || statusCode >= 500) && !isDevOrTest) {
    fastify.log.error(error);
    return reply.status(statusCode || 500).send({ error: '服务器内部错误' });
  }
  reply.send(error);
});

// 动态响应 Payload 压缩（Brotli 质量 4 / Gzip 6：兼顾高压缩率与亚毫秒级低 CPU 延迟）
await fastify.register(compress, {
  global: true,
  threshold: 1024,
  brotliOptions: {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
    },
  },
  zlibOptions: {
    level: 6,
  },
});

// CORS 配置：严格来源白名单，生产/域名部署下禁止向环回源反射凭据，且固定允许请求头白名单防预检头反射
const isDevOrTestEnv =
  process.env.NODE_ENV === 'development' ||
  process.env.NODE_ENV === 'test' ||
  (!process.env.NODE_ENV && !process.env.APP_URL);

const configuredOrigins = new Set<string>();
if (process.env.ORIGIN) {
  try {
    configuredOrigins.add(new URL(process.env.ORIGIN).origin.toLowerCase());
  } catch {}
}
if (process.env.APP_URL) {
  try {
    configuredOrigins.add(new URL(process.env.APP_URL).origin.toLowerCase());
  } catch {}
}

function isLoopbackHost(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

function parseHostHeader(rawHost: string | undefined): { host: string; hostname: string } {
  const h = (rawHost || '').trim().toLowerCase();
  if (!h || /[@/\\?#\s\x00-\x1f\x7f]/.test(h)) return { host: '', hostname: '' };
  try {
    const parsed = new URL(`http://${h}`);
    return { host: parsed.host.toLowerCase(), hostname: parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase() };
  } catch {
    return { host: '', hostname: '' };
  }
}

const CORS_COMMON_OPTIONS = {
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-API-Key'],
  maxAge: 86400,
};

await fastify.register(cors, {
  delegator: (req, cb) => {
    const origin = req.headers.origin;
    if (!origin) {
      return cb(null, { ...CORS_COMMON_OPTIONS, origin: true, credentials: true });
    }

    // 浏览器扩展仅使用 Authorization: Bearer，不放行 Cookie 凭据，防止第三方恶意扩展利用 Cookie
    if (origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')) {
      return cb(null, { ...CORS_COMMON_OPTIONS, origin: true, credentials: false });
    }

    if (configuredOrigins.has(origin.toLowerCase())) {
      return cb(null, { ...CORS_COMMON_OPTIONS, origin: true, credentials: true });
    }

    try {
      const parsed = new URL(origin);
      const originHostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      const { host: reqHost, hostname: reqHostname } = parseHostHeader(req.headers.host);

      // 严格同 Host（含端口，兼容 IPv6）访问放行
      if (reqHost && parsed.host.toLowerCase() === reqHost) {
        return cb(null, { ...CORS_COMMON_OPTIONS, origin: true, credentials: true });
      }

      // 环回 Origin 仅在本地开发/测试环境且当前请求本身发往环回主机时放行，线上域名绝不向 localhost/127.0.0.1/[::1] 反射凭据
      if (isDevOrTestEnv && isLoopbackHost(reqHostname) && isLoopbackHost(originHostname)) {
        return cb(null, { ...CORS_COMMON_OPTIONS, origin: true, credentials: true });
      }
    } catch {}

    // 拦截任何未授权第三方外部跨域请求（包括任意外部恶意 IP 及生产环境下的环回源）
    cb(null, { ...CORS_COMMON_OPTIONS, origin: false, credentials: false });
  },
  ...CORS_COMMON_OPTIONS,
  credentials: true,
});

// Cookie 支持：用于静态资源与附件鉴权
await fastify.register(cookie);

// JWT 密钥自动安全管理：优先读取环境变量；若未提供则在持久化数据卷 (server/data) 中自动生成并存储
let jwtSecret = process.env.JWT_SECRET?.trim();
if (!jwtSecret || jwtSecret === 'zenlink-dev-secret-change-in-production') {
  const dataDir = DATA_DIR;
  const legacyDataDir = join(__dirname, '../../data');
  const secretFile = join(dataDir, '.jwt_secret');
  const legacySecretFile = join(legacyDataDir, '.jwt_secret');
  try {
    if (!existsSync(dataDir)) {
      mkdirSync(dataDir, { recursive: true });
    }
    if (existsSync(secretFile)) {
      jwtSecret = readFileSync(secretFile, 'utf-8').trim();
      try { chmodSync(secretFile, 0o600); } catch {}
    } else if (existsSync(legacySecretFile)) {
      jwtSecret = readFileSync(legacySecretFile, 'utf-8').trim();
      try {
        writeFileSync(secretFile, jwtSecret, { mode: 0o600 });
      } catch {}
    } else {
      jwtSecret = crypto.randomBytes(32).toString('hex');
      try {
        writeFileSync(secretFile, jwtSecret, { mode: 0o600 });
        console.log('🔐 [安全配置] 已自动生成并在持久化数据卷中安全保存强随机 JWT_SECRET (用户无需手动配置)');
      } catch {}
    }
  } catch {
    jwtSecret = crypto.randomBytes(32).toString('hex');
  }
}

await fastify.register(jwt, {
  secret: jwtSecret,
});

await fastify.register(multipart, {
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

// 轻量健康检查接口（仅校验 DB 连通性，零版本/路径/配置暴露，供 Docker HEALTHCHECK 与外部探活使用）
fastify.get('/api/health', async (_request, reply) => {
  try {
    dbHelper.get('SELECT 1 AS ok');
    return reply.header('Cache-Control', 'no-store').send({ status: 'ok' });
  } catch {
    return reply.status(503).header('Cache-Control', 'no-store').send({ status: 'error' });
  }
});

// 注册路由
await fastify.register(authRoutes);
await fastify.register(bookmarkRoutes);
await fastify.register(categoryRoutes);
await fastify.register(noteRoutes);
await fastify.register(aiRoutes);
await fastify.register(settingsRoutes);
await fastify.register(shareRoutes);
await fastify.register(imgbedRoutes);
await fastify.register(reminderRoutes);
await fastify.register(backupRoutes);
await fastify.register(clipboardRoutes);
await fastify.register(logsRoutes);
await fastify.register(apiKeysRoutes);
await fastify.register(searchRoutes);
await fastify.register(snippetRoutes);
await fastify.register(mcpRoutes);
await fastify.register(openlistRoutes);
await fastify.register(bootstrapRoutes);
await fastify.register(pluginRoutes);
await fastify.register(ytmusicRoutes);
await fastify.register(cinemaRoutes);
await fastify.register(usersRoutes);
await fastify.register(automationsRoutes);

function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeAssetUrl(url: string): boolean {
  const u = (url || '').trim();
  if (!u || /[\x00-\x1f\x7f"'<>\\]/.test(u)) return false;
  if (u.startsWith('/')) return !u.startsWith('//');
  if (/^https?:\/\//i.test(u)) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=]+$/i.test(u)) {
    return true;
  }
  if (/^data:image\/svg\+xml;base64,/i.test(u)) {
    return isSafeSvgDataUrl(u);
  }
  return false;
}

// 生产环境：提供前端静态文件与高性能缓存，并动态注入自定义网站标题、描述与 Favicon
const clientDist = join(__dirname, '../../client/dist');
if (existsSync(clientDist)) {
  const indexPath = join(clientDist, 'index.html');
  const rawIndexTemplate = existsSync(indexPath) ? readFileSync(indexPath, 'utf-8') : '';
  const manifestPath = join(clientDist, 'manifest.webmanifest');
  const rawManifestTemplate = existsSync(manifestPath) ? readFileSync(manifestPath, 'utf-8') : '{}';

  function getRenderedIndexHtml(): string {
    const cached = getCachedIndexHtml();
    if (cached !== null) return cached;
    if (!rawIndexTemplate) return '';
    let html = rawIndexTemplate;

    try {
      const rows = dbHelper.all('SELECT key, value FROM system_settings');
      const settings: Record<string, string> = {};
      for (const r of rows) settings[r.key] = r.value;

      const rawSiteName = settings.site_name || 'ZenLink';
      const rawSiteDesc = settings.site_desc || '简洁高效的个人网址导航与知识工作台';
      const rawSiteLogo = settings.site_logo || '';

      const safeName = escapeHtmlAttr(rawSiteName);
      const safeDesc = escapeHtmlAttr(rawSiteDesc);

      // 动态注入标题与描述（严格转义并采用函数替换避免 $ 占位符注入）
      html = html.replace(/<title>.*?<\/title>/i, () => `<title>${safeName} · ${safeDesc}</title>`);
      html = html.replace(/(<meta\s+name=["']description["']\s+content=["']).*?(["'])/i, (_, p1, p2) => `${p1}${safeName} - ${safeDesc}${p2}`);
      html = html.replace(/(<meta\s+name=["']application-name["']\s+content=["']).*?(["'])/i, (_, p1, p2) => `${p1}${safeName}${p2}`);
      html = html.replace(/(<meta\s+name=["']apple-mobile-web-app-title["']\s+content=["']).*?(["'])/i, (_, p1, p2) => `${p1}${safeName}${p2}`);

      if (rawSiteLogo && isSafeAssetUrl(rawSiteLogo)) {
        const safeLogo = escapeHtmlAttr(rawSiteLogo.trim());
        html = html.replace(/(<link\s+[^>]*rel=["'][^"']*icon[^"']*["'][^>]*href=["']).*?(["'])/gi, (_, p1, p2) => `${p1}${safeLogo}${p2}`);
        html = html.replace(/(<link\s+[^>]*rel=["'][^"']*apple-touch-icon[^"']*["'][^>]*href=["']).*?(["'])/gi, (_, p1, p2) => `${p1}${safeLogo}${p2}`);
        if (!rawSiteLogo.endsWith('.svg') && !rawSiteLogo.includes('image/svg')) {
          html = html.replace(/type=["']image\/svg\+xml["']/gi, '');
        }
      }

      // 动态匹配首屏壁纸 preload，避免切换为 Bing/纯色/其他预设时浪费 117KB 请求并触发 unused preload 警告
      const LOCAL_WEBP_PRESETS = new Set([
        'alpine-dawn',
        'ghibli-forest',
        'aurora-fjord',
        'twilight-bay',
        'golden-dunes',
        'morning-mist',
      ]);
      let preloadPresetId: string | null = 'alpine-dawn';
      if (settings.wallpaper_config) {
        try {
          const wp = JSON.parse(settings.wallpaper_config) as { mode?: unknown; presetId?: unknown };
          if (wp && typeof wp === 'object') {
            if (wp.mode === 'preset' && typeof wp.presetId === 'string' && LOCAL_WEBP_PRESETS.has(wp.presetId)) {
              preloadPresetId = wp.presetId;
            } else {
              preloadPresetId = null;
            }
          }
        } catch {
          preloadPresetId = null;
        }
      }
      const preloadTagRe = /[ \t]*<link\s+[^>]*rel=["']preload["'][^>]*href=["']\/wallpapers\/alpine-dawn\.webp["'][^>]*\/?>\r?\n?/i;
      if (preloadPresetId) {
        html = html.replace(
          preloadTagRe,
          (match) => match.replace('/wallpapers/alpine-dawn.webp', `/wallpapers/${preloadPresetId}.webp`)
        );
      } else {
        html = html.replace(preloadTagRe, '');
      }
    } catch {}

    setCachedIndexHtml(html);
    return html;
  }

  // 动态返回 PWA manifest 保证名称与简介一致（带内存热缓存）
  fastify.get('/manifest.webmanifest', async (request, reply) => {
    let manifestJson = getCachedManifestJson();
    if (manifestJson === null) {
      let manifest: any = {};
      try { manifest = JSON.parse(rawManifestTemplate); } catch {}
      try {
        const rows = dbHelper.all('SELECT key, value FROM system_settings');
        const settings: Record<string, string> = {};
        for (const r of rows) settings[r.key] = r.value;
        if (settings.site_name) {
          manifest.name = settings.site_name;
          manifest.short_name = settings.site_name;
        }
        if (settings.site_desc) {
          manifest.description = settings.site_desc;
        }
      } catch {}
      manifestJson = JSON.stringify(manifest);
      setCachedManifestJson(manifestJson);
    }
    return reply.type('application/manifest+json; charset=utf-8').header('Cache-Control', 'public, max-age=60').send(manifestJson);
  });

  // 根路径动态注入返回
  fastify.get('/', async (request, reply) => {
    return reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-cache, no-store, must-revalidate')
      .send(getRenderedIndexHtml());
  });

  await fastify.register(fastifyStatic, {
    root: clientDist,
    prefix: '/',
    wildcard: true,
    preCompressed: true,
    setHeaders: (reply, path) => {
      if (path.includes('assets') || path.includes('/assets/')) {
        reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (path.includes('wallpapers')) {
        reply.header('Cache-Control', 'public, max-age=2592000, immutable');
      } else if (path.endsWith('theme-init.js')) {
        reply.header('Cache-Control', 'public, max-age=86400');
      } else if (path.endsWith('sw.js') || path.includes('workbox') || path.endsWith('index.html')) {
        reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (path.endsWith('.webmanifest') || path.endsWith('manifest.json')) {
        reply.header('Cache-Control', 'public, max-age=60');
        reply.header('Content-Type', 'application/manifest+json; charset=utf-8');
      }
    },
  });

  // SPA fallback: 仅对 GET/HEAD 的前端页面路由回退 index.html，非 GET/HEAD 返回 405，/api/、/dav 与静态文件扩展名返回 404
  fastify.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split('?')[0];
    const hasFileExt = /\.[a-z0-9]{1,10}$/i.test(pathname);
    if (!request.url.startsWith('/api/') && pathname !== '/dav' && !pathname.startsWith('/dav/') && !hasFileExt) {
      if (request.method === 'GET' || request.method === 'HEAD') {
        return reply
          .type('text/html; charset=utf-8')
          .header('Cache-Control', 'no-cache, no-store, must-revalidate')
          .send(getRenderedIndexHtml());
      }
      return reply.status(405).header('Allow', 'GET, HEAD').send({ error: 'Method Not Allowed' });
    }
    reply.status(404).send({ error: 'Not Found' });
  });
}

// 优雅停机：防重入、关闭 SSE 与排空在途请求（5 秒强退兜底），确保数据库完整落盘
let isShuttingDownProcess = false;
const handleShutdown = async () => {
  if (isShuttingDownProcess) return;
  isShuttingDownProcess = true;
  console.log('\n🛑 正在排空请求、持久化数据库并优雅关闭服务...');
  const forceTimer = setTimeout(() => {
    try {
      flushAndCloseDatabase();
    } catch {}
    process.exit(0);
  }, 5000);
  forceTimer.unref();

  stopReminderScheduler();
  stopStorageCleanupScheduler();
  stopAutoBackupScheduler();
  stopAutomationScheduler();
  closeAllClipboardSseConnections();
  try {
    await fastify.close();
  } catch {}
  clearTimeout(forceTimer);
  flushAndCloseDatabase();
  process.exit(0);
};
process.on('SIGINT', () => { void handleShutdown(); });
process.on('SIGTERM', () => { void handleShutdown(); });

process.on('uncaughtException', (err) => {
  console.error('🚨 [uncaughtException]', err);
  try {
    flushAndCloseDatabase();
  } catch {}
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error('🚨 [unhandledRejection]', reason);
});

// 启动服务器
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

if (process.env.NODE_ENV !== 'test') {
  try {
    startReminderScheduler();
    startStorageCleanupScheduler();
    startAutoBackupScheduler();
    startAutomationScheduler();
    await fastify.listen({ port: PORT, host: HOST });
    recordSystemLog({
      category: 'runtime',
      level: 'info',
      action: 'server_start',
      title: `服务已启动 (${HOST}:${PORT})`,
      detail: `数据库位置: ${DATA_DIR}/zenlink.db`,
    });
    console.log(`\n🚀 ZenLink Server 运行在 http://localhost:${PORT}`);
    console.log(`📁 数据库位置: ${DATA_DIR}/zenlink.db`);
    if (seedResult.initialAdminPassword) {
      console.log('\n================================================================');
      console.log('🔐 [首次启动] 已自动生成随机初始管理员密码（未写入挂载目录，防止泄露）：');
      console.log('👤 用户名: admin');
      console.log(`🔑 初始管理员密码: ${seedResult.initialAdminPassword}`);
      console.log(`📋 容器内临时读取: docker exec zenlink cat ${EPHEMERAL_INITIAL_PASSWORD_FILE}`);
      console.log('⚠️  请立即登录后台修改密码（改密后临时密码文件将自动销毁）');
      console.log('================================================================\n');
    } else {
      console.log('');
    }
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

export { fastify };
