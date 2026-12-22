import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { Readable, Transform } from 'stream';
import { z } from 'zod';
import dbHelper from '../db/index.js';
import { optionalAuth } from '../middleware/auth.js';
import { safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from '../services/meta-scraper.js';
import { matchesIfNoneMatch } from '../utils/cache.js';

function isCinemaPublicEnabled(): boolean {
  try {
    const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', ['cinema_public_enabled']) as
      | { value?: string }
      | undefined;
    if (!row || row.value === undefined || row.value === null) return true;
    return String(row.value) !== 'false';
  } catch {
    return true;
  }
}

async function requireCinemaAccess(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await optionalAuth(request, reply);
  if (!request.user && !isCinemaPublicEnabled()) {
    reply.status(401).send({ error: '在线观影暂未向游客开放，请先登录管理员账号' });
    return reply;
  }
}

const HLS_SIGN_SECRET = crypto.randomBytes(32);
const HLS_SIGN_TTL_SEC = 6 * 3600;
const MAX_HLS_SEGMENT_BYTES = 25 * 1024 * 1024;

function computeHlsSig(targetUrl: string, exp: string): string {
  return crypto
    .createHmac('sha256', HLS_SIGN_SECRET)
    .update(`${exp}\n${targetUrl}`)
    .digest('base64url');
}

function buildSignedHlsUrl(targetUrl: string): string {
  const exp = String(Math.floor(Date.now() / 1000) + HLS_SIGN_TTL_SEC);
  const sig = computeHlsSig(targetUrl, exp);
  return `/api/cinema/hls?url=${encodeURIComponent(targetUrl)}&exp=${exp}&sig=${sig}`;
}

function verifyHlsSig(targetUrl: string, exp?: string, sig?: string): boolean {
  if (!exp || !sig || !/^\d{10,12}$/.test(exp)) return false;
  const expNum = Number(exp);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(expNum) || expNum < nowSec || expNum > nowSec + HLS_SIGN_TTL_SEC + 60) {
    return false;
  }
  const expected = computeHlsSig(targetUrl, exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface DoubanSubjectItem {
  id: string;
  title: string;
  rate: string;
  cover: string;
  url: string;
  isNew: boolean;
}

export interface CinemaEpisode {
  name: string;
  url: string;
  proxyUrl?: string;
  isM3u8: boolean;
}

export interface CinemaPlayGroup {
  name: string;
  episodes: CinemaEpisode[];
}

export interface CinemaVodItem {
  sourceName: string;
  vodId: string;
  title: string;
  pic: string;
  year: string;
  area: string;
  typeName: string;
  remarks: string;
  actor: string;
  content: string;
  groups: CinemaPlayGroup[];
}

const DOUBAN_CACHE_TTL_MS = 15 * 60 * 1000;
const POSTER_CACHE_TTL_MS = 60 * 60 * 1000;
const POSTER_CACHE_MAX_ITEMS = 120;
const POSTER_CACHE_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
let posterCacheBytes = 0;
const doubanCache = new Map<string, { expiresAt: number; items: DoubanSubjectItem[] }>();
const doubanInFlight = new Map<string, Promise<DoubanSubjectItem[]>>();
const posterCache = new Map<string, { expiresAt: number; buf: Buffer; contentType: string }>();
const posterInFlight = new Map<string, Promise<{ buf: Buffer; contentType: string } | null>>();
// 按 CDN 域名记忆最优拉流路径（direct 优先避免海外代理被国内视频 CDN 403 拦截，失败自动切 proxy）
const hlsHostRouteCache = new Map<string, { mode: 'direct' | 'proxy'; expiresAt: number }>();
const cinemaFanoutRateMap = new Map<string, { count: number; resetAt: number }>();
const CINEMA_FANOUT_LIMIT_PER_MIN = 30;
const cinemaReadRateMap = new Map<string, { count: number; resetAt: number }>();
const CINEMA_READ_LIMIT_PER_MIN = 180;
const cinemaHlsRateMap = new Map<string, { count: number; resetAt: number }>();
const CINEMA_HLS_LIMIT_PER_MIN = 240;

const GUEST_ALLOWED_CMS_ORIGINS = new Set([
  'https://bfzyapi.com',
  'https://cj.rycjapi.com',
  'https://jszyapi.com',
  'https://api.wujinapi.me',
  'https://ffzy5.tv',
]);

const SAFE_HLS_MEDIA_MIME_RE =
  /^(?:video\/(?:mp2t|mp4|webm|x-mpegurl|quicktime|x-matroska)|audio\/(?:mp4|aac|mpeg|webm|ogg)|application\/(?:vnd\.apple\.mpegurl|x-mpegurl|octet-stream|mp4))$/i;
const FORBIDDEN_PROXY_MIME_RE =
  /(?:text\/html|application\/xhtml|javascript|ecmascript|image\/svg|text\/xml|application\/xml)/i;

function isAllowedGuestCmsUrl(apiUrl: string): boolean {
  try {
    const parsed = new URL(apiUrl);
    return parsed.protocol === 'https:' && GUEST_ALLOWED_CMS_ORIGINS.has(parsed.origin.toLowerCase());
  } catch {
    return false;
  }
}

function checkCinemaHlsRate(ip: string): boolean {
  const now = Date.now();
  if (cinemaHlsRateMap.size > 2000) {
    for (const [k, v] of cinemaHlsRateMap.entries()) {
      if (v.resetAt <= now) cinemaHlsRateMap.delete(k);
    }
    if (cinemaHlsRateMap.size > 2000) cinemaHlsRateMap.clear();
  }
  const rec = cinemaHlsRateMap.get(ip);
  if (!rec || rec.resetAt <= now) {
    cinemaHlsRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= CINEMA_HLS_LIMIT_PER_MIN) return false;
  rec.count++;
  return true;
}

function deletePosterCacheEntry(key: string) {
  const existing = posterCache.get(key);
  if (existing) {
    posterCacheBytes = Math.max(0, posterCacheBytes - existing.buf.length);
    posterCache.delete(key);
  }
}

function setPosterCacheEntry(key: string, entry: { expiresAt: number; buf: Buffer; contentType: string }) {
  deletePosterCacheEntry(key);
  if (entry.buf.length > POSTER_CACHE_MAX_TOTAL_BYTES / 4) return;
  while (
    posterCache.size >= POSTER_CACHE_MAX_ITEMS ||
    posterCacheBytes + entry.buf.length > POSTER_CACHE_MAX_TOTAL_BYTES
  ) {
    const oldest = posterCache.keys().next().value;
    if (!oldest) break;
    deletePosterCacheEntry(oldest);
  }
  posterCache.set(key, entry);
  posterCacheBytes += entry.buf.length;
}

function checkCinemaReadRate(ip: string): boolean {
  const now = Date.now();
  if (cinemaReadRateMap.size > 2000) {
    for (const [k, v] of cinemaReadRateMap.entries()) {
      if (v.resetAt <= now) cinemaReadRateMap.delete(k);
    }
    if (cinemaReadRateMap.size > 2000) cinemaReadRateMap.clear();
  }
  const rec = cinemaReadRateMap.get(ip);
  if (!rec || rec.resetAt <= now) {
    cinemaReadRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= CINEMA_READ_LIMIT_PER_MIN) return false;
  rec.count++;
  return true;
}

function checkCinemaFanoutRate(ip: string): boolean {
  const now = Date.now();
  if (cinemaFanoutRateMap.size > 2000) {
    for (const [k, v] of cinemaFanoutRateMap.entries()) {
      if (v.resetAt <= now) cinemaFanoutRateMap.delete(k);
    }
    if (cinemaFanoutRateMap.size > 2000) cinemaFanoutRateMap.clear();
  }
  const rec = cinemaFanoutRateMap.get(ip);
  if (!rec || rec.resetAt <= now) {
    cinemaFanoutRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= CINEMA_FANOUT_LIMIT_PER_MIN) return false;
  rec.count++;
  return true;
}

const cinemaCacheCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of doubanCache.entries()) {
    if (v.expiresAt <= now) doubanCache.delete(k);
  }
  for (const [k, v] of posterCache.entries()) {
    if (v.expiresAt <= now) deletePosterCacheEntry(k);
  }
  for (const [k, v] of hlsHostRouteCache.entries()) {
    if (v.expiresAt <= now) hlsHostRouteCache.delete(k);
  }
  for (const [k, v] of cinemaFanoutRateMap.entries()) {
    if (v.resetAt <= now) cinemaFanoutRateMap.delete(k);
  }
  for (const [k, v] of cinemaReadRateMap.entries()) {
    if (v.resetAt <= now) cinemaReadRateMap.delete(k);
  }
  for (const [k, v] of cinemaHlsRateMap.entries()) {
    if (v.resetAt <= now) cinemaHlsRateMap.delete(k);
  }
}, 60_000);
cinemaCacheCleanupTimer.unref();

async function fetchHlsSmart(
  targetUrl: string,
  headers: Record<string, string>,
  externalSignal?: AbortSignal
): Promise<Response> {
  let host = '';
  try {
    host = new URL(targetUrl).hostname.toLowerCase();
  } catch {}
  const now = Date.now();
  const cached = host ? hlsHostRouteCache.get(host) : undefined;
  const preferredMode: 'direct' | 'proxy' = cached && cached.expiresAt > now ? cached.mode : 'direct';

  // 仅对建连与响应头设置超时，响应头到达后立即释放定时器，防止大分片流式传输中途被误杀
  const tryFetch = async (mode: 'direct' | 'proxy', connectTimeoutMs: number): Promise<Response> => {
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (externalSignal?.aborted) {
      controller.abort();
    } else if (externalSignal) {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), connectTimeoutMs);
    try {
      const res = await safeFetch(targetUrl, {
        headers,
        direct: mode === 'direct',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      return res;
    } catch (err) {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      throw err;
    }
  };

  try {
    const first = await tryFetch(preferredMode, preferredMode === 'direct' ? 7000 : 12000);
    if (first.ok || first.status === 206) {
      if (host) {
        if (hlsHostRouteCache.size > 200) {
          const oldest = hlsHostRouteCache.keys().next().value;
          if (oldest) hlsHostRouteCache.delete(oldest);
        }
        hlsHostRouteCache.set(host, { mode: preferredMode, expiresAt: now + 30 * 60 * 1000 });
      }
      return first;
    }
    // 403/5xx 时尝试另一条路径（例如国内 CDN 在海外代理下 403，或海外源在直连下不通）
    if ([403, 451, 500, 502, 503, 504].includes(first.status)) {
      try { await first.body?.cancel(); } catch {}
      const alt: 'direct' | 'proxy' = preferredMode === 'direct' ? 'proxy' : 'direct';
      const second = await tryFetch(alt, 12000);
      if (second.ok || second.status === 206) {
        if (host) hlsHostRouteCache.set(host, { mode: alt, expiresAt: now + 30 * 60 * 1000 });
        return second;
      }
      return second;
    }
    return first;
  } catch {
    const alt: 'direct' | 'proxy' = preferredMode === 'direct' ? 'proxy' : 'direct';
    const second = await tryFetch(alt, 12000);
    if (second.ok || second.status === 206) {
      if (host) hlsHostRouteCache.set(host, { mode: alt, expiresAt: now + 30 * 60 * 1000 });
    }
    return second;
  }
}

function stripHtmlTags(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAppleCmsPlayGroups(playFromRaw: string, playUrlRaw: string): CinemaPlayGroup[] {
  const fromParts = String(playFromRaw || '').split('$$$');
  const urlParts = String(playUrlRaw || '').split('$$$');
  const groups: CinemaPlayGroup[] = [];

  for (let i = 0; i < urlParts.length; i++) {
    const groupName = (fromParts[i] || `线路 ${i + 1}`).trim();
    const rawList = (urlParts[i] || '').trim();
    if (!rawList) continue;
    const episodes: CinemaEpisode[] = [];
    for (const seg of rawList.split('#')) {
      const trimmed = seg.trim();
      if (!trimmed) continue;
      const dollarIdx = trimmed.indexOf('$');
      let epName = '';
      let epUrl = '';
      if (dollarIdx > 0) {
        epName = trimmed.slice(0, dollarIdx).trim();
        epUrl = trimmed.slice(dollarIdx + 1).trim();
      } else {
        epName = `第 ${episodes.length + 1} 集`;
        epUrl = trimmed;
      }
      if (!/^https?:\/\//i.test(epUrl)) continue;
      let parsedPath = '';
      try {
        parsedPath = new URL(epUrl).pathname.toLowerCase();
      } catch {
        continue;
      }
      const isM3u8 = /\.m3u8(\?|$)/i.test(epUrl) || parsedPath.includes('m3u8');
      const isDirectVideo = /\.(mp4|webm|mkv|mov)(\?|$)/i.test(epUrl);
      if (!isM3u8 && !isDirectVideo) continue;
      episodes.push({
        name: epName || `第 ${episodes.length + 1} 集`,
        url: epUrl,
        ...(isM3u8 ? { proxyUrl: buildSignedHlsUrl(epUrl) } : {}),
        isM3u8,
      });
    }
    if (episodes.length > 0) {
      groups.push({ name: groupName, episodes });
    }
  }

  // 优先将包含 m3u8 直链的线路排在前面
  groups.sort((a, b) => {
    const aHas = a.episodes.some((e) => e.isM3u8) ? 1 : 0;
    const bHas = b.episodes.some((e) => e.isM3u8) ? 1 : 0;
    return bHas - aHas;
  });
  return groups;
}

function rewriteM3u8Content(content: string, baseUrl: string): string {
  const toProxy = (rawRef: string): string => {
    const cleaned = rawRef.trim();
    if (!cleaned || cleaned.startsWith('data:')) return cleaned;
    try {
      const resolved = new URL(cleaned, baseUrl).toString();
      if (!/^https?:\/\//i.test(resolved)) return cleaned;
      return buildSignedHlsUrl(resolved);
    } catch {
      return cleaned;
    }
  };

  return content
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // 重写 #EXT-X-KEY / #EXT-X-MAP 中的 URI="..."
        return line.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${toProxy(uri)}"`);
      }
      return toProxy(trimmed);
    })
    .join('\n');
}

const searchSchema = z.object({
  keyword: z.string().trim().min(1).max(100),
  sources: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(40),
        apiUrl: z.string().trim().url().max(500),
      })
    )
    .min(1)
    .max(10),
});

const pingSchema = z.object({
  sources: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(64),
        name: z.string().trim().min(1).max(40),
        apiUrl: z.string().trim().url().max(500),
      })
    )
    .min(1)
    .max(10),
});

export default async function cinemaRoutes(fastify: FastifyInstance) {
  // 1. 豆瓣热门推荐影片（电影 / 剧集 / 分类标签）
  fastify.get('/api/cinema/douban', { preHandler: [requireCinemaAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkCinemaReadRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '请求过于频繁，请稍后再试', items: [] });
    }
    const q = request.query as { type?: string; tag?: string; page_limit?: string; page_start?: string };
    const type = q.type === 'tv' ? 'tv' : 'movie';
    const tag = String(q.tag || '热门').trim().slice(0, 24) || '热门';
    const limit = Math.min(30, Math.max(6, Number(q.page_limit) || 24));
    const start = Math.min(200, Math.max(0, Number(q.page_start) || 0));

    const cacheKey = `${type}:${tag}:${limit}:${start}`;
    const now = Date.now();
    const cached = doubanCache.get(cacheKey);
    const sendDouban = (items: DoubanSubjectItem[], isStale = false) => {
      const etag = `W/"db-${crypto.createHash('sha1').update(`${cacheKey}:${items.map((i) => i.id).join(',')}`).digest('hex').slice(0, 12)}"`;
      reply.header('ETag', etag).header('Cache-Control', isStale ? 'public, max-age=30' : 'public, max-age=600');
      if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
        return reply.status(304).send();
      }
      return reply.send({ items });
    };
    if (cached && cached.expiresAt > now) {
      return sendDouban(cached.items);
    }

    try {
      let pending = doubanInFlight.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          const url = `https://movie.douban.com/j/search_subjects?type=${encodeURIComponent(type)}&tag=${encodeURIComponent(tag)}&sort=recommend&page_limit=${limit}&page_start=${start}`;
          const res = await safeFetch(url, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Referer: 'https://movie.douban.com/',
              Accept: 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(10000),
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const text = await getBoundedResponseText(res, 512 * 1024);
          const data = JSON.parse(text);
          const subjects: any[] = Array.isArray(data?.subjects) ? data.subjects : [];
          const items: DoubanSubjectItem[] = subjects
            .filter((s) => s && s.title)
            .map((s) => {
              const rawCover = String(s.cover || '').trim().replace(/^http:\/\/(img\d*\.doubanio\.com\/)/i, 'https://$1');
              const proxiedCover = /^https:\/\/img\d*\.doubanio\.com\//i.test(rawCover)
                ? `/api/cinema/poster?url=${encodeURIComponent(rawCover)}`
                : rawCover;
              return {
                id: String(s.id || ''),
                title: String(s.title || '').trim(),
                rate: String(s.rate || '').trim(),
                cover: proxiedCover,
                url: String(s.url || '').trim(),
                isNew: Boolean(s.is_new),
              };
            });
          if (doubanCache.size > 60) {
            const oldest = doubanCache.keys().next().value;
            if (oldest) doubanCache.delete(oldest);
          }
          doubanCache.set(cacheKey, { expiresAt: Date.now() + DOUBAN_CACHE_TTL_MS, items });
          return items;
        })().finally(() => {
          if (doubanInFlight.get(cacheKey) === pending) {
            doubanInFlight.delete(cacheKey);
          }
        });
        doubanInFlight.set(cacheKey, pending);
      }
      const items = await pending;
      return sendDouban(items);
    } catch {
      if (cached?.items?.length) {
        return sendDouban(cached.items, true);
      }
      return reply.status(502).send({ error: '拉取豆瓣片单失败，请稍后重试', items: [] });
    }
  });

  // 1.5 豆瓣海报同源防盗链代理（严格限定 doubanio.com 域名白名单 + LRU 缓存 + 多 CDN 镜像与直连/代理自动回退）
  async function fetchDoubanPosterSmart(parsed: URL): Promise<{ buf: Buffer; contentType: string } | null> {
    const mirrorHosts = [parsed.hostname.toLowerCase(), 'img1.doubanio.com', 'img2.doubanio.com', 'img3.doubanio.com', 'img9.doubanio.com'];
    const uniqueHosts = Array.from(new Set(mirrorHosts)).slice(0, 3);
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Referer: 'https://movie.douban.com/',
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    };

    const tryOnce = async (targetUrl: string, direct: boolean, timeoutMs: number): Promise<{ buf: Buffer; contentType: string } | null> => {
      try {
        const upstream = await safeFetch(targetUrl, {
          headers,
          direct,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!upstream.ok) {
          try { await upstream.body?.cancel(); } catch {}
          return null;
        }
        const ct = (upstream.headers.get('content-type') || '').toLowerCase();
        if (ct && !ct.startsWith('image/')) {
          try { await upstream.body?.cancel(); } catch {}
          return null;
        }
        const buf = await getBoundedResponseBuffer(upstream, 5 * 1024 * 1024);
        if (buf.length < 128) return null;
        return { buf, contentType: ct.startsWith('image/') ? ct : 'image/jpeg' };
      } catch {
        return null;
      }
    };

    for (const host of uniqueHosts) {
      const candidate = new URL(parsed.toString());
      candidate.hostname = host;
      const targetUrl = candidate.toString();
      const directHit = await tryOnce(targetUrl, true, 5500);
      if (directHit) return directHit;
      const proxyHit = await tryOnce(targetUrl, false, 8000);
      if (proxyHit) return proxyHit;
    }
    return null;
  }

  fastify.get('/api/cinema/poster', { preHandler: [requireCinemaAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkCinemaReadRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '海报请求过于频繁，请稍后再试' });
    }
    const { url } = request.query as { url?: string };
    const raw = String(url || '').trim();
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return reply.status(400).send({ error: '非法海报地址' });
    }
    if (parsed.protocol !== 'https:' || !/^img\d*\.doubanio\.com$/i.test(parsed.hostname)) {
      return reply.status(400).send({ error: '仅允许代理豆瓣官方海报域名' });
    }
    const cacheKey = `${parsed.pathname}${parsed.search}`;
    const now = Date.now();
    const cached = posterCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      posterCache.delete(cacheKey);
      posterCache.set(cacheKey, cached);
      return reply
        .header('Content-Type', cached.contentType)
        .header('Cache-Control', 'public, max-age=86400')
        .header('X-Content-Type-Options', 'nosniff')
        .send(cached.buf);
    }

    let pending = posterInFlight.get(cacheKey);
    if (!pending) {
      pending = fetchDoubanPosterSmart(parsed).finally(() => {
        posterInFlight.delete(cacheKey);
      });
      posterInFlight.set(cacheKey, pending);
    }
    const result = await pending;
    if (!result) {
      return reply.status(502).send({ error: '海报拉取失败' });
    }
    setPosterCacheEntry(cacheKey, {
      expiresAt: Date.now() + POSTER_CACHE_TTL_MS,
      buf: result.buf,
      contentType: result.contentType,
    });
    return reply
      .header('Content-Type', result.contentType)
      .header('Cache-Control', 'public, max-age=86400')
      .header('X-Content-Type-Options', 'nosniff')
      .send(result.buf);
  });

  // 2. 苹果 CMS v10 多资源站聚合搜索（SSRF 防护 + 并发容错 + 单 IP 限流）
  fastify.post('/api/cinema/search', { preHandler: [requireCinemaAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkCinemaFanoutRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '搜索过于频繁，请稍后再试' });
    }
    const parsed = searchSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请提供有效的影片名称与苹果 CMS 资源站地址' });
    }
    const { keyword, sources } = parsed.data;
    if (!request.user) {
      const unauthorizedSource = sources.find((src) => !isAllowedGuestCmsUrl(src.apiUrl));
      if (unauthorizedSource) {
        return reply.status(403).send({ error: '游客仅允许使用内置默认资源站，自定义资源站请先登录管理员账号' });
      }
    }
    const results: CinemaVodItem[] = [];
    const failedSources: string[] = [];

    await Promise.all(
      sources.map(async (src) => {
        try {
          const sep = src.apiUrl.includes('?') ? '&' : '?';
          const targetUrl = `${src.apiUrl}${sep}ac=detail&wd=${encodeURIComponent(keyword)}`;
          const res = await safeFetch(targetUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 ZenLink/1.0',
              Accept: 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            failedSources.push(src.name);
            return;
          }
          const text = await getBoundedResponseText(res, 1536 * 1024);
          const data = JSON.parse(text);
          const list: any[] = Array.isArray(data?.list) ? data.list : [];
          for (const item of list.slice(0, 15)) {
            const groups = parseAppleCmsPlayGroups(
              String(item?.vod_play_from || ''),
              String(item?.vod_play_url || '')
            );
            if (groups.length === 0) continue;
            results.push({
              sourceName: src.name,
              vodId: String(item?.vod_id || ''),
              title: String(item?.vod_name || '').trim(),
              pic: String(item?.vod_pic || '').trim(),
              year: String(item?.vod_year || '').trim(),
              area: String(item?.vod_area || '').trim(),
              typeName: String(item?.type_name || '').trim(),
              remarks: String(item?.vod_remarks || '').trim(),
              actor: String(item?.vod_actor || '').trim(),
              content: stripHtmlTags(String(item?.vod_content || item?.vod_blurb || '')).slice(0, 220),
              groups,
            });
          }
        } catch {
          failedSources.push(src.name);
        }
      })
    );

    return reply.send({ results, failedSources });
  });

  // 2.5 苹果 CMS 资源站并发连通性与延迟测速
  fastify.post('/api/cinema/ping', { preHandler: [requireCinemaAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkCinemaFanoutRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '测速过于频繁，请稍后再试' });
    }
    const parsed = pingSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请提供有效的资源站列表' });
    }
    if (!request.user) {
      const unauthorizedSource = parsed.data.sources.find((src) => !isAllowedGuestCmsUrl(src.apiUrl));
      if (unauthorizedSource) {
        return reply.status(403).send({ error: '游客仅允许测速内置默认资源站，自定义资源站请先登录管理员账号' });
      }
    }
    const results = await Promise.all(
      parsed.data.sources.map(async (src) => {
        const started = Date.now();
        try {
          const sep = src.apiUrl.includes('?') ? '&' : '?';
          const res = await safeFetch(`${src.apiUrl}${sep}ac=list&pg=1`, {
            headers: {
              'User-Agent': 'Mozilla/5.0 ZenLink/1.0',
              Accept: 'application/json, text/plain, */*',
            },
            signal: AbortSignal.timeout(5000),
          });
          const latencyMs = Date.now() - started;
          if (!res.ok) {
            return { id: src.id, ok: false, latencyMs, status: res.status };
          }
          const text = await getBoundedResponseText(res, 64 * 1024);
          let validJson = false;
          try {
            const j = JSON.parse(text);
            validJson = Array.isArray(j?.list) || typeof j?.code !== 'undefined';
          } catch {}
          return { id: src.id, ok: validJson, latencyMs, status: res.status };
        } catch {
          return { id: src.id, ok: false, latencyMs: Date.now() - started, status: 0 };
        }
      })
    );
    return reply.send({ results });
  });

  // 3. HLS (.m3u8 / .ts) 同源签名安全流式代理（HMAC 签名防开放代理滥用 + SSRF 防护 + 沙箱 CSP + Content-Type 白名单 + 流式零缓冲）
  fastify.get('/api/cinema/hls', { preHandler: [requireCinemaAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkCinemaHlsRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '视频流请求过于频繁，请稍后再试' });
    }
    const { url, exp, sig } = request.query as { url?: string; exp?: string; sig?: string };
    const targetUrl = String(url || '').trim();
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl) || targetUrl.length > 2048) {
      return reply.status(400).send({ error: '非法视频流地址' });
    }
    if (!verifyHlsSig(targetUrl, exp, sig)) {
      return reply.status(403).send({ error: '视频流访问签名无效或已过期' });
    }

    const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
    const upstreamAbort = new AbortController();
    let clientDisconnected = false;
    const onClientClose = () => {
      if (!reply.raw.writableEnded) {
        clientDisconnected = true;
        upstreamAbort.abort();
      }
    };
    request.raw.once('close', onClientClose);

    try {
      const upstream = await fetchHlsSmart(
        targetUrl,
        {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
          Accept: '*/*',
          ...(rangeHeader ? { Range: rangeHeader } : {}),
        },
        upstreamAbort.signal
      );
      if (!upstream.ok && upstream.status !== 206) {
        request.raw.off('close', onClientClose);
        return reply.status(502).send({ error: `视频流上游异常 (HTTP ${upstream.status})` });
      }
      const rawCt = (upstream.headers.get('content-type') || '').toLowerCase();
      const baseCt = rawCt.split(';')[0].trim();
      if (baseCt && FORBIDDEN_PROXY_MIME_RE.test(baseCt)) {
        try { await upstream.body?.cancel(); } catch {}
        request.raw.off('close', onClientClose);
        return reply.status(502).send({ error: '视频流上游返回了非媒体内容类型' });
      }

      const isPlaylist =
        baseCt.includes('mpegurl') ||
        baseCt.includes('m3u8') ||
        /\.m3u8(\?|$)/i.test(targetUrl);

      if (isPlaylist) {
        const text = await getBoundedResponseText(upstream, 2 * 1024 * 1024);
        request.raw.off('close', onClientClose);
        const rewritten = rewriteM3u8Content(text, upstream.url || targetUrl);
        return reply
          .header('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8')
          .header('Content-Security-Policy', "default-src 'none'; sandbox")
          .header('Cache-Control', 'private, max-age=120')
          .header('X-Content-Type-Options', 'nosniff')
          .send(rewritten);
      }

      const contentLengthHeader = upstream.headers.get('content-length');
      const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;
      if (contentLength > MAX_HLS_SEGMENT_BYTES) {
        try { await upstream.body?.cancel(); } catch {}
        request.raw.off('close', onClientClose);
        return reply.status(413).send({ error: '视频分片体积超过限制' });
      }

      const safeContentType = baseCt && SAFE_HLS_MEDIA_MIME_RE.test(baseCt) ? baseCt : 'application/octet-stream';
      const contentRange = upstream.headers.get('content-range');
      reply
        .code(upstream.status === 206 ? 206 : 200)
        .header('Content-Type', safeContentType)
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Content-Disposition', 'attachment')
        .header('Accept-Ranges', 'bytes')
        .header('Cache-Control', 'private, max-age=600')
        .header('X-Content-Type-Options', 'nosniff');
      if (contentLengthHeader) reply.header('Content-Length', contentLengthHeader);
      if (contentRange) reply.header('Content-Range', contentRange);

      if (upstream.body) {
        let streamedBytes = 0;
        const sourceStream = Readable.fromWeb(upstream.body as any);
        const limiter = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            streamedBytes += chunk.length;
            if (streamedBytes > MAX_HLS_SEGMENT_BYTES) {
              cb(new Error('HLS segment size limit exceeded'));
              return;
            }
            cb(null, chunk);
          },
        });
        sourceStream.on('error', () => {
          limiter.destroy();
        });
        limiter.on('close', () => {
          request.raw.off('close', onClientClose);
          if (!sourceStream.destroyed) sourceStream.destroy();
        });
        return reply.send(sourceStream.pipe(limiter));
      }
      request.raw.off('close', onClientClose);
      const buf = await getBoundedResponseBuffer(upstream, MAX_HLS_SEGMENT_BYTES);
      return reply.send(buf);
    } catch {
      request.raw.off('close', onClientClose);
      if (clientDisconnected) return;
      return reply.status(502).send({ error: '拉取视频流失败' });
    }
  });
}
