import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Readable, Transform } from 'stream';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth, requireAdmin, optionalAuth, isAdminUser } from '../middleware/auth.js';
import { encryptAtRest } from '../utils/crypto-at-rest.js';
import { safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from '../services/meta-scraper.js';
import { createRateLimiter } from '../utils/rate-limit.js';
import {
  normalizeYouTubeCookies,
  formatDuration,
  extractVideoIdFromUrl,
  extractPlaylistIdFromUrl,
  type LyricsResult,
} from '../services/ytmusic-helpers.js';
import {
  YTMUSIC_COOKIE_SETTING_KEY,
  DEFAULT_PIPED_INSTANCES,
  PRIVATE_ONLY_PLAYLIST_RE,
  COVER_HOST_RE,
  BILI_COVER_HOST_RE,
  SAFE_AUDIO_MIME_RE,
  FORBIDDEN_AUDIO_UPSTREAM_MIME_RE,
  CURATED_DIRECT_THEME_MAP,
  streamUrlCache,
  checkYtDlpAvailable,
  loadStoredYouTubeCookies,
  isValidStreamId,
  toProxiedCoverUrl,
  cleanMusicSearchText,
  getHealthyBases,
  markNodeFailed,
  markNodeHealthy,
  clearYtMusicAccountCaches,
  pruneYtMusicServiceCaches,
  searchViaBilibili,
  fetchLyricsViaNetEase,
  fetchLyricsViaLrclib,
  searchViaPiped,
  searchViaYoutubeHtml,
  fetchPlaylistViaYoutubeHtml,
  resolveAudioStreamUrl,
  normalizeYoutubeChannelPlaylistsUrl,
  fetchPlaylistViaInnerTube,
  resolveDirectThemePlaylist,
  fetchYtMusicRecommendations,
  fetchChannelPlaylistsViaHtml,
  fetchAccountPlaylistsViaCookies,
  type YtTrackItem,
  type YtChannelPlaylistSummary,
} from '../services/ytmusic-service.js';

export type { YtTrackItem, YtChannelPlaylistSummary };

function isYtMusicPublicEnabled(): boolean {
  try {
    const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', ['ytmusic_public_enabled']) as
      | { value?: string }
      | undefined;
    if (!row || row.value === undefined || row.value === null) return true;
    return String(row.value) !== 'false';
  } catch {
    return true;
  }
}

async function requireYtMusicAccess(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await optionalAuth(request, reply);
  if (!request.user && !isYtMusicPublicEnabled()) {
    reply.status(401).send({ error: 'YouTube Music 暂未向游客开放，请先登录管理员账号' });
    return reply;
  }
}

const COVER_CACHE_TTL_MS = 60 * 60 * 1000;
const COVER_CACHE_MAX_ITEMS = 150;
const COVER_CACHE_MAX_TOTAL_BYTES = 24 * 1024 * 1024;
let coverCacheBytes = 0;
const coverCache = new Map<string, { expiresAt: number; buf: Buffer; contentType: string }>();
const coverInFlight = new Map<string, Promise<{ buf: Buffer; contentType: string } | null>>();

function deleteCoverCacheEntry(key: string) {
  const existing = coverCache.get(key);
  if (existing) {
    coverCacheBytes = Math.max(0, coverCacheBytes - existing.buf.length);
    coverCache.delete(key);
  }
}

function setCoverCacheEntry(key: string, entry: { expiresAt: number; buf: Buffer; contentType: string }) {
  deleteCoverCacheEntry(key);
  if (entry.buf.length > COVER_CACHE_MAX_TOTAL_BYTES / 4) return;
  while (
    coverCache.size >= COVER_CACHE_MAX_ITEMS ||
    coverCacheBytes + entry.buf.length > COVER_CACHE_MAX_TOTAL_BYTES
  ) {
    const oldest = coverCache.keys().next().value;
    if (!oldest) break;
    deleteCoverCacheEntry(oldest);
  }
  coverCache.set(key, entry);
  coverCacheBytes += entry.buf.length;
}

const ytmRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
const YTM_RATE_LIMIT_PER_MIN = 40;
const ytmStreamRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
const YTM_STREAM_RATE_LIMIT_PER_MIN = 180;
const ytmCoverRateLimiter = createRateLimiter({ maxEntries: 2000, defaultWindowMs: 60_000 });
const YTM_COVER_RATE_LIMIT_PER_MIN = 260;
const MAX_AUDIO_STREAM_BYTES = 50 * 1024 * 1024;

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX_ITEMS = 100;
const searchCache = new Map<string, { items: YtTrackItem[]; expiresAt: number }>();
const searchInFlight = new Map<string, Promise<YtTrackItem[]>>();

const LYRICS_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const LYRICS_CACHE_MAX_ITEMS = 200;
const lyricsCache = new Map<string, { data: LyricsResult; expiresAt: number }>();
const lyricsInFlight = new Map<string, Promise<LyricsResult>>();

function checkYtmStreamRate(ip: string): boolean {
  return ytmStreamRateLimiter.consume(ip, YTM_STREAM_RATE_LIMIT_PER_MIN, 60_000).allowed;
}

function checkYtmCoverRate(ip: string): boolean {
  return ytmCoverRateLimiter.consume(ip, YTM_COVER_RATE_LIMIT_PER_MIN, 60_000).allowed;
}

function checkYtmRate(ip: string): boolean {
  return ytmRateLimiter.consume(ip, YTM_RATE_LIMIT_PER_MIN, 60_000).allowed;
}

const ytmCacheCleanupTimer = setInterval(() => {
  const now = Date.now();
  pruneYtMusicServiceCaches(now);
  for (const [k, v] of coverCache.entries()) {
    if (v.expiresAt <= now) deleteCoverCacheEntry(k);
  }
  for (const [k, v] of lyricsCache.entries()) {
    if (v.expiresAt <= now) lyricsCache.delete(k);
  }
  for (const [k, v] of searchCache.entries()) {
    if (v.expiresAt <= now) searchCache.delete(k);
  }
}, 60_000);
ytmCacheCleanupTimer.unref();

const playlistSchema = z.object({
  url: z.string().trim().min(2).max(1024),
  pipedApi: z.string().trim().max(256).optional(),
});

const channelPlaylistsSchema = z.object({
  channel: z.string().trim().min(2).max(512),
});

const cookieSaveSchema = z.object({
  cookies: z.string().trim().min(10).max(200_000),
});

export default async function ytmusicRoutes(fastify: FastifyInstance) {
  // 0. YouTube Cookie 登录态管理（AES-256-GCM 静态加密，永不向前端回显明文 Cookie；未登录仅返回布尔状态）
  fastify.get('/api/ytmusic/cookie-status', { preHandler: optionalAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const stored = loadStoredYouTubeCookies();
    const isAdmin = Boolean(request.user && isAdminUser(request.user));
    if (!isAdmin) {
      return reply.send({
        configured: stored.count > 0,
        cookieCount: 0,
        hasYtDlp: false,
      });
    }
    const hasYtDlp = await checkYtDlpAvailable();
    return reply.send({
      configured: stored.count > 0,
      cookieCount: stored.count,
      hasYtDlp,
    });
  });

  fastify.post('/api/ytmusic/cookie', { preHandler: requireAdmin }, async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = cookieSaveSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请粘贴有效的 YouTube Cookie 内容（Netscape cookies.txt 或浏览器 Cookie 请求头）' });
    }
    const normalized = normalizeYouTubeCookies(parsed.data.cookies);
    if (normalized.count === 0 || !normalized.netscape) {
      return reply.status(400).send({ error: '未解析到有效的 YouTube Cookie 字段，请确认已复制完整 Cookie' });
    }
    const encrypted = encryptAtRest(normalized.netscape);
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [
      YTMUSIC_COOKIE_SETTING_KEY,
      encrypted,
    ]);
    saveDatabase();
    clearYtMusicAccountCaches();
    return reply.send({ configured: true, cookieCount: normalized.count });
  });

  fastify.delete('/api/ytmusic/cookie', { preHandler: requireAdmin }, async (_request: FastifyRequest, reply: FastifyReply) => {
    dbHelper.run('DELETE FROM system_settings WHERE key = ?', [YTMUSIC_COOKIE_SETTING_KEY]);
    saveDatabase();
    clearYtMusicAccountCaches();
    return reply.send({ configured: false, cookieCount: 0 });
  });

  // 0.3 获取已登录谷歌 Cookie 账号的个人歌单（严格需管理员鉴权，防止向游客泄露私密歌单）
  fastify.get('/api/ytmusic/account-playlists', { preHandler: [requireAdmin] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '请求过于频繁，请稍后再试' });
    }
    const query = request.query as { force?: string };
    const force = query?.force === '1' || query?.force === 'true';
    const result = await fetchAccountPlaylistsViaCookies(force);
    return reply.header('Cache-Control', 'private, no-store').send(result);
  });

  fastify.post('/api/ytmusic/cookie/test', { preHandler: requireAdmin }, async (_request: FastifyRequest, reply: FastifyReply) => {
    streamUrlCache.delete('lTRiuFIWV54');
    const resolved = await resolveAudioStreamUrl('lTRiuFIWV54', undefined, undefined, false, { useCookies: true });
    if (resolved) {
      return reply.send({ ok: true, message: '音频流解析成功，可以正常无广告播放！' });
    }
    return reply.send({
      ok: false,
      message: '当前未能解析出音频流，请检查 YouTube Cookie 是否有效未过期，或填写可用的自定义 Piped 节点',
    });
  });

  // 0.4 安全白名单封面同源代理（海外部署/本地直连均不裂图，严防 SSRF 与开放代理）
  fastify.get('/api/ytmusic/cover', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmCoverRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '封面请求过于频繁，请稍后再试' });
    }
    const { url } = request.query as { url?: string };
    const raw = String(url || '').trim();
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return reply.status(400).send({ error: '非法封面地址' });
    }
    if (parsed.protocol !== 'https:' || !COVER_HOST_RE.test(parsed.hostname)) {
      return reply.status(400).send({ error: '仅允许代理受信任的音乐封面域名' });
    }

    const cacheKey = parsed.toString();
    const now = Date.now();
    const cached = coverCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      coverCache.delete(cacheKey);
      coverCache.set(cacheKey, cached);
      return reply
        .header('Content-Type', cached.contentType)
        .header('Cache-Control', 'public, max-age=86400')
        .header('X-Content-Type-Options', 'nosniff')
        .send(cached.buf);
    }

    const isBiliHost = BILI_COVER_HOST_RE.test(parsed.hostname);
    let pending = coverInFlight.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        try {
          const upstream = await safeFetch(cacheKey, {
            direct: isBiliHost,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
              Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
              ...(isBiliHost ? { Referer: 'https://www.bilibili.com/' } : {}),
            },
            signal: AbortSignal.timeout(7000),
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
          const buf = await getBoundedResponseBuffer(upstream, 2 * 1024 * 1024);
          if (buf.length < 64) return null;
          return { buf, contentType: ct.startsWith('image/') ? ct : 'image/jpeg' };
        } catch {
          return null;
        }
      })().finally(() => {
        coverInFlight.delete(cacheKey);
      });
      coverInFlight.set(cacheKey, pending);
    }

    const result = await pending;
    if (!result) {
      return reply.status(502).send({ error: '封面拉取失败' });
    }
    setCoverCacheEntry(cacheKey, {
      expiresAt: Date.now() + COVER_CACHE_TTL_MS,
      buf: result.buf,
      contentType: result.contentType,
    });
    return reply
      .header('Content-Type', result.contentType)
      .header('Cache-Control', 'public, max-age=86400')
      .header('X-Content-Type-Options', 'nosniff')
      .send(result.buf);
  });

  // 0.5 获取 YouTube Music 实时推荐歌曲（用于「发现歌曲」默认展示）
  fastify.get('/api/ytmusic/recommendations', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '请求过于频繁，请稍后再试' });
    }
    const query = request.query as { force?: string };
    const force = query?.force === '1' || query?.force === 'true';
    try {
      const result = await fetchYtMusicRecommendations(force);
      return reply
        .header('Cache-Control', force ? 'no-cache' : 'public, max-age=600')
        .send(result);
    } catch {
      return reply.status(502).send({ error: '获取 YouTube Music 推荐失败，请稍后重试' });
    }
  });

  // 1. 搜索 YouTube Music 曲目（海外不可达时自动秒切国内直连无翻墙搜索）
  fastify.get('/api/ytmusic/search', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '音乐搜索过于频繁，请稍后再试' });
    }
    const query = request.query as { q?: string; pipedApi?: string };
    const q = String(query?.q || '').trim();
    if (!q || q.length > 120) {
      return reply.status(400).send({ error: '请输入有效的搜索关键词' });
    }
    const isAdmin = isAdminUser(request.user);
    if (query.pipedApi && !isAdmin) {
      return reply.status(403).send({ error: '仅管理员允许指定自定义解析节点' });
    }
    const useCustom = Boolean(isAdmin && query.pipedApi && /^https:\/\//i.test(query.pipedApi));
    const searchKey = q.toLowerCase();
    if (!useCustom) {
      const cached = searchCache.get(searchKey);
      if (cached && cached.expiresAt > Date.now()) {
        searchCache.delete(searchKey);
        searchCache.set(searchKey, cached);
        return reply.header('Cache-Control', 'public, max-age=300').send({ items: cached.items });
      }
    }
    try {
      let pending = !useCustom ? searchInFlight.get(searchKey) : undefined;
      if (!pending) {
        pending = (async () => {
          let items = await searchViaPiped(q, query.pipedApi);
          if (items.length === 0) {
            items = await searchViaYoutubeHtml(q);
          }
          if (items.length === 0) {
            items = await searchViaBilibili(q, 24);
          }
          if (!useCustom && items.length > 0) {
            if (searchCache.size >= SEARCH_CACHE_MAX_ITEMS) {
              const oldest = searchCache.keys().next().value;
              if (oldest) searchCache.delete(oldest);
            }
            searchCache.set(searchKey, { items, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
          }
          return items;
        })().finally(() => {
          if (!useCustom && searchInFlight.get(searchKey) === pending) {
            searchInFlight.delete(searchKey);
          }
        });
        if (!useCustom) searchInFlight.set(searchKey, pending);
      }
      const items = await pending;
      return reply.header('Cache-Control', 'public, max-age=300').send({ items });
    } catch {
      const fallbackItems = await searchViaBilibili(q, 24);
      if (fallbackItems.length > 0) {
        return reply.header('Cache-Control', 'public, max-age=300').send({ items: fallbackItems });
      }
      return reply.status(502).send({ error: '搜索音乐失败，请检查网络连接' });
    }
  });

  // 2. 解析导入 YouTube / YouTube Music 歌单或单曲 URL
  fastify.post('/api/ytmusic/playlist', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '导入请求过于频繁，请稍后再试' });
    }
    const parsed = playlistSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请输入有效的 YouTube / YouTube Music 链接' });
    }
    const { url, pipedApi } = parsed.data;
    if (CURATED_DIRECT_THEME_MAP.has(url)) {
      const themeRes = await resolveDirectThemePlaylist(url);
      if (!themeRes || themeRes.tracks.length === 0) {
        return reply.status(404).send({ error: '未能加载该精选歌单，请稍后重试' });
      }
      return reply.send({
        playlistId: url,
        title: themeRes.title,
        tracks: themeRes.tracks,
      });
    }
    const listId = extractPlaylistIdFromUrl(url);
    const singleVid = extractVideoIdFromUrl(url);

    if (!listId && !singleVid) {
      return reply.status(400).send({ error: '未识别到有效的 YouTube 歌单或视频 ID' });
    }

    try {
      const isAdmin = isAdminUser(request.user);
      if (pipedApi && !isAdmin) {
        return reply.status(403).send({ error: '仅管理员允许指定自定义解析节点' });
      }
      if (listId) {
        const useCookies = isAdmin;
        const isPrivateOnly = PRIVATE_ONLY_PLAYLIST_RE.test(listId);
        if (isPrivateOnly && !useCookies) {
          return reply.status(401).send({ error: '该个人歌单仅支持管理员登录并通过 YouTube Cookie 访问' });
        }

        const innerTubeRes = await fetchPlaylistViaInnerTube(listId, useCookies);
        if (innerTubeRes && innerTubeRes.tracks.length > 0) {
          return reply.send({
            playlistId: listId,
            title: innerTubeRes.title,
            tracks: innerTubeRes.tracks,
          });
        }

        if (!isPrivateOnly) {
          const allBases = isAdmin && pipedApi && /^https:\/\//i.test(pipedApi)
            ? [pipedApi.replace(/\/+$/, ''), ...DEFAULT_PIPED_INSTANCES]
            : DEFAULT_PIPED_INSTANCES;
          const bases = getHealthyBases(allBases);
          try {
            const pipedResult = await Promise.any(
              bases.map(async (base) => {
                try {
                  const res = await safeFetch(`${base}/playlists/${encodeURIComponent(listId)}`, {
                    headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0', Accept: 'application/json' },
                    signal: AbortSignal.timeout(6500),
                  });
                  if (!res.ok) throw new Error(`HTTP ${res.status}`);
                  const text = await getBoundedResponseText(res, 1024 * 1024);
                  const data = JSON.parse(text);
                  const related: any[] = Array.isArray(data?.relatedStreams) ? data.relatedStreams : [];
                  const tracks: YtTrackItem[] = [];
                  for (const it of related) {
                    const vid = extractVideoIdFromUrl(String(it?.url || '').replace(/^\/watch/, 'https://youtube.com/watch'));
                    if (!vid) continue;
                    const dur = Number(it?.duration) || 0;
                    tracks.push({
                      videoId: vid,
                      title: String(it?.title || '未知曲目').trim(),
                      artist: String(it?.uploaderName || 'YouTube Music').trim(),
                      duration: dur > 0 ? dur : 0,
                      durationText: dur > 0 ? formatDuration(dur) : '',
                      thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`),
                    });
                  }
                  if (tracks.length === 0) throw new Error('empty');
                  markNodeHealthy(base);
                  return {
                    playlistId: listId,
                    title: String(data?.name || 'YouTube 歌单').trim(),
                    tracks,
                  };
                } catch (err) {
                  markNodeFailed(base);
                  throw err;
                }
              })
            );
            return reply.send(pipedResult);
          } catch {}
        }

        const fallback = await fetchPlaylistViaYoutubeHtml(listId, useCookies);
        if (fallback.tracks.length === 0) {
          return reply.status(404).send({
            error: isPrivateOnly
              ? '未能加载该账号歌单曲目，请检查 YouTube Cookie 是否有效及网络连通性'
              : '未能从该歌单解析出公开曲目，请确认歌单为公开可见',
          });
        }
        return reply.send({
          playlistId: listId,
          title: fallback.title,
          tracks: fallback.tracks,
        });
      }

      const oembedRes = await safeFetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${singleVid}`)}&format=json`,
        {
          headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
          signal: AbortSignal.timeout(8000),
        }
      );
      let title = `YouTube 音频 (${singleVid})`;
      let artist = 'YouTube Music';
      if (oembedRes.ok) {
        const text = await getBoundedResponseText(oembedRes, 64 * 1024);
        const info = JSON.parse(text);
        if (info?.title) title = String(info.title).trim();
        if (info?.author_name) artist = String(info.author_name).trim();
      }
      return reply.send({
        playlistId: `single-${singleVid}`,
        title,
        tracks: [
          {
            videoId: singleVid!,
            title,
            artist,
            duration: 0,
            durationText: '',
            thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${singleVid}/hqdefault.jpg`),
          },
        ],
      });
    } catch {
      return reply.status(502).send({ error: '解析 YouTube 歌单失败，请稍后重试' });
    }
  });

  // 2.5 采集指定 YouTube / YouTube Music 用户的公开歌单列表
  fastify.post('/api/ytmusic/channel-playlists', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '采集请求过于频繁，请稍后再试' });
    }
    const parsed = channelPlaylistsSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请输入有效的 YouTube 频道链接、@handle 或频道 ID' });
    }
    const targetUrl = normalizeYoutubeChannelPlaylistsUrl(parsed.data.channel);
    if (!targetUrl) {
      return reply.status(400).send({ error: '无法识别该 YouTube 频道地址，请使用 @handle 或 youtube.com/@xxx / channel/UC... 链接' });
    }
    try {
      const data = await fetchChannelPlaylistsViaHtml(targetUrl);
      if (data.playlists.length === 0) {
        return reply.status(404).send({ error: `未在频道「${data.channelTitle}」找到公开歌单，请确认该用户有公开创建的歌单` });
      }
      return reply.send(data);
    } catch {
      return reply.status(502).send({ error: '采集 YouTube 用户歌单失败，请检查网络连接' });
    }
  });

  // 2.8 双引擎同步歌词接口（网易云国内直连 + LRCLIB 全球同步 LRC，支持双语译文与 12h 内存缓存）
  fastify.get('/api/ytmusic/lyrics', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '歌词请求过于频繁，请稍后再试' });
    }
    const q = request.query as { title?: string; artist?: string };
    const title = String(q?.title || '').trim().slice(0, 160);
    const artist = String(q?.artist || '').trim().slice(0, 100);
    if (!title) {
      return reply.status(400).send({ error: '缺少歌曲名称' });
    }

    const cacheKey = `${cleanMusicSearchText(title).toLowerCase()}::${cleanMusicSearchText(artist).toLowerCase()}`;
    const now = Date.now();
    const cached = lyricsCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return reply.header('Cache-Control', 'public, max-age=3600').send(cached.data);
    }

    let pending = lyricsInFlight.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        let result = await fetchLyricsViaNetEase(title, artist);
        if (!result) {
          result = await fetchLyricsViaLrclib(title, artist);
        }
        const finalData: LyricsResult = result || {
          synced: false,
          lines: [],
          plain: '',
          source: '',
        };

        if (lyricsCache.size >= LYRICS_CACHE_MAX_ITEMS) {
          const oldest = lyricsCache.keys().next().value;
          if (oldest) lyricsCache.delete(oldest);
        }
        lyricsCache.set(cacheKey, {
          data: finalData,
          expiresAt: Date.now() + (result ? LYRICS_CACHE_TTL_MS : 10 * 60 * 1000),
        });
        return finalData;
      })().finally(() => {
        if (lyricsInFlight.get(cacheKey) === pending) {
          lyricsInFlight.delete(cacheKey);
        }
      });
      lyricsInFlight.set(cacheKey, pending);
    }
    const finalData = await pending;
    return reply.header('Cache-Control', 'public, max-age=3600').send(finalData);
  });

  // 3. 无广告同源音频流代理（支持 Range 拖拽进度条，单 IP 限流 + 最大字节上限防护）
  fastify.get('/api/ytmusic/stream/:videoId', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmStreamRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '音频流请求过于频繁，请稍后再试' });
    }
    const { videoId } = request.params as { videoId?: string };
    const { pipedApi, title, artist, retry } = request.query as {
      pipedApi?: string;
      title?: string;
      artist?: string;
      retry?: string;
    };
    if (!videoId || !isValidStreamId(videoId)) {
      return reply.status(400).send({ error: '非法视频 ID' });
    }
    const isAdmin = isAdminUser(request.user);
    if (pipedApi && !isAdmin) {
      return reply.status(403).send({ error: '仅管理员允许指定自定义解析节点' });
    }

    const forceRefresh = isAdmin && (retry === '1' || retry === 'true');
    const resolved = await resolveAudioStreamUrl(
      videoId,
      isAdmin ? pipedApi : undefined,
      {
        title: typeof title === 'string' ? title.slice(0, 160) : undefined,
        artist: typeof artist === 'string' ? artist.slice(0, 100) : undefined,
      },
      forceRefresh,
      { useCookies: isAdmin, allowCacheWrite: !(isAdmin && pipedApi) }
    );
    if (!resolved) {
      return reply.status(502).send({ error: '未能解析该曲目的无广告音频流，请在设置中配置 YouTube Cookie 或更换节点' });
    }

    const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
    const upstreamAbort = new AbortController();
    let clientDisconnected = false;
    const connectTimer = setTimeout(() => upstreamAbort.abort(), 15_000);
    const onClientClose = () => {
      if (!reply.raw.writableEnded) {
        clientDisconnected = true;
        upstreamAbort.abort();
      }
    };
    request.raw.once('close', onClientClose);

    try {
      const upstream = await safeFetch(resolved.url, {
        direct: resolved.direct,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
          ...(resolved.referer ? { Referer: resolved.referer } : {}),
          ...(rangeHeader ? { Range: rangeHeader } : {}),
        },
        signal: upstreamAbort.signal,
      });
      clearTimeout(connectTimer);
      if (!upstream.ok && upstream.status !== 206) {
        streamUrlCache.delete(videoId);
        request.raw.off('close', onClientClose);
        try { await upstream.body?.cancel(); } catch {}
        return reply.status(502).send({ error: `音频流上游异常 (HTTP ${upstream.status})` });
      }
      const contentLength = upstream.headers.get('content-length');
      if (contentLength && Number(contentLength) > MAX_AUDIO_STREAM_BYTES) {
        try { await upstream.body?.cancel(); } catch {}
        request.raw.off('close', onClientClose);
        return reply.status(413).send({ error: '音频流体积超过限制' });
      }
      const rawCt = (upstream.headers.get('content-type') || '').toLowerCase();
      const baseCt = rawCt.split(';')[0].trim();
      if (baseCt && FORBIDDEN_AUDIO_UPSTREAM_MIME_RE.test(baseCt)) {
        try { await upstream.body?.cancel(); } catch {}
        request.raw.off('close', onClientClose);
        return reply.status(502).send({ error: '音频流上游返回了非音频内容类型' });
      }
      const fallbackMime = SAFE_AUDIO_MIME_RE.test(resolved.mime || '') ? resolved.mime : 'audio/mp4';
      const contentType = baseCt && SAFE_AUDIO_MIME_RE.test(baseCt) ? baseCt : fallbackMime;
      const contentRange = upstream.headers.get('content-range');

      reply
        .code(upstream.status === 206 ? 206 : 200)
        .header('Content-Type', contentType)
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Content-Disposition', 'attachment')
        .header('Accept-Ranges', 'bytes')
        .header('Cache-Control', 'private, max-age=600')
        .header('X-Content-Type-Options', 'nosniff');
      if (contentLength) reply.header('Content-Length', contentLength);
      if (contentRange) reply.header('Content-Range', contentRange);

      if (upstream.body) {
        let streamedBytes = 0;
        const sourceStream = Readable.fromWeb(upstream.body as any);
        const limiter = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            streamedBytes += chunk.length;
            if (streamedBytes > MAX_AUDIO_STREAM_BYTES) {
              cb(new Error('Audio stream size limit exceeded'));
              return;
            }
            cb(null, chunk);
          },
        });
        sourceStream.on('error', () => {
          if (!clientDisconnected) {
            streamUrlCache.delete(videoId);
          }
          limiter.destroy();
        });
        limiter.on('close', () => {
          request.raw.off('close', onClientClose);
          if (!sourceStream.destroyed) sourceStream.destroy();
        });
        return reply.send(sourceStream.pipe(limiter));
      }
      request.raw.off('close', onClientClose);
      const arr = await getBoundedResponseBuffer(upstream, MAX_AUDIO_STREAM_BYTES);
      return reply.send(arr);
    } catch {
      clearTimeout(connectTimer);
      request.raw.off('close', onClientClose);
      if (clientDisconnected) {
        return;
      }
      streamUrlCache.delete(videoId);
      return reply.status(502).send({ error: '音频流传输中断' });
    }
  });
}
