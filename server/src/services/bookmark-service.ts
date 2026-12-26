import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, mkdirSync, readdirSync, promises as fsPromises } from 'fs';
import crypto from 'crypto';
import dbHelper, { DATA_DIR } from '../db/index.js';
import { isSafeUrl, isSafeUrlAsync, safeFetch, getBoundedResponseBuffer, getBoundedResponseText } from './meta-scraper.js';
import { getCacheVersion } from '../utils/cache.js';
import { decryptAtRest } from '../utils/crypto-at-rest.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const FAVICON_DIR = process.env.ZENLINK_DATA_DIR
  ? resolve(DATA_DIR, 'favicons')
  : (existsSync(resolve(__dirname, '../../data/favicons'))
    ? resolve(__dirname, '../../data/favicons')
    : (existsSync(resolve(__dirname, '../../../data/favicons'))
      ? resolve(__dirname, '../../../data/favicons')
      : resolve(__dirname, '../../data/favicons')));
if (!existsSync(FAVICON_DIR)) {
  mkdirSync(FAVICON_DIR, { recursive: true });
}
export const PRIVATE_FAVICON_DIR = resolve(FAVICON_DIR, '../favicons_private');
if (!existsSync(PRIVATE_FAVICON_DIR)) {
  mkdirSync(PRIVATE_FAVICON_DIR, { recursive: true });
}

const AVATAR_COLORS = [
  '#f1404b', '#3b82f6', '#10b981', '#8b5cf6', '#f59e0b',
  '#06b6d4', '#ec4899', '#6366f1', '#14b8a6', '#f97316',
];

export function getAvatarSvg(char: string, strForColor: string): Buffer {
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

export function isGeneratedFallbackSvg(buf: Buffer, contentType: string): boolean {
  if (!contentType.includes('svg') || buf.length > 1024) return false;
  const head = buf.subarray(0, 120).toString('utf-8');
  return head.startsWith(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="'
  );
}

export function getFaviconKey(url?: string, domain?: string, icon?: string): string {
  const str = (domain || url || icon || 'default').toLowerCase().trim();
  return crypto.createHash('md5').update(str).digest('hex');
}

export function computeFaviconEtag(buffer: Buffer): string {
  const h = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 16);
  return `W/"fav-${h}"`;
}

export function contentTypeFromExt(ext: string): string {
  const e = ext.toLowerCase();
  if (e === '.svg' || e === 'svg') return 'image/svg+xml';
  if (e === '.ico' || e === 'ico') return 'image/x-icon';
  if (e === '.webp' || e === 'webp') return 'image/webp';
  if (e === '.jpg' || e === 'jpg' || e === '.jpeg' || e === 'jpeg') return 'image/jpeg';
  return 'image/png';
}

export function extFromContentType(contentType: string): string {
  if (contentType.includes('svg')) return '.svg';
  if (contentType.includes('icon') || contentType.includes('ico')) return '.ico';
  if (contentType.includes('webp')) return '.webp';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg';
  return '.png';
}

export function extractNormalizedHost(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const trimmed = rawUrl.trim();
    const u = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(u).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return '';
  }
}

export interface PublicBookmarkIndex {
  version: string;
  publicHosts: Set<string>;
  publicCustomIcons: Set<string>;
  publicFaviconKeys: Set<string>;
}

const MAX_DISK_FAVICONS = 5000;
const MAX_MEM_FAVICONS = 500;
const MAX_MEM_FAVICON_BYTES = 8 * 1024 * 1024;
const faviconDiskIndex = new Map<string, string>();
const privateFaviconDiskIndex = new Map<string, string>();
const faviconMemCache = new Map<string, { buffer: Buffer; contentType: string; filename: string; etag: string }>();
let faviconMemCacheBytes = 0;
const inFlightFaviconFetches = new Map<string, Promise<{ buffer: Buffer; contentType: string; filename: string }>>();
let cachedPublicIndex: PublicBookmarkIndex | null = null;

// 启动时扫描一次磁盘缓存目录建立 O(1) 内存索引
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

export function getMemFavicon(cacheKey: string) {
  const hit = faviconMemCache.get(cacheKey);
  if (!hit) return null;
  faviconMemCache.delete(cacheKey);
  faviconMemCache.set(cacheKey, hit);
  return hit;
}

export function setMemFavicon(cacheKey: string, item: { buffer: Buffer; contentType: string; filename: string }) {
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

export function getPublicBookmarkIndex(): PublicBookmarkIndex {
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
       AND COALESCE(p.is_private, 0) = 0
       AND (
         b.owner_id IS NULL
         OR b.owner_id = 1
         OR EXISTS (
           SELECT 1 FROM public_profiles pp
           WHERE pp.user_id = b.owner_id AND pp.enabled = 1 AND pp.show_public_bookmarks = 1
         )
       )`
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

export async function getDiskFavicon(
  key: string,
  isPrivateScope = false
): Promise<{ buffer: Buffer; contentType: string; filename: string; etag: string } | null> {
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

export async function saveDiskFavicon(
  key: string,
  buffer: Buffer,
  contentType: string,
  isPrivateScope = false
): Promise<string> {
  try {
    const targetDir = isPrivateScope ? PRIVATE_FAVICON_DIR : FAVICON_DIR;
    const targetIndex = isPrivateScope ? privateFaviconDiskIndex : faviconDiskIndex;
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

export async function fetchAndPersistFavicon(
  targetUrl: string,
  customIcon: string,
  siteTitle: string,
  key: string,
  domain: string,
  isPrivateScope = false
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const onDisk = await getDiskFavicon(key, isPrivateScope);
  if (onDisk) {
    return onDisk;
  }

  const flightKey = `${isPrivateScope ? 'priv' : 'pub'}:${key}`;
  const existingFlight = inFlightFaviconFetches.get(flightKey);
  if (existingFlight) {
    return existingFlight;
  }

  const workPromise = (async () => {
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
            Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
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

export function schedulePublicFaviconWarmup(): void {
  if (process.env.NODE_ENV === 'test') return;
  const warmupTimer = setTimeout(async () => {
    try {
      const publicIdx = getPublicBookmarkIndex();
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
            if (domain && !(await isSafeUrlAsync(`https://${domain}`))) continue;
            await fetchAndPersistFavicon(bm.url, bm.favicon, bm.title, key, domain, false);
          }
        } catch {}
      }
    } catch {}
  }, 3000);
  warmupTimer.unref();
}

// ==================== 网站元信息精炼与 URL 归一化去重 ====================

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

export function getKnownSite(url?: string): { title: string; desc: string } | null {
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

export function cleanSiteTitle(rawTitle: string, url?: string): string {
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
  t = t.replace(/^[【\[(（"“'‘\s]+|[】\])）"”'’\s]+$/g, '');
  t = t.replace(/\s*[-_–—|，,]\s*(官方网站|官网|首页|官方|Official Site|Home|Home Page|Leading|平台|门户|主页).*$/i, '');

  const parts = t.split(/\s*[,，\-_–—|/\\:：]\s*/).filter((p) => p.trim().length > 0);
  if (parts.length > 0) {
    const first = parts[0].trim();
    if (first.length >= 2 && first.length <= 15) {
      t = first;
    }
  }

  t = t.replace(/[:：].*$/, '').replace(/^[“"']+|[”"']+$/g, '').trim();
  return t || rawTitle.trim();
}

export function cleanSiteDescription(rawDesc: string, rawTitle: string, url?: string): string {
  const known = getKnownSite(url);
  if (known) {
    return known.desc;
  }

  const titleCore = cleanSiteTitle(rawTitle, url);
  if (!rawDesc || !rawDesc.trim()) {
    return `${titleCore || '该网站'} 官方网站，提供在线服务与相关资源。`;
  }

  let d = rawDesc.trim();
  if (!/[\u4e00-\u9fa5]/.test(d) && /[a-zA-Z]{4,}/.test(d)) {
    return `${titleCore || '该网站'} 官方平台，提供相关在线功能与专业服务。`;
  }

  if (titleCore && titleCore.length >= 2) {
    if (d.toLowerCase().startsWith(titleCore.toLowerCase())) {
      d = d.slice(titleCore.length).replace(/^[,，\-_–—|:：\s]+/, '').trim();
    }
  }

  if (titleCore && titleCore.length >= 2) {
    const lastIdx = d.toLowerCase().lastIndexOf(titleCore.toLowerCase());
    if (lastIdx > 0 && lastIdx >= d.length - titleCore.length - 20) {
      d = d.slice(0, lastIdx).replace(/[,，、\-_–—|:：\s]+$/, '').trim();
    }
  }

  d = d.replace(/([。！!？?~～]|\s)[^。！!？?~～]{0,10}(全部分类|分类工具|官网|官方网站|首页)[^。！!？?~～]*$/, '$1');
  d = d.replace(/[,，、\-_–—|:：\s]+$/, '');
  if (d && !/[。！!？?~～]$/.test(d)) {
    d += '。';
  }

  return d.trim();
}

export async function getAiCleanMeta(
  rawTitle: string,
  url: string,
  rawDesc: string
): Promise<{ title: string; description: string; aiUsed?: boolean }> {
  const known = getKnownSite(url);
  const fallback = {
    title: known && (!rawTitle || rawTitle === 'Chat') ? known.title : cleanSiteTitle(rawTitle, url),
    description: cleanSiteDescription(rawDesc, rawTitle, url),
    aiUsed: false,
  };

  try {
    const rows = dbHelper.all(
      `SELECT key, value FROM ai_settings WHERE key IN ('api_key', 'base_url', 'bookmark_model', 'model', 'available_models')`
    ) as Array<{ key: string; value: string }>;
    const cfgMap: Record<string, string> = {};
    for (const r of rows) cfgMap[r.key] = r.value;
    if (!cfgMap.api_key) return fallback;

    let availableList: string[] = [];
    try {
      if (cfgMap.available_models) {
        availableList = JSON.parse(cfgMap.available_models);
      }
    } catch {}

    const apiKey = decryptAtRest(cfgMap.api_key);
    if (!apiKey) return fallback;
    const cleanBaseUrl = (cfgMap.base_url || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
    const chatUrl = cleanBaseUrl.endsWith('/chat/completions')
      ? cleanBaseUrl
      : cleanBaseUrl.endsWith('/v1')
        ? `${cleanBaseUrl}/chat/completions`
        : `${cleanBaseUrl}/v1/chat/completions`;
    const model = cfgMap.bookmark_model?.trim() || cfgMap.model?.trim() || availableList[0] || '';
    if (!model || !isSafeUrl(chatUrl)) return fallback;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    let data: any = null;
    try {
      const res = await safeFetch(
        chatUrl,
        {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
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

请严格输出合法 JSON 格式：{"title": "名称", "description": "纯简体中文简介"}，严禁输出任何 markdown 格式代码块或多余解释。`,
              },
              {
                role: 'user',
                content: `网址: ${url}\n网页标题: ${rawTitle || '无'}\n原始描述: ${rawDesc || '无'}`,
              },
            ],
            temperature: 0.1,
            max_tokens: 350,
          }),
        },
        0
      );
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

      const parsedTitle = parsed.title ? String(parsed.title).trim() : fallback.title;
      let parsedDesc = parsed.description ? String(parsed.description).trim() : fallback.description;

      if (parsedDesc && !/[\u4e00-\u9fa5]/.test(parsedDesc) && /[a-zA-Z]{3,}/.test(parsedDesc)) {
        const transController = new AbortController();
        const transTimer = setTimeout(() => transController.abort(), 4000);
        try {
          const transRes = await safeFetch(
            chatUrl,
            {
              method: 'POST',
              signal: transController.signal,
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${apiKey}`,
              },
              body: JSON.stringify({
                model,
                messages: [
                  {
                    role: 'system',
                    content:
                      '你是一个专业中英翻译专家。请将用户提供的英文网站简介翻译并提炼为 30~80 字流畅通顺的纯简体中文，只输出翻译后的中文文本，不要任何多余内容。',
                  },
                  {
                    role: 'user',
                    content: parsedDesc,
                  },
                ],
                temperature: 0.1,
                max_tokens: 200,
              }),
            },
            0
          );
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

export function normalizeBookmarkUrlForDedup(rawUrl: string): string {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const port = u.port && u.port !== '80' && u.port !== '443' ? `:${u.port}` : '';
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
