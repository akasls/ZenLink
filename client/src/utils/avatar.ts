const AVATAR_COLORS = [
  '#f1404b', '#3b82f6', '#10b981', '#8b5cf6', '#f59e0b',
  '#06b6d4', '#ec4899', '#6366f1', '#14b8a6', '#f97316'
];

const colorCache = new Map<string, string>();

export function getAvatarColor(str: string): string {
  if (!str) return '#3b82f6';
  const hit = colorCache.get(str);
  if (hit) return hit;
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (str.charCodeAt(i) + ((hash << 5) - hash)) | 0;
  }
  const color = AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
  if (colorCache.size >= 512) {
    const oldest = colorCache.keys().next().value;
    if (oldest !== undefined) colorCache.delete(oldest);
  }
  colorCache.set(str, color);
  return color;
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
