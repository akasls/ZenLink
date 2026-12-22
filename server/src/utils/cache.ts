import crypto from 'crypto';

/**
 * 轻量内存版本与响应缓存管理（用于 ETag 304 协商缓存及静态 HTML/Manifest 热缓存）
 */
export type CacheKey =
  | 'bookmarks'
  | 'categories'
  | 'settings'
  | 'notes'
  | 'snippets'
  | 'reminders'
  | 'clipboard'
  | 'imgbed'
  | 'ai'
  | 'users'
  | 'plugins';

const versions: Record<CacheKey, number> = {
  bookmarks: 1,
  categories: 1,
  settings: 1,
  notes: 1,
  snippets: 1,
  reminders: 1,
  clipboard: 1,
  imgbed: 1,
  ai: 1,
  users: 1,
  plugins: 1,
};

let renderedIndexCache: { version: number; html: string } | null = null;
let renderedManifestCache: { version: number; json: string } | null = null;

export function bumpCacheVersion(key: CacheKey): void {
  versions[key] = (versions[key] || 1) + 1;
  if (key === 'settings') {
    renderedIndexCache = null;
    renderedManifestCache = null;
  }
}

export function getCacheVersion(key: CacheKey): number {
  return versions[key] || 1;
}

/** 每次进程启动生成唯一 epoch，避免重启/换库后与浏览器旧 ETag 碰撞误返 304 */
const BOOT_EPOCH = crypto.randomBytes(4).toString('hex');

export function buildWeakEtag(key: CacheKey, scope: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${BOOT_EPOCH}:${key}:${versions[key]}:${scope}`)
    .digest('hex')
    .slice(0, 16);
  return `W/"${hash}"`;
}

/**
 * RFC 9110 弱 ETag 比较：支持多值逗号分隔的 If-None-Match 与通配符 *
 */
export function matchesIfNoneMatch(headerValue: string | string[] | undefined, etag: string): boolean {
  if (!headerValue || !etag) return false;
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  const targetOpaque = etag.replace(/^W\//i, '').trim();
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    if (candidate === '*') return true;
    if (candidate === etag || candidate.replace(/^W\//i, '').trim() === targetOpaque) {
      return true;
    }
  }
  return false;
}

export function getCachedIndexHtml(): string | null {
  if (renderedIndexCache && renderedIndexCache.version === versions.settings) {
    return renderedIndexCache.html;
  }
  return null;
}

export function setCachedIndexHtml(html: string): void {
  renderedIndexCache = { version: versions.settings, html };
}

export function getCachedManifestJson(): string | null {
  if (renderedManifestCache && renderedManifestCache.version === versions.settings) {
    return renderedManifestCache.json;
  }
  return null;
}

export function setCachedManifestJson(json: string): void {
  renderedManifestCache = { version: versions.settings, json };
}
