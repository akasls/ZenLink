import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { Readable, Transform } from 'stream';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { writeFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import crypto from 'crypto';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';
import { safeFetch, getBoundedResponseText } from '../services/meta-scraper.js';

const execFileAsync = promisify(execFile);
const YTMUSIC_COOKIE_SETTING_KEY = 'internal_ytmusic_cookies';

let ytDlpAvailableCache: boolean | null = null;
async function checkYtDlpAvailable(): Promise<boolean> {
  if (ytDlpAvailableCache !== null) return ytDlpAvailableCache;
  try {
    await execFileAsync('yt-dlp', ['--version'], { timeout: 4000 });
    ytDlpAvailableCache = true;
  } catch {
    ytDlpAvailableCache = false;
  }
  return ytDlpAvailableCache;
}

/**
 * 将 Netscape cookies.txt 或浏览器 Cookie 请求头统一标准化为 Netscape cookies.txt，同时提取 Cookie 请求头与有效条数
 */
function normalizeYouTubeCookies(rawInput: string): { netscape: string; header: string; count: number } {
  const raw = rawInput.trim();
  if (!raw) return { netscape: '', header: '', count: 0 };

  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const netscapeLines: string[] = ['# Netscape HTTP Cookie File'];
  const pairs: string[] = [];

  // 判断是否为 Netscape 制表符格式（每行至少 7 列）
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
    // 浏览器 DevTools 复制的 Cookie 请求头：SAPISID=xxx; __Secure-3PSID=yyy; ...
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

function loadStoredYouTubeCookies(): { netscape: string; header: string; count: number } {
  try {
    const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [YTMUSIC_COOKIE_SETTING_KEY]) as
      | { value?: string }
      | undefined;
    if (!row?.value) return { netscape: '', header: '', count: 0 };
    const plain = decryptAtRest(row.value);
    return normalizeYouTubeCookies(plain);
  } catch {
    return { netscape: '', header: '', count: 0 };
  }
}

async function resolveAudioViaYtDlp(videoId: string): Promise<{ url: string; mime: string } | null> {
  if (!(await checkYtDlpAvailable())) return null;
  const cookies = loadStoredYouTubeCookies();
  let tmpCookiePath: string | null = null;
  try {
    const args: string[] = [
      '-f',
      'bestaudio[ext=m4a]/bestaudio[acodec*=mp4a]/bestaudio',
      '--print',
      '%(ext)s %(url)s',
      '--no-playlist',
      '--no-warnings',
      '--socket-timeout',
      '12',
    ];
    if (cookies.netscape) {
      tmpCookiePath = join(tmpdir(), `zl-ytm-${crypto.randomBytes(8).toString('hex')}.txt`);
      await writeFile(tmpCookiePath, cookies.netscape, { mode: 0o600, encoding: 'utf8' });
      args.push('--cookies', tmpCookiePath);
    }
    args.push(`https://www.youtube.com/watch?v=${videoId}`);

    const { stdout } = await execFileAsync('yt-dlp', args, { timeout: 22000, maxBuffer: 512 * 1024 });
    const firstLine = String(stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.includes('https://'));
    if (!firstLine) return null;
    const spaceIdx = firstLine.indexOf(' ');
    const ext = spaceIdx > 0 ? firstLine.slice(0, spaceIdx).toLowerCase() : 'm4a';
    const audioUrl = spaceIdx > 0 ? firstLine.slice(spaceIdx + 1).trim() : firstLine;
    if (!/^https:\/\//i.test(audioUrl)) return null;
    const mime =
      ext === 'webm' ? 'audio/webm' : ext === 'opus' || ext === 'ogg' ? 'audio/ogg' : 'audio/mp4';
    return { url: audioUrl, mime };
  } catch {
    return null;
  } finally {
    if (tmpCookiePath) {
      await unlink(tmpCookiePath).catch(() => {});
    }
  }
}

export interface YtTrackItem {
  videoId: string;
  title: string;
  artist: string;
  duration: number;
  durationText: string;
  thumbnail: string;
}

const DEFAULT_PIPED_INSTANCES = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
];

const DEFAULT_INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
];

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,64}$/;

const streamUrlCache = new Map<string, { url: string; mime: string; referer?: string; direct?: boolean; expiresAt: number }>();
const STREAM_CACHE_TTL_MS = 18 * 60 * 1000;

function cleanMusicSearchText(raw: string): string {
  return String(raw || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*(official|mv|video|audio|lyric|live|hd|4k)[^)]*\)/gi, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/[|｜—–·📚❄️🌌💤🎵🎶✨]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let cachedBiliBuvid: { value: string; expiresAt: number } | null = null;

async function getBiliBuvidCookie(): Promise<string> {
  const now = Date.now();
  if (cachedBiliBuvid && cachedBiliBuvid.expiresAt > now) {
    return cachedBiliBuvid.value;
  }
  try {
    const res = await safeFetch('https://api.bilibili.com/x/frontend/finger/spi', {
      direct: true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        Referer: 'https://www.bilibili.com/',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const data = JSON.parse(await getBoundedResponseText(res, 32 * 1024));
      const b3 = String(data?.data?.b_3 || '').trim();
      if (b3) {
        cachedBiliBuvid = { value: `buvid3=${b3}`, expiresAt: now + 2 * 3600 * 1000 };
        return cachedBiliBuvid.value;
      }
    }
  } catch {}
  return `buvid3=${crypto.randomUUID().toUpperCase()}infoc`;
}

/**
 * 免登录纯音频智能匹配引擎（直连国内高清无广告音频流，零 Cookie 门槛）
 */
async function resolveAudioViaBilibili(
  title?: string,
  artist?: string
): Promise<{ url: string; mime: string; referer: string; direct: boolean } | null> {
  const cleanTitle = cleanMusicSearchText(title || '');
  const cleanArtist = cleanMusicSearchText(artist || '');
  const keyword = [cleanTitle, cleanArtist && !cleanTitle.toLowerCase().includes(cleanArtist.toLowerCase()) ? cleanArtist : '']
    .filter(Boolean)
    .join(' ')
    .trim()
    .slice(0, 80);
  if (!keyword) return null;

  try {
    const buvidCookie = await getBiliBuvidCookie();
    const commonHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      Referer: 'https://www.bilibili.com/',
      Cookie: buvidCookie,
    };

    const searchUrl = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}`;
    const sRes = await safeFetch(searchUrl, {
      direct: true,
      headers: commonHeaders,
      signal: AbortSignal.timeout(6000),
    });
    if (!sRes.ok) return null;
    const sData = JSON.parse(await getBoundedResponseText(sRes, 256 * 1024));
    const list: any[] = Array.isArray(sData?.data?.result) ? sData.data.result : [];
    const candidates = list.filter((it) => typeof it?.bvid === 'string' && it.bvid.startsWith('BV')).slice(0, 5);
    if (candidates.length === 0) return null;

    // 优先挑选标题含歌曲关键词或带无损/MV/纯享标签的条目
    const lowerTitle = cleanTitle.toLowerCase();
    const candidate =
      candidates.find((it) => {
        const t = String(it?.title || '').replace(/<[^>]+>/g, '').toLowerCase();
        return lowerTitle.length >= 2 && t.includes(lowerTitle.slice(0, Math.min(8, lowerTitle.length)));
      }) || candidates[0];

    const viewRes = await safeFetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(candidate.bvid)}`, {
      direct: true,
      headers: commonHeaders,
      signal: AbortSignal.timeout(6000),
    });
    if (!viewRes.ok) return null;
    const viewData = JSON.parse(await getBoundedResponseText(viewRes, 256 * 1024));
    const cid = viewData?.data?.cid;
    if (!cid) return null;

    const playRes = await safeFetch(
      `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(candidate.bvid)}&cid=${encodeURIComponent(String(cid))}&fnval=16`,
      {
        direct: true,
        headers: commonHeaders,
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!playRes.ok) return null;
    const playData = JSON.parse(await getBoundedResponseText(playRes, 512 * 1024));
    const audios: any[] = Array.isArray(playData?.data?.dash?.audio) ? playData.data.dash.audio : [];
    const best = [...audios]
      .filter((a) => typeof (a?.baseUrl || a?.base_url) === 'string')
      .sort((a, b) => (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0))[0];
    const audioUrl = String(best?.baseUrl || best?.base_url || '');
    if (!/^https?:\/\//i.test(audioUrl)) return null;

    const mime = String(best?.mimeType || best?.mime_type || 'audio/mp4').split(';')[0].trim();
    return { url: audioUrl, mime, referer: 'https://www.bilibili.com/', direct: true };
  } catch {
    return null;
  }
}

// 节点短时熔断冷却（5 分钟），避免失效公共节点拖慢每次搜索与切歌
const NODE_COOLDOWN_MS = 5 * 60 * 1000;
const nodeCooldownMap = new Map<string, number>();
const ytmRateMap = new Map<string, { count: number; resetAt: number }>();
const YTM_RATE_LIMIT_PER_MIN = 40;
const ytmStreamRateMap = new Map<string, { count: number; resetAt: number }>();
const YTM_STREAM_RATE_LIMIT_PER_MIN = 90;
const MAX_AUDIO_STREAM_BYTES = 50 * 1024 * 1024;
const RECOMMENDATIONS_CACHE_TTL_MS = 15 * 60 * 1000;
let recommendationsCache: { items: YtTrackItem[]; source: string; expiresAt: number } | null = null;

function checkYtmStreamRate(ip: string): boolean {
  const now = Date.now();
  if (ytmStreamRateMap.size > 2000) {
    for (const [k, v] of ytmStreamRateMap.entries()) {
      if (v.resetAt <= now) ytmStreamRateMap.delete(k);
    }
    if (ytmStreamRateMap.size > 2000) ytmStreamRateMap.clear();
  }
  const rec = ytmStreamRateMap.get(ip);
  if (!rec || rec.resetAt <= now) {
    ytmStreamRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= YTM_STREAM_RATE_LIMIT_PER_MIN) return false;
  rec.count++;
  return true;
}

function checkYtmRate(ip: string): boolean {
  const now = Date.now();
  if (ytmRateMap.size > 2000) {
    for (const [k, v] of ytmRateMap.entries()) {
      if (v.resetAt <= now) ytmRateMap.delete(k);
    }
    if (ytmRateMap.size > 2000) ytmRateMap.clear();
  }
  const rec = ytmRateMap.get(ip);
  if (!rec || rec.resetAt <= now) {
    ytmRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= YTM_RATE_LIMIT_PER_MIN) return false;
  rec.count++;
  return true;
}

const ytmCacheCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of streamUrlCache.entries()) {
    if (v.expiresAt <= now) streamUrlCache.delete(k);
  }
  for (const [k, exp] of nodeCooldownMap.entries()) {
    if (exp <= now) nodeCooldownMap.delete(k);
  }
  for (const [k, v] of ytmRateMap.entries()) {
    if (v.resetAt <= now) ytmRateMap.delete(k);
  }
  for (const [k, v] of ytmStreamRateMap.entries()) {
    if (v.resetAt <= now) ytmStreamRateMap.delete(k);
  }
  if (recommendationsCache && recommendationsCache.expiresAt <= now) {
    recommendationsCache = null;
  }
}, 60_000);
ytmCacheCleanupTimer.unref();

function getHealthyBases(bases: string[]): string[] {
  const now = Date.now();
  const healthy = bases.filter((b) => (nodeCooldownMap.get(b) || 0) <= now);
  return healthy.length > 0 ? healthy : bases;
}

function markNodeFailed(base: string) {
  nodeCooldownMap.set(base, Date.now() + NODE_COOLDOWN_MS);
}

function markNodeHealthy(base: string) {
  nodeCooldownMap.delete(base);
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function parseDurationText(raw?: string): number {
  if (!raw) return 0;
  const parts = raw.trim().split(':').map((n) => Number(n));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function extractVideoIdFromUrl(raw: string): string | null {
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

function extractPlaylistIdFromUrl(raw: string): string | null {
  if (PLAYLIST_ID_RE.test(raw) && !raw.includes('http')) return raw;
  try {
    const u = new URL(raw);
    const list = u.searchParams.get('list');
    if (list && PLAYLIST_ID_RE.test(list)) return list;
  } catch {}
  return null;
}

function extractYtInitialData(html: string): any | null {
  const markers = ['var ytInitialData = ', 'window["ytInitialData"] = ', 'ytInitialData = '];
  for (const marker of markers) {
    const idx = html.indexOf(marker);
    if (idx === -1) continue;
    const start = html.indexOf('{', idx + marker.length);
    if (start === -1) continue;
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < html.length && i < start + 1_500_000; i++) {
      const ch = html[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            try {
              return JSON.parse(html.slice(start, i + 1));
            } catch {
              return null;
            }
          }
        }
      }
    }
  }
  return null;
}

function walkCollect(node: any, key: string, out: any[], limit = 40) {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= limit) break;
      walkCollect(item, key, out, limit);
    }
    return;
  }
  if (node[key] && typeof node[key] === 'object') {
    out.push(node[key]);
  }
  for (const val of Object.values(node)) {
    if (out.length >= limit) break;
    if (val && typeof val === 'object') walkCollect(val, key, out, limit);
  }
}

function readYtText(obj: any): string {
  if (!obj) return '';
  if (typeof obj === 'string') return obj;
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r: any) => r?.text || '').join('');
  return '';
}

async function searchViaPiped(q: string, customBase?: string): Promise<YtTrackItem[]> {
  const allBases = customBase && /^https:\/\//i.test(customBase)
    ? [customBase.replace(/\/+$/, ''), ...DEFAULT_PIPED_INSTANCES]
    : DEFAULT_PIPED_INSTANCES;
  const bases = getHealthyBases(allBases);

  try {
    return await Promise.any(
      bases.map(async (base) => {
        try {
          const url = `${base}/search?q=${encodeURIComponent(q)}&filter=music_songs`;
          const res = await safeFetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0', Accept: 'application/json' },
            signal: AbortSignal.timeout(6000),
          });
          if (!res.ok) {
            markNodeFailed(base);
            throw new Error(`HTTP ${res.status}`);
          }
          const text = await getBoundedResponseText(res, 512 * 1024);
          const data = JSON.parse(text);
          const rawItems = Array.isArray(data?.items) ? data.items : [];
          const tracks: YtTrackItem[] = [];
          for (const it of rawItems) {
            const vid = extractVideoIdFromUrl(String(it?.url || '').replace(/^\/watch/, 'https://youtube.com/watch'));
            if (!vid) continue;
            const dur = Number(it?.duration) || 0;
            tracks.push({
              videoId: vid,
              title: String(it?.title || '未知曲目').trim(),
              artist: String(it?.uploaderName || 'YouTube Music').trim(),
              duration: dur > 0 ? dur : 0,
              durationText: dur > 0 ? formatDuration(dur) : '',
              thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
            });
            if (tracks.length >= 25) break;
          }
          if (tracks.length === 0) throw new Error('empty');
          markNodeHealthy(base);
          return tracks;
        } catch (err) {
          markNodeFailed(base);
          throw err;
        }
      })
    );
  } catch {
    return [];
  }
}

async function searchViaYoutubeHtml(q: string): Promise<YtTrackItem[]> {
  const res = await safeFetch(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-CN`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(12000),
    }
  );
  if (!res.ok) return [];
  const html = await getBoundedResponseText(res, 2 * 1024 * 1024);
  const initial = extractYtInitialData(html);
  if (!initial) return [];

  const renderers: any[] = [];
  walkCollect(initial, 'videoRenderer', renderers, 30);
  const seen = new Set<string>();
  const tracks: YtTrackItem[] = [];

  for (const r of renderers) {
    const vid = String(r?.videoId || '');
    if (!VIDEO_ID_RE.test(vid) || seen.has(vid)) continue;
    seen.add(vid);
    const title = readYtText(r?.title).trim();
    if (!title) continue;
    const artist = readYtText(r?.ownerText || r?.longBylineText || r?.shortBylineText).trim() || 'YouTube';
    const durText = readYtText(r?.lengthText).trim();
    const dur = parseDurationText(durText);
    tracks.push({
      videoId: vid,
      title,
      artist,
      duration: dur,
      durationText: durText || (dur > 0 ? formatDuration(dur) : ''),
      thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
    });
    if (tracks.length >= 25) break;
  }
  return tracks;
}

async function fetchPlaylistViaYoutubeHtml(listId: string): Promise<{ title: string; tracks: YtTrackItem[] }> {
  const res = await safeFetch(
    `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}&hl=zh-CN`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(12000),
    }
  );
  if (!res.ok) return { title: '导入的歌单', tracks: [] };
  const html = await getBoundedResponseText(res, 2 * 1024 * 1024);
  const initial = extractYtInitialData(html);
  if (!initial) return { title: '导入的歌单', tracks: [] };

  const title =
    String(initial?.metadata?.playlistMetadataRenderer?.title || '').trim() ||
    readYtText(initial?.header?.playlistHeaderRenderer?.title).trim() ||
    'YouTube 歌单';

  const renderers: any[] = [];
  walkCollect(initial, 'playlistVideoRenderer', renderers, 80);
  const seen = new Set<string>();
  const tracks: YtTrackItem[] = [];

  for (const r of renderers) {
    const vid = String(r?.videoId || '');
    if (!VIDEO_ID_RE.test(vid) || seen.has(vid)) continue;
    seen.add(vid);
    const t = readYtText(r?.title).trim();
    if (!t || t === '[Deleted video]' || t === '[Private video]') continue;
    const artist = readYtText(r?.shortBylineText).trim() || 'YouTube';
    const durText = readYtText(r?.lengthText).trim();
    const dur = Number(r?.lengthSeconds) || parseDurationText(durText);
    tracks.push({
      videoId: vid,
      title: t,
      artist,
      duration: dur,
      durationText: durText || (dur > 0 ? formatDuration(dur) : ''),
      thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
    });
  }
  return { title, tracks };
}

async function resolveAudioStreamUrl(
  videoId: string,
  customBase?: string,
  meta?: { title?: string; artist?: string }
): Promise<{ url: string; mime: string; referer?: string; direct?: boolean } | null> {
  const now = Date.now();
  const cached = streamUrlCache.get(videoId);
  if (cached && cached.expiresAt > now) {
    return { url: cached.url, mime: cached.mime, referer: cached.referer, direct: cached.direct };
  }

  const allPiped = customBase && /^https:\/\//i.test(customBase)
    ? [customBase.replace(/\/+$/, ''), ...DEFAULT_PIPED_INSTANCES]
    : DEFAULT_PIPED_INSTANCES;
  const pipedBases = getHealthyBases(allPiped);
  const invidiousBases = getHealthyBases(DEFAULT_INVIDIOUS_INSTANCES);

  const cacheResult = (url: string, mime: string, referer?: string, direct?: boolean) => {
    const entry = { url, mime, referer, direct, expiresAt: Date.now() + STREAM_CACHE_TTL_MS };
    if (streamUrlCache.size > 100) {
      const firstKey = streamUrlCache.keys().next().value;
      if (firstKey) streamUrlCache.delete(firstKey);
    }
    streamUrlCache.set(videoId, entry);
    return { url: entry.url, mime: entry.mime, referer: entry.referer, direct: entry.direct };
  };

  // 1. 已配置 YouTube Cookie 时优先使用本地 yt-dlp 解析原版 YouTube 音频流
  const storedCookies = loadStoredYouTubeCookies();
  if (storedCookies.count > 0) {
    const ytDlpRes = await resolveAudioViaYtDlp(videoId);
    if (ytDlpRes) {
      return cacheResult(ytDlpRes.url, ytDlpRes.mime);
    }
  }

  // 2. 免登录智能纯音频引擎：有曲名元信息时直连高清无广告音源，零 Cookie 门槛秒起播
  if (meta?.title) {
    const biliRes = await resolveAudioViaBilibili(meta.title, meta.artist);
    if (biliRes) {
      return cacheResult(biliRes.url, biliRes.mime, biliRes.referer, biliRes.direct);
    }
  }

  // 3. 若未配置 Cookie 也尝试一次免登录 yt-dlp（适用于非受限 IP 环境）
  if (storedCookies.count === 0) {
    const ytDlpRes = await resolveAudioViaYtDlp(videoId);
    if (ytDlpRes) {
      return cacheResult(ytDlpRes.url, ytDlpRes.mime);
    }
  }

  // 4. 回退：并行竞速 Piped + Invidious 健康节点，首响应即返回
  const tasks: Promise<{ url: string; mime: string }>[] = [
    ...pipedBases.map(async (base) => {
      try {
        const res = await safeFetch(`${base}/streams/${videoId}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0', Accept: 'application/json' },
          signal: AbortSignal.timeout(6500),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await getBoundedResponseText(res, 1024 * 1024);
        const data = JSON.parse(text);
        const streams: any[] = Array.isArray(data?.audioStreams) ? data.audioStreams : [];
        const sorted = [...streams]
          .filter((s) => typeof s?.url === 'string' && /^https:\/\//i.test(s.url))
          .sort((a, b) => {
            const aMp4 = String(a.mimeType || '').includes('mp4') ? 1 : 0;
            const bMp4 = String(b.mimeType || '').includes('mp4') ? 1 : 0;
            if (aMp4 !== bMp4) return bMp4 - aMp4;
            return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
          });
        if (!sorted[0]) throw new Error('no audio stream');
        markNodeHealthy(base);
        const mime = String(sorted[0].mimeType || 'audio/mp4').split(';')[0].trim();
        return { url: sorted[0].url, mime };
      } catch (err) {
        markNodeFailed(base);
        throw err;
      }
    }),
    ...invidiousBases.map(async (base) => {
      try {
        const res = await safeFetch(`${base}/api/v1/videos/${videoId}?fields=adaptiveFormats`, {
          headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0', Accept: 'application/json' },
          signal: AbortSignal.timeout(6500),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await getBoundedResponseText(res, 1024 * 1024);
        const data = JSON.parse(text);
        const formats: any[] = Array.isArray(data?.adaptiveFormats) ? data.adaptiveFormats : [];
        const audioOnly = formats
          .filter((f) => typeof f?.url === 'string' && /^https:\/\//i.test(f.url) && String(f?.type || '').startsWith('audio/'))
          .sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
        if (!audioOnly[0]) throw new Error('no audio format');
        markNodeHealthy(base);
        const mime = String(audioOnly[0].type || 'audio/mp4').split(';')[0].trim();
        return { url: audioOnly[0].url, mime };
      } catch (err) {
        markNodeFailed(base);
        throw err;
      }
    }),
  ];

  try {
    const winner = await Promise.any(tasks);
    return cacheResult(winner.url, winner.mime);
  } catch {
    return null;
  }
}

const playlistSchema = z.object({
  url: z.string().trim().min(4).max(1024),
  pipedApi: z.string().trim().max(256).optional(),
});

const channelPlaylistsSchema = z.object({
  channel: z.string().trim().min(2).max(512),
});

export interface YtChannelPlaylistSummary {
  playlistId: string;
  title: string;
  trackCountText: string;
  thumbnail: string;
  url: string;
}

function normalizeYoutubeChannelPlaylistsUrl(raw: string): string | null {
  const input = raw.trim();
  if (!input) return null;
  if (/^@[a-zA-Z0-9._-]{2,64}$/.test(input)) {
    return `https://www.youtube.com/${input}/playlists?hl=zh-CN`;
  }
  if (/^UC[a-zA-Z0-9_-]{20,30}$/.test(input)) {
    return `https://www.youtube.com/channel/${input}/playlists?hl=zh-CN`;
  }
  if (/^[a-zA-Z0-9._-]{2,64}$/.test(input) && !/\.(com|be|net|org)$/i.test(input)) {
    return `https://www.youtube.com/@${input}/playlists?hl=zh-CN`;
  }
  try {
    const u = new URL(input.startsWith('http') ? input : `https://${input}`);
    const host = u.hostname.toLowerCase();
    if (!/(^|\.)youtube\.com$/i.test(host)) return null;
    const segs = u.pathname.split('/').filter(Boolean);
    if (segs.length === 0) return null;
    if (segs[0].startsWith('@')) {
      return `https://www.youtube.com/${segs[0]}/playlists?hl=zh-CN`;
    }
    if (segs[0] === 'channel' && segs[1] && /^UC[a-zA-Z0-9_-]{10,40}$/.test(segs[1])) {
      return `https://www.youtube.com/channel/${segs[1]}/playlists?hl=zh-CN`;
    }
    if ((segs[0] === 'c' || segs[0] === 'user') && segs[1]) {
      return `https://www.youtube.com/${segs[0]}/${encodeURIComponent(segs[1])}/playlists?hl=zh-CN`;
    }
  } catch {}
  return null;
}

function cleanYtmArtistLabel(raw: string): string {
  const parts = raw
    .split(/[•·]/)
    .map((s) => s.trim())
    .filter((s) => s && !/^(歌曲|视频|单曲|Song|Video|Single|\d[\d.,万亿kKmM]*次?播放|\d+:\d{2}(:\d{2})?)$/i.test(s));
  return parts[0] || 'YouTube Music';
}

function extractTracksFromInnerTubeMusic(data: any, limit = 24): YtTrackItem[] {
  const seen = new Set<string>();
  const tracks: YtTrackItem[] = [];

  const responsiveItems: any[] = [];
  walkCollect(data, 'musicResponsiveListItemRenderer', responsiveItems, Math.max(150, limit + 40));
  for (const item of responsiveItems) {
    if (tracks.length >= limit) break;
    const vid = String(
      item?.playlistItemData?.videoId ||
        item?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
        ''
    );
    if (!VIDEO_ID_RE.test(vid) || seen.has(vid)) continue;

    const flexCols: any[] = Array.isArray(item?.flexColumns) ? item.flexColumns : [];
    const title = readYtText(flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text).trim();
    if (!title) continue;

    const subText = readYtText(flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text).trim();
    const fixedCols: any[] = Array.isArray(item?.fixedColumns) ? item.fixedColumns : [];
    let durText = readYtText(fixedCols[0]?.musicResponsiveListItemFixedColumnRenderer?.text).trim();
    if (!durText) {
      const m = subText.match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
      if (m) durText = m[1];
    }
    const dur = parseDurationText(durText);
    const artist = cleanYtmArtistLabel(subText);

    seen.add(vid);
    tracks.push({
      videoId: vid,
      title,
      artist,
      duration: dur,
      durationText: durText || (dur > 0 ? formatDuration(dur) : ''),
      thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
    });
  }

  if (tracks.length < limit) {
    const twoRowItems: any[] = [];
    walkCollect(data, 'musicTwoRowItemRenderer', twoRowItems, Math.max(150, limit + 40));
    for (const item of twoRowItems) {
      if (tracks.length >= limit) break;
      const vid = String(
        item?.navigationEndpoint?.watchEndpoint?.videoId ||
          item?.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
          ''
      );
      if (!VIDEO_ID_RE.test(vid) || seen.has(vid)) continue;
      const title = readYtText(item?.title).trim();
      if (!title) continue;
      const subText = readYtText(item?.subtitle).trim();
      const artist = cleanYtmArtistLabel(subText);
      seen.add(vid);
      tracks.push({
        videoId: vid,
        title,
        artist,
        duration: 0,
        durationText: '',
        thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
      });
    }
  }

  return tracks;
}

async function fetchPlaylistViaInnerTube(listId: string): Promise<{ title: string; tracks: YtTrackItem[] } | null> {
  try {
    const browseId = listId.startsWith('VL') ? listId : `VL${listId}`;
    const res = await safeFetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        Origin: 'https://music.youtube.com',
        Referer: 'https://music.youtube.com/',
        'X-YouTube-Client-Name': '67',
        'X-YouTube-Client-Version': '1.20250101.01.00',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20250101.01.00',
            hl: 'zh-CN',
            gl: 'TW',
          },
        },
        browseId,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const text = await getBoundedResponseText(res, 3 * 1024 * 1024);
    const data = JSON.parse(text);
    const tracks = extractTracksFromInnerTubeMusic(data, 100);
    if (tracks.length === 0) return null;

    const headers: any[] = [];
    walkCollect(data, 'musicResponsiveHeaderRenderer', headers, 2);
    const title =
      readYtText(headers[0]?.title).trim() ||
      readYtText(data?.header?.musicDetailHeaderRenderer?.title).trim() ||
      readYtText(data?.header?.musicEditablePlaylistDetailHeaderRenderer?.header?.musicDetailHeaderRenderer?.title).trim() ||
      'YouTube Music 歌单';

    return { title, tracks };
  } catch {
    return null;
  }
}

async function fetchYtMusicRecommendations(force = false): Promise<{ items: YtTrackItem[]; source: string }> {
  const now = Date.now();
  if (!force && recommendationsCache && recommendationsCache.expiresAt > now && recommendationsCache.items.length > 0) {
    return { items: recommendationsCache.items, source: recommendationsCache.source };
  }

  // 1. 优先拉取 YouTube Music 官方 InnerTube 首页 / 排行榜 / 探索推荐
  const browseIds = ['FEmusic_home', 'FEmusic_charts', 'FEmusic_explore'];
  for (const browseId of browseIds) {
    try {
      const res = await safeFetch('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          Origin: 'https://music.youtube.com',
          Referer: 'https://music.youtube.com/',
          'X-YouTube-Client-Name': '67',
          'X-YouTube-Client-Version': '1.20250101.01.00',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB_REMIX',
              clientVersion: '1.20250101.01.00',
              hl: 'zh-CN',
              gl: 'TW',
            },
          },
          browseId,
        }),
        signal: AbortSignal.timeout(9000),
      });
      if (!res.ok) continue;
      const text = await getBoundedResponseText(res, 2 * 1024 * 1024);
      const data = JSON.parse(text);
      const items = extractTracksFromInnerTubeMusic(data, 24);
      if (items.length >= 4) {
        const source = browseId === 'FEmusic_home' ? 'YouTube Music 首页推荐' : 'YouTube Music 热门榜单';
        recommendationsCache = { items, source, expiresAt: Date.now() + RECOMMENDATIONS_CACHE_TTL_MS };
        return { items, source };
      }
    } catch {
      // 继续尝试下一个推荐源
    }
  }

  // 2. 回退：YouTube Music 官方全球热门歌曲榜单公开歌单
  const chartPlaylistIds = ['PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i', 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI'];
  for (const pid of chartPlaylistIds) {
    try {
      const res = await fetchPlaylistViaYoutubeHtml(pid);
      if (res.tracks.length >= 4) {
        const items = res.tracks.slice(0, 24);
        const source = 'YouTube Music 热门榜单';
        recommendationsCache = { items, source, expiresAt: Date.now() + RECOMMENDATIONS_CACHE_TTL_MS };
        return { items, source };
      }
    } catch {}
  }

  // 3. 兜底：YouTube 热门音乐搜索结果
  try {
    const items = (await searchViaYoutubeHtml('YouTube Music 热门歌曲推荐')).slice(0, 20);
    if (items.length > 0) {
      const source = 'YouTube Music 精选推荐';
      recommendationsCache = { items, source, expiresAt: Date.now() + RECOMMENDATIONS_CACHE_TTL_MS };
      return { items, source };
    }
  } catch {}

  return { items: [], source: '本地精选' };
}

async function fetchChannelPlaylistsViaHtml(channelUrl: string): Promise<{
  channelTitle: string;
  playlists: YtChannelPlaylistSummary[];
}> {
  const res = await safeFetch(channelUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const html = await getBoundedResponseText(res, 2 * 1024 * 1024);
  const initial = extractYtInitialData(html);
  if (!initial) {
    return { channelTitle: 'YouTube 频道', playlists: [] };
  }

  const channelTitle =
    String(initial?.metadata?.channelMetadataRenderer?.title || '').trim() ||
    String(initial?.header?.pageHeaderRenderer?.pageTitle || '').trim() ||
    'YouTube 频道';

  const seen = new Set<string>();
  const playlists: YtChannelPlaylistSummary[] = [];

  // 1. 兼容新版 lockupViewModel（2025/2026 YouTube 频道歌单卡片）
  const lockups: any[] = [];
  walkCollect(initial, 'lockupViewModel', lockups, 60);
  for (const lk of lockups) {
    const pid = String(lk?.contentId || '');
    if (!PLAYLIST_ID_RE.test(pid) || seen.has(pid)) continue;
    const title = String(lk?.metadata?.lockupMetadataViewModel?.title?.content || '').trim();
    if (!title) continue;
    seen.add(pid);
    const thumbSources =
      lk?.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources || [];
    const thumb = String(thumbSources[thumbSources.length - 1]?.url || '').trim();
    let countText = '';
    const overlays = lk?.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.overlays || [];
    for (const ov of overlays) {
      const badges = ov?.thumbnailOverlayBadgeViewModel?.thumbnailBadges || [];
      for (const b of badges) {
        const t = String(b?.thumbnailBadgeViewModel?.text || '').trim();
        if (t) countText = t;
      }
    }
    playlists.push({
      playlistId: pid,
      title,
      trackCountText: countText,
      thumbnail: thumb,
      url: `https://music.youtube.com/playlist?list=${pid}`,
    });
  }

  // 2. 兼容传统 gridPlaylistRenderer
  const grids: any[] = [];
  walkCollect(initial, 'gridPlaylistRenderer', grids, 60);
  for (const gp of grids) {
    const pid = String(gp?.playlistId || '');
    if (!PLAYLIST_ID_RE.test(pid) || seen.has(pid)) continue;
    const title = readYtText(gp?.title).trim();
    if (!title) continue;
    seen.add(pid);
    const thumbs = gp?.thumbnail?.thumbnails || [];
    const thumb = String(thumbs[thumbs.length - 1]?.url || '').trim();
    const countText = readYtText(gp?.videoCountShortText || gp?.videoCountText).trim();
    playlists.push({
      playlistId: pid,
      title,
      trackCountText: countText,
      thumbnail: thumb,
      url: `https://music.youtube.com/playlist?list=${pid}`,
    });
  }

  return { channelTitle, playlists };
}

const cookieSaveSchema = z.object({
  cookies: z.string().trim().min(10).max(200_000),
});

export default async function ytmusicRoutes(fastify: FastifyInstance) {
  // 0. YouTube Cookie 登录态管理（AES-256-GCM 静态加密，永不向前端回显明文 Cookie；未登录仅返回布尔状态）
  fastify.get('/api/ytmusic/cookie-status', { preHandler: optionalAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    const stored = loadStoredYouTubeCookies();
    const isAuthed = Boolean(request.user);
    if (!isAuthed) {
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

  fastify.post('/api/ytmusic/cookie', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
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
    streamUrlCache.clear();
    return reply.send({ configured: true, cookieCount: normalized.count });
  });

  fastify.delete('/api/ytmusic/cookie', { preHandler: requireAuth }, async (_request: FastifyRequest, reply: FastifyReply) => {
    dbHelper.run('DELETE FROM system_settings WHERE key = ?', [YTMUSIC_COOKIE_SETTING_KEY]);
    saveDatabase();
    streamUrlCache.clear();
    return reply.send({ configured: false, cookieCount: 0 });
  });

  fastify.post('/api/ytmusic/cookie/test', { preHandler: requireAuth }, async (_request: FastifyRequest, reply: FastifyReply) => {
    streamUrlCache.delete('lTRiuFIWV54');
    const resolved = await resolveAudioStreamUrl('lTRiuFIWV54');
    if (resolved) {
      return reply.send({ ok: true, message: '音频流解析成功，可以正常无广告播放！' });
    }
    return reply.send({
      ok: false,
      message: '当前未能解析出音频流，请检查 YouTube Cookie 是否有效未过期，或填写可用的自定义 Piped 节点',
    });
  });

  // 0.5 获取 YouTube Music 实时推荐歌曲（用于「发现歌曲」默认展示）
  fastify.get('/api/ytmusic/recommendations', async (request: FastifyRequest, reply: FastifyReply) => {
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

  // 1. 搜索 YouTube Music 曲目
  fastify.get('/api/ytmusic/search', async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '音乐搜索过于频繁，请稍后再试' });
    }
    const query = request.query as { q?: string; pipedApi?: string };
    const q = String(query?.q || '').trim();
    if (!q || q.length > 120) {
      return reply.status(400).send({ error: '请输入有效的搜索关键词' });
    }
    try {
      let items = await searchViaPiped(q, query.pipedApi);
      if (items.length === 0) {
        items = await searchViaYoutubeHtml(q);
      }
      return reply.header('Cache-Control', 'public, max-age=300').send({ items });
    } catch {
      return reply.status(502).send({ error: '搜索 YouTube Music 失败，请检查服务端网络连通性' });
    }
  });

  // 2. 解析导入 YouTube / YouTube Music 歌单或单曲 URL
  fastify.post('/api/ytmusic/playlist', async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '导入请求过于频繁，请稍后再试' });
    }
    const parsed = playlistSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请输入有效的 YouTube / YouTube Music 链接' });
    }
    const { url, pipedApi } = parsed.data;
    const listId = extractPlaylistIdFromUrl(url);
    const singleVid = extractVideoIdFromUrl(url);

    if (!listId && !singleVid) {
      return reply.status(400).send({ error: '未识别到有效的 YouTube 歌单或视频 ID' });
    }

    try {
      if (listId) {
        // 1. 优先通过 YouTube Music 官方 InnerTube API 直接解析公开歌单（秒级响应，兼容 13 位及 34 位歌单 ID）
        const innerTubeRes = await fetchPlaylistViaInnerTube(listId);
        if (innerTubeRes && innerTubeRes.tracks.length > 0) {
          return reply.send({
            playlistId: listId,
            title: innerTubeRes.title,
            tracks: innerTubeRes.tracks,
          });
        }

        // 2. 回退并发竞速健康 Piped 节点解析歌单
        const allBases = pipedApi && /^https:\/\//i.test(pipedApi)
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
                    thumbnail: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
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
        } catch {
          // 所有 Piped 节点失败时回退直接解析 YouTube 公开歌单页
        }
        // 回退直接解析 YouTube 公开歌单页
        const fallback = await fetchPlaylistViaYoutubeHtml(listId);
        if (fallback.tracks.length === 0) {
          return reply.status(404).send({ error: '未能从该歌单解析出公开曲目，请确认歌单为公开可见' });
        }
        return reply.send({
          playlistId: listId,
          title: fallback.title,
          tracks: fallback.tracks,
        });
      }

      // 单曲 URL 解析（via oEmbed 无鉴权官方接口）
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
            thumbnail: `https://i.ytimg.com/vi/${singleVid}/hqdefault.jpg`,
          },
        ],
      });
    } catch {
      return reply.status(502).send({ error: '解析 YouTube 歌单失败，请稍后重试' });
    }
  });

  // 2.5 采集指定 YouTube / YouTube Music 用户的公开歌单列表
  fastify.post('/api/ytmusic/channel-playlists', async (request: FastifyRequest, reply: FastifyReply) => {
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

  // 3. 无广告同源音频流代理（支持 Range 拖拽进度条，单 IP 限流 + 最大字节上限防护）
  fastify.get('/api/ytmusic/stream/:videoId', async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmStreamRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '音频流请求过于频繁，请稍后再试' });
    }
    const { videoId } = request.params as { videoId?: string };
    const { pipedApi, title, artist } = request.query as { pipedApi?: string; title?: string; artist?: string };
    if (!videoId || !VIDEO_ID_RE.test(videoId)) {
      return reply.status(400).send({ error: '非法视频 ID' });
    }

    const resolved = await resolveAudioStreamUrl(videoId, pipedApi, {
      title: typeof title === 'string' ? title.slice(0, 160) : undefined,
      artist: typeof artist === 'string' ? artist.slice(0, 100) : undefined,
    });
    if (!resolved) {
      return reply.status(502).send({ error: '未能解析该曲目的无广告音频流，请在设置中配置 YouTube Cookie 或更换节点' });
    }

    const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
    try {
      const upstream = await safeFetch(resolved.url, {
        direct: resolved.direct,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
          ...(resolved.referer ? { Referer: resolved.referer } : {}),
          ...(rangeHeader ? { Range: rangeHeader } : {}),
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!upstream.ok && upstream.status !== 206) {
        streamUrlCache.delete(videoId);
        return reply.status(502).send({ error: `音频流上游异常 (HTTP ${upstream.status})` });
      }
      const contentLength = upstream.headers.get('content-length');
      if (contentLength && Number(contentLength) > MAX_AUDIO_STREAM_BYTES) {
        try { await upstream.body?.cancel(); } catch {}
        return reply.status(413).send({ error: '音频流体积超过限制' });
      }
      const rawCt = (upstream.headers.get('content-type') || '').toLowerCase();
      const contentType =
        !rawCt || rawCt.includes('octet-stream') || rawCt.startsWith('video/')
          ? resolved.mime || 'audio/mp4'
          : rawCt;
      const contentRange = upstream.headers.get('content-range');

      reply
        .code(upstream.status === 206 ? 206 : 200)
        .header('Content-Type', contentType)
        .header('Accept-Ranges', 'bytes')
        .header('Cache-Control', 'private, max-age=600')
        .header('X-Content-Type-Options', 'nosniff');
      if (contentLength) reply.header('Content-Length', contentLength);
      if (contentRange) reply.header('Content-Range', contentRange);

      if (upstream.body) {
        let streamedBytes = 0;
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
        return reply.send(Readable.fromWeb(upstream.body as any).pipe(limiter));
      }
      const arr = Buffer.from(await upstream.arrayBuffer());
      if (arr.length > MAX_AUDIO_STREAM_BYTES) {
        return reply.status(413).send({ error: '音频流体积超过限制' });
      }
      return reply.send(arr);
    } catch {
      streamUrlCache.delete(videoId);
      return reply.status(502).send({ error: '音频流传输中断' });
    }
  });
}
