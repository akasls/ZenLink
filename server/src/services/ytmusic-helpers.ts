import crypto from 'crypto';

export interface LyricLine {
  time: number;
  text: string;
  trans?: string;
}

export interface LyricsResult {
  synced: boolean;
  lines: LyricLine[];
  plain: string;
  source: string;
}

export const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
export const PLAYLIST_ID_RE = /^(?:LM|LL|VL(?:LM|LL|[a-zA-Z0-9_-]{10,64})|[a-zA-Z0-9_-]{10,64})$/;

/**
 * 将 Netscape cookies.txt 或浏览器 Cookie 请求头统一标准化为 Netscape cookies.txt，同时提取 Cookie 请求头与有效条数
 */
export function normalizeYouTubeCookies(rawInput: string): { netscape: string; header: string; count: number } {
  const raw = rawInput.trim();
  if (!raw) return { netscape: '', header: '', count: 0 };

  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const netscapeLines: string[] = ['# Netscape HTTP Cookie File'];
  const pairs: string[] = [];

  const looksNetscape = lines.some((l) => !l.startsWith('#') && l.split('\t').length >= 7);
  if (looksNetscape) {
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      const parts = line.split('\t');
      if (parts.length < 7) continue;
      const domain = parts[0].trim();
      const name = parts[5].trim();
      const value = parts.slice(6).join('\t').trim();
      if (!name || !value) continue;
      if (!/(youtube\.com|google\.com|youtu\.be)$/i.test(domain.replace(/^\./, ''))) continue;
      netscapeLines.push(`${domain}\t${parts[1]}\t${parts[2]}\t${parts[3]}\t${parts[4]}\t${name}\t${value}`);
      pairs.push(`${name}=${value}`);
    }
  } else {
    const cleaned = raw.replace(/^cookie\s*:\s*/i, '');
    const segs = cleaned.split(';').map((s) => s.trim()).filter(Boolean);
    const expiry = String(Math.floor(Date.now() / 1000) + 365 * 86400);
    for (const seg of segs) {
      const eq = seg.indexOf('=');
      if (eq <= 0) continue;
      const name = seg.slice(0, eq).trim();
      const value = seg.slice(eq + 1).trim();
      if (!name || !value || /[\r\n\t]/.test(name) || /[\r\n\t]/.test(value)) continue;
      netscapeLines.push(`.youtube.com\tTRUE\t/\tTRUE\t${expiry}\t${name}\t${value}`);
      pairs.push(`${name}=${value}`);
    }
  }

  return {
    netscape: pairs.length > 0 ? netscapeLines.join('\n') + '\n' : '',
    header: pairs.join('; '),
    count: pairs.length,
  };
}

export function extractCookieValue(cookieHeader: string, name: string): string {
  if (!cookieHeader) return '';
  for (const seg of cookieHeader.split(';')) {
    const eq = seg.indexOf('=');
    if (eq <= 0) continue;
    if (seg.slice(0, eq).trim() === name) {
      return seg.slice(eq + 1).trim();
    }
  }
  return '';
}

export function buildYouTubeAuthHeaders(
  cookieHeader: string,
  origin = 'https://music.youtube.com'
): Record<string, string> {
  if (!cookieHeader) return {};
  const headers: Record<string, string> = {
    Cookie: cookieHeader,
    'X-Origin': origin,
    'X-Goog-AuthUser': '0',
  };
  const sapisid =
    extractCookieValue(cookieHeader, 'SAPISID') ||
    extractCookieValue(cookieHeader, '__Secure-3PAPISID') ||
    extractCookieValue(cookieHeader, '__Secure-1PAPISID');
  if (sapisid) {
    const ts = Math.floor(Date.now() / 1000);
    const hash = crypto
      .createHash('sha1')
      .update(`${ts} ${sapisid} ${origin}`)
      .digest('hex');
    headers.Authorization = `SAPISIDHASH ${ts}_${hash}`;
  }
  return headers;
}

export function decodeBasicHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseLrcTimestamped(raw: string): Array<{ time: number; text: string }> {
  const out: Array<{ time: number; text: string }> = [];
  if (!raw) return out;
  const lineRe = /^((?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+)(.*)$/;
  const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const m = lineRe.exec(trimmed);
    if (!m) continue;
    const text = m[2].trim();
    if (!text) continue;
    let tm: RegExpExecArray | null;
    tagRe.lastIndex = 0;
    while ((tm = tagRe.exec(m[1])) !== null) {
      const mins = Number(tm[1]) || 0;
      const secs = Number(tm[2]) || 0;
      const fracRaw = tm[3] || '';
      const frac = fracRaw
        ? Number(fracRaw) / (fracRaw.length === 1 ? 10 : fracRaw.length === 2 ? 100 : 1000)
        : 0;
      out.push({ time: Math.round((mins * 60 + secs + frac) * 100) / 100, text });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

export function mergeLyricsWithTranslation(rawLrc: string, rawTrans?: string): LyricLine[] {
  const mainLines = parseLrcTimestamped(rawLrc);
  if (mainLines.length === 0) return [];
  const transLines = rawTrans ? parseLrcTimestamped(rawTrans) : [];
  if (transLines.length === 0) return mainLines;
  let ti = 0;
  return mainLines.map((line) => {
    while (ti + 1 < transLines.length && transLines[ti + 1].time <= line.time + 0.5) {
      ti++;
    }
    const candidate = transLines[ti];
    if (candidate && Math.abs(candidate.time - line.time) <= 0.6 && candidate.text !== line.text) {
      return { ...line, trans: candidate.text };
    }
    return line;
  });
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function parseDurationText(raw?: string): number {
  if (!raw) return 0;
  const parts = raw.trim().split(':').map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

export function extractVideoIdFromUrl(raw: string): string | null {
  if (VIDEO_ID_RE.test(raw)) return raw;
  try {
    const u = new URL(raw);
    const v = u.searchParams.get('v');
    if (v && VIDEO_ID_RE.test(v)) return v;
    const seg = u.pathname.split('/').filter(Boolean);
    if (u.hostname.includes('youtu.be') && seg[0] && VIDEO_ID_RE.test(seg[0])) return seg[0];
    if ((seg[0] === 'shorts' || seg[0] === 'embed' || seg[0] === 'watch') && seg[1] && VIDEO_ID_RE.test(seg[1])) {
      return seg[1];
    }
  } catch {}
  return null;
}

export function extractPlaylistIdFromUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (PLAYLIST_ID_RE.test(trimmed) && !trimmed.includes('http')) {
    return trimmed.startsWith('VL') ? trimmed.slice(2) : trimmed;
  }
  try {
    const u = new URL(trimmed);
    const list = u.searchParams.get('list');
    if (list && PLAYLIST_ID_RE.test(list)) {
      return list.startsWith('VL') ? list.slice(2) : list;
    }
  } catch {}
  return null;
}
