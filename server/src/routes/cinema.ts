import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from '../services/meta-scraper.js';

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
const doubanCache = new Map<string, { expiresAt: number; items: DoubanSubjectItem[] }>();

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
      const isM3u8 = /\.m3u8(\?|$)/i.test(epUrl) || epUrl.toLowerCase().includes('m3u8');
      episodes.push({ name: epName || `第 ${episodes.length + 1} 集`, url: epUrl, isM3u8 });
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
      return `/api/cinema/hls?url=${encodeURIComponent(resolved)}`;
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

export default async function cinemaRoutes(fastify: FastifyInstance) {
  // 1. 豆瓣热门推荐影片（电影 / 剧集 / 分类标签）
  fastify.get('/api/cinema/douban', async (request: FastifyRequest, reply: FastifyReply) => {
    const q = request.query as { type?: string; tag?: string; page_limit?: string; page_start?: string };
    const type = q.type === 'tv' ? 'tv' : 'movie';
    const tag = String(q.tag || '热门').trim().slice(0, 24) || '热门';
    const limit = Math.min(30, Math.max(6, Number(q.page_limit) || 24));
    const start = Math.min(200, Math.max(0, Number(q.page_start) || 0));

    const cacheKey = `${type}:${tag}:${limit}:${start}`;
    const now = Date.now();
    const cached = doubanCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return reply.header('Cache-Control', 'public, max-age=600').send({ items: cached.items });
    }

    try {
      const url = `https://movie.douban.com/j/search_subjects?type=${encodeURIComponent(type)}&tag=${encodeURIComponent(tag)}&sort=recommend&page_limit=${limit}&page_start=${start}`;
      const res = await safeFetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Referer: 'https://movie.douban.com/',
          Accept: 'application/json, text/plain, */*',
        },
      });
      if (!res.ok) {
        return reply.status(502).send({ error: `豆瓣接口响应异常 (HTTP ${res.status})`, items: [] });
      }
      const text = await getBoundedResponseText(res, 512 * 1024);
      const data = JSON.parse(text);
      const subjects: any[] = Array.isArray(data?.subjects) ? data.subjects : [];
      const items: DoubanSubjectItem[] = subjects
        .filter((s) => s && s.title)
        .map((s) => {
          const rawCover = String(s.cover || '').trim();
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
      doubanCache.set(cacheKey, { expiresAt: now + DOUBAN_CACHE_TTL_MS, items });
      return reply.header('Cache-Control', 'public, max-age=600').send({ items });
    } catch {
      return reply.status(502).send({ error: '拉取豆瓣片单失败，请稍后重试', items: [] });
    }
  });

  // 1.5 豆瓣海报同源防盗链代理（严格限定 doubanio.com 域名白名单）
  fastify.get('/api/cinema/poster', async (request: FastifyRequest, reply: FastifyReply) => {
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
    try {
      const upstream = await safeFetch(parsed.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Referer: 'https://movie.douban.com/',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
      });
      if (!upstream.ok) {
        return reply.status(502).send({ error: `海报拉取失败 (HTTP ${upstream.status})` });
      }
      const buf = await getBoundedResponseBuffer(upstream, 5 * 1024 * 1024);
      const ct = upstream.headers.get('content-type') || 'image/jpeg';
      return reply
        .header('Content-Type', ct)
        .header('Cache-Control', 'public, max-age=86400')
        .header('X-Content-Type-Options', 'nosniff')
        .send(buf);
    } catch {
      return reply.status(502).send({ error: '拉取海报失败' });
    }
  });

  // 2. 苹果 CMS v10 多资源站聚合搜索（SSRF 防护 + 并发容错）
  fastify.post('/api/cinema/search', async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = searchSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请提供有效的影片名称与苹果 CMS 资源站地址' });
    }
    const { keyword, sources } = parsed.data;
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

  // 3. HLS (.m3u8 / .ts) 同源安全代理（防 SSRF + 零 CSP 放宽 + 解决第三方资源站 CORS）
  fastify.get('/api/cinema/hls', async (request: FastifyRequest, reply: FastifyReply) => {
    const { url } = request.query as { url?: string };
    const targetUrl = String(url || '').trim();
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl) || targetUrl.length > 2048) {
      return reply.status(400).send({ error: '非法视频流地址' });
    }

    try {
      const upstream = await safeFetch(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
      });
      if (!upstream.ok) {
        return reply.status(502).send({ error: `视频流上游异常 (HTTP ${upstream.status})` });
      }
      const ct = (upstream.headers.get('content-type') || '').toLowerCase();
      const isPlaylist =
        ct.includes('mpegurl') ||
        ct.includes('m3u8') ||
        /\.m3u8(\?|$)/i.test(targetUrl);

      if (isPlaylist) {
        const text = await getBoundedResponseText(upstream, 2 * 1024 * 1024);
        const rewritten = rewriteM3u8Content(text, upstream.url || targetUrl);
        return reply
          .header('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8')
          .header('Cache-Control', 'private, max-age=120')
          .header('X-Content-Type-Options', 'nosniff')
          .send(rewritten);
      }

      const buf = await getBoundedResponseBuffer(upstream, 25 * 1024 * 1024);
      return reply
        .header('Content-Type', ct || 'video/mp2t')
        .header('Cache-Control', 'private, max-age=600')
        .header('X-Content-Type-Options', 'nosniff')
        .send(buf);
    } catch {
      return reply.status(502).send({ error: '拉取视频流失败' });
    }
  });
}
