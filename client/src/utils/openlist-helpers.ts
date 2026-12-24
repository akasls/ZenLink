import { toSafeExternalUrl } from './safe-url.js';

export type DriveTypeFilter = 'all' | 'folder' | 'image' | 'video' | 'audio' | 'doc';

export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
export const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv']);
export const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus']);
export const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz']);
export const CODE_EXTS = new Set([
  'js', 'ts', 'tsx', 'jsx', 'vue', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'cs', 'php', 'rb', 'sh', 'bash', 'zsh',
  'ps1', 'sql', 'json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'env', 'xml', 'html', 'css', 'scss', 'dockerfile',
]);
export const TEXT_EXTS = new Set(['txt', 'log', 'csv', 'md', 'markdown', 'mdx', ...CODE_EXTS]);

export function getFileExt(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

export function classifyDriveEntry(entry: { name: string; is_dir: boolean; type?: number }): DriveTypeFilter {
  if (entry.is_dir) return 'folder';
  const ext = getFileExt(entry.name);
  if (IMAGE_EXTS.has(ext) || entry.type === 5) return 'image';
  if (VIDEO_EXTS.has(ext) || entry.type === 2) return 'video';
  if (AUDIO_EXTS.has(ext) || entry.type === 3) return 'audio';
  if (
    TEXT_EXTS.has(ext) ||
    ext === 'pdf' ||
    ext === 'doc' ||
    ext === 'docx' ||
    ext === 'xls' ||
    ext === 'xlsx' ||
    ext === 'ppt' ||
    ext === 'pptx' ||
    entry.type === 4
  ) {
    return 'doc';
  }
  return 'all';
}

export function isPreviewableText(name: string): boolean {
  const ext = getFileExt(name);
  const lower = name.toLowerCase();
  return TEXT_EXTS.has(ext) || lower === 'dockerfile' || lower === 'makefile' || lower === 'license' || lower === 'readme';
}

export function isMarkdownFile(name: string): boolean {
  const ext = getFileExt(name);
  return ext === 'md' || ext === 'markdown' || ext === 'mdx';
}

export function formatDriveSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let idx = 0;
  while (v >= 1024 && idx < units.length - 1) {
    v /= 1024;
    idx++;
  }
  return `${v >= 100 || idx === 0 ? Math.round(v) : v.toFixed(1)} ${units[idx]}`;
}

export function formatDriveDate(raw: string): string {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function joinDrivePath(dir: string, name: string): string {
  const base = dir === '/' ? '' : dir.replace(/\/+$/, '');
  return `${base}/${name}`;
}

export function buildDriveBreadcrumbs(
  currentPath: string,
  drives: Array<{ mount_path: string; name: string }>
): Array<{ label: string; path: string }> {
  const parts = currentPath.split('/').filter(Boolean);
  if (parts.length === 0) {
    return [{ label: '全部网盘', path: '/' }];
  }
  const crumbs: Array<{ label: string; path: string }> = [];
  let acc = '';
  for (let i = 0; i < parts.length; i++) {
    acc += '/' + parts[i];
    if (i === 0) {
      const matched = drives.find((d) => d.mount_path === acc);
      crumbs.push({ label: matched?.name || parts[i], path: acc });
    } else {
      crumbs.push({ label: parts[i], path: acc });
    }
  }
  return crumbs;
}

export function sortDriveEntries<T extends { name: string; is_dir: boolean; size: number; modified: string }>(
  entries: T[],
  sortBy: 'name' | 'size' | 'modified',
  sortAsc: boolean
): T[] {
  const dirFactor = sortAsc ? 1 : -1;
  return [...entries].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    if (sortBy === 'size') {
      return (a.size - b.size) * dirFactor;
    }
    if (sortBy === 'modified') {
      return a.modified.localeCompare(b.modified) * dirFactor;
    }
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }) * dirFactor;
  });
}

export function isValidEntryName(raw: string): boolean {
  const name = (raw || '').trim();
  return Boolean(name) && !/[\\/]/.test(name) && name !== '.' && name !== '..';
}

export function resolveSafeDriveUrl(rawUrl: string, forceDownload = false, origin = ''): string {
  const safe = toSafeExternalUrl(rawUrl, true);
  if (!safe) return '';
  let full = safe;
  if (safe.startsWith('/') && origin) {
    full = `${origin}${safe}`;
  }
  if (forceDownload && full.includes('/api/openlist/stream')) {
    return full.includes('?') ? `${full}&dl=1` : `${full}?dl=1`;
  }
  return full;
}
