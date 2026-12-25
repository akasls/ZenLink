import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { writeFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import dbHelper from '../db/index.js';
import { decryptAtRest } from '../utils/crypto-at-rest.js';
import { safeFetch, getBoundedResponseText } from './meta-scraper.js';
import {
  VIDEO_ID_RE,
  PLAYLIST_ID_RE,
  normalizeYouTubeCookies,
  buildYouTubeAuthHeaders,
  decodeBasicHtmlEntities,
  parseLrcTimestamped,
  mergeLyricsWithTranslation,
  formatDuration,
  parseDurationText,
  extractVideoIdFromUrl,
  type LyricsResult,
} from './ytmusic-helpers.js';

const execFileAsync = promisify(execFile);

export const YTMUSIC_COOKIE_SETTING_KEY = 'internal_ytmusic_cookies';
export const DEFAULT_PIPED_INSTANCES = [
  'https://api.piped.private.coffee',
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
];
export const DEFAULT_INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
];

export const BILI_VIDEO_ID_RE = /^bv_(BV[a-zA-Z0-9]{10})$/;
export const PRIVATE_ONLY_PLAYLIST_RE = /^(?:LM|LL|VLLM|VLLL)$/;
export const COVER_HOST_RE =
  /^((?:i\d*|img)\.ytimg\.com|yt\d*\.ggpht\.com|(?:lh|yt)\d+\.googleusercontent\.com|music\.youtube\.com|i\d+\.hdslb\.com|archive\.biliimg\.com)$/i;
export const BILI_COVER_HOST_RE = /^(i\d+\.hdslb\.com|archive\.biliimg\.com)$/i;
export const YOUTUBE_DIRECT_COOLDOWN_KEY = 'https://www.youtube.com';
export const SAFE_AUDIO_MIME_RE = /^audio\/[a-z0-9.+-]+$/i;
export const FORBIDDEN_AUDIO_UPSTREAM_MIME_RE =
  /(?:text\/html|application\/xhtml|javascript|ecmascript|image\/svg|text\/xml|application\/xml)/i;

export interface YtTrackItem {
  videoId: string;
  title: string;
  artist: string;
  duration: number;
  durationText: string;
  thumbnail: string;
}

export interface YtChannelPlaylistSummary {
  playlistId: string;
  title: string;
  trackCountText: string;
  thumbnail: string;
  url: string;
}

export interface CuratedDirectTheme {
  id: string;
  title: string;
  subtitle: string;
  query: string;
  preferSingle: boolean;
  fallbackVideoId: string;
}

export const CURATED_DIRECT_THEMES: CuratedDirectTheme[] = [
  { id: 'direct_mandopop', title: '华语流行金曲', subtitle: '经典华语 · 高清原声', query: '周杰伦 林俊杰 陈奕迅 MV 官方', preferSingle: true, fallbackVideoId: 'DYptgVvkVLQ' },
  { id: 'direct_cantopop', title: '粤语怀旧精选', subtitle: '港乐情怀 · 经典现场', query: '陈奕迅 张学友 粤语经典 MV', preferSingle: true, fallbackVideoId: 'bu7nU9Mhpyo' },
  { id: 'direct_lofi', title: '深夜 Lofi 轻音', subtitle: '专注学习 · 放松助眠', query: 'lofi hip hop chill study beats', preferSingle: false, fallbackVideoId: 'lTRiuFIWV54' },
  { id: 'direct_citypop', title: '日系 City Pop', subtitle: '霓虹律动 · 复古都市', query: 'Japanese City Pop 松原美纪 竹内玛莉亚', preferSingle: true, fallbackVideoId: '_tV5LEBDs7w' },
  { id: 'direct_western', title: '欧美流行热单', subtitle: '全球金曲 · 官方 MV', query: '欧美流行音乐 官方MV 高音质', preferSingle: true, fallbackVideoId: 'DWcJFNfaw9c' },
  { id: 'direct_anime', title: '动漫经典燃曲', subtitle: '二次元 · 热血与治愈', query: '日本动漫经典 OP ED 高音质', preferSingle: true, fallbackVideoId: 'DYptgVvkVLQ' },
  { id: 'direct_piano', title: '治愈钢琴纯音', subtitle: '电影配乐 · 静心独处', query: '久石让 钢琴曲 纯音乐 现场', preferSingle: true, fallbackVideoId: 'lTRiuFIWV54' },
  { id: 'direct_indie', title: '民谣与独立之声', subtitle: '温柔人声 · 吉他民谣', query: '华语民谣 独立音乐 官方MV', preferSingle: true, fallbackVideoId: 'bu7nU9Mhpyo' },
];

export const CURATED_DIRECT_THEME_MAP = new Map<string, CuratedDirectTheme>(
  CURATED_DIRECT_THEMES.map((t) => [t.id, t])
);

let ytDlpAvailableCache: boolean | null = null;
export async function checkYtDlpAvailable(): Promise<boolean> {
  if (ytDlpAvailableCache !== null) return ytDlpAvailableCache;
  try {
    await execFileAsync('yt-dlp', ['--version'], { timeout: 4000 });
    ytDlpAvailableCache = true;
  } catch {
    ytDlpAvailableCache = false;
  }
  return ytDlpAvailableCache;
}

export function loadStoredYouTubeCookies(): { netscape: string; header: string; count: number } {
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

const MAX_YTDLP_CONCURRENCY = 3;
let activeYtDlpJobs = 0;

export async function resolveAudioViaYtDlp(videoId: string, useCookies = false): Promise<{ url: string; mime: string } | null> {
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

export function isValidStreamId(id: string): boolean {
  return VIDEO_ID_RE.test(id) || BILI_VIDEO_ID_RE.test(id);
}

export function toProxiedCoverUrl(rawUrl?: string): string {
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

export function cleanMusicSearchText(raw: string): string {
  return String(raw || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*(official|mv|video|audio|lyric|live|hd|4k)[^)]*\)/gi, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/[|｜—–·📚❄️🌌💤🎵🎶✨]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 节点短时熔断冷却（5 分钟，硬上限 100 节点，防自定义 pipedApi 无限撑大 Map）
const NODE_COOLDOWN_MS = 5 * 60 * 1000;
const NODE_COOLDOWN_MAX_ENTRIES = 100;
export const nodeCooldownMap = new Map<string, number>();

export function getHealthyBases(bases: string[]): string[] {
  const now = Date.now();
  const healthy = bases.filter((b) => (nodeCooldownMap.get(b) || 0) <= now);
  return healthy.length > 0 ? healthy : bases;
}

export function markNodeFailed(base: string) {
  const now = Date.now();
  if (!nodeCooldownMap.has(base) && nodeCooldownMap.size >= NODE_COOLDOWN_MAX_ENTRIES) {
    for (const [k, exp] of nodeCooldownMap.entries()) {
      if (exp <= now) nodeCooldownMap.delete(k);
    }
    while (nodeCooldownMap.size >= NODE_COOLDOWN_MAX_ENTRIES) {
      const oldest = nodeCooldownMap.keys().next().value;
      if (!oldest) break;
      nodeCooldownMap.delete(oldest);
    }
  }
  nodeCooldownMap.set(base, now + NODE_COOLDOWN_MS);
}

export function markNodeHealthy(base: string) {
  nodeCooldownMap.delete(base);
}

// 音频直链短期缓存（30 分钟，硬上限 100 条）
export const STREAM_CACHE_TTL_MS = 30 * 60 * 1000;
export const streamUrlCache = new Map<string, { url: string; mime: string; referer?: string; direct?: boolean; expiresAt: number }>();
export const streamResolveInFlight = new Map<string, Promise<{ url: string; mime: string; referer?: string; direct?: boolean } | null>>();

// 精选直连歌单缓存（硬上限 32 条）
const DIRECT_PLAYLIST_CACHE_TTL_MS = 15 * 60 * 1000;
const DIRECT_PLAYLIST_CACHE_MAX = 32;
export const directPlaylistCache = new Map<string, { title: string; tracks: YtTrackItem[]; expiresAt: number }>();
export const directPlaylistInFlight = new Map<string, Promise<{ title: string; tracks: YtTrackItem[] } | null>>();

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

export function clearYtMusicAccountCaches(): void {
  accountPlaylistsCache = null;
  streamUrlCache.clear();
}

export function pruneYtMusicServiceCaches(now = Date.now()): void {
  for (const [k, v] of streamUrlCache.entries()) {
    if (v.expiresAt <= now) streamUrlCache.delete(k);
  }
  for (const [k, exp] of nodeCooldownMap.entries()) {
    if (exp <= now) nodeCooldownMap.delete(k);
  }
  if (recommendationsCache && recommendationsCache.expiresAt <= now) {
    recommendationsCache = null;
  }
  if (accountPlaylistsCache && accountPlaylistsCache.expiresAt <= now) {
    accountPlaylistsCache = null;
  }
  for (const [k, v] of directPlaylistCache.entries()) {
    if (v.expiresAt <= now) directPlaylistCache.delete(k);
  }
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

export async function resolveAudioViaBilibiliByBvid(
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

const COMPILATION_TITLE_RE = /(?:合集|100首|50首|30首|歌单|串烧|连播|盘点|全集|大合集|一小时|小时循环|循环版|精选集|MV视频|必点歌曲|收录站|神仙打架|分P|热门榜单|抖音歌单|百首|全收录|超长)/i;

export async function searchViaBilibili(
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
    const durationParam = preferSingle ? '&duration=1' : '';
    const searchUrl = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}${durationParam}`;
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
      const isCompilation =
        preferSingle && (durSec > 600 || (durSec > 0 && durSec < 60) || COMPILATION_TITLE_RE.test(title));
      if (isCompilation) {
        fallbackLong.push(item);
      } else {
        singles.push(item);
      }
      if (singles.length >= limit) break;
    }
    if (singles.length > 0) {
      return singles.slice(0, limit);
    }
    return fallbackLong.slice(0, limit);
  } catch {
    return [];
  }
}

export async function resolveAudioViaBilibili(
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

export async function fetchLyricsViaNetEase(title: string, artist?: string): Promise<LyricsResult | null> {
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

export async function fetchLyricsViaLrclib(title: string, artist?: string): Promise<LyricsResult | null> {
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

export async function searchViaPiped(q: string, customBase?: string): Promise<YtTrackItem[]> {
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

export async function searchViaYoutubeHtml(q: string): Promise<YtTrackItem[]> {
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

export async function fetchPlaylistViaYoutubeHtml(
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

export async function resolveAudioStreamUrl(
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
      if (streamUrlCache.size >= 100 && !streamUrlCache.has(videoId)) {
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

  // 1. 仅已登录管理员且配置 YouTube Cookie 时优先使用本地 yt-dlp 解析原版 YouTube 音频流
  const storedCookies = options.useCookies ? loadStoredYouTubeCookies() : { netscape: '', count: 0 };
  if (options.useCookies && storedCookies.count > 0) {
    const ytDlpRes = await resolveAudioViaYtDlp(videoId, true);
    if (ytDlpRes) {
      return cacheResult(ytDlpRes.url, ytDlpRes.mime);
    }
  }

  // 2. 免登录智能纯音频引擎：有曲名元信息时直连高清无广告音源
  if (meta?.title) {
    const biliRes = await resolveAudioViaBilibili(meta.title, meta.artist);
    if (biliRes) {
      return cacheResult(biliRes.url, biliRes.mime, biliRes.referer, biliRes.direct);
    }
  }

  // 3. 若未配置 Cookie 也尝试一次免登录 yt-dlp
  if (storedCookies.count === 0) {
    const ytDlpRes = await resolveAudioViaYtDlp(videoId, false);
    if (ytDlpRes) {
      return cacheResult(ytDlpRes.url, ytDlpRes.mime);
    }
  }

  // 4. 回退：并行竞速 Piped + Invidious 健康节点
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

export function normalizeYoutubeChannelPlaylistsUrl(raw: string): string | null {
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

export async function fetchPlaylistViaInnerTube(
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

export async function resolveDirectThemePlaylist(themeId: string): Promise<{ title: string; tracks: YtTrackItem[] } | null> {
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
    if (directPlaylistCache.size >= DIRECT_PLAYLIST_CACHE_MAX && !directPlaylistCache.has(themeId)) {
      const oldest = directPlaylistCache.keys().next().value;
      if (oldest) directPlaylistCache.delete(oldest);
    }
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

export async function fetchYtMusicRecommendations(force = false): Promise<{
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

  try {
    const [popA, popB] = await Promise.all([
      searchViaBilibili('华语流行金曲 官方MV', 14, { preferSingle: true }),
      searchViaBilibili('周杰伦 陈奕迅 林俊杰 单曲 MV', 14, { preferSingle: true }),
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

export async function fetchChannelPlaylistsViaHtml(channelUrl: string): Promise<{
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

export async function fetchAccountPlaylistsViaCookies(force = false): Promise<{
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
    } catch {}
  }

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
