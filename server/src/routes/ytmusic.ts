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
import { safeFetch, getBoundedResponseText, getBoundedResponseBuffer } from '../services/meta-scraper.js';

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

function extractCookieValue(cookieHeader: string, name: string): string {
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

function buildYouTubeAuthHeaders(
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

const MAX_YTDLP_CONCURRENCY = 3;
let activeYtDlpJobs = 0;
const SAFE_AUDIO_MIME_RE = /^audio\/[a-z0-9.+-]+$/i;
const FORBIDDEN_AUDIO_UPSTREAM_MIME_RE =
  /(?:text\/html|application\/xhtml|javascript|ecmascript|image\/svg|text\/xml|application\/xml)/i;

async function resolveAudioViaYtDlp(videoId: string, useCookies = false): Promise<{ url: string; mime: string } | null> {
  if (!(await checkYtDlpAvailable())) return null;
  if (activeYtDlpJobs >= MAX_YTDLP_CONCURRENCY) return null;
  activeYtDlpJobs++;
  const cookies = useCookies ? loadStoredYouTubeCookies() : { netscape: '', count: 0 };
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
    activeYtDlpJobs = Math.max(0, activeYtDlpJobs - 1);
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
const BILI_VIDEO_ID_RE = /^bv_(BV[a-zA-Z0-9]{10})$/;
const PLAYLIST_ID_RE = /^(?:LM|LL|VL(?:LM|LL|[a-zA-Z0-9_-]{10,64})|[a-zA-Z0-9_-]{10,64})$/;
const PRIVATE_ONLY_PLAYLIST_RE = /^(?:LM|LL|VLLM|VLLL)$/;
const COVER_HOST_RE =
  /^((?:i\d*|img)\.ytimg\.com|yt\d*\.ggpht\.com|(?:lh|yt)\d+\.googleusercontent\.com|music\.youtube\.com|i\d+\.hdslb\.com|archive\.biliimg\.com)$/i;
const BILI_COVER_HOST_RE = /^(i\d+\.hdslb\.com|archive\.biliimg\.com)$/i;
const YOUTUBE_DIRECT_COOLDOWN_KEY = 'https://www.youtube.com';

function isValidStreamId(id: string): boolean {
  return VIDEO_ID_RE.test(id) || BILI_VIDEO_ID_RE.test(id);
}

function toProxiedCoverUrl(rawUrl?: string): string {
  const raw = String(rawUrl || '').trim();
  if (!raw) return '';
  if (raw.startsWith('/api/ytmusic/cover?')) return raw;
  const normalized = raw.startsWith('//')
    ? `https:${raw}`
    : raw.replace(/^http:\/\//i, 'https://');
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol === 'https:' && COVER_HOST_RE.test(parsed.hostname)) {
      return `/api/ytmusic/cover?url=${encodeURIComponent(parsed.toString())}`;
    }
  } catch {}
  return '';
}

function decodeBasicHtmlEntities(raw: string): string {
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

function isYtMusicPublicEnabled(): boolean {
  try {
    const row = dbHelper.get('SELECT value FROM system_settings WHERE key = ?', ['ytmusic_public_enabled']) as
      | { value?: string }
      | undefined;
    if (!row || row.value === undefined || row.value === null) return true;
    return String(row.value) !== 'false';
  } catch {
    return true;
  }
}

async function requireYtMusicAccess(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await optionalAuth(request, reply);
  if (!request.user && !isYtMusicPublicEnabled()) {
    reply.status(401).send({ error: 'YouTube Music 暂未向游客开放，请先登录管理员账号' });
    return reply;
  }
}

const COVER_CACHE_TTL_MS = 60 * 60 * 1000;
const COVER_CACHE_MAX_ITEMS = 150;
const COVER_CACHE_MAX_TOTAL_BYTES = 24 * 1024 * 1024;
let coverCacheBytes = 0;
const coverCache = new Map<string, { expiresAt: number; buf: Buffer; contentType: string }>();
const coverInFlight = new Map<string, Promise<{ buf: Buffer; contentType: string } | null>>();

function deleteCoverCacheEntry(key: string) {
  const existing = coverCache.get(key);
  if (existing) {
    coverCacheBytes = Math.max(0, coverCacheBytes - existing.buf.length);
    coverCache.delete(key);
  }
}

function setCoverCacheEntry(key: string, entry: { expiresAt: number; buf: Buffer; contentType: string }) {
  deleteCoverCacheEntry(key);
  if (entry.buf.length > COVER_CACHE_MAX_TOTAL_BYTES / 4) return;
  while (
    coverCache.size >= COVER_CACHE_MAX_ITEMS ||
    coverCacheBytes + entry.buf.length > COVER_CACHE_MAX_TOTAL_BYTES
  ) {
    const oldest = coverCache.keys().next().value;
    if (!oldest) break;
    deleteCoverCacheEntry(oldest);
  }
  coverCache.set(key, entry);
  coverCacheBytes += entry.buf.length;
}

const streamUrlCache = new Map<string, { url: string; mime: string; referer?: string; direct?: boolean; expiresAt: number }>();
const streamResolveInFlight = new Map<string, Promise<{ url: string; mime: string; referer?: string; direct?: boolean } | null>>();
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
let biliBuvidInFlight: Promise<string> | null = null;

async function getBiliBuvidCookie(): Promise<string> {
  const now = Date.now();
  if (cachedBiliBuvid && cachedBiliBuvid.expiresAt > now) {
    return cachedBiliBuvid.value;
  }
  if (biliBuvidInFlight) {
    return biliBuvidInFlight;
  }
  biliBuvidInFlight = (async () => {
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
          cachedBiliBuvid = { value: `buvid3=${b3}`, expiresAt: Date.now() + 2 * 3600 * 1000 };
          return cachedBiliBuvid.value;
        }
      }
    } catch {}
    return `buvid3=${crypto.randomUUID().toUpperCase()}infoc`;
  })().finally(() => {
    biliBuvidInFlight = null;
  });
  return biliBuvidInFlight;
}

async function resolveAudioViaBilibiliByBvid(
  bvid: string
): Promise<{ url: string; mime: string; referer: string; direct: boolean } | null> {
  if (!/^BV[a-zA-Z0-9]{10}$/.test(bvid)) return null;
  try {
    const buvidCookie = await getBiliBuvidCookie();
    const commonHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      Referer: 'https://www.bilibili.com/',
      Cookie: buvidCookie,
    };

    const viewRes = await safeFetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, {
      direct: true,
      headers: commonHeaders,
      signal: AbortSignal.timeout(6000),
    });
    if (!viewRes.ok) return null;
    const viewData = JSON.parse(await getBoundedResponseText(viewRes, 256 * 1024));
    const cid = viewData?.data?.cid;
    if (!cid) return null;

    const playRes = await safeFetch(
      `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}&cid=${encodeURIComponent(String(cid))}&fnval=16`,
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

const COMPILATION_TITLE_RE = /(?:合集|100首|50首|30首|歌单|串烧|连播|盘点|全集|大合集|一小时|小时循环|循环版|精选集)/i;

async function searchViaBilibili(
  q: string,
  limit = 20,
  options?: { preferSingle?: boolean }
): Promise<YtTrackItem[]> {
  const keyword = String(q || '').trim().slice(0, 80);
  if (!keyword) return [];
  const preferSingle = Boolean(options?.preferSingle);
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
    if (!sRes.ok) return [];
    const sData = JSON.parse(await getBoundedResponseText(sRes, 512 * 1024));
    const list: any[] = Array.isArray(sData?.data?.result) ? sData.data.result : [];
    const seen = new Set<string>();
    const singles: YtTrackItem[] = [];
    const fallbackLong: YtTrackItem[] = [];
    for (const it of list) {
      const bvid = String(it?.bvid || '').trim();
      if (!/^BV[a-zA-Z0-9]{10}$/.test(bvid) || seen.has(bvid)) continue;
      const title = decodeBasicHtmlEntities(String(it?.title || ''));
      if (!title) continue;
      seen.add(bvid);
      const artist = decodeBasicHtmlEntities(String(it?.author || '')) || '直连音乐';
      const durTextRaw = String(it?.duration || '').trim();
      const durSec = parseDurationText(durTextRaw);
      const item: YtTrackItem = {
        videoId: `bv_${bvid}`,
        title,
        artist,
        duration: durSec,
        durationText: durSec > 0 ? formatDuration(durSec) : durTextRaw,
        thumbnail: toProxiedCoverUrl(String(it?.pic || '')),
      };
      const isCompilation = (durSec > 660 && preferSingle) || (preferSingle && COMPILATION_TITLE_RE.test(title));
      if (isCompilation) {
        fallbackLong.push(item);
      } else {
        singles.push(item);
      }
      if (singles.length >= limit) break;
    }
    if (singles.length >= Math.min(6, limit)) {
      return singles.slice(0, limit);
    }
    return [...singles, ...fallbackLong].slice(0, limit);
  } catch {
    return [];
  }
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

    return await resolveAudioViaBilibiliByBvid(candidate.bvid);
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
const YTM_STREAM_RATE_LIMIT_PER_MIN = 180;
const ytmCoverRateMap = new Map<string, { count: number; resetAt: number }>();
const YTM_COVER_RATE_LIMIT_PER_MIN = 260;
const MAX_AUDIO_STREAM_BYTES = 50 * 1024 * 1024;
const RECOMMENDATIONS_CACHE_TTL_MS = 15 * 60 * 1000;
let recommendationsCache: {
  items: YtTrackItem[];
  playlists: YtChannelPlaylistSummary[];
  source: string;
  expiresAt: number;
} | null = null;
let recommendationsInFlight: Promise<{
  items: YtTrackItem[];
  playlists: YtChannelPlaylistSummary[];
  source: string;
}> | null = null;
const ACCOUNT_PLAYLISTS_CACHE_TTL_MS = 5 * 60 * 1000;
let accountPlaylistsCache: {
  accountTitle: string;
  playlists: YtChannelPlaylistSummary[];
  expiresAt: number;
} | null = null;
let accountPlaylistsInFlight: Promise<{
  configured: boolean;
  accountTitle: string;
  playlists: YtChannelPlaylistSummary[];
  error?: string;
}> | null = null;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_CACHE_MAX_ITEMS = 100;
const searchCache = new Map<string, { items: YtTrackItem[]; expiresAt: number }>();
const searchInFlight = new Map<string, Promise<YtTrackItem[]>>();

interface LyricLine {
  time: number;
  text: string;
  trans?: string;
}

interface LyricsResult {
  synced: boolean;
  lines: LyricLine[];
  plain: string;
  source: string;
}

const LYRICS_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const LYRICS_CACHE_MAX_ITEMS = 200;
const lyricsCache = new Map<string, { data: LyricsResult; expiresAt: number }>();
const lyricsInFlight = new Map<string, Promise<LyricsResult>>();

const DIRECT_PLAYLIST_CACHE_TTL_MS = 15 * 60 * 1000;
const directPlaylistCache = new Map<string, { title: string; tracks: YtTrackItem[]; expiresAt: number }>();
const directPlaylistInFlight = new Map<string, Promise<{ title: string; tracks: YtTrackItem[] } | null>>();

interface CuratedDirectTheme {
  id: string;
  title: string;
  subtitle: string;
  query: string;
  preferSingle: boolean;
  fallbackVideoId: string;
}

const CURATED_DIRECT_THEMES: CuratedDirectTheme[] = [
  { id: 'direct_mandopop', title: '华语流行金曲', subtitle: '经典华语 · 高清原声', query: '周杰伦 林俊杰 陈奕迅 MV 官方', preferSingle: true, fallbackVideoId: 'DYptgVvkVLQ' },
  { id: 'direct_cantopop', title: '粤语怀旧精选', subtitle: '港乐情怀 · 经典现场', query: '陈奕迅 张学友 粤语经典 MV', preferSingle: true, fallbackVideoId: 'bu7nU9Mhpyo' },
  { id: 'direct_lofi', title: '深夜 Lofi 轻音', subtitle: '专注学习 · 放松助眠', query: 'lofi hip hop chill study beats', preferSingle: false, fallbackVideoId: 'lTRiuFIWV54' },
  { id: 'direct_citypop', title: '日系 City Pop', subtitle: '霓虹律动 · 复古都市', query: 'Japanese City Pop 松原美纪 竹内玛莉亚', preferSingle: true, fallbackVideoId: '_tV5LEBDs7w' },
  { id: 'direct_western', title: '欧美流行热单', subtitle: '全球金曲 · 官方 MV', query: '欧美流行音乐 官方MV 高音质', preferSingle: true, fallbackVideoId: 'DWcJFNfaw9c' },
  { id: 'direct_anime', title: '动漫经典燃曲', subtitle: '二次元 · 热血与治愈', query: '日本动漫经典 OP ED 高音质', preferSingle: true, fallbackVideoId: 'DYptgVvkVLQ' },
  { id: 'direct_piano', title: '治愈钢琴纯音', subtitle: '电影配乐 · 静心独处', query: '久石让 钢琴曲 纯音乐 现场', preferSingle: true, fallbackVideoId: 'lTRiuFIWV54' },
  { id: 'direct_indie', title: '民谣与独立之声', subtitle: '温柔人声 · 吉他民谣', query: '华语民谣 独立音乐 官方MV', preferSingle: true, fallbackVideoId: 'bu7nU9Mhpyo' },
];

const CURATED_DIRECT_THEME_MAP = new Map<string, CuratedDirectTheme>(
  CURATED_DIRECT_THEMES.map((t) => [t.id, t])
);

function parseLrcTimestamped(raw: string): Array<{ time: number; text: string }> {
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

function mergeLyricsWithTranslation(rawLrc: string, rawTrans?: string): LyricLine[] {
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

async function fetchLyricsViaNetEase(title: string, artist?: string): Promise<LyricsResult | null> {
  const cleanT = cleanMusicSearchText(title);
  const cleanA = cleanMusicSearchText(artist || '');
  const query = [cleanT, cleanA && !cleanT.toLowerCase().includes(cleanA.toLowerCase()) ? cleanA : '']
    .filter(Boolean)
    .join(' ')
    .trim()
    .slice(0, 80);
  if (!query) return null;

  try {
    const commonHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      Referer: 'https://music.163.com/',
      Accept: 'application/json',
    };
    const searchRes = await safeFetch(
      `https://music.163.com/api/search/get/web?s=${encodeURIComponent(query)}&type=1&limit=5`,
      { direct: true, headers: commonHeaders, signal: AbortSignal.timeout(6000) }
    );
    if (!searchRes.ok) return null;
    const searchData = JSON.parse(await getBoundedResponseText(searchRes, 256 * 1024));
    const songs: any[] = Array.isArray(searchData?.result?.songs) ? searchData.result.songs : [];
    if (songs.length === 0) return null;

    const lowerT = cleanT.toLowerCase();
    const lowerA = cleanA.toLowerCase();
    const best =
      songs.find((s) => {
        const sName = String(s?.name || '').toLowerCase();
        const aNames = Array.isArray(s?.artists)
          ? s.artists.map((a: any) => String(a?.name || '').toLowerCase()).join(' ')
          : '';
        return sName.includes(lowerT) && (!lowerA || aNames.includes(lowerA));
      }) || songs[0];

    const songId = Number(best?.id);
    if (!Number.isFinite(songId) || songId <= 0) return null;

    const lrcRes = await safeFetch(
      `https://music.163.com/api/song/lyric?id=${songId}&lv=1&tv=1`,
      { direct: true, headers: commonHeaders, signal: AbortSignal.timeout(6000) }
    );
    if (!lrcRes.ok) return null;
    const lrcData = JSON.parse(await getBoundedResponseText(lrcRes, 512 * 1024));
    const rawLrc = String(lrcData?.lrc?.lyric || '').trim();
    const rawTrans = String(lrcData?.tlyric?.lyric || '').trim();
    if (!rawLrc) return null;

    const lines = mergeLyricsWithTranslation(rawLrc, rawTrans);
    if (lines.length > 0) {
      return { synced: true, lines: lines.slice(0, 400), plain: '', source: '网易云音乐歌词' };
    }
    const plain = rawLrc.replace(/\[[^\]]*\]/g, '').trim();
    if (plain) {
      return { synced: false, lines: [], plain: plain.slice(0, 12000), source: '网易云音乐歌词' };
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchLyricsViaLrclib(title: string, artist?: string): Promise<LyricsResult | null> {
  const cleanT = cleanMusicSearchText(title);
  const cleanA = cleanMusicSearchText(artist || '');
  const query = [cleanT, cleanA].filter(Boolean).join(' ').trim().slice(0, 80);
  if (!query) return null;

  try {
    const res = await safeFetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'ZenLink/1.0 (https://github.com/akasls/ZenLink)', Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const items: any[] = JSON.parse(await getBoundedResponseText(res, 512 * 1024));
    if (!Array.isArray(items) || items.length === 0) return null;

    const best = items.find((it) => typeof it?.syncedLyrics === 'string' && it.syncedLyrics.trim()) || items[0];
    const syncedRaw = String(best?.syncedLyrics || '').trim();
    if (syncedRaw) {
      const lines = parseLrcTimestamped(syncedRaw);
      if (lines.length > 0) {
        return { synced: true, lines: lines.slice(0, 400), plain: '', source: 'LRCLIB' };
      }
    }
    const plain = String(best?.plainLyrics || '').trim();
    if (plain) {
      return { synced: false, lines: [], plain: plain.slice(0, 12000), source: 'LRCLIB' };
    }
    return null;
  } catch {
    return null;
  }
}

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

function checkYtmCoverRate(ip: string): boolean {
  const now = Date.now();
  if (ytmCoverRateMap.size > 2000) {
    for (const [k, v] of ytmCoverRateMap.entries()) {
      if (v.resetAt <= now) ytmCoverRateMap.delete(k);
    }
    if (ytmCoverRateMap.size > 2000) ytmCoverRateMap.clear();
  }
  const rec = ytmCoverRateMap.get(ip);
  if (!rec || rec.resetAt <= now) {
    ytmCoverRateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (rec.count >= YTM_COVER_RATE_LIMIT_PER_MIN) return false;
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
  for (const [k, v] of coverCache.entries()) {
    if (v.expiresAt <= now) deleteCoverCacheEntry(k);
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
  for (const [k, v] of ytmCoverRateMap.entries()) {
    if (v.resetAt <= now) ytmCoverRateMap.delete(k);
  }
  if (recommendationsCache && recommendationsCache.expiresAt <= now) {
    recommendationsCache = null;
  }
  if (accountPlaylistsCache && accountPlaylistsCache.expiresAt <= now) {
    accountPlaylistsCache = null;
  }
  for (const [k, v] of lyricsCache.entries()) {
    if (v.expiresAt <= now) lyricsCache.delete(k);
  }
  for (const [k, v] of directPlaylistCache.entries()) {
    if (v.expiresAt <= now) directPlaylistCache.delete(k);
  }
  for (const [k, v] of searchCache.entries()) {
    if (v.expiresAt <= now) searchCache.delete(k);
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
  const now = Date.now();
  const bases = allBases.filter((b) => (nodeCooldownMap.get(b) || 0) <= now);
  if (bases.length === 0) return [];

  try {
    return await Promise.any(
      bases.map(async (base) => {
        try {
          const url = `${base}/search?q=${encodeURIComponent(q)}&filter=music_songs`;
          const res = await safeFetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 ZenLink/1.0', Accept: 'application/json' },
            signal: AbortSignal.timeout(4000),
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
              thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`),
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
  if ((nodeCooldownMap.get(YOUTUBE_DIRECT_COOLDOWN_KEY) || 0) > Date.now()) {
    return [];
  }
  try {
    const res = await safeFetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=zh-CN`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) {
      markNodeFailed(YOUTUBE_DIRECT_COOLDOWN_KEY);
      return [];
    }
    markNodeHealthy(YOUTUBE_DIRECT_COOLDOWN_KEY);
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
        thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`),
      });
      if (tracks.length >= 25) break;
    }
    return tracks;
  } catch {
    markNodeFailed(YOUTUBE_DIRECT_COOLDOWN_KEY);
    return [];
  }
}

async function fetchPlaylistViaYoutubeHtml(
  listId: string,
  useCookies = false
): Promise<{ title: string; tracks: YtTrackItem[] }> {
  const stored = useCookies ? loadStoredYouTubeCookies() : { netscape: '', header: '', count: 0 };
  const res = await safeFetch(
    `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}&hl=zh-CN`,
    {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...(stored.header ? { Cookie: stored.header } : {}),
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
      thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`),
    });
  }
  return { title, tracks };
}

async function resolveAudioStreamUrl(
  videoId: string,
  customBase?: string,
  meta?: { title?: string; artist?: string },
  forceRefresh = false,
  options: { useCookies?: boolean; allowCacheWrite?: boolean } = {}
): Promise<{ url: string; mime: string; referer?: string; direct?: boolean } | null> {
  const now = Date.now();
  const useCustomPiped = Boolean(customBase && /^https:\/\//i.test(customBase));
  const allowCache = options.allowCacheWrite !== false && !useCustomPiped;
  if (forceRefresh && allowCache) {
    streamUrlCache.delete(videoId);
  } else if (!useCustomPiped) {
    const cached = streamUrlCache.get(videoId);
    if (cached && cached.expiresAt > now) {
      return { url: cached.url, mime: cached.mime, referer: cached.referer, direct: cached.direct };
    }
    const existingInFlight = streamResolveInFlight.get(videoId);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const job = resolveAudioStreamUrlUncached(videoId, customBase, meta, {
    useCookies: Boolean(options.useCookies),
    allowCacheWrite: allowCache,
  });
  if (!useCustomPiped) {
    streamResolveInFlight.set(videoId, job);
  }
  try {
    return await job;
  } finally {
    if (!useCustomPiped && streamResolveInFlight.get(videoId) === job) {
      streamResolveInFlight.delete(videoId);
    }
  }
}

async function resolveAudioStreamUrlUncached(
  videoId: string,
  customBase?: string,
  meta?: { title?: string; artist?: string },
  options: { useCookies?: boolean; allowCacheWrite?: boolean } = {}
): Promise<{ url: string; mime: string; referer?: string; direct?: boolean } | null> {

  const allPiped = customBase && /^https:\/\//i.test(customBase)
    ? [customBase.replace(/\/+$/, ''), ...DEFAULT_PIPED_INSTANCES]
    : DEFAULT_PIPED_INSTANCES;
  const pipedBases = getHealthyBases(allPiped);
  const invidiousBases = getHealthyBases(DEFAULT_INVIDIOUS_INSTANCES);

  const cacheResult = (url: string, mime: string, referer?: string, direct?: boolean) => {
    const safeMime = SAFE_AUDIO_MIME_RE.test(mime) ? mime : 'audio/mp4';
    const entry = { url, mime: safeMime, referer, direct, expiresAt: Date.now() + STREAM_CACHE_TTL_MS };
    if (options.allowCacheWrite !== false) {
      if (streamUrlCache.size > 100) {
        const firstKey = streamUrlCache.keys().next().value;
        if (firstKey) streamUrlCache.delete(firstKey);
      }
      streamUrlCache.set(videoId, entry);
    }
    return { url: entry.url, mime: entry.mime, referer: entry.referer, direct: entry.direct };
  };

  // 0. 直连 BV 曲目直接精准提取高码率纯音频 DASH 流（零翻墙秒起播）
  const biliMatch = BILI_VIDEO_ID_RE.exec(videoId);
  if (biliMatch) {
    const biliDirect = await resolveAudioViaBilibiliByBvid(biliMatch[1]);
    if (biliDirect) {
      return cacheResult(biliDirect.url, biliDirect.mime, biliDirect.referer, biliDirect.direct);
    }
    return null;
  }

  // 1. 仅已登录管理员且配置 YouTube Cookie 时优先使用本地 yt-dlp 解析原版 YouTube 音频流（绝不向游客暴露管理员私密 Cookie）
  const storedCookies = options.useCookies ? loadStoredYouTubeCookies() : { netscape: '', count: 0 };
  if (options.useCookies && storedCookies.count > 0) {
    const ytDlpRes = await resolveAudioViaYtDlp(videoId, true);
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

  // 3. 若未配置 Cookie 也尝试一次免登录 yt-dlp（适用于非受限 IP 环境，受最大并发信号量约束）
  if (storedCookies.count === 0) {
    const ytDlpRes = await resolveAudioViaYtDlp(videoId, false);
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
  url: z.string().trim().min(2).max(1024),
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
      thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`),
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
        thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`),
      });
    }
  }

  return tracks;
}

async function fetchPlaylistViaInnerTube(
  listId: string,
  useCookies = false
): Promise<{ title: string; tracks: YtTrackItem[] } | null> {
  try {
    const browseId = listId.startsWith('VL') ? listId : `VL${listId}`;
    const stored = useCookies ? loadStoredYouTubeCookies() : { netscape: '', header: '', count: 0 };
    const authHeaders = stored.header ? buildYouTubeAuthHeaders(stored.header, 'https://music.youtube.com') : {};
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
        ...authHeaders,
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

function buildDirectCuratedPlaylists(sampleTracks: YtTrackItem[]): YtChannelPlaylistSummary[] {
  const usableCovers = sampleTracks.map((t) => t.thumbnail).filter(Boolean);
  return CURATED_DIRECT_THEMES.map((theme, idx) => ({
    playlistId: theme.id,
    title: theme.title,
    trackCountText: theme.subtitle,
    thumbnail:
      usableCovers[idx % Math.max(1, usableCovers.length)] ||
      toProxiedCoverUrl(`https://i.ytimg.com/vi/${theme.fallbackVideoId}/hqdefault.jpg`),
    url: theme.id,
  }));
}

async function resolveDirectThemePlaylist(themeId: string): Promise<{ title: string; tracks: YtTrackItem[] } | null> {
  const theme = CURATED_DIRECT_THEME_MAP.get(themeId);
  if (!theme) return null;
  const now = Date.now();
  const cached = directPlaylistCache.get(themeId);
  if (cached && cached.expiresAt > now) {
    return { title: cached.title, tracks: cached.tracks };
  }
  const existing = directPlaylistInFlight.get(themeId);
  if (existing) return existing;
  const job = (async () => {
    const tracks = await searchViaBilibili(theme.query, 24, { preferSingle: theme.preferSingle });
    if (tracks.length === 0) return null;
    directPlaylistCache.set(themeId, {
      title: theme.title,
      tracks,
      expiresAt: Date.now() + DIRECT_PLAYLIST_CACHE_TTL_MS,
    });
    return { title: theme.title, tracks };
  })().finally(() => {
    if (directPlaylistInFlight.get(themeId) === job) {
      directPlaylistInFlight.delete(themeId);
    }
  });
  directPlaylistInFlight.set(themeId, job);
  return job;
}

async function fetchYtMusicRecommendations(force = false): Promise<{
  items: YtTrackItem[];
  playlists: YtChannelPlaylistSummary[];
  source: string;
}> {
  const now = Date.now();
  if (!force && recommendationsCache && recommendationsCache.expiresAt > now && recommendationsCache.items.length > 0) {
    return {
      items: recommendationsCache.items,
      playlists: recommendationsCache.playlists,
      source: recommendationsCache.source,
    };
  }
  if (recommendationsInFlight) {
    return recommendationsInFlight;
  }
  const stale = recommendationsCache?.items?.length
    ? {
        items: recommendationsCache.items,
        playlists: recommendationsCache.playlists,
        source: recommendationsCache.source,
      }
    : null;
  const job = fetchYtMusicRecommendationsUncached(now)
    .then((res) => (res.items.length === 0 && stale ? stale : res))
    .finally(() => {
      if (recommendationsInFlight === job) {
        recommendationsInFlight = null;
      }
    });
  recommendationsInFlight = job;
  return job;
}

async function fetchYtMusicRecommendationsUncached(now: number): Promise<{
  items: YtTrackItem[];
  playlists: YtChannelPlaylistSummary[];
  source: string;
}> {

  // 1. 优先拉取 YouTube Music 官方 InnerTube 首页 / 探索推荐（同步提取推荐歌曲与推荐歌单）
  const ytCoolingDown = (nodeCooldownMap.get(YOUTUBE_DIRECT_COOLDOWN_KEY) || 0) > now;
  if (!ytCoolingDown) {
    const browseIds = ['FEmusic_home', 'FEmusic_explore', 'FEmusic_charts'];
    let collectedItems: YtTrackItem[] = [];
    const playlistMap = new Map<string, YtChannelPlaylistSummary>();
    let bestSource = 'YouTube Music 推荐';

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
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) continue;
        markNodeHealthy(YOUTUBE_DIRECT_COOLDOWN_KEY);
        const text = await getBoundedResponseText(res, 2 * 1024 * 1024);
        const data = JSON.parse(text);
        if (collectedItems.length < 4) {
          const items = extractTracksFromInnerTubeMusic(data, 24);
          if (items.length >= 4) {
            collectedItems = items;
            bestSource = browseId === 'FEmusic_home' ? 'YouTube Music 首页推荐' : 'YouTube Music 热门榜单';
          }
        }
        const extractedPlaylists = extractPlaylistsFromData(data).playlists;
        for (const pl of extractedPlaylists) {
          if (PRIVATE_ONLY_PLAYLIST_RE.test(pl.playlistId)) continue;
          if (!playlistMap.has(pl.playlistId)) {
            playlistMap.set(pl.playlistId, pl);
          }
        }
        if (collectedItems.length >= 4 && playlistMap.size >= 5) {
          break;
        }
      } catch {
        markNodeFailed(YOUTUBE_DIRECT_COOLDOWN_KEY);
        break;
      }
    }

    if (collectedItems.length >= 4) {
      const playlists =
        playlistMap.size >= 4
          ? Array.from(playlistMap.values()).slice(0, 12)
          : [...Array.from(playlistMap.values()), ...buildDirectCuratedPlaylists(collectedItems)].slice(0, 10);
      recommendationsCache = {
        items: collectedItems,
        playlists,
        source: bestSource,
        expiresAt: Date.now() + RECOMMENDATIONS_CACHE_TTL_MS,
      };
      return { items: collectedItems, playlists, source: bestSource };
    }

    // 2. 回退：YouTube Music 官方全球热门歌曲榜单公开歌单
    if ((nodeCooldownMap.get(YOUTUBE_DIRECT_COOLDOWN_KEY) || 0) <= Date.now()) {
      const chartPlaylistIds = ['PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i', 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI'];
      for (const pid of chartPlaylistIds) {
        try {
          const res = await fetchPlaylistViaYoutubeHtml(pid);
          if (res.tracks.length >= 4) {
            const items = res.tracks.slice(0, 24);
            const playlists = buildDirectCuratedPlaylists(items);
            const source = 'YouTube Music 热门榜单';
            recommendationsCache = {
              items,
              playlists,
              source,
              expiresAt: Date.now() + RECOMMENDATIONS_CACHE_TTL_MS,
            };
            return { items, playlists, source };
          }
        } catch {}
      }
    }
  }

  // 3. 国内直连无翻墙热门单曲 + 8 大可直连精选主题歌单（过滤长合集视频，秒级返回真实单曲）
  try {
    const [popA, popB] = await Promise.all([
      searchViaBilibili('华语经典流行歌曲 官方MV', 14, { preferSingle: true }),
      searchViaBilibili('周杰伦 陈奕迅 林俊杰 热门单曲 MV', 14, { preferSingle: true }),
    ]);
    const seen = new Set<string>();
    const biliItems: YtTrackItem[] = [];
    for (const t of [...popA, ...popB]) {
      if (!seen.has(t.videoId)) {
        seen.add(t.videoId);
        biliItems.push(t);
      }
      if (biliItems.length >= 21) break;
    }
    if (biliItems.length > 0) {
      const playlists = buildDirectCuratedPlaylists(biliItems);
      const source = '精选音乐推荐';
      recommendationsCache = {
        items: biliItems,
        playlists,
        source,
        expiresAt: Date.now() + RECOMMENDATIONS_CACHE_TTL_MS,
      };
      return { items: biliItems, playlists, source };
    }
  } catch {}

  const fallbackPlaylists = buildDirectCuratedPlaylists([]);
  return { items: [], playlists: fallbackPlaylists, source: '本地精选' };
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
      thumbnail: toProxiedCoverUrl(thumb),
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
      thumbnail: toProxiedCoverUrl(thumb),
      url: `https://music.youtube.com/playlist?list=${pid}`,
    });
  }

  return { channelTitle, playlists };
}

function extractPlaylistsFromData(data: any): {
  accountTitle: string;
  playlists: YtChannelPlaylistSummary[];
} {
  const seen = new Set<string>();
  const playlists: YtChannelPlaylistSummary[] = [];

  const pushPlaylist = (rawPid: string, title: string, countText: string, rawThumb: string) => {
    const cleaned = String(rawPid || '').trim();
    const pid = cleaned.startsWith('VL') ? cleaned.slice(2) : cleaned;
    if (!pid || !PLAYLIST_ID_RE.test(pid) || seen.has(pid)) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    seen.add(pid);
    playlists.push({
      playlistId: pid,
      title: cleanTitle,
      trackCountText: countText.trim(),
      thumbnail: toProxiedCoverUrl(rawThumb),
      url: `https://music.youtube.com/playlist?list=${pid}`,
    });
  };

  // 1. YouTube Music InnerTube musicTwoRowItemRenderer（歌单网格卡片）
  const twoRows: any[] = [];
  walkCollect(data, 'musicTwoRowItemRenderer', twoRows, 80);
  for (const item of twoRows) {
    const browseId = String(item?.navigationEndpoint?.browseEndpoint?.browseId || '').trim();
    const overlayPid = String(
      item?.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
        ?.playNavigationEndpoint?.watchPlaylistEndpoint?.playlistId || ''
    ).trim();
    const rawPid = browseId.startsWith('VL') ? browseId : overlayPid;
    if (!rawPid) continue;
    const title = readYtText(item?.title);
    const subtitle = readYtText(item?.subtitle);
    const thumbs = item?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
    const thumb = String(thumbs[thumbs.length - 1]?.url || '').trim();
    pushPlaylist(rawPid, title, subtitle, thumb);
  }

  // 2. YouTube Music musicResponsiveListItemRenderer（列表式歌单）
  const listItems: any[] = [];
  walkCollect(data, 'musicResponsiveListItemRenderer', listItems, 80);
  for (const item of listItems) {
    const browseId = String(item?.navigationEndpoint?.browseEndpoint?.browseId || '').trim();
    if (!browseId.startsWith('VL')) continue;
    const flexCols: any[] = Array.isArray(item?.flexColumns) ? item.flexColumns : [];
    const title = readYtText(flexCols[0]?.musicResponsiveListItemFlexColumnRenderer?.text);
    const subtitle = readYtText(flexCols[1]?.musicResponsiveListItemFlexColumnRenderer?.text);
    const thumbs = item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
    const thumb = String(thumbs[thumbs.length - 1]?.url || '').trim();
    pushPlaylist(browseId, title, subtitle, thumb);
  }

  // 3. YouTube Web 新版 lockupViewModel
  const lockups: any[] = [];
  walkCollect(data, 'lockupViewModel', lockups, 80);
  for (const lk of lockups) {
    const pid = String(lk?.contentId || '');
    const title = String(lk?.metadata?.lockupMetadataViewModel?.title?.content || '');
    const thumbSources =
      lk?.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources || [];
    const thumb = String(thumbSources[thumbSources.length - 1]?.url || '').trim();
    let countText = '';
    const overlays =
      lk?.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.overlays || [];
    for (const ov of overlays) {
      const badges = ov?.thumbnailOverlayBadgeViewModel?.thumbnailBadges || [];
      for (const b of badges) {
        const t = String(b?.thumbnailBadgeViewModel?.text || '').trim();
        if (t) countText = t;
      }
    }
    pushPlaylist(pid, title, countText, thumb);
  }

  // 4. YouTube Web 经典 gridPlaylistRenderer / playlistRenderer
  const grids: any[] = [];
  walkCollect(data, 'gridPlaylistRenderer', grids, 60);
  walkCollect(data, 'playlistRenderer', grids, 60);
  for (const gp of grids) {
    const pid = String(gp?.playlistId || '');
    const title = readYtText(gp?.title);
    const thumbs = gp?.thumbnail?.thumbnails || gp?.thumbnails?.[0]?.thumbnails || [];
    const thumb = String(thumbs[thumbs.length - 1]?.url || '').trim();
    const countText = readYtText(gp?.videoCountShortText || gp?.videoCountText);
    pushPlaylist(pid, title, countText, thumb);
  }

  // 尝试提取登录账号昵称
  let accountTitle = '';
  const headers: any[] = [];
  walkCollect(data, 'activeAccountHeaderRenderer', headers, 2);
  if (headers[0]) {
    accountTitle = readYtText(headers[0]?.accountName).trim();
  }
  if (!accountTitle) {
    const topbarBtns: any[] = [];
    walkCollect(data, 'topbarMenuButtonRenderer', topbarBtns, 5);
    for (const btn of topbarBtns) {
      const label = String(btn?.accessibility?.accessibilityData?.label || btn?.avatar?.accessibility?.accessibilityData?.label || '').trim();
      if (label && !/^(设置|菜单|通知|创建|Settings|Account menu)$/i.test(label)) {
        accountTitle = label;
        break;
      }
    }
  }

  return { accountTitle, playlists };
}

async function fetchAccountPlaylistsViaCookies(force = false): Promise<{
  configured: boolean;
  accountTitle: string;
  playlists: YtChannelPlaylistSummary[];
  error?: string;
}> {
  const stored = loadStoredYouTubeCookies();
  if (stored.count === 0 || !stored.header) {
    return { configured: false, accountTitle: '', playlists: [] };
  }
  const now = Date.now();
  if (!force && accountPlaylistsCache && accountPlaylistsCache.expiresAt > now) {
    return {
      configured: true,
      accountTitle: accountPlaylistsCache.accountTitle,
      playlists: accountPlaylistsCache.playlists,
    };
  }
  if (accountPlaylistsInFlight) {
    return accountPlaylistsInFlight;
  }
  const job = fetchAccountPlaylistsViaCookiesUncached(stored).finally(() => {
    if (accountPlaylistsInFlight === job) {
      accountPlaylistsInFlight = null;
    }
  });
  accountPlaylistsInFlight = job;
  return job;
}

async function fetchAccountPlaylistsViaCookiesUncached(stored: { netscape: string; header: string; count: number }): Promise<{
  configured: boolean;
  accountTitle: string;
  playlists: YtChannelPlaylistSummary[];
  error?: string;
}> {

  const authHeaders = buildYouTubeAuthHeaders(stored.header, 'https://music.youtube.com');
  let bestAccountTitle = '';
  const mergedMap = new Map<string, YtChannelPlaylistSummary>();

  // 1. 优先请求 YouTube Music InnerTube 账号媒体库（含「喜欢的音乐」及个人歌单）
  for (const browseId of ['FEmusic_liked_playlists', 'FEmusic_library_landing']) {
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
          ...authHeaders,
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
      if (!res.ok) continue;
      const text = await getBoundedResponseText(res, 3 * 1024 * 1024);
      const data = JSON.parse(text);
      const extracted = extractPlaylistsFromData(data);
      if (extracted.accountTitle && !bestAccountTitle) {
        bestAccountTitle = extracted.accountTitle;
      }
      for (const pl of extracted.playlists) {
        if (!mergedMap.has(pl.playlistId)) mergedMap.set(pl.playlistId, pl);
      }
      if (mergedMap.size > 0) break;
    } catch {
      // 尝试下一入口或回退 YouTube Web
    }
  }

  // 2. 回退：YouTube 网页版「播放列表」页（兼容仅带 youtube.com Cookie 的场景）
  if (mergedMap.size === 0) {
    try {
      const res = await safeFetch('https://www.youtube.com/feed/playlists?hl=zh-CN', {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          Cookie: stored.header,
        },
        signal: AbortSignal.timeout(10000),
      });
      if (res.ok) {
        const html = await getBoundedResponseText(res, 2 * 1024 * 1024);
        const initial = extractYtInitialData(html);
        if (initial) {
          const extracted = extractPlaylistsFromData(initial);
          if (extracted.accountTitle && !bestAccountTitle) {
            bestAccountTitle = extracted.accountTitle;
          }
          for (const pl of extracted.playlists) {
            if (!mergedMap.has(pl.playlistId)) mergedMap.set(pl.playlistId, pl);
          }
        }
      }
    } catch {}
  }

  const playlists = Array.from(mergedMap.values());
  if (playlists.length > 0) {
    accountPlaylistsCache = {
      accountTitle: bestAccountTitle || '谷歌账号',
      playlists,
      expiresAt: Date.now() + ACCOUNT_PLAYLISTS_CACHE_TTL_MS,
    };
    return {
      configured: true,
      accountTitle: accountPlaylistsCache.accountTitle,
      playlists,
    };
  }

  return {
    configured: true,
    accountTitle: bestAccountTitle,
    playlists: [],
    error: '未能拉取到该谷歌账号的歌单，请确认网络可访问 YouTube Music 且 Cookie 有效未过期',
  };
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
    accountPlaylistsCache = null;
    return reply.send({ configured: true, cookieCount: normalized.count });
  });

  fastify.delete('/api/ytmusic/cookie', { preHandler: requireAuth }, async (_request: FastifyRequest, reply: FastifyReply) => {
    dbHelper.run('DELETE FROM system_settings WHERE key = ?', [YTMUSIC_COOKIE_SETTING_KEY]);
    saveDatabase();
    streamUrlCache.clear();
    accountPlaylistsCache = null;
    return reply.send({ configured: false, cookieCount: 0 });
  });

  // 0.3 获取已登录谷歌 Cookie 账号的个人歌单（严格需管理员鉴权，防止向游客泄露私密歌单）
  fastify.get('/api/ytmusic/account-playlists', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '请求过于频繁，请稍后再试' });
    }
    const query = request.query as { force?: string };
    const force = query?.force === '1' || query?.force === 'true';
    const result = await fetchAccountPlaylistsViaCookies(force);
    return reply.header('Cache-Control', 'private, no-store').send(result);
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

  // 0.4 安全白名单封面同源代理（海外部署/本地直连均不裂图，严防 SSRF 与开放代理）
  fastify.get('/api/ytmusic/cover', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmCoverRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '封面请求过于频繁，请稍后再试' });
    }
    const { url } = request.query as { url?: string };
    const raw = String(url || '').trim();
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return reply.status(400).send({ error: '非法封面地址' });
    }
    if (parsed.protocol !== 'https:' || !COVER_HOST_RE.test(parsed.hostname)) {
      return reply.status(400).send({ error: '仅允许代理受信任的音乐封面域名' });
    }

    const cacheKey = parsed.toString();
    const now = Date.now();
    const cached = coverCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      coverCache.delete(cacheKey);
      coverCache.set(cacheKey, cached);
      return reply
        .header('Content-Type', cached.contentType)
        .header('Cache-Control', 'public, max-age=86400')
        .header('X-Content-Type-Options', 'nosniff')
        .send(cached.buf);
    }

    const isBiliHost = BILI_COVER_HOST_RE.test(parsed.hostname);
    let pending = coverInFlight.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        try {
          const upstream = await safeFetch(cacheKey, {
            direct: isBiliHost,
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
              Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
              ...(isBiliHost ? { Referer: 'https://www.bilibili.com/' } : {}),
            },
            signal: AbortSignal.timeout(7000),
          });
          if (!upstream.ok) {
            try { await upstream.body?.cancel(); } catch {}
            return null;
          }
          const ct = (upstream.headers.get('content-type') || '').toLowerCase();
          if (ct && !ct.startsWith('image/')) {
            try { await upstream.body?.cancel(); } catch {}
            return null;
          }
          const buf = await getBoundedResponseBuffer(upstream, 2 * 1024 * 1024);
          if (buf.length < 64) return null;
          return { buf, contentType: ct.startsWith('image/') ? ct : 'image/jpeg' };
        } catch {
          return null;
        }
      })().finally(() => {
        coverInFlight.delete(cacheKey);
      });
      coverInFlight.set(cacheKey, pending);
    }

    const result = await pending;
    if (!result) {
      return reply.status(502).send({ error: '封面拉取失败' });
    }
    setCoverCacheEntry(cacheKey, {
      expiresAt: Date.now() + COVER_CACHE_TTL_MS,
      buf: result.buf,
      contentType: result.contentType,
    });
    return reply
      .header('Content-Type', result.contentType)
      .header('Cache-Control', 'public, max-age=86400')
      .header('X-Content-Type-Options', 'nosniff')
      .send(result.buf);
  });

  // 0.5 获取 YouTube Music 实时推荐歌曲（用于「发现歌曲」默认展示）
  fastify.get('/api/ytmusic/recommendations', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  // 1. 搜索 YouTube Music 曲目（海外不可达时自动秒切国内直连无翻墙搜索）
  fastify.get('/api/ytmusic/search', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '音乐搜索过于频繁，请稍后再试' });
    }
    const query = request.query as { q?: string; pipedApi?: string };
    const q = String(query?.q || '').trim();
    if (!q || q.length > 120) {
      return reply.status(400).send({ error: '请输入有效的搜索关键词' });
    }
    const useCustom = Boolean(query.pipedApi && /^https:\/\//i.test(query.pipedApi));
    const searchKey = q.toLowerCase();
    if (!useCustom) {
      const cached = searchCache.get(searchKey);
      if (cached && cached.expiresAt > Date.now()) {
        searchCache.delete(searchKey);
        searchCache.set(searchKey, cached);
        return reply.header('Cache-Control', 'public, max-age=300').send({ items: cached.items });
      }
    }
    try {
      let pending = !useCustom ? searchInFlight.get(searchKey) : undefined;
      if (!pending) {
        pending = (async () => {
          let items = await searchViaPiped(q, query.pipedApi);
          if (items.length === 0) {
            items = await searchViaYoutubeHtml(q);
          }
          if (items.length === 0) {
            items = await searchViaBilibili(q, 24);
          }
          if (!useCustom && items.length > 0) {
            if (searchCache.size >= SEARCH_CACHE_MAX_ITEMS) {
              const oldest = searchCache.keys().next().value;
              if (oldest) searchCache.delete(oldest);
            }
            searchCache.set(searchKey, { items, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
          }
          return items;
        })().finally(() => {
          if (!useCustom && searchInFlight.get(searchKey) === pending) {
            searchInFlight.delete(searchKey);
          }
        });
        if (!useCustom) searchInFlight.set(searchKey, pending);
      }
      const items = await pending;
      return reply.header('Cache-Control', 'public, max-age=300').send({ items });
    } catch {
      const fallbackItems = await searchViaBilibili(q, 24);
      if (fallbackItems.length > 0) {
        return reply.header('Cache-Control', 'public, max-age=300').send({ items: fallbackItems });
      }
      return reply.status(502).send({ error: '搜索音乐失败，请检查网络连接' });
    }
  });

  // 2. 解析导入 YouTube / YouTube Music 歌单或单曲 URL
  fastify.post('/api/ytmusic/playlist', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '导入请求过于频繁，请稍后再试' });
    }
    const parsed = playlistSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请输入有效的 YouTube / YouTube Music 链接' });
    }
    const { url, pipedApi } = parsed.data;
    if (CURATED_DIRECT_THEME_MAP.has(url)) {
      const themeRes = await resolveDirectThemePlaylist(url);
      if (!themeRes || themeRes.tracks.length === 0) {
        return reply.status(404).send({ error: '未能加载该精选歌单，请稍后重试' });
      }
      return reply.send({
        playlistId: url,
        title: themeRes.title,
        tracks: themeRes.tracks,
      });
    }
    const listId = extractPlaylistIdFromUrl(url);
    const singleVid = extractVideoIdFromUrl(url);

    if (!listId && !singleVid) {
      return reply.status(400).send({ error: '未识别到有效的 YouTube 歌单或视频 ID' });
    }

    try {
      if (listId) {
        const useCookies = Boolean(request.user);
        const isPrivateOnly = PRIVATE_ONLY_PLAYLIST_RE.test(listId);
        if (isPrivateOnly && !useCookies) {
          return reply.status(401).send({ error: '该个人歌单仅支持管理员登录并通过 YouTube Cookie 访问' });
        }

        // 1. 优先通过 YouTube Music 官方 InnerTube API 直接解析（管理员登录时附带 Google Cookie，支持私密歌单与 LM）
        const innerTubeRes = await fetchPlaylistViaInnerTube(listId, useCookies);
        if (innerTubeRes && innerTubeRes.tracks.length > 0) {
          return reply.send({
            playlistId: listId,
            title: innerTubeRes.title,
            tracks: innerTubeRes.tracks,
          });
        }

        // 2. 公开歌单回退并发竞速健康 Piped 节点解析
        if (!isPrivateOnly) {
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
                      thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`),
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
            // 所有 Piped 节点失败时回退直接解析 YouTube 歌单页
          }
        }
        // 回退直接解析 YouTube 歌单页（管理员附带 Cookie）
        const fallback = await fetchPlaylistViaYoutubeHtml(listId, useCookies);
        if (fallback.tracks.length === 0) {
          return reply.status(404).send({
            error: isPrivateOnly
              ? '未能加载该账号歌单曲目，请检查 YouTube Cookie 是否有效及网络连通性'
              : '未能从该歌单解析出公开曲目，请确认歌单为公开可见',
          });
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
            thumbnail: toProxiedCoverUrl(`https://i.ytimg.com/vi/${singleVid}/hqdefault.jpg`),
          },
        ],
      });
    } catch {
      return reply.status(502).send({ error: '解析 YouTube 歌单失败，请稍后重试' });
    }
  });

  // 2.5 采集指定 YouTube / YouTube Music 用户的公开歌单列表
  fastify.post('/api/ytmusic/channel-playlists', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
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

  // 2.8 双引擎同步歌词接口（网易云国内直连 + LRCLIB 全球同步 LRC，支持双语译文与 12h 内存缓存）
  fastify.get('/api/ytmusic/lyrics', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '歌词请求过于频繁，请稍后再试' });
    }
    const q = request.query as { title?: string; artist?: string };
    const title = String(q?.title || '').trim().slice(0, 160);
    const artist = String(q?.artist || '').trim().slice(0, 100);
    if (!title) {
      return reply.status(400).send({ error: '缺少歌曲名称' });
    }

    const cacheKey = `${cleanMusicSearchText(title).toLowerCase()}::${cleanMusicSearchText(artist).toLowerCase()}`;
    const now = Date.now();
    const cached = lyricsCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return reply.header('Cache-Control', 'public, max-age=3600').send(cached.data);
    }

    let pending = lyricsInFlight.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        let result = await fetchLyricsViaNetEase(title, artist);
        if (!result) {
          result = await fetchLyricsViaLrclib(title, artist);
        }
        const finalData: LyricsResult = result || {
          synced: false,
          lines: [],
          plain: '',
          source: '',
        };

        if (lyricsCache.size >= LYRICS_CACHE_MAX_ITEMS) {
          const oldest = lyricsCache.keys().next().value;
          if (oldest) lyricsCache.delete(oldest);
        }
        lyricsCache.set(cacheKey, {
          data: finalData,
          expiresAt: Date.now() + (result ? LYRICS_CACHE_TTL_MS : 10 * 60 * 1000),
        });
        return finalData;
      })().finally(() => {
        if (lyricsInFlight.get(cacheKey) === pending) {
          lyricsInFlight.delete(cacheKey);
        }
      });
      lyricsInFlight.set(cacheKey, pending);
    }
    const finalData = await pending;
    return reply.header('Cache-Control', 'public, max-age=3600').send(finalData);
  });

  // 3. 无广告同源音频流代理（支持 Range 拖拽进度条，单 IP 限流 + 最大字节上限防护）
  fastify.get('/api/ytmusic/stream/:videoId', { preHandler: [requireYtMusicAccess] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const ip = String(request.ip || 'unknown').slice(0, 64);
    if (!checkYtmStreamRate(ip)) {
      return reply.status(429).header('Retry-After', '60').send({ error: '音频流请求过于频繁，请稍后再试' });
    }
    const { videoId } = request.params as { videoId?: string };
    const { pipedApi, title, artist, retry } = request.query as {
      pipedApi?: string;
      title?: string;
      artist?: string;
      retry?: string;
    };
    if (!videoId || !isValidStreamId(videoId)) {
      return reply.status(400).send({ error: '非法视频 ID' });
    }
    if (pipedApi && !request.user) {
      return reply.status(403).send({ error: '游客不允许指定自定义解析节点，请先登录管理员账号' });
    }

    const isAdmin = Boolean(request.user);
    const forceRefresh = isAdmin && (retry === '1' || retry === 'true');
    const resolved = await resolveAudioStreamUrl(
      videoId,
      isAdmin ? pipedApi : undefined,
      {
        title: typeof title === 'string' ? title.slice(0, 160) : undefined,
        artist: typeof artist === 'string' ? artist.slice(0, 100) : undefined,
      },
      forceRefresh,
      { useCookies: isAdmin, allowCacheWrite: !(isAdmin && pipedApi) }
    );
    if (!resolved) {
      return reply.status(502).send({ error: '未能解析该曲目的无广告音频流，请在设置中配置 YouTube Cookie 或更换节点' });
    }

    const rangeHeader = typeof request.headers.range === 'string' ? request.headers.range : undefined;
    // 仅对上游建连与响应头设置 15s 超时；响应头抵达后立即清除定时器，避免长音频流在 15s 被误杀卡死
    const upstreamAbort = new AbortController();
    let clientDisconnected = false;
    const connectTimer = setTimeout(() => upstreamAbort.abort(), 15_000);
    const onClientClose = () => {
      if (!reply.raw.writableEnded) {
        clientDisconnected = true;
        upstreamAbort.abort();
      }
    };
    request.raw.once('close', onClientClose);

    try {
      const upstream = await safeFetch(resolved.url, {
        direct: resolved.direct,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
          ...(resolved.referer ? { Referer: resolved.referer } : {}),
          ...(rangeHeader ? { Range: rangeHeader } : {}),
        },
        signal: upstreamAbort.signal,
      });
      clearTimeout(connectTimer);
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
      const baseCt = rawCt.split(';')[0].trim();
      if (baseCt && FORBIDDEN_AUDIO_UPSTREAM_MIME_RE.test(baseCt)) {
        try { await upstream.body?.cancel(); } catch {}
        request.raw.off('close', onClientClose);
        return reply.status(502).send({ error: '音频流上游返回了非音频内容类型' });
      }
      const fallbackMime = SAFE_AUDIO_MIME_RE.test(resolved.mime || '') ? resolved.mime : 'audio/mp4';
      const contentType = baseCt && SAFE_AUDIO_MIME_RE.test(baseCt) ? baseCt : fallbackMime;
      const contentRange = upstream.headers.get('content-range');

      reply
        .code(upstream.status === 206 ? 206 : 200)
        .header('Content-Type', contentType)
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Content-Disposition', 'attachment')
        .header('Accept-Ranges', 'bytes')
        .header('Cache-Control', 'private, max-age=600')
        .header('X-Content-Type-Options', 'nosniff');
      if (contentLength) reply.header('Content-Length', contentLength);
      if (contentRange) reply.header('Content-Range', contentRange);

      if (upstream.body) {
        let streamedBytes = 0;
        const sourceStream = Readable.fromWeb(upstream.body as any);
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
        sourceStream.on('error', () => {
          if (!clientDisconnected) {
            streamUrlCache.delete(videoId);
          }
          limiter.destroy();
        });
        limiter.on('close', () => {
          request.raw.off('close', onClientClose);
          if (!sourceStream.destroyed) sourceStream.destroy();
        });
        return reply.send(sourceStream.pipe(limiter));
      }
      request.raw.off('close', onClientClose);
      const arr = Buffer.from(await upstream.arrayBuffer());
      if (arr.length > MAX_AUDIO_STREAM_BYTES) {
        return reply.status(413).send({ error: '音频流体积超过限制' });
      }
      return reply.send(arr);
    } catch {
      clearTimeout(connectTimer);
      request.raw.off('close', onClientClose);
      if (clientDisconnected) {
        return;
      }
      streamUrlCache.delete(videoId);
      return reply.status(502).send({ error: '音频流传输中断' });
    }
  });
}
