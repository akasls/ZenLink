import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import * as cheerio from 'cheerio';
import { join, dirname, resolve, basename } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, mkdirSync, readdirSync, promises as fsPromises } from 'fs';
import crypto from 'crypto';
import dbHelper, { saveDatabase, getTrashRetentionDays, DATA_DIR } from '../db/index.js';
import { requireAuth, optionalAuth, verifyToken } from '../middleware/auth.js';
import { fetchSiteMeta, checkUrlStatus, isSafeUrl, isSafeUrlAsync, safeFetch, getBoundedResponseBuffer, getBoundedResponseText } from '../services/meta-scraper.js';
import { bumpCacheVersion, buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { decryptAtRest } from '../utils/crypto-at-rest.js';
import { getRawNotifySettings, sendTelegramPush, sendBarkPush } from '../services/reminder-service.js';
import { recordSystemLog } from '../services/system-log-service.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FAVICON_DIR = process.env.ZENLINK_DATA_DIR
  ? resolve(DATA_DIR, 'favicons')
  : (existsSync(resolve(__dirname, '../../data/favicons'))
    ? resolve(__dirname, '../../data/favicons')
    : (existsSync(resolve(__dirname, '../../../data/favicons'))
      ? resolve(__dirname, '../../../data/favicons')
      : resolve(__dirname, '../../data/favicons')));
if (!existsSync(FAVICON_DIR)) {
  mkdirSync(FAVICON_DIR, { recursive: true });
}
const PRIVATE_FAVICON_DIR = resolve(FAVICON_DIR, '../favicons_private');
if (!existsSync(PRIVATE_FAVICON_DIR)) {
  mkdirSync(PRIVATE_FAVICON_DIR, { recursive: true });
}

export default async function bookmarkRoutes(fastify: FastifyInstance): Promise<void> {
  // ==================== 本地永久持久化 Favicon 图标体系 ====================
  const AVATAR_COLORS = [
    '#f1404b', '#3b82f6', '#10b981', '#8b5cf6', '#f59e0b',
    '#06b6d4', '#ec4899', '#6366f1', '#14b8a6', '#f97316'
  ];

  function getAvatarSvg(char: string, strForColor: string): Buffer {
    let hash = 0;
    for (let i = 0; i < strForColor.length; i++) {
      hash = strForColor.charCodeAt(i) + ((hash << 5) - hash);
    }
    const color = AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
    const rawChar = (char || 'Z').trim().charAt(0).toUpperCase();
    const displayChar = rawChar
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${color}"/><text x="32" y="32" dominant-baseline="central" text-anchor="middle" font-size="28" font-family="system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-weight="600" fill="#ffffff">${displayChar}</text></svg>`;
    return Buffer.from(svg, 'utf-8');
  }

  function isGeneratedFallbackSvg(buf: Buffer, contentType: string): boolean {
    if (!contentType.includes('svg') || buf.length > 1024) return false;
    const head = buf.subarray(0, 120).toString('utf-8');
    return head.startsWith(
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="'
    );
  }

  function getFaviconKey(url?: string, domain?: string, icon?: string): string {
    const str = (domain || url || icon || 'default').toLowerCase().trim();
    return crypto.createHash('md5').update(str).digest('hex');
  }

  const MAX_DISK_FAVICONS = 5000;
  const MAX_MEM_FAVICONS = 500;
  const MAX_MEM_FAVICON_BYTES = 8 * 1024 * 1024;
  const faviconDiskIndex = new Map<string, string>();
  const privateFaviconDiskIndex = new Map<string, string>();
  const faviconMemCache = new Map<string, { buffer: Buffer; contentType: string; filename: string; etag: string }>();
  let faviconMemCacheBytes = 0;
  const inFlightFaviconFetches = new Map<string, Promise<{ buffer: Buffer; contentType: string; filename: string }>>();

  function computeFaviconEtag(buffer: Buffer): string {
    const h = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16);
    return `W/"fav-${h}"`;
  }

  function getMemFavicon(cacheKey: string) {
    const hit = faviconMemCache.get(cacheKey);
    if (!hit) return null;
    // LRU touch
    faviconMemCache.delete(cacheKey);
    faviconMemCache.set(cacheKey, hit);
    return hit;
  }

  function setMemFavicon(cacheKey: string, item: { buffer: Buffer; contentType: string; filename: string }) {
    if (item.buffer.length > 512 * 1024) return;
    const prev = faviconMemCache.get(cacheKey);
    if (prev) {
      faviconMemCacheBytes -= prev.buffer.length;
      faviconMemCache.delete(cacheKey);
    }
    const entry = { ...item, etag: computeFaviconEtag(item.buffer) };
    while (
      faviconMemCache.size > 0 &&
      (faviconMemCache.size >= MAX_MEM_FAVICONS || faviconMemCacheBytes + entry.buffer.length > MAX_MEM_FAVICON_BYTES)
    ) {
      const oldestKey = faviconMemCache.keys().next().value;
      if (!oldestKey) break;
      const oldestVal = faviconMemCache.get(oldestKey);
      if (oldestVal) faviconMemCacheBytes -= oldestVal.buffer.length;
      faviconMemCache.delete(oldestKey);
    }
    faviconMemCache.set(cacheKey, entry);
    faviconMemCacheBytes += entry.buffer.length;
  }

  // 启动时扫描一次磁盘缓存目录建立 O(1) 内存索引，避免每次未命中串行探测文件系统
  try {
    if (existsSync(FAVICON_DIR)) {
      for (const fname of readdirSync(FAVICON_DIR)) {
        const dotIdx = fname.lastIndexOf('.');
        if (dotIdx > 0) {
          faviconDiskIndex.set(fname.slice(0, dotIdx), fname);
        }
      }
    }
    if (existsSync(PRIVATE_FAVICON_DIR)) {
      for (const fname of readdirSync(PRIVATE_FAVICON_DIR)) {
        const dotIdx = fname.lastIndexOf('.');
        if (dotIdx > 0) {
          privateFaviconDiskIndex.set(fname.slice(0, dotIdx), fname);
        }
      }
    }
  } catch {}

  function contentTypeFromExt(ext: string): string {
    const e = ext.toLowerCase();
    if (e === '.svg' || e === 'svg') return 'image/svg+xml';
    if (e === '.ico' || e === 'ico') return 'image/x-icon';
    if (e === '.webp' || e === 'webp') return 'image/webp';
    if (e === '.jpg' || e === 'jpg' || e === '.jpeg' || e === 'jpeg') return 'image/jpeg';
    return 'image/png';
  }

  function extFromContentType(contentType: string): string {
    if (contentType.includes('svg')) return '.svg';
    if (contentType.includes('icon') || contentType.includes('ico')) return '.ico';
    if (contentType.includes('webp')) return '.webp';
    if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg';
    return '.png';
  }

  function extractNormalizedHost(rawUrl?: string): string {
    if (!rawUrl) return '';
    try {
      const trimmed = rawUrl.trim();
      const u = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      return new URL(u).hostname.toLowerCase().replace(/\.$/, '');
    } catch {
      return '';
    }
  }

  // 公开书签精确主机名、合法自定义图标与公开图标 Key 索引（按版本缓存，严格排除私有书签与私有分类下书签）
  interface PublicBookmarkIndex {
    version: string;
    publicHosts: Set<string>;
    publicCustomIcons: Set<string>;
    publicFaviconKeys: Set<string>;
  }
  let cachedPublicIndex: PublicBookmarkIndex | null = null;

  function getPublicBookmarkIndex(): PublicBookmarkIndex {
    const ver = `${getCacheVersion('bookmarks')}:${getCacheVersion('categories')}`;
    if (cachedPublicIndex && cachedPublicIndex.version === ver) {
      return cachedPublicIndex;
    }

    const publicHosts = new Set<string>();
    const publicCustomIcons = new Set<string>();
    const publicFaviconKeys = new Set<string>();

    const rows = dbHelper.all(
      `SELECT b.url, b.favicon
       FROM bookmarks b
       LEFT JOIN categories c ON b.category_id = c.id
       LEFT JOIN categories p ON c.parent_id = p.id
       WHERE b.deleted_at IS NULL
         AND b.is_private = 0
         AND COALESCE(c.is_private, 0) = 0
         AND COALESCE(p.is_private, 0) = 0`
    );

    for (const row of rows) {
      const host = extractNormalizedHost(row.url);
      const fav = typeof row.favicon === 'string' ? row.favicon.trim() : '';
      if (host) {
        publicHosts.add(host);
        publicFaviconKeys.add(getFaviconKey('', host, ''));
      }
      if (fav && /^https?:\/\//i.test(fav)) {
        publicCustomIcons.add(fav);
      }
      if (row.url || host || fav) {
        publicFaviconKeys.add(getFaviconKey(row.url || '', host, fav));
      }
    }

    cachedPublicIndex = { version: ver, publicHosts, publicCustomIcons, publicFaviconKeys };
    return cachedPublicIndex;
  }

  async function getDiskFavicon(key: string, isPrivateScope = false): Promise<{ buffer: Buffer; contentType: string; filename: string; etag: string } | null> {
    const memKey = `${isPrivateScope ? 'priv' : 'pub'}:${key}`;
    const memHit = getMemFavicon(memKey);
    if (memHit) return memHit;

    const targetDir = isPrivateScope ? PRIVATE_FAVICON_DIR : FAVICON_DIR;
    const targetIndex = isPrivateScope ? privateFaviconDiskIndex : faviconDiskIndex;
    const indexedFilename = targetIndex.get(key);
    if (indexedFilename) {
      const filePath = join(targetDir, indexedFilename);
      try {
        const buffer = await fsPromises.readFile(filePath);
        if (buffer.length > 0) {
          const ext = indexedFilename.slice(indexedFilename.lastIndexOf('.'));
          const item = { buffer, contentType: contentTypeFromExt(ext), filename: indexedFilename };
          setMemFavicon(memKey, item);
          return { ...item, etag: computeFaviconEtag(buffer) };
        }
      } catch {
        targetIndex.delete(key);
      }
      return null;
    }
    return null;
  }

  async function saveDiskFavicon(key: string, buffer: Buffer, contentType: string, isPrivateScope = false): Promise<string> {
    try {
      const targetDir = isPrivateScope ? PRIVATE_FAVICON_DIR : FAVICON_DIR;
      const targetIndex = isPrivateScope ? privateFaviconDiskIndex : faviconDiskIndex;
      // 超出磁盘缓存条数上限时跳过落盘，防止恶意/意外撑爆磁盘空间
      if (targetIndex.size >= MAX_DISK_FAVICONS && !targetIndex.has(key)) {
        return '';
      }
      if (!existsSync(targetDir)) {
        await fsPromises.mkdir(targetDir, { recursive: true });
      }
      const ext = extFromContentType(contentType);
      const filename = `${key}${ext}`;
      const filePath = join(targetDir, filename);
      await fsPromises.writeFile(filePath, buffer);
      targetIndex.set(key, filename);
      setMemFavicon(`${isPrivateScope ? 'priv' : 'pub'}:${key}`, { buffer, contentType, filename });
      return isPrivateScope ? '' : `/api/favicon/${filename}`;
    } catch {
      return '';
    }
  }

  async function fetchAndPersistFavicon(
    targetUrl: string,
    customIcon: string,
    siteTitle: string,
    key: string,
    domain: string,
    isPrivateScope = false
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    // 1. 优先读取对应隔离域磁盘（O(1) 索引命中）
    const onDisk = await getDiskFavicon(key, isPrivateScope);
    if (onDisk) {
      return onDisk;
    }

    // Singleflight 并发合并：同一作用域与 key 正在拉取时直接复用飞行中的 Promise
    const flightKey = `${isPrivateScope ? 'priv' : 'pub'}:${key}`;
    const existingFlight = inFlightFaviconFetches.get(flightKey);
    if (existingFlight) {
      return existingFlight;
    }

    const workPromise = (async () => {
      // 2. 分两批候选拉取（先本站直连，失败再查第三方镜像，大幅降低出站放大与连接占用）
      const primaryUrls: string[] = [];
      const fallbackUrls: string[] = [];
      const isExplicitHD = customIcon && (
        customIcon.includes('.svg') ||
        customIcon.includes('apple-touch') ||
        customIcon.includes('192') ||
        customIcon.includes('180') ||
        customIcon.includes('512')
      );

      if (isExplicitHD && isSafeUrl(customIcon)) {
        primaryUrls.push(customIcon);
      }

      if (domain && isSafeUrl(`https://${domain}`)) {
        primaryUrls.push(`https://${domain}/apple-touch-icon.png`);
        primaryUrls.push(`https://${domain}/favicon.svg`);
        primaryUrls.push(`https://${domain}/favicon.png`);
        primaryUrls.push(`https://${domain}/favicon.ico`);

        fallbackUrls.push(`https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${domain}&size=128`);
        fallbackUrls.push(`https://api.iowen.cn/favicon/${domain}.png`);
        fallbackUrls.push(`https://favicon.pub/v1/${domain}`);
        fallbackUrls.push(`https://icons.duckduckgo.com/ip3/${domain}.ico`);
      }

      if (customIcon && !isExplicitHD && !customIcon.startsWith('/api/') && isSafeUrl(customIcon)) {
        if (!primaryUrls.includes(customIcon)) {
          primaryUrls.push(customIcon);
        }
      }

      async function tryFetchIcon(iconUrl: string, parentSignal: AbortSignal): Promise<{ buffer: Buffer; contentType: string } | null> {
        const controller = new AbortController();
        const onParentAbort = () => controller.abort();
        if (parentSignal.aborted) return null;
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
        const timeout = setTimeout(() => controller.abort(), 3000);
        try {
          const res = await safeFetch(iconUrl, {
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
            },
          });

          if (res.ok) {
            const contentType = res.headers.get('content-type') || 'image/x-icon';
            if (contentType.includes('image') || contentType.includes('octet-stream')) {
              const buffer = await getBoundedResponseBuffer(res, 2 * 1024 * 1024);
              if (buffer.length > 30) {
                const actualContentType = contentType.includes('octet-stream') ? 'image/x-icon' : contentType;
                return { buffer, contentType: actualContentType };
              }
            } else {
              try { await res.body?.cancel(); } catch {}
            }
          } else {
            try { await res.body?.cancel(); } catch {}
          }
        } catch {} finally {
          clearTimeout(timeout);
          parentSignal.removeEventListener('abort', onParentAbort);
        }
        return null;
      }

      async function raceBatch(urls: string[]): Promise<{ buffer: Buffer; contentType: string } | null> {
        if (!urls.length) return null;
        const batchAbort = new AbortController();
        try {
          const winner = await Promise.any(
            urls.map((u) =>
              tryFetchIcon(u, batchAbort.signal).then((res) => {
                if (res) return res;
                throw new Error('not found');
              })
            )
          );
          // 胜出后立即中断同批其他在途请求，释放套接字与带宽
          batchAbort.abort();
          return winner;
        } catch {
          batchAbort.abort();
          return null;
        }
      }

      const winner = (await raceBatch(primaryUrls)) || (await raceBatch(fallbackUrls));
      if (winner && winner.buffer) {
        await saveDiskFavicon(key, winner.buffer, winner.contentType, isPrivateScope);
        const ext = extFromContentType(winner.contentType);
        return { buffer: winner.buffer, contentType: winner.contentType, filename: `${key}${ext}` };
      }

      // 3. Fallback 到原生 SVG 徽标并落盘
      const char = siteTitle || domain || targetUrl || 'Z';
      const svgBuffer = getAvatarSvg(char, domain || siteTitle || targetUrl);
      await saveDiskFavicon(key, svgBuffer, 'image/svg+xml', isPrivateScope);
      return { buffer: svgBuffer, contentType: 'image/svg+xml', filename: `${key}.svg` };
    })();

    inFlightFaviconFetches.set(flightKey, workPromise);
    try {
      return await workPromise;
    } finally {
      inFlightFaviconFetches.delete(flightKey);
    }
  }

  const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
  const faviconRateLimitMap = new Map<string, { count: number; resetAt: number }>();
  const faviconRateCleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of faviconRateLimitMap.entries()) {
      if (v.resetAt < now) faviconRateLimitMap.delete(k);
    }
  }, 60000);
  faviconRateCleanupTimer.unref();

  // 静态直读本地公开图标缓存文件（严格校验仅属于当前有效公开书签，已删除或私有书签立即 404）
  fastify.get('/api/favicon/:filename', async (request, reply) => {
    const { filename } = request.params as { filename: string };
    const strict = (request.query as { strict?: string }).strict === '1';
    const safeName = basename(filename);
    if (WINDOWS_RESERVED.test(safeName) || safeName.includes('..') || !safeName.trim()) {
      return reply.status(404).send({ error: 'Favicon not found' });
    }
    const dotIdx = safeName.lastIndexOf('.');
    const fileKey = dotIdx > 0 ? safeName.slice(0, dotIdx).toLowerCase() : '';
    if (!fileKey) {
      return reply.status(404).send({ error: 'Favicon not found' });
    }

    const authedUser = await verifyToken(request);
    const publicIdx = getPublicBookmarkIndex();
    if (!authedUser && !publicIdx.publicFaviconKeys.has(fileKey)) {
      return reply.status(404).send({ error: 'Favicon not found' });
    }

    const memKey = `pub:${fileKey}`;
    const memHit = getMemFavicon(memKey);
    const cacheCtrl = authedUser && !publicIdx.publicFaviconKeys.has(fileKey)
      ? 'private, max-age=86400'
      : 'public, max-age=86400, must-revalidate';

    if (memHit && memHit.filename === safeName) {
      if (strict && isGeneratedFallbackSvg(memHit.buffer, memHit.contentType)) {
        return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
      }
      reply.header('ETag', memHit.etag).header('Cache-Control', cacheCtrl);
      if (matchesIfNoneMatch(request.headers['if-none-match'], memHit.etag)) {
        return reply.status(304).send();
      }
      return reply
        .header('Content-Type', memHit.contentType)
        .header('Content-Security-Policy', memHit.contentType.includes('svg') ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'")
        .send(memHit.buffer);
    }

    const filePath = join(FAVICON_DIR, safeName);
    try {
      const buffer = await fsPromises.readFile(filePath);
      const ext = safeName.split('.').pop()?.toLowerCase() || 'png';
      const contentType = contentTypeFromExt(ext);
      const etag = computeFaviconEtag(buffer);
      setMemFavicon(memKey, { buffer, contentType, filename: safeName });

      if (strict && isGeneratedFallbackSvg(buffer, contentType)) {
        return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
      }
      reply.header('ETag', etag).header('Cache-Control', cacheCtrl);
      if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
        return reply.status(304).send();
      }
      return reply
        .header('Content-Type', contentType)
        .header('Content-Security-Policy', contentType.includes('svg') ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'")
        .send(buffer);
    } catch {
      return reply.status(404).send({ error: 'Favicon not found' });
    }
  });

  // 主 Favicon 获取接口：严格隔离公开/私有书签域，匿名仅放行精确匹配的公开书签主机名并禁止注入任意外部 icon URL
  fastify.get('/api/favicon', async (request, reply) => {
    const { url, icon, title, strict: strictParam } = request.query as {
      url?: string;
      icon?: string;
      title?: string;
      strict?: string;
    };
    const strict = strictParam === '1';
    const targetUrl = url || '';
    const rawCustomIcon = (icon || '').trim();
    const siteTitle = title || '';

    let domain = '';
    try {
      if (targetUrl) {
        const u = targetUrl.startsWith('http') ? targetUrl : `https://${targetUrl}`;
        if (isSafeUrl(u)) {
          domain = new URL(u).hostname.toLowerCase().replace(/\.$/, '');
        }
      }
    } catch {}

    const authedUser = await verifyToken(request);
    const publicIdx = getPublicBookmarkIndex();
    const isPublicHost = Boolean(domain && publicIdx.publicHosts.has(domain));

    // 1. 匿名请求严格校验：仅允许精确匹配的公开书签主机名；禁止探测私有书签或触发任意公网抓取
    if (!authedUser && !isPublicHost) {
      if (strict) {
        return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
      }
      const char = siteTitle || domain || targetUrl || 'Z';
      const svgBuffer = getAvatarSvg(char, domain || siteTitle || targetUrl);
      return reply
        .header('Content-Type', 'image/svg+xml')
        .header('Cache-Control', 'public, max-age=3600')
        .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
        .send(svgBuffer);
    }

    // 2. 校验 customIcon：匿名只允许使用库内公开书签已登记的 icon URL，严防借助 ?icon= 驱使服务端代理任意外部图片
    const isAllowedPublicIcon = Boolean(rawCustomIcon && publicIdx.publicCustomIcons.has(rawCustomIcon));
    const effectiveCustomIcon = authedUser
      ? rawCustomIcon
      : (isAllowedPublicIcon ? rawCustomIcon : '');

    // 非公开书签或管理员自定义预览图标走私有隔离缓存域，绝不写入公开目录
    const isPrivateScope = Boolean(authedUser && (!isPublicHost || (effectiveCustomIcon && !isAllowedPublicIcon)));
    const key = getFaviconKey(targetUrl, domain, effectiveCustomIcon);

    // 3. 优先从对应隔离域内存/磁盘缓存读取（O(1) 命中 + ETag 304 协商，0 外部请求，不计入频控）
    const diskCached = await getDiskFavicon(key, isPrivateScope);
    if (diskCached) {
      if (strict && isGeneratedFallbackSvg(diskCached.buffer, diskCached.contentType)) {
        return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
      }
      reply
        .header('ETag', diskCached.etag)
        .header('Cache-Control', isPrivateScope ? 'private, max-age=86400' : 'public, max-age=86400, must-revalidate');
      if (matchesIfNoneMatch(request.headers['if-none-match'], diskCached.etag)) {
        return reply.status(304).send();
      }
      return reply
        .header('Content-Type', diskCached.contentType)
        .header('Content-Security-Policy', diskCached.contentType.includes('svg') ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'")
        .send(diskCached.buffer);
    }

    // 4. 应用 IP 频控（每分钟限制未命中外网抓取最多 60 次，带容量保护防内存增长）
    const clientIp = request.ip || 'unknown';
    const now = Date.now();
    if (faviconRateLimitMap.size > 2000) {
      for (const [k, v] of faviconRateLimitMap.entries()) {
        if (v.resetAt <= now) faviconRateLimitMap.delete(k);
      }
      if (faviconRateLimitMap.size > 2000) faviconRateLimitMap.clear();
    }
    const rate = faviconRateLimitMap.get(clientIp);
    if (rate && rate.resetAt > now) {
      if (rate.count >= 60) {
        return reply.status(429).send({ error: 'Favicon 请求过于频繁，请稍后再试' });
      }
      rate.count++;
    } else {
      faviconRateLimitMap.set(clientIp, { count: 1, resetAt: now + 60000 });
    }

    // 5. 拉取并落盘到对应隔离域
    const result = await fetchAndPersistFavicon(targetUrl, effectiveCustomIcon, siteTitle, key, domain, isPrivateScope);
    if (strict && isGeneratedFallbackSvg(result.buffer, result.contentType)) {
      return reply.status(404).header('Cache-Control', 'public, max-age=3600').send({ error: 'No site icon' });
    }
    return reply
      .header('Content-Type', result.contentType)
      .header('Cache-Control', isPrivateScope ? 'private, max-age=86400' : 'public, max-age=86400, must-revalidate')
      .header('Content-Security-Policy', result.contentType.includes('svg') ? "default-src 'none'; style-src 'unsafe-inline'" : "default-src 'none'")
      .send(result.buffer);
  });

  // 后台静默预热（测试环境跳过）：仅预热公开书签图标，并自动清理公开目录中遗留的私有/已删除书签图标文件
  if (process.env.NODE_ENV !== 'test') {
    const warmupTimer = setTimeout(async () => {
      try {
        const publicIdx = getPublicBookmarkIndex();
        // 清理历史版本遗留在公开目录中的私有或已删除书签缓存文件（纯异步遍历，不阻塞事件循环）
        try {
          const files = await fsPromises.readdir(FAVICON_DIR);
          for (const fname of files) {
            if (fname === '.gitkeep') continue;
            const dotIdx = fname.lastIndexOf('.');
            const fkey = dotIdx > 0 ? fname.slice(0, dotIdx).toLowerCase() : '';
            if (fkey && !publicIdx.publicFaviconKeys.has(fkey)) {
              try {
                await fsPromises.unlink(join(FAVICON_DIR, fname));
                faviconDiskIndex.delete(fkey);
              } catch {}
            }
          }
        } catch {}

        const bookmarks = dbHelper.all(
          `SELECT b.id, b.title, b.url, b.favicon
           FROM bookmarks b
           LEFT JOIN categories c ON b.category_id = c.id
           LEFT JOIN categories p ON c.parent_id = p.id
           WHERE b.deleted_at IS NULL
             AND b.is_private = 0
             AND COALESCE(c.is_private, 0) = 0
             AND COALESCE(p.is_private, 0) = 0`
        );
        for (const bm of bookmarks) {
          try {
            let domain = '';
            if (bm.url) {
              const u = bm.url.startsWith('http') ? bm.url : `https://${bm.url}`;
              if (!isSafeUrl(u)) continue;
              domain = new URL(u).hostname.toLowerCase().replace(/\.$/, '');
            }
            const key = getFaviconKey(bm.url, domain, bm.favicon);
            if (!(await getDiskFavicon(key, false))) {
              // 先做异步 DNS 公网校验，避免将内网域名暴露给第三方 Favicon 服务
              if (domain && !(await isSafeUrlAsync(`https://${domain}`))) continue;
              await fetchAndPersistFavicon(bm.url, bm.favicon, bm.title, key, domain, false);
            }
          } catch {}
        }
      } catch {}
    }, 3000);
    warmupTimer.unref();
  }

  // ==================== 前台获取书签列表（版本化内存热缓存 + ETag 304） ====================

  let cachedBookmarkListVersion = '';
  const bookmarkListHotCache = new Map<
    string,
    { bookmarks: any[]; total: number; limit: number; offset: number; hasMore: boolean }
  >();

  fastify.get('/api/bookmarks', { preHandler: [optionalAuth] }, async (request, reply) => {
    const user = (request as any).user;
    const { categoryId, search, limit, offset } = request.query as {
      categoryId?: string;
      search?: string;
      limit?: string;
      offset?: string;
    };

    const maxLimit = user ? 5000 : 1000;
    let effectiveLimit = maxLimit;
    if (limit !== undefined && String(limit).trim() !== '') {
      const parsedLimit = Number(limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
        return reply.status(400).send({ error: '无效的 limit 参数' });
      }
      effectiveLimit = Math.min(parsedLimit, maxLimit);
    }

    let effectiveOffset = 0;
    if (offset !== undefined && String(offset).trim() !== '') {
      const parsedOffset = Number(offset);
      if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
        return reply.status(400).send({ error: '无效的 offset 参数' });
      }
      effectiveOffset = parsedOffset;
    }

    const combinedVer = `${getCacheVersion('bookmarks')}:${getCacheVersion('categories')}`;
    const scope = `${user ? 'auth' : 'public'}:${categoryId || ''}:${search || ''}:${effectiveLimit}:${effectiveOffset}:cv${getCacheVersion('categories')}`;
    const etag = buildWeakEtag('bookmarks', scope);
    reply.header('ETag', etag);
    reply.header('Vary', 'Cookie, Authorization');
    reply.header('Cache-Control', user ? 'private, no-cache' : 'public, max-age=60, must-revalidate');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    // 针对无 search 的高频书签列表请求启用版本化内存热缓存（增删改自动失效，单次响应 < 1ms）
    const isCacheable = !search;
    if (isCacheable) {
      if (cachedBookmarkListVersion !== combinedVer) {
        bookmarkListHotCache.clear();
        cachedBookmarkListVersion = combinedVer;
      }
      const hit = bookmarkListHotCache.get(scope);
      if (hit) {
        return hit;
      }
    }

    let fromClause = 'FROM bookmarks b';
    const whereClauses: string[] = ['b.deleted_at IS NULL'];
    const params: any[] = [];

    // 未登录用户只能看到公开书签，且强制继承所属分类及上级分类的私有属性
    if (!user) {
      fromClause += ' LEFT JOIN categories c ON b.category_id = c.id LEFT JOIN categories p ON c.parent_id = p.id';
      whereClauses.push('b.is_private = 0 AND COALESCE(c.is_private, 0) = 0 AND COALESCE(p.is_private, 0) = 0');
    }

    if (categoryId) {
      const catNum = Number(categoryId);
      if (!Number.isInteger(catNum) || catNum <= 0) {
        return { bookmarks: [], total: 0, limit: effectiveLimit, offset: effectiveOffset, hasMore: false };
      }
      whereClauses.push('b.category_id = ?');
      params.push(catNum);
    }

    if (search) {
      const escaped = search.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
      whereClauses.push("(b.title LIKE ? ESCAPE '\\' OR b.description LIKE ? ESCAPE '\\' OR b.url LIKE ? ESCAPE '\\')");
      const keyword = `%${escaped}%`;
      params.push(keyword, keyword, keyword);
    }

    const whereSql = whereClauses.length ? ` WHERE ${whereClauses.join(' AND ')}` : '';
    const bookmarks = dbHelper.all(
      `SELECT b.* ${fromClause}${whereSql} ORDER BY b.sort_order ASC, b.created_at DESC LIMIT ? OFFSET ?`,
      [...params, effectiveLimit, effectiveOffset]
    );
    let total: number;
    if (effectiveOffset === 0 && bookmarks.length < effectiveLimit) {
      total = bookmarks.length;
    } else {
      const countRow = dbHelper.get(`SELECT COUNT(*) as total ${fromClause}${whereSql}`, params);
      total = Number(countRow?.total || 0);
    }
    const responsePayload = {
      bookmarks,
      total,
      limit: effectiveLimit,
      offset: effectiveOffset,
      hasMore: effectiveOffset + bookmarks.length < total,
    };
    if (isCacheable) {
      if (bookmarkListHotCache.size >= 32) {
        const firstKey = bookmarkListHotCache.keys().next().value;
        if (firstKey) bookmarkListHotCache.delete(firstKey);
      }
      bookmarkListHotCache.set(scope, responsePayload);
    }
    return responsePayload;
  });

  // ==================== 前台快捷添加书签 ====================

  const safeHttpUrlSchema = z
    .string()
    .url('请输入有效的 URL')
    .refine((val) => {
      try {
        const parsed = new URL(val);
        return ['http:', 'https:'].includes(parsed.protocol);
      } catch {
        return false;
      }
    }, { message: 'URL 协议必须为 http:// 或 https://，禁止 javascript: 等危险协议' });

  const safeBackupUrlSchema = z.union([safeHttpUrlSchema, z.literal('')]).optional().nullable();

  const safeFaviconSchema = z
    .string()
    .max(100000)
    .refine((val) => {
      const v = val.trim();
      if (!v) return true;
      if (v.startsWith('/') && !v.startsWith('//')) return true;
      if (/^https?:\/\//i.test(v)) return true;
      if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v)) return true;
      return false;
    }, { message: '图标 URL 格式不合法' });

  const createBookmarkSchema = z.object({
    title: z.string().min(1, '标题不能为空').max(200),
    description: z.string().max(500).optional().default(''),
    url: safeHttpUrlSchema,
    backupUrl: safeBackupUrlSchema,
    favicon: safeFaviconSchema.optional().default(''),
    categoryId: z.union([z.number().int(), z.literal(0)]).optional().nullable(),
    isPrivate: z.boolean().optional().default(false),
  });

  fastify.post('/api/bookmarks', { preHandler: [requireAuth] }, async (request, reply) => {
    try {
      const body = createBookmarkSchema.parse(request.body);

      // 获取当前最大 sort_order
      const maxSort = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM bookmarks');
      const sortOrder = (maxSort?.max_sort || 0) + 1;

      const cleanBackupUrl = body.backupUrl ? body.backupUrl.trim() : null;
      const cleanCategoryId = (body.categoryId && body.categoryId > 0) ? body.categoryId : null;
      if (cleanCategoryId !== null) {
        const catExists = dbHelper.get('SELECT id FROM categories WHERE id = ?', [cleanCategoryId]);
        if (!catExists) {
          return reply.status(400).send({ error: '指定的分类不存在' });
        }
      }

      const result = dbHelper.run(
        'INSERT INTO bookmarks (title, description, url, backup_url, favicon, category_id, is_private, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [body.title, body.description, body.url, cleanBackupUrl, body.favicon, cleanCategoryId, body.isPrivate ? 1 : 0, sortOrder]
      );

      bumpCacheVersion('bookmarks');
      saveDatabase();

      const bookmark = dbHelper.get('SELECT * FROM bookmarks WHERE id = ?', [result.lastInsertRowid]);
      return reply.status(201).send({ bookmark });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.status(400).send({ error: '参数验证失败', details: error.issues });
      }
      throw error;
    }
  });

  // ==================== 更新书签 ====================

  const updateBookmarkSchema = z.object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(500).optional(),
    url: safeHttpUrlSchema.optional(),
    backupUrl: safeBackupUrlSchema,
    favicon: safeFaviconSchema.optional(),
    categoryId: z.union([z.number().int(), z.literal(0)]).optional().nullable(),
    isPrivate: z.boolean().optional(),
    sortOrder: z.number().int().optional(),
  });

  fastify.put('/api/bookmarks/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const body = updateBookmarkSchema.parse(request.body);

    const existing = dbHelper.get('SELECT * FROM bookmarks WHERE id = ?', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '书签不存在' });
    }

    const fields: string[] = [];
    const values: any[] = [];

    if (body.title !== undefined) { fields.push('title = ?'); values.push(body.title); }
    if (body.description !== undefined) { fields.push('description = ?'); values.push(body.description); }
    if (body.url !== undefined) { fields.push('url = ?'); values.push(body.url); }
    if (body.backupUrl !== undefined) {
      fields.push('backup_url = ?');
      values.push(body.backupUrl ? body.backupUrl.trim() : null);
    }
    if (body.favicon !== undefined) { fields.push('favicon = ?'); values.push(body.favicon); }
    if (body.categoryId !== undefined) {
      const targetCatId = (body.categoryId && body.categoryId > 0) ? body.categoryId : null;
      if (targetCatId !== null) {
        const catExists = dbHelper.get('SELECT id FROM categories WHERE id = ?', [targetCatId]);
        if (!catExists) {
          return reply.status(400).send({ error: '指定的分类不存在' });
        }
      }
      fields.push('category_id = ?');
      values.push(targetCatId);
    }
    if (body.isPrivate !== undefined) { fields.push('is_private = ?'); values.push(body.isPrivate ? 1 : 0); }
    if (body.sortOrder !== undefined) { fields.push('sort_order = ?'); values.push(body.sortOrder); }

    if (fields.length === 0) {
      return reply.status(400).send({ error: '没有需要更新的字段' });
    }

    fields.push("updated_at = datetime('now')");
    values.push(numId);

    dbHelper.run(`UPDATE bookmarks SET ${fields.join(', ')} WHERE id = ?`, values);
    bumpCacheVersion('bookmarks');
    saveDatabase();

    const bookmark = dbHelper.get('SELECT * FROM bookmarks WHERE id = ?', [numId]);
    return { bookmark };
  });

  // ==================== 书签 30 天回收站（软删除 / 恢复 / 彻底删除） ====================

  let lastBookmarkTrashPurgeMs = 0;
  const BOOKMARK_TRASH_PURGE_THROTTLE_MS = 5 * 60 * 1000;

  function purgeExpiredBookmarkTrash(force = false): number {
    const now = Date.now();
    if (!force && process.env.NODE_ENV !== 'test' && now - lastBookmarkTrashPurgeMs < BOOKMARK_TRASH_PURGE_THROTTLE_MS) {
      return 0;
    }
    lastBookmarkTrashPurgeMs = now;
    const days = getTrashRetentionDays();
    const res = dbHelper.run(
      `DELETE FROM bookmarks WHERE deleted_at IS NOT NULL AND deleted_at < datetime('now', '-' || ? || ' days')`,
      [days]
    );
    if (res.changes > 0) saveDatabase();
    return res.changes;
  }

  fastify.get('/api/bookmarks/trash', { preHandler: [requireAuth] }, async (request, reply) => {
    purgeExpiredBookmarkTrash();
    const etag = buildWeakEtag('bookmarks', 'trash');
    reply.header('ETag', etag).header('Cache-Control', 'private, no-cache');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }
    const items = dbHelper.all(
      `SELECT * FROM bookmarks WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    );
    return { bookmarks: items };
  });

  fastify.post('/api/bookmarks/:id/restore', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const existing = dbHelper.get('SELECT * FROM bookmarks WHERE id = ? AND deleted_at IS NOT NULL', [numId]);
    if (!existing) {
      return reply.status(404).send({ error: '回收站中未找到该书签' });
    }
    let catId = existing.category_id;
    if (catId != null) {
      const catOk = dbHelper.get('SELECT id FROM categories WHERE id = ?', [catId]);
      if (!catOk) catId = null;
    }
    dbHelper.run(
      `UPDATE bookmarks SET deleted_at = NULL, category_id = ?, updated_at = datetime('now') WHERE id = ?`,
      [catId, numId]
    );
    bumpCacheVersion('bookmarks');
    saveDatabase();
    const bookmark = dbHelper.get('SELECT * FROM bookmarks WHERE id = ?', [numId]);
    return { success: true, bookmark };
  });

  fastify.delete('/api/bookmarks/:id/permanent', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const result = dbHelper.run('DELETE FROM bookmarks WHERE id = ? AND deleted_at IS NOT NULL', [numId]);
    if (result.changes === 0) {
      return reply.status(404).send({ error: '回收站中未找到该书签' });
    }
    saveDatabase();
    return { success: true };
  });

  fastify.delete('/api/bookmarks/trash', { preHandler: [requireAuth] }, async () => {
    const result = dbHelper.run('DELETE FROM bookmarks WHERE deleted_at IS NOT NULL');
    if (result.changes > 0) saveDatabase();
    return { success: true, deleted: result.changes };
  });

  // ==================== 删除书签（软删除移入 30 天回收站） ====================

  fastify.delete('/api/bookmarks/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }

    const result = dbHelper.run(
      `UPDATE bookmarks SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL`,
      [numId]
    );
    if (result.changes === 0) {
      return reply.status(404).send({ error: '书签不存在' });
    }
    bumpCacheVersion('bookmarks');
    saveDatabase();

    return { success: true };
  });

  // ==================== 批量更新书签排序 ====================

  const reorderIdsSchema = z.object({
    ids: z.array(z.number().int().positive()).max(5000),
  });

  fastify.put('/api/bookmarks/reorder', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = reorderIdsSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数无效' });
    }
    dbHelper.transaction(() => {
      parsed.data.ids.forEach((bmId, index) => {
        dbHelper.run('UPDATE bookmarks SET sort_order = ? WHERE id = ?', [index + 1, bmId]);
      });
    });
    bumpCacheVersion('bookmarks');
    saveDatabase();
    return { success: true };
  });

  // ==================== 批量管理书签 (修改分类 / 私有状态 / 删除) ====================

  const batchBookmarkSchema = z.object({
    action: z.enum(['update_category', 'set_private', 'delete']),
    ids: z.array(z.number().int().positive()).min(1).max(500),
    categoryId: z.number().int().nullable().optional(),
    isPrivate: z.boolean().optional(),
  });

  fastify.post('/api/bookmarks/batch', { preHandler: [requireAuth] }, async (request, reply) => {
    const parseResult = batchBookmarkSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({ error: parseResult.error.issues[0]?.message || '参数无效' });
    }
    const { action, ids: rawIds, categoryId, isPrivate } = parseResult.data;
    const ids = Array.from(new Set(rawIds));
    if (!ids.length) {
      return { success: true, count: 0 };
    }

    const placeholders = ids.map(() => '?').join(',');

    if (action === 'update_category') {
      const targetCatId = categoryId && categoryId > 0 ? categoryId : null;
      if (targetCatId !== null) {
        const catExists = dbHelper.get('SELECT id FROM categories WHERE id = ?', [targetCatId]);
        if (!catExists) {
          return reply.status(400).send({ error: '指定的目标分类不存在' });
        }
      }
      const result = dbHelper.run(
        `UPDATE bookmarks SET category_id = ?, updated_at = datetime('now') WHERE id IN (${placeholders})`,
        [targetCatId, ...ids]
      );
      bumpCacheVersion('bookmarks');
      saveDatabase();
      return { success: true, count: result.changes };
    }

    if (action === 'set_private') {
      const privVal = isPrivate ? 1 : 0;
      const result = dbHelper.run(
        `UPDATE bookmarks SET is_private = ?, updated_at = datetime('now') WHERE id IN (${placeholders})`,
        [privVal, ...ids]
      );
      bumpCacheVersion('bookmarks');
      saveDatabase();
      return { success: true, count: result.changes };
    }

    if (action === 'delete') {
      const result = dbHelper.run(
        `UPDATE bookmarks SET deleted_at = datetime('now') WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
        ids
      );
      bumpCacheVersion('bookmarks');
      saveDatabase();
      return { success: true, count: result.changes };
    }

    return reply.status(400).send({ error: '不支持的操作类型' });
  });

  // ==================== 结构化导出与批量导入 (完整保留一二级分类、图标、私有状态与备用链接) ====================

  fastify.get('/api/bookmarks/export', { preHandler: [requireAuth] }, async () => {
    const categories = dbHelper.all(
      'SELECT id, name, icon, sort_order, is_private, parent_id FROM categories ORDER BY parent_id IS NOT NULL ASC, sort_order ASC, id ASC'
    );
    const bookmarks = dbHelper.all(
      'SELECT id, title, description, url, backup_url, favicon, category_id, is_private, sort_order FROM bookmarks WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at DESC, id DESC'
    );

    return {
      format: 'zenlink-backup',
      version: 2,
      exportedAt: new Date().toISOString(),
      categories: categories.map((c: any) => ({
        id: c.id,
        name: c.name,
        icon: c.icon || 'pi pi-folder',
        isPrivate: Boolean(c.is_private),
        parentId: c.parent_id ?? null,
        sortOrder: c.sort_order ?? 0,
      })),
      bookmarks: bookmarks.map((b: any) => ({
        title: b.title,
        url: b.url,
        backupUrl: b.backup_url || null,
        description: b.description || '',
        favicon: b.favicon || '',
        categoryId: b.category_id ?? null,
        isPrivate: Boolean(b.is_private),
        sortOrder: b.sort_order ?? 0,
      })),
    };
  });

  const importCategorySchema = z.object({
    id: z.union([z.number().int(), z.string().max(100)]).optional(),
    name: z.string().trim().min(1).max(50),
    icon: z.string().max(100).optional(),
    isPrivate: z.union([z.boolean(), z.number().int()]).optional(),
    is_private: z.union([z.boolean(), z.number().int()]).optional(),
    parentId: z.union([z.number().int(), z.string().max(100)]).optional().nullable(),
    parent_id: z.union([z.number().int(), z.string().max(100)]).optional().nullable(),
    parentName: z.string().trim().max(50).optional().nullable(),
    sortOrder: z.number().int().optional(),
    sort_order: z.number().int().optional(),
  });

  const importBookmarkSchema = z.object({
    title: z.string().trim().min(1).max(200),
    url: z.string().trim().min(1).max(2048),
    backupUrl: z.string().trim().max(2048).optional().nullable(),
    backup_url: z.string().trim().max(2048).optional().nullable(),
    description: z.string().max(500).optional().nullable(),
    favicon: z.string().max(100000).optional().nullable(),
    categoryId: z.union([z.number().int(), z.string().max(100)]).optional().nullable(),
    category_id: z.union([z.number().int(), z.string().max(100)]).optional().nullable(),
    categoryName: z.string().trim().max(50).optional().nullable(),
    parentCategoryName: z.string().trim().max(50).optional().nullable(),
    isPrivate: z.union([z.boolean(), z.number().int()]).optional(),
    is_private: z.union([z.boolean(), z.number().int()]).optional(),
    sortOrder: z.number().int().optional(),
    sort_order: z.number().int().optional(),
  });

  const importPayloadSchema = z.object({
    categories: z.array(importCategorySchema).max(500).optional().default([]),
    bookmarks: z.array(importBookmarkSchema).max(5000),
    dedupe: z.boolean().optional().default(true),
  });

  function normalizeUrlForDedupe(raw: string): string {
    try {
      const parsed = new URL(raw.trim());
      const host = parsed.hostname.toLowerCase();
      const port = parsed.port ? `:${parsed.port}` : '';
      const pathname = parsed.pathname.replace(/\/+$/, '') || '';
      return `${parsed.protocol.toLowerCase()}//${host}${port}${pathname}${parsed.search}`;
    } catch {
      return raw.trim().replace(/\/+$/, '').toLowerCase();
    }
  }

  fastify.post('/api/bookmarks/import', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = importPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: parsed.error.issues[0]?.message || '导入数据格式无效',
        details: parsed.error.issues,
      });
    }

    const { categories: inputCategories, bookmarks: inputBookmarks, dedupe } = parsed.data;

    let categoriesCreated = 0;
    let categoriesReused = 0;
    let bookmarksImported = 0;
    let bookmarksSkipped = 0;
    let bookmarksDeduplicated = 0;

    dbHelper.transaction(() => {
      // 1. 加载现有分类用于幂等复用
      const existingCats = dbHelper.all('SELECT id, name, parent_id FROM categories');
      const topCatByName = new Map<string, number>();
      const subCatByKey = new Map<string, number>();
      const topLevelDbIds = new Set<number>();

      for (const c of existingCats) {
        if (c.parent_id == null) {
          topCatByName.set(String(c.name).trim(), c.id);
          topLevelDbIds.add(c.id);
        } else {
          subCatByKey.set(`${c.parent_id}::${String(c.name).trim()}`, c.id);
        }
      }

      const maxCatSortRow = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM categories');
      let nextCatSort = Number(maxCatSortRow?.max_sort || 0);

      const refIdToDbId = new Map<string, number>();

      const ensureTopCategory = (name: string, icon?: string, isPriv?: boolean, explicitSort?: number): number => {
        const cleanName = name.trim().slice(0, 50);
        const existingId = topCatByName.get(cleanName);
        if (existingId) {
          categoriesReused++;
          return existingId;
        }
        nextCatSort += 1;
        const cleanIcon = (icon && icon.trim().slice(0, 100)) || 'pi pi-folder';
        const res = dbHelper.run(
          'INSERT INTO categories (name, icon, is_private, parent_id, sort_order) VALUES (?, ?, ?, NULL, ?)',
          [cleanName, cleanIcon, isPriv ? 1 : 0, nextCatSort]
        );
        const newId = Number(res.lastInsertRowid);
        topCatByName.set(cleanName, newId);
        topLevelDbIds.add(newId);
        categoriesCreated++;
        return newId;
      };

      const ensureSubCategory = (parentDbId: number, name: string, icon?: string, isPriv?: boolean): number => {
        const cleanName = name.trim().slice(0, 50);
        const key = `${parentDbId}::${cleanName}`;
        const existingId = subCatByKey.get(key);
        if (existingId) {
          categoriesReused++;
          return existingId;
        }
        nextCatSort += 1;
        const cleanIcon = (icon && icon.trim().slice(0, 100)) || 'pi pi-folder';
        const res = dbHelper.run(
          'INSERT INTO categories (name, icon, is_private, parent_id, sort_order) VALUES (?, ?, ?, ?, ?)',
          [cleanName, cleanIcon, isPriv ? 1 : 0, parentDbId, nextCatSort]
        );
        const newId = Number(res.lastInsertRowid);
        subCatByKey.set(key, newId);
        categoriesCreated++;
        return newId;
      };

      // 先处理一级分类，再处理二级分类（严格遵守两级嵌套规范）
      const topInputs = inputCategories
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => (c.parentId == null && c.parent_id == null && !c.parentName))
        .sort((a, b) => (a.c.sortOrder ?? a.c.sort_order ?? a.idx) - (b.c.sortOrder ?? b.c.sort_order ?? b.idx));

      for (const { c } of topInputs) {
        const isPriv = Boolean(c.isPrivate ?? c.is_private);
        const dbId = ensureTopCategory(c.name, c.icon, isPriv, c.sortOrder ?? c.sort_order);
        if (c.id !== undefined && c.id !== null) {
          refIdToDbId.set(String(c.id), dbId);
        }
      }

      const subInputs = inputCategories
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => !(c.parentId == null && c.parent_id == null && !c.parentName))
        .sort((a, b) => (a.c.sortOrder ?? a.c.sort_order ?? a.idx) - (b.c.sortOrder ?? b.c.sort_order ?? b.idx));

      for (const { c } of subInputs) {
        const isPriv = Boolean(c.isPrivate ?? c.is_private);
        const rawParentId = c.parentId ?? c.parent_id;
        let parentDbId: number | null = null;
        if (rawParentId !== undefined && rawParentId !== null) {
          const mapped = refIdToDbId.get(String(rawParentId));
          if (mapped && topLevelDbIds.has(mapped)) {
            parentDbId = mapped;
          }
        }
        if (parentDbId === null && c.parentName) {
          const byName = topCatByName.get(c.parentName.trim());
          if (byName && topLevelDbIds.has(byName)) {
            parentDbId = byName;
          }
        }

        const dbId = parentDbId !== null
          ? ensureSubCategory(parentDbId, c.name, c.icon, isPriv)
          : ensureTopCategory(c.name, c.icon, isPriv, c.sortOrder ?? c.sort_order);

        if (c.id !== undefined && c.id !== null) {
          refIdToDbId.set(String(c.id), dbId);
        }
      }

      // 2. 加载现有书签 URL 用于去重
      const existingUrls = new Set<string>();
      if (dedupe) {
        const existingBms = dbHelper.all('SELECT url FROM bookmarks WHERE deleted_at IS NULL');
        for (const row of existingBms) {
          if (row.url) existingUrls.add(normalizeUrlForDedupe(String(row.url)));
        }
      }

      const maxBmSortRow = dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) as max_sort FROM bookmarks');
      let nextBmSort = Number(maxBmSortRow?.max_sort || 0);

      // 优先遵循显式 sortOrder/sort_order 并对同值保留原数组先后顺序，彻底防止导入前后顺序反转
      const orderedBookmarkInputs = inputBookmarks
        .map((item, idx) => ({ item, idx }))
        .sort((a, b) => {
          const sa = a.item.sortOrder ?? a.item.sort_order;
          const sb = b.item.sortOrder ?? b.item.sort_order;
          if (typeof sa === 'number' && typeof sb === 'number' && sa !== sb) {
            return sa - sb;
          }
          return a.idx - b.idx;
        });

      for (const { item } of orderedBookmarkInputs) {
        const cleanUrl = item.url.trim();
        if (!safeHttpUrlSchema.safeParse(cleanUrl).success) {
          bookmarksSkipped++;
          continue;
        }

        const normUrl = normalizeUrlForDedupe(cleanUrl);
        if (dedupe && existingUrls.has(normUrl)) {
          bookmarksDeduplicated++;
          continue;
        }

        const rawBackup = (item.backupUrl ?? item.backup_url ?? '').trim();
        const cleanBackup = rawBackup && safeHttpUrlSchema.safeParse(rawBackup).success ? rawBackup : null;

        const rawFavicon = (item.favicon ?? '').trim();
        const cleanFavicon = rawFavicon && safeFaviconSchema.safeParse(rawFavicon).success ? rawFavicon : '';

        const cleanTitle = item.title.trim().slice(0, 200);
        const cleanDesc = (item.description ?? '').trim().slice(0, 500);
        const isPriv = Boolean(item.isPrivate ?? item.is_private);

        // 解析目标分类 ID
        let targetCatId: number | null = null;
        const rawCatId = item.categoryId ?? item.category_id;
        if (rawCatId !== undefined && rawCatId !== null && String(rawCatId) !== '0') {
          const mapped = refIdToDbId.get(String(rawCatId));
          if (mapped) {
            targetCatId = mapped;
          }
        }
        if (targetCatId === null && item.categoryName) {
          const catName = item.categoryName.trim();
          const parentName = item.parentCategoryName?.trim();
          if (parentName) {
            const pId = ensureTopCategory(parentName, 'pi pi-folder', false);
            targetCatId = ensureSubCategory(pId, catName, 'pi pi-folder', isPriv);
          } else if (topCatByName.has(catName)) {
            targetCatId = topCatByName.get(catName)!;
          } else {
            targetCatId = ensureTopCategory(catName, 'pi pi-folder', isPriv);
          }
        }

        nextBmSort += 1;
        dbHelper.run(
          'INSERT INTO bookmarks (title, description, url, backup_url, favicon, category_id, is_private, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [cleanTitle, cleanDesc, cleanUrl, cleanBackup, cleanFavicon, targetCatId, isPriv ? 1 : 0, nextBmSort]
        );
        existingUrls.add(normUrl);
        bookmarksImported++;
      }
    });

    bumpCacheVersion('categories');
    bumpCacheVersion('bookmarks');
    saveDatabase();

    return {
      success: true,
      categoriesCreated,
      categoriesReused,
      bookmarksImported,
      bookmarksSkipped,
      bookmarksDeduplicated,
    };
  });

  // ==================== 自动抓取网站元信息与 AI 智能精炼 ====================

  const KNOWN_SITES: Record<string, { title: string; desc: string }> = {
    'chat.openai.com': { title: 'ChatGPT', desc: 'OpenAI 官方推出的 AI 人工智能对话大模型助手服务平台。' },
    'chatgpt.com': { title: 'ChatGPT', desc: 'OpenAI 官方推出的 AI 人工智能对话大模型助手服务平台。' },
    'gemini.google.com': { title: 'Gemini', desc: 'Google 谷歌旗下新一代多模态大语言模型 AI 助手平台。' },
    'claude.ai': { title: 'Claude', desc: 'Anthropic 旗下高智能安全 AI 对话与大模型助手平台。' },
    'github.com': { title: 'GitHub', desc: '全球领先的代码托管平台与开源开发者协作社区。' },
    'bilibili.com': { title: '哔哩哔哩', desc: '国内知名的弹幕视频与年轻人文化社区。' },
    'youtube.com': { title: 'YouTube', desc: '全球最大的视频分享与创作者内容平台。' },
    'deepl.com': { title: 'DeepL', desc: '全球精准的高质量神经网络 AI 智能翻译工具。' },
    'notion.so': { title: 'Notion', desc: '集笔记、文档、知识库与任务管理于一体的协作工作区。' },
    'linux.do': { title: 'LINUX DO', desc: '高品质技术探索与开发者交流社区。' },
    'v2ex.com': { title: 'V2EX', desc: '创意工作者与程序员讨论社区。' },
    'tool.browser.qq.com': { title: '帮小忙', desc: '腾讯QQ浏览器在线工具箱平台，提供证件照生成、PDF转换、文字提取等在线服务。' },
    'huggingface.co': { title: 'Hugging Face', desc: '全球知名的人工智能与机器学习开源社区，提供海量开源大模型、数据集与应用托管分享。' },
    'tailwindcss.com': { title: 'Tailwind CSS', desc: '现代化的原子类 CSS 框架，支持在 HTML 中快速构建高定制性的响应式前端界面。' },
    'docker.com': { title: 'Docker', desc: '全球领先的应用容器化开发与部署平台，提供轻量级应用容器打包与运行环境。' },
    'vuejs.org': { title: 'Vue.js', desc: '渐进式 JavaScript 前端框架，易学易用，性能出色，广泛用于现代化 Web 应用开发。' },
    'react.dev': { title: 'React', desc: 'Meta 官方推出的用于构建 Web 与原生交互界面的前端 JavaScript 视图库。' },
    'npmjs.com': { title: 'npm', desc: 'Node.js 官方包管理平台与全球最大的开源 JavaScript 软件模块注册表。' },
    'stackoverflow.com': { title: 'Stack Overflow', desc: '全球最大的程序员与开发者技术问答与编程知识共享社区。' },
    'reddit.com': { title: 'Reddit', desc: '全球知名的话题讨论社区与网络流行文化发源地。' },
    'twitter.com': { title: 'X', desc: '全球知名的实时信息流、新闻动态与社交互动平台。' },
    'x.com': { title: 'X', desc: '全球知名的实时信息流、新闻动态与社交互动平台。' },
    'discord.com': { title: 'Discord', desc: '广受欢迎的群组语音、视频与文字即时沟通互动社区。' },
    'telegram.org': { title: 'Telegram', desc: '主打隐私安全与高速传输的全球即时通讯云端通讯工具。' },
    't.me': { title: 'Telegram', desc: '主打隐私安全与高速传输的全球即时通讯云端通讯工具。' },
    'figma.com': { title: 'Figma', desc: '基于浏览器的全功能协作式 UI/UX 界面设计与产品原型制作工具。' },
    'canva.com': { title: 'Canva 可画', desc: '全球领先的在线平面设计平台，提供海量海报、幻灯片与社交媒体模板。' },
  };

  function getKnownSite(url?: string): { title: string; desc: string } | null {
    if (!url) return null;
    try {
      const u = url.startsWith('http') ? url : `https://${url}`;
      const hostname = new URL(u).hostname.toLowerCase();
      if (KNOWN_SITES[hostname]) return KNOWN_SITES[hostname];
      const withoutWww = hostname.replace(/^www\./, '');
      if (KNOWN_SITES[withoutWww]) return KNOWN_SITES[withoutWww];
    } catch {}
    return null;
  }

  function cleanSiteTitle(rawTitle: string, url?: string): string {
    const known = getKnownSite(url);
    if (known && (!rawTitle || rawTitle.trim() === 'Chat' || rawTitle.length > 20)) {
      return known.title;
    }

    if (!rawTitle) {
      if (url) {
        try {
          const hostname = new URL(url.startsWith('http') ? url : `https://${url}`).hostname;
          const hostParts = hostname.replace(/^www\./, '').split('.');
          if (hostParts.length > 0 && hostParts[0]) {
            const domainName = hostParts[0];
            return domainName.charAt(0).toUpperCase() + domainName.slice(1);
          }
        } catch {}
      }
      return '';
    }

    let t = rawTitle.trim();
    // 1. 去除首尾常见的包裹符号如 【...】、(...)、[...]、"..."
    t = t.replace(/^[【\[(（"“'‘\s]+|[】\])）"”'’\s]+$/g, '');

    // 2. 去除末尾的营销词 / 官网字眼
    t = t.replace(/\s*[-_–—|，,]\s*(官方网站|官网|首页|官方|Official Site|Home|Home Page|Leading|平台|门户|主页).*$/i, '');

    // 3. 按常见分隔符切分（包括中文逗号、英文逗号、破折号、下划线、竖线、斜杠、冒号）
    const parts = t.split(/\s*[,，\-_–—|/\\:：]\s*/).filter(p => p.trim().length > 0);
    if (parts.length > 0) {
      // 优先取第一段如果第一段是 2~15 字的产品名
      const first = parts[0].trim();
      if (first.length >= 2 && first.length <= 15) {
        t = first;
      }
    }

    // 4. 清理残留的冒号或多余符号
    t = t.replace(/[:：].*$/, '').replace(/^[“"']+|[”"']+$/g, '').trim();

    return t || rawTitle.trim();
  }

  function cleanSiteDescription(rawDesc: string, rawTitle: string, url?: string): string {
    const known = getKnownSite(url);
    if (known) {
      return known.desc;
    }

    const titleCore = cleanSiteTitle(rawTitle, url);

    if (!rawDesc || !rawDesc.trim()) {
      return `${titleCore || '该网站'} 官方网站，提供在线服务与相关资源。`;
    }

    let d = rawDesc.trim();

    // 如果原描述完全没有中文字符且含有英文段落，说明未经过翻译，降级为友好中文简介，杜绝英文段落直接返回
    if (!/[\u4e00-\u9fa5]/.test(d) && /[a-zA-Z]{4,}/.test(d)) {
      return `${titleCore || '该网站'} 官方平台，提供相关在线功能与专业服务。`;
    }

    // 2. 如果描述以产品名称开头（如“帮小忙，腾讯QQ浏览器...”），剔除开头的重复产品名与标点
    if (titleCore && titleCore.length >= 2) {
      if (d.toLowerCase().startsWith(titleCore.toLowerCase())) {
        d = d.slice(titleCore.length).replace(/^[,，\-_–—|:：\s]+/, '').trim();
      }
    }

    // 3. 去除末尾的重复产品名或SEO分类
    if (titleCore && titleCore.length >= 2) {
      const lastIdx = d.toLowerCase().lastIndexOf(titleCore.toLowerCase());
      if (lastIdx > 0 && lastIdx >= d.length - titleCore.length - 20) {
        d = d.slice(0, lastIdx).replace(/[,，、\-_–—|:：\s]+$/, '').trim();
      }
    }

    // 4. 去除末尾常见的 SEO 堆砌字样
    d = d.replace(/([。！!？?~～]|\s)[^。！!？?~～]{0,10}(全部分类|分类工具|官网|官方网站|首页)[^。！!？?~～]*$/, '$1');

    // 5. 清理末尾悬空的逗号或标点
    d = d.replace(/[,，、\-_–—|:：\s]+$/, '');
    if (d && !/[。！!？?~～]$/.test(d)) {
      d += '。';
    }

    return d.trim();
  }

  async function getAiCleanMeta(rawTitle: string, url: string, rawDesc: string): Promise<{ title: string; description: string; aiUsed?: boolean }> {
    const known = getKnownSite(url);
    const fallback = {
      title: (known && (!rawTitle || rawTitle === 'Chat')) ? known.title : cleanSiteTitle(rawTitle, url),
      description: cleanSiteDescription(rawDesc, rawTitle, url),
      aiUsed: false,
    };

    try {
      const apiKeyRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'");
      if (!apiKeyRow?.value) return fallback;

      const baseUrlRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'base_url'");
      const bookmarkModelRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'bookmark_model'");
      const modelRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'model'");
      const availableModelsRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'available_models'");

      let availableList: string[] = [];
      try {
        if (availableModelsRow?.value) {
          availableList = JSON.parse(availableModelsRow.value);
        }
      } catch {}

      const apiKey = decryptAtRest(apiKeyRow.value);
      if (!apiKey) return fallback;
      const cleanBaseUrl = (baseUrlRow?.value || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
      const chatUrl = cleanBaseUrl.endsWith('/chat/completions')
        ? cleanBaseUrl
        : cleanBaseUrl.endsWith('/v1')
          ? `${cleanBaseUrl}/chat/completions`
          : `${cleanBaseUrl}/v1/chat/completions`;
      let model = bookmarkModelRow?.value?.trim() || modelRow?.value?.trim() || availableList[0] || '';
      if (!model || !isSafeUrl(chatUrl)) return fallback;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      let res: Response;
      let data: any = null;
      try {
        res = await safeFetch(chatUrl, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              {
                role: 'system',
                content: `你是一个专业的网址导航书签元数据提炼专家。请将用户提供的网站信息提炼为精准的书签名称和中文简介。
【极重要规则】
1. 语言要求：description（简介）必须且只能使用流畅、地道的【纯简体中文】！严禁输出英文或任何外文简介！如果原始网页标题或描述是英文、日文等外文，必须完整翻译并意译提炼为地道中文！
2. title（名称）：提取最核心、最简短的产品品牌名称（通常 2~8 个字，如“GitHub”、“Docker”、“帮小忙”、“Gemini”），去除任何口号、标点或SEO后缀。
3. description（简介）：字数约 30~80 字，精准概括该网站的核心功能与定位，去除开头重复名称，必须是纯简体中文！
4. 如果目标网站受反爬/网络限制没有抓取到原始标题或描述，请结合你所掌握的互联网全球知名网站与产品知识库，推断提炼出该网址最准确的官方产品名称及地道中文简介。

请严格输出合法 JSON 格式：{"title": "名称", "description": "纯简体中文简介"}，严禁输出任何 markdown 格式代码块或多余解释。`
              },
              {
                role: 'user',
                content: `网址: ${url}\n网页标题: ${rawTitle || '无'}\n原始描述: ${rawDesc || '无'}`
              }
            ],
            temperature: 0.1,
            max_tokens: 350,
          }),
        }, 0);
        if (res.ok) {
          const rawJsonText = await getBoundedResponseText(res, 128 * 1024);
          data = JSON.parse(rawJsonText);
        } else {
          try { await res.body?.cancel(); } catch {}
        }
      } finally {
        clearTimeout(timer);
      }

      if (data) {
        let content = data.choices?.[0]?.message?.content?.trim() || '';
        content = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        const parsed = JSON.parse(content);

        let parsedTitle = parsed.title ? String(parsed.title).trim() : fallback.title;
        let parsedDesc = parsed.description ? String(parsed.description).trim() : fallback.description;

        // 如果模型输出的简介中完全不包含中文字符且包含英文字母（说明模型漏翻直接输出了英文），立即执行二次强制中译
        if (parsedDesc && !/[\u4e00-\u9fa5]/.test(parsedDesc) && /[a-zA-Z]{3,}/.test(parsedDesc)) {
          const transController = new AbortController();
          const transTimer = setTimeout(() => transController.abort(), 4000);
          try {
            const transRes = await safeFetch(chatUrl, {
              method: 'POST',
              signal: transController.signal,
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`,
              },
              body: JSON.stringify({
                model,
                messages: [
                  {
                    role: 'system',
                    content: '你是一个专业中英翻译专家。请将用户提供的英文网站简介翻译并提炼为 30~80 字流畅通顺的纯简体中文，只输出翻译后的中文文本，不要任何多余内容。'
                  },
                  {
                    role: 'user',
                    content: parsedDesc
                  }
                ],
                temperature: 0.1,
                max_tokens: 200,
              }),
            }, 0);
            if (transRes.ok) {
              const rawTransText = await getBoundedResponseText(transRes, 64 * 1024);
              const transData: any = JSON.parse(rawTransText);
              const zhText = transData.choices?.[0]?.message?.content?.trim();
              if (zhText && /[\u4e00-\u9fa5]/.test(zhText)) {
                parsedDesc = zhText;
              }
            } else {
              try { await transRes.body?.cancel(); } catch {}
            }
          } catch {} finally {
            clearTimeout(transTimer);
          }
        }

        return {
          title: parsedTitle,
          description: parsedDesc || fallback.description,
          aiUsed: true,
        };
      }
    } catch {}
    return fallback;
  }

  function normalizeBookmarkUrlForDedup(rawUrl: string): string {
    try {
      const u = new URL(String(rawUrl || '').trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      const port = (u.port && u.port !== '80' && u.port !== '443') ? `:${u.port}` : '';
      const path = u.pathname.replace(/\/+$/, '');
      const keepParams = new URLSearchParams();
      for (const [k, v] of u.searchParams.entries()) {
        if (!/^(?:utm_.*|spm|ref|fbclid|gclid)$/i.test(k)) {
          keepParams.append(k, v);
        }
      }
      keepParams.sort();
      const qs = keepParams.toString();
      return `${host}${port}${path}${qs ? `?${qs}` : ''}`.toLowerCase();
    } catch {
      return String(rawUrl || '').trim().toLowerCase().replace(/\/+$/, '');
    }
  }

  // 重复书签扫描（按归一化 URL 分组，忽略末尾斜杠、www、http/https 与常见追踪参数）
  fastify.get('/api/bookmarks/duplicates', { preHandler: [requireAuth] }, async () => {
    const rows = dbHelper.all(
      `SELECT b.id, b.title, b.url, b.description, b.category_id, b.is_private, b.created_at,
              c.name AS category_name
         FROM bookmarks b
         LEFT JOIN categories c ON b.category_id = c.id
        WHERE b.deleted_at IS NULL
        ORDER BY b.created_at ASC, b.id ASC`
    );
    const groupMap = new Map<string, any[]>();
    for (const row of rows) {
      const key = normalizeBookmarkUrlForDedup(row.url);
      if (!key) continue;
      const arr = groupMap.get(key) || [];
      arr.push(row);
      groupMap.set(key, arr);
    }
    const groups: Array<{ normalizedUrl: string; count: number; items: any[] }> = [];
    let totalDuplicateItems = 0;
    for (const [normalizedUrl, items] of groupMap.entries()) {
      if (items.length >= 2) {
        groups.push({ normalizedUrl, count: items.length, items });
        totalDuplicateItems += items.length - 1;
      }
    }
    groups.sort((a, b) => b.count - a.count);
    return { groups, totalDuplicateItems };
  });

  // 导入 Chrome / Edge / Firefox 导出的 Netscape 标准 HTML 书签文件（保留一/二级文件夹结构 + 自动去重）
  const htmlImportSchema = z.object({
    html: z.string().min(1, '请上传有效的书签 HTML 文件').max(5 * 1024 * 1024, 'HTML 书签文件不能超过 5MB'),
    isPrivate: z.boolean().optional().default(false),
    dedupe: z.boolean().optional().default(true),
  });

  const GENERIC_BROWSER_ROOT_FOLDERS = new Set([
    'bookmarks',
    'bookmarks bar',
    'bookmarks menu',
    'bookmarks toolbar',
    'other bookmarks',
    'mobile bookmarks',
    'favorites',
    'favorites bar',
    'other favorites',
    '书签栏',
    '书签菜单',
    '书签工具栏',
    '其他书签',
    '移动设备书签',
    '收藏夹栏',
    '其他收藏夹',
    '我的收藏',
  ]);

  fastify.post(
    '/api/bookmarks/import-html',
    { preHandler: [requireAuth], bodyLimit: 6 * 1024 * 1024 },
    async (request, reply) => {
      const parsed = htmlImportSchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'HTML 书签参数无效' });
      }
      const { html, isPrivate, dedupe } = parsed.data;
      const $ = cheerio.load(html);

      interface ParsedHtmlBm {
        title: string;
        url: string;
        topFolder: string | null;
        subFolder: string | null;
      }
      const collected: ParsedHtmlBm[] = [];

      function walkDl($dl: cheerio.Cheerio<any>, folderStack: string[]) {
        if (collected.length >= 5000) return;
        $dl.children().each((_, child) => {
          if (collected.length >= 5000) return;
          const tag = (child as any).tagName?.toLowerCase();
          const $child = $(child);
          if (tag === 'dt') {
            const $h3 = $child.children('h3').first();
            const $a = $child.children('a').first();
            if ($h3.length > 0) {
              const folderName = $h3.text().trim().slice(0, 50);
              const nextStack =
                folderName && !GENERIC_BROWSER_ROOT_FOLDERS.has(folderName.toLowerCase())
                  ? [...folderStack, folderName]
                  : folderStack;
              const $nestedDl = $child.children('dl').first();
              if ($nestedDl.length > 0) {
                walkDl($nestedDl, nextStack);
              }
            } else if ($a.length > 0) {
              const rawHref = String($a.attr('href') || '').trim();
              if (!/^https?:\/\//i.test(rawHref)) return;
              try {
                const u = new URL(rawHref);
                if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
              } catch {
                return;
              }
              const title = ($a.text().trim() || rawHref).slice(0, 200);
              collected.push({
                title,
                url: rawHref.slice(0, 2048),
                topFolder: folderStack[0] || null,
                subFolder: folderStack[1] || null,
              });
            }
          } else if (tag === 'dl') {
            walkDl($child, folderStack);
          }
        });
      }

      const rootDls = $('dl').filter((_, el) => $(el).parents('dl').length === 0);
      if (rootDls.length > 0) {
        rootDls.each((_, el) => walkDl($(el), []));
      } else {
        // 兜底提取所有直接 <a> 标签
        $('a[href]').each((_, el) => {
          if (collected.length >= 5000) return;
          const rawHref = String($(el).attr('href') || '').trim();
          if (!/^https?:\/\//i.test(rawHref)) return;
          collected.push({
            title: ($(el).text().trim() || rawHref).slice(0, 200),
            url: rawHref.slice(0, 2048),
            topFolder: null,
            subFolder: null,
          });
        });
      }

      if (collected.length === 0) {
        return reply.status(400).send({ error: '未在 HTML 文件中解析到有效的 http/https 书签链接' });
      }

      let categoriesCreated = 0;
      let bookmarksImported = 0;
      let bookmarksDeduplicated = 0;

      dbHelper.transaction(() => {
        const existingCats = dbHelper.all('SELECT id, name, parent_id FROM categories');
        const topByName = new Map<string, number>();
        const subByKey = new Map<string, number>();
        for (const c of existingCats) {
          if (c.parent_id == null) {
            topByName.set(String(c.name).trim(), Number(c.id));
          } else {
            subByKey.set(`${c.parent_id}::${String(c.name).trim()}`, Number(c.id));
          }
        }
        let nextCatSort = Number(dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories')?.m || 0);
        let nextBmSort = Number(dbHelper.get('SELECT COALESCE(MAX(sort_order), 0) AS m FROM bookmarks')?.m || 0);

        const existingUrlKeys = new Set<string>();
        if (dedupe) {
          for (const row of dbHelper.all('SELECT url FROM bookmarks WHERE deleted_at IS NULL')) {
            const k = normalizeBookmarkUrlForDedup(row.url);
            if (k) existingUrlKeys.add(k);
          }
        }

        const ensureTop = (name: string): number => {
          const clean = name.trim().slice(0, 50);
          const hit = topByName.get(clean);
          if (hit) return hit;
          nextCatSort += 1;
          const r = dbHelper.run(
            'INSERT INTO categories (name, icon, is_private, parent_id, sort_order) VALUES (?, ?, ?, NULL, ?)',
            [clean, 'Folder', isPrivate ? 1 : 0, nextCatSort]
          );
          const id = Number(r.lastInsertRowid);
          topByName.set(clean, id);
          categoriesCreated += 1;
          return id;
        };

        const ensureSub = (parentId: number, name: string): number => {
          const clean = name.trim().slice(0, 50);
          const key = `${parentId}::${clean}`;
          const hit = subByKey.get(key);
          if (hit) return hit;
          nextCatSort += 1;
          const r = dbHelper.run(
            'INSERT INTO categories (name, icon, is_private, parent_id, sort_order) VALUES (?, ?, ?, ?, ?)',
            [clean, 'Folder', isPrivate ? 1 : 0, parentId, nextCatSort]
          );
          const id = Number(r.lastInsertRowid);
          subByKey.set(key, id);
          categoriesCreated += 1;
          return id;
        };

        for (const item of collected) {
          const normKey = normalizeBookmarkUrlForDedup(item.url);
          if (dedupe && normKey && existingUrlKeys.has(normKey)) {
            bookmarksDeduplicated += 1;
            continue;
          }
          let catId: number | null = null;
          if (item.topFolder) {
            const topId = ensureTop(item.topFolder);
            catId = item.subFolder ? ensureSub(topId, item.subFolder) : topId;
          }
          nextBmSort += 1;
          dbHelper.run(
            `INSERT INTO bookmarks (title, description, url, backup_url, favicon, category_id, is_private, sort_order)
             VALUES (?, '', ?, NULL, ?, ?, ?, ?)`,
            [item.title, item.url, `/api/favicon?url=${encodeURIComponent(item.url)}`, catId, isPrivate ? 1 : 0, nextBmSort]
          );
          if (normKey) existingUrlKeys.add(normKey);
          bookmarksImported += 1;
        }
      });

      bumpCacheVersion('categories');
      bumpCacheVersion('bookmarks');
      saveDatabase();

      return {
        success: true,
        summary: {
          parsed: collected.length,
          categoriesCreated,
          bookmarksImported,
          bookmarksDeduplicated,
        },
      };
    }
  );

  const fetchMetaSchema = z.object({
    url: z.string().url('请输入有效的 URL'),
  });

  fastify.post('/api/bookmarks/fetch-meta', { preHandler: [requireAuth] }, async (request, reply) => {
    try {
      const { url } = fetchMetaSchema.parse(request.body);
      if (!isSafeUrl(url)) {
        return reply.status(400).send({ error: '目标 URL 不合法或属于受保护的私有网段/环回地址' });
      }

      let meta = { title: '', description: '', favicon: '' };
      let scraped = false;
      try {
        meta = await fetchSiteMeta(url);
        if (meta.title || meta.description) {
          scraped = true;
        }
      } catch {}

      const cleanResult = await getAiCleanMeta(meta.title, url, meta.description || '');
      meta.title = cleanResult.title || cleanSiteTitle('', url);
      meta.description = cleanResult.description || '';
      const aiUsed = !!cleanResult.aiUsed;

      if (!meta.favicon) {
        meta.favicon = `/api/favicon?url=${encodeURIComponent(url)}`;
      }
      return { meta, scraped, aiUsed };
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.status(400).send({ error: '请输入有效的 URL' });
      }
      return reply.status(500).send({ error: '抓取失败，请手动填写' });
    }
  });

  // ==================== 连通性检测 ====================

  fastify.post('/api/bookmarks/:id/check', { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      return reply.status(400).send({ error: '无效的书签 ID' });
    }
    const bookmark = dbHelper.get('SELECT url FROM bookmarks WHERE id = ?', [numId]);

    if (!bookmark) {
      return reply.status(404).send({ error: '书签不存在' });
    }

    const status = await checkUrlStatus(bookmark.url);
    dbHelper.run(
      "UPDATE bookmarks SET status = ?, last_check_at = datetime('now') WHERE id = ?",
      [status, numId]
    );
    bumpCacheVersion('bookmarks');
    saveDatabase();

    return { id: numId, status };
  });

  let isCheckingAll = false;

  function getDeadLinkCheckSettings() {
    const rows = dbHelper.all(
      `SELECT key, value FROM system_settings WHERE key IN ('deadlink_check_enabled', 'deadlink_check_interval_days', 'deadlink_last_run_at')`
    ) as Array<{ key: string; value: string }>;
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;
    const rawDays = Math.round(Number(map.deadlink_check_interval_days || 7));
    const intervalDays = Number.isFinite(rawDays) ? Math.min(30, Math.max(1, rawDays)) : 7;
    const offlineRow = dbHelper.get(`SELECT COUNT(*) as cnt FROM bookmarks WHERE deleted_at IS NULL AND status = 'offline'`) as { cnt?: number } | undefined;
    return {
      enabled: map.deadlink_check_enabled === 'true',
      intervalDays,
      lastRunAt: map.deadlink_last_run_at || null,
      offlineCount: Number(offlineRow?.cnt || 0),
    };
  }

  async function executeAllBookmarksCheck(notifyOnOffline = false): Promise<{
    results: { id: number; status: string; title: string }[];
    total: number;
    offlineCount: number;
  }> {
    isCheckingAll = true;
    try {
      const bookmarks = dbHelper.all('SELECT id, title, url FROM bookmarks WHERE deleted_at IS NULL') as Array<{
        id: number;
        title: string;
        url: string;
      }>;
      const results: { id: number; status: string; title: string }[] = [];

      // 并发控制：每次最多 5 个并发请求
      const batchSize = 5;
      for (let i = 0; i < bookmarks.length; i += batchSize) {
        const batch = bookmarks.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(async (bm) => {
            const status = await checkUrlStatus(bm.url);
            dbHelper.run(
              "UPDATE bookmarks SET status = ?, last_check_at = datetime('now') WHERE id = ?",
              [status, bm.id]
            );
            return { id: bm.id, status, title: bm.title };
          })
        );
        results.push(...batchResults);
      }

      const nowIso = new Date().toISOString();
      dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
        'deadlink_last_run_at',
        nowIso,
      ]);
      bumpCacheVersion('bookmarks');
      saveDatabase();

      const offlineItems = results.filter((r) => r.status === 'offline');
      recordSystemLog({
        category: 'runtime',
        level: offlineItems.length > 0 ? 'warn' : 'info',
        action: 'deadlink_check',
        title: `书签连通性巡检完成（共 ${results.length} 条，失效 ${offlineItems.length} 条）`,
        detail:
          offlineItems.length > 0
            ? `失效书签示例：${offlineItems.slice(0, 6).map((x) => x.title).join('、')}`
            : '全部书签均可正常访问',
      });
      if (notifyOnOffline && offlineItems.length > 0 && process.env.NODE_ENV !== 'test') {
        const cfg = getRawNotifySettings();
        const preview = offlineItems
          .slice(0, 8)
          .map((item) => `• ${item.title}`)
          .join('\n');
        const more = offlineItems.length > 8 ? `\n…等共 ${offlineItems.length} 条失效书签` : '';
        const title = `🔗 ZenLink 书签死链巡检报告 (${offlineItems.length} 条异常)`;
        const body = `本次共检测 ${results.length} 条书签，发现 ${offlineItems.length} 条无法访问：\n${preview}${more}\n\n可前往「系统设置 → 书签管理 → 仅看失效」一键清理或切换备用链接。`;
        if (cfg.tg_enabled && cfg.tg_bot_token.trim() && cfg.tg_chat_id.trim()) {
          sendTelegramPush(title, body, cfg).catch(() => {});
        }
        if (cfg.bark_enabled && cfg.bark_url.trim()) {
          sendBarkPush(title, body, cfg).catch(() => {});
        }
      }

      return { results, total: results.length, offlineCount: offlineItems.length };
    } finally {
      isCheckingAll = false;
    }
  }

  // 每小时检查一次是否到达定期死链巡检周期
  if (process.env.NODE_ENV !== 'test') {
    const deadLinkTimer = setInterval(() => {
      if (isCheckingAll) return;
      try {
        const cfg = getDeadLinkCheckSettings();
        if (!cfg.enabled) return;
        const lastMs = cfg.lastRunAt ? new Date(cfg.lastRunAt).getTime() : 0;
        const intervalMs = cfg.intervalDays * 24 * 3600 * 1000;
        if (!lastMs || Date.now() - lastMs >= intervalMs) {
          executeAllBookmarksCheck(true).catch(() => {});
        }
      } catch {}
    }, 3600_000);
    if (deadLinkTimer.unref) deadLinkTimer.unref();
  }

  const deadLinkSettingsSchema = z.object({
    enabled: z.boolean().optional(),
    intervalDays: z.number().int().min(1, '巡检间隔最少 1 天').max(30, '巡检间隔最多 30 天').optional(),
  });

  fastify.get('/api/bookmarks/check-settings', { preHandler: [requireAuth] }, async () => {
    return { settings: getDeadLinkCheckSettings(), checking: isCheckingAll };
  });

  fastify.post('/api/bookmarks/check-settings', { preHandler: [requireAuth] }, async (request, reply) => {
    const parsed = deadLinkSettingsSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '巡检配置无效' });
    }
    const cur = getDeadLinkCheckSettings();
    const nextEnabled = parsed.data.enabled !== undefined ? parsed.data.enabled : cur.enabled;
    const nextDays = parsed.data.intervalDays !== undefined ? parsed.data.intervalDays : cur.intervalDays;
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'deadlink_check_enabled',
      nextEnabled ? 'true' : 'false',
    ]);
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      'deadlink_check_interval_days',
      String(nextDays),
    ]);
    saveDatabase();
    return { success: true, settings: getDeadLinkCheckSettings() };
  });

  fastify.post('/api/bookmarks/check-all', { preHandler: [requireAuth] }, async (_request, reply) => {
    if (isCheckingAll) {
      return reply.status(409).send({ error: '正在执行全量连通性检测，请稍后再试' });
    }
    return executeAllBookmarksCheck(false);
  });
}
