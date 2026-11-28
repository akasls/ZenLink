import crypto from 'crypto';

/**
 * 轻量内存版本与响应缓存管理（用于 ETag 304 协商缓存及静态 HTML/Manifest 热缓存）
 */
const versions: Record<string, number> = {
  bookmarks: 1,
  categories: 1,
  settings: 1,
};

let renderedIndexCache: { version: number; html: string } | null = null;
let renderedManifestCache: { version: number; json: string } | null = null;

export function bumpCacheVersion(key: 'bookmarks' | 'categories' | 'settings'): void {
  versions[key] = (versions[key] || 1) + 1;
  if (key === 'settings') {
    renderedIndexCache = null;
    renderedManifestCache = null;
  }
}

export function getCacheVersion(key: 'bookmarks' | 'categories' | 'settings'): number {
  return versions[key] || 1;
}

export function buildWeakEtag(key: 'bookmarks' | 'categories' | 'settings', scope: string): string {
  const hash = crypto.createHash('sha1').update(`${key}:${versions[key]}:${scope}`).digest('hex').slice(0, 16);
  return `W/"${hash}"`;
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
