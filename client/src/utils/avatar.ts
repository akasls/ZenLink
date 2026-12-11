const AVATAR_COLORS = [
  '#f1404b', '#3b82f6', '#10b981', '#8b5cf6', '#f59e0b',
  '#06b6d4', '#ec4899', '#6366f1', '#14b8a6', '#f97316'
];

const IOS_GRADIENTS: ReadonlyArray<readonly [string, string]> = [
  ['#38bdf8', '#2563eb'],
  ['#34d399', '#059669'],
  ['#fb923c', '#ea580c'],
  ['#a78bfa', '#6366f1'],
  ['#f472b6', '#e11d48'],
  ['#2dd4bf', '#0d9488'],
  ['#fbbf24', '#d97706'],
  ['#60a5fa', '#4f46e5'],
  ['#475569', '#0f172a'],
  ['#c084fc', '#9333ea'],
  ['#fb7185', '#dc2626'],
  ['#22d3ee', '#0284c7'],
];

const colorCache = new Map<string, string>();
const gradientCache = new Map<string, readonly [string, string]>();

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (str.charCodeAt(i) + ((hash << 5) - hash)) | 0;
  }
  return Math.abs(hash);
}

export function getAvatarColor(str: string): string {
  if (!str) return '#3b82f6';
  const hit = colorCache.get(str);
  if (hit) return hit;
  const color = AVATAR_COLORS[hashString(str) % AVATAR_COLORS.length];
  if (colorCache.size >= 512) {
    const oldest = colorCache.keys().next().value;
    if (oldest !== undefined) colorCache.delete(oldest);
  }
  colorCache.set(str, color);
  return color;
}

export function getAvatarGradient(str: string): readonly [string, string] {
  if (!str) return IOS_GRADIENTS[0];
  const hit = gradientCache.get(str);
  if (hit) return hit;
  const grad = IOS_GRADIENTS[hashString(str) % IOS_GRADIENTS.length];
  if (gradientCache.size >= 512) {
    const oldest = gradientCache.keys().next().value;
    if (oldest !== undefined) gradientCache.delete(oldest);
  }
  gradientCache.set(str, grad);
  return grad;
}

export function getAvatarChar(title?: string, url?: string): string {
  if (title && title.trim()) {
    const first = Array.from(title.trim())[0] || 'Z';
    return first.toUpperCase();
  }
  if (url) {
    try {
      const u = url.startsWith('http') ? url : `https://${url}`;
      const hostname = new URL(u).hostname;
      const clean = hostname.replace(/^www\./, '');
      if (clean) {
        return (Array.from(clean)[0] || 'Z').toUpperCase();
      }
    } catch {}
  }
  return 'Z';
}

export function getMonogram(title?: string, url?: string): string {
  const raw = (title || '').trim();
  if (raw) {
    const chars = Array.from(raw);
    const first = chars[0] || '';
    if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(first)) {
      return first;
    }
    const words = raw.split(/[\s\-_./|]+/).filter((w) => /[A-Za-z0-9]/.test(w));
    if (words.length >= 2) {
      return (words[0][0] + words[1][0]).toUpperCase();
    }
    const camel = raw.match(/[A-Z]/g);
    if (camel && camel.length >= 2) {
      return (camel[0] + camel[1]).toUpperCase();
    }
    const alnum = raw.replace(/[^A-Za-z0-9]/g, '');
    if (alnum.length >= 2) {
      return alnum.slice(0, 2).toUpperCase();
    }
    if (alnum.length === 1) return alnum.toUpperCase();
    return first.toUpperCase();
  }
  if (url) {
    try {
      const u = url.startsWith('http') ? url : `https://${url}`;
      const clean = new URL(u).hostname.replace(/^www\./, '');
      if (clean) return clean.slice(0, 2).toUpperCase();
    } catch {}
  }
  return 'ZL';
}
