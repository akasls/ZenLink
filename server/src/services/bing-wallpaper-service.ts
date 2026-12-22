import { safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from './meta-scraper.js';

export interface BingFeedItem {
  index: number;
  title: string;
  copyright: string;
  date: string;
  rawUrl: string;
  rawThumbUrl: string;
}

export interface BingWallpaperPublicItem {
  index: number;
  title: string;
  copyright: string;
  date: string;
  imageUrl: string;
  thumbUrl: string;
}

export class BingWallpaperError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function detectWallpaperImageType(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return { ext: 'gif', mime: 'image/gif' };
  }
  if (
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

const BING_TTL_MS = 2 * 60 * 60 * 1000;
const BING_IMG_MAX_CACHE = 24;
const BING_IMG_MAX_TOTAL_BYTES = 24 * 1024 * 1024;
let bingImageCacheBytes = 0;

let bingFeedCache: { expiresAt: number; items: BingFeedItem[] } | null = null;
let bingFeedInFlight: Promise<BingFeedItem[]> | null = null;
const bingImageBufCache = new Map<string, { expiresAt: number; buf: Buffer; mime: string }>();
const bingImageInFlight = new Map<string, Promise<{ buf: Buffer; mime: string }>>();

function deleteBingImageCache(key: string) {
  const existing = bingImageBufCache.get(key);
  if (existing) {
    bingImageCacheBytes = Math.max(0, bingImageCacheBytes - existing.buf.length);
    bingImageBufCache.delete(key);
  }
}

function pruneExpiredBingImages(now: number) {
  for (const [key, entry] of bingImageBufCache.entries()) {
    if (entry.expiresAt <= now) {
      deleteBingImageCache(key);
    }
  }
}

const bingCacheCleanupTimer = setInterval(() => {
  pruneExpiredBingImages(Date.now());
}, 10 * 60_000);
bingCacheCleanupTimer.unref();

async function loadBingFeed(): Promise<BingFeedItem[]> {
  const now = Date.now();
  if (bingFeedCache && bingFeedCache.expiresAt > now) {
    return bingFeedCache.items;
  }
  if (bingFeedInFlight) {
    return bingFeedInFlight;
  }
  bingFeedInFlight = (async () => {
    try {
      const res = await safeFetch('https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN', {
        headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
        signal: AbortSignal.timeout(8000),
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
        bingFeedCache = { expiresAt: Date.now() + BING_TTL_MS, items };
      }
      return items;
    } catch {
      return bingFeedCache?.items || [];
    } finally {
      bingFeedInFlight = null;
    }
  })();
  return bingFeedInFlight;
}

export async function getBingWallpapers(): Promise<BingWallpaperPublicItem[]> {
  const items = await loadBingFeed();
  return items.map((it) => ({
    index: it.index,
    title: it.title,
    copyright: it.copyright,
    date: it.date,
    imageUrl: `/api/settings/wallpapers/bing-image/${it.index}`,
    thumbUrl: `/api/settings/wallpapers/bing-image/${it.index}?thumb=1`,
  }));
}

export async function getBingWallpaperImage(
  indexStr: string | undefined,
  isThumb: boolean
): Promise<{ buf: Buffer; mime: string }> {
  if (!indexStr || !/^[0-7]$/.test(indexStr)) {
    throw new BingWallpaperError(400, '无效的 Bing 壁纸索引');
  }
  const idx = Number(indexStr);
  const cacheKey = `${idx}:${isThumb ? 't' : 'f'}`;
  const now = Date.now();
  const hit = bingImageBufCache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    // LRU touch so hot wallpapers aren't evicted before stale ones
    bingImageBufCache.delete(cacheKey);
    bingImageBufCache.set(cacheKey, hit);
    return { buf: hit.buf, mime: hit.mime };
  }
  const existing = bingImageInFlight.get(cacheKey);
  if (existing) {
    return existing;
  }

  const staleHit = hit ? { buf: hit.buf, mime: hit.mime } : null;
  const promise = (async () => {
    try {
      const items = await loadBingFeed();
      const item = items[idx];
      if (!item) {
        throw new BingWallpaperError(404, 'Bing 壁纸暂不可用');
      }

      const targetUrl = isThumb ? item.rawThumbUrl : item.rawUrl;
      const res = await safeFetch(targetUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        throw new BingWallpaperError(502, '获取 Bing 壁纸失败');
      }
      const buf = await getBoundedResponseBuffer(res, 6 * 1024 * 1024);
      const detected = detectWallpaperImageType(buf);
      const mime = detected?.mime || 'image/jpeg';

      pruneExpiredBingImages(Date.now());
      deleteBingImageCache(cacheKey);
      if (buf.length <= BING_IMG_MAX_TOTAL_BYTES / 2) {
        while (
          bingImageBufCache.size >= BING_IMG_MAX_CACHE ||
          bingImageCacheBytes + buf.length > BING_IMG_MAX_TOTAL_BYTES
        ) {
          const oldest = bingImageBufCache.keys().next().value;
          if (!oldest) break;
          deleteBingImageCache(oldest);
        }
        bingImageBufCache.set(cacheKey, { expiresAt: Date.now() + BING_TTL_MS, buf, mime });
        bingImageCacheBytes += buf.length;
      }
      return { buf, mime };
    } catch (err) {
      if (staleHit) return staleHit;
      throw err;
    }
  })().finally(() => {
    if (bingImageInFlight.get(cacheKey) === promise) {
      bingImageInFlight.delete(cacheKey);
    }
  });

  bingImageInFlight.set(cacheKey, promise);
  return promise;
}
