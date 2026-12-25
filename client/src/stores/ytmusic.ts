import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import api from '@/api/client';
import { useAuthStore } from './auth';
import { useSiteStore } from './site';
import { setDynamicIslandLiveActivity } from './island-toast';
import { toast } from '@/components/ui/sonner';

function normalizeYtCover(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/api/ytmusic/cover?')) return s;
  if (/^https?:\/\/((?:i\d*|img)\.ytimg\.com|yt\d*\.ggpht\.com|(?:lh|yt)\d+\.googleusercontent\.com|music\.youtube\.com|i\d+\.hdslb\.com|archive\.biliimg\.com)\//i.test(s)) {
    return `/api/ytmusic/cover?url=${encodeURIComponent(s.replace(/^http:\/\//i, 'https://'))}`;
  }
  return s;
}

function normalizeTrackList(items: YtTrack[]): YtTrack[] {
  return items.map((t) => ({ ...t, thumbnail: normalizeYtCover(t.thumbnail) }));
}

export interface YtTrack {
  videoId: string;
  title: string;
  artist: string;
  duration: number;
  durationText: string;
  thumbnail: string;
}

export interface YtPlaylist {
  id: string;
  title: string;
  sourceUrl?: string;
  tracks: YtTrack[];
  createdAt: string;
}

export type RepeatMode = 'list' | 'one' | 'shuffle';

export interface YtChannelPlaylistSummary {
  playlistId: string;
  title: string;
  trackCountText: string;
  thumbnail: string;
  url: string;
}

export interface YtLyricLine {
  time: number;
  text: string;
  trans?: string;
}

export interface YtLyricsData {
  synced: boolean;
  lines: YtLyricLine[];
  plain: string;
  source: string;
}

const AUTH_PLAYLISTS_KEY = 'zl_ytmusic_playlists_v1';
const GUEST_PLAYLISTS_KEY = 'zl_ytmusic_playlists_guest_v1';
const AUTH_FAVS_KEY = 'zl_ytmusic_favs_v1';
const GUEST_FAVS_KEY = 'zl_ytmusic_favs_guest_v1';
const PIPED_API_KEY = 'zl_ytmusic_piped_api_v1';
const CHANNEL_SOURCE_KEY = 'zl_ytmusic_channel_source_v1';
const CHANNEL_CACHE_KEY = 'zl_ytmusic_channel_cache_v1';
const ACCOUNT_CACHE_KEY = 'zl_ytmusic_account_cache_v1';
const RECS_CACHE_KEY = 'zl_ytmusic_recs_cache_v1';
const LAST_PLAYBACK_KEY = 'zl_ytmusic_last_playback_v1';
const PLAYER_PREFS_KEY = 'zl_ytmusic_prefs_v1';
const RECS_TTL_MS = 15 * 60 * 1000;
const CHANNEL_SYNC_TTL_MS = 10 * 60 * 1000;
const ACCOUNT_SYNC_TTL_MS = 5 * 60 * 1000;

const CURATED_DEMO_TRACKS: YtTrack[] = [
  {
    videoId: 'DYptgVvkVLQ',
    title: '晴天',
    artist: '周杰伦',
    duration: 269,
    durationText: '4:29',
    thumbnail: '',
  },
  {
    videoId: 'bu7nU9Mhpyo',
    title: '告白气球',
    artist: '周杰伦',
    duration: 215,
    durationText: '3:35',
    thumbnail: '',
  },
  {
    videoId: 'lTRiuFIWV54',
    title: '1 A.M Study Session — lofi hip hop',
    artist: 'Lofi Girl',
    duration: 3684,
    durationText: '1:01:24',
    thumbnail: '',
  },
  {
    videoId: '_tV5LEBDs7w',
    title: 'Cozy Winter — lofi hip hop',
    artist: 'Lofi Girl',
    duration: 3600,
    durationText: '1:00:00',
    thumbnail: '',
  },
  {
    videoId: 'DWcJFNfaw9c',
    title: '2 A.M Study Session — chill beats',
    artist: 'Lofi Girl',
    duration: 3600,
    durationText: '1:00:00',
    thumbnail: '',
  },
];

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function loadArray<T>(key: string): T[] {
  const raw = loadJson<unknown>(key, []);
  return Array.isArray(raw) ? (raw as T[]) : [];
}

export const useYtMusicStore = defineStore('ytmusic', () => {
  const authStore = useAuthStore();
  const siteStore = useSiteStore();

  const playlists = ref<YtPlaylist[]>(
    loadArray<YtPlaylist>(authStore.isLoggedIn ? AUTH_PLAYLISTS_KEY : GUEST_PLAYLISTS_KEY)
      .filter((pl): pl is YtPlaylist => Boolean(pl && typeof pl === 'object' && typeof pl.id === 'string'))
      .map((pl) => ({
        ...pl,
        tracks: Array.isArray(pl.tracks) ? normalizeTrackList(pl.tracks) : [],
      }))
  );
  const favorites = ref<YtTrack[]>(
    normalizeTrackList(
      loadArray<YtTrack>(authStore.isLoggedIn ? AUTH_FAVS_KEY : GUEST_FAVS_KEY).filter(
        (t): t is YtTrack => Boolean(t && typeof t === 'object' && typeof t.videoId === 'string')
      )
    )
  );
  const pipedApi = ref<string>(loadJson(PIPED_API_KEY, ''));
  const savedChannel = ref<string>(loadJson(CHANNEL_SOURCE_KEY, ''));

  interface ChannelCache {
    channel: string;
    channelTitle: string;
    playlists: YtChannelPlaylistSummary[];
    fetchedAt: number;
  }
  const initialChannelCache = loadJson<ChannelCache | null>(CHANNEL_CACHE_KEY, null);
  const cacheMatchesSaved =
    Boolean(savedChannel.value) &&
    Boolean(initialChannelCache) &&
    initialChannelCache!.channel.toLowerCase() === savedChannel.value.toLowerCase();

  const channelTitle = ref<string>(cacheMatchesSaved ? initialChannelCache!.channelTitle : '');
  const channelPlaylists = ref<YtChannelPlaylistSummary[]>(
    cacheMatchesSaved && Array.isArray(initialChannelCache!.playlists) ? initialChannelCache!.playlists : []
  );
  const channelFetchedAt = ref<number>(cacheMatchesSaved ? Number(initialChannelCache!.fetchedAt) || 0 : 0);
  const channelTracksMap = ref<Record<string, YtTrack[]>>({});
  const loadingChannel = ref(false);
  const loadingChannelPlaylistId = ref<string | null>(null);

  interface RecsCache {
    items: YtTrack[];
    playlists?: YtChannelPlaylistSummary[];
    source: string;
    fetchedAt: number;
  }
  const initialRecsCache = loadJson<RecsCache | null>(RECS_CACHE_KEY, null);
  const recommendedTracks = ref<YtTrack[]>(
    initialRecsCache && Array.isArray(initialRecsCache.items) && initialRecsCache.items.length > 0
      ? normalizeTrackList(initialRecsCache.items)
      : [...CURATED_DEMO_TRACKS]
  );
  const recommendedPlaylists = ref<YtChannelPlaylistSummary[]>(
    initialRecsCache && Array.isArray(initialRecsCache.playlists)
      ? initialRecsCache.playlists.map((p) => ({ ...p, thumbnail: normalizeYtCover(p.thumbnail) }))
      : []
  );
  const recommendationsSource = ref<string>(initialRecsCache?.source || 'YouTube Music 推荐');
  const recsFetchedAt = ref<number>(Number(initialRecsCache?.fetchedAt) || 0);
  const loadingRecs = ref(false);

  const cookieConfigured = ref(false);
  const cookieCount = ref(0);
  const hasYtDlp = ref(false);

  interface AccountCache {
    accountTitle: string;
    playlists: YtChannelPlaylistSummary[];
    fetchedAt: number;
  }
  const initialAccountCache = authStore.isLoggedIn
    ? loadJson<AccountCache | null>(ACCOUNT_CACHE_KEY, null)
    : null;
  const accountTitle = ref<string>(initialAccountCache?.accountTitle || '');
  const accountPlaylists = ref<YtChannelPlaylistSummary[]>(
    Array.isArray(initialAccountCache?.playlists)
      ? initialAccountCache!.playlists.map((p) => ({ ...p, thumbnail: normalizeYtCover(p.thumbnail) }))
      : []
  );
  const accountFetchedAt = ref<number>(Number(initialAccountCache?.fetchedAt) || 0);
  const accountError = ref<string>('');
  const loadingAccountPlaylists = ref(false);

  /**
   * 收藏源 3 级优先级：
   * 1) 已登录并配置谷歌 Cookie -> cookie（显示谷歌账号个人歌单）
   * 2) 未配置 Cookie 但绑定了用户名 -> channel（显示该用户公开歌单）
   * 3) 均未配置 -> local（显示本地红心收藏）
   */
  const librarySource = computed<'cookie' | 'channel' | 'local'>(() => {
    if (authStore.isLoggedIn && cookieConfigured.value) return 'cookie';
    if (savedChannel.value.trim()) return 'channel';
    return 'local';
  });

  interface SavedPlayback {
    queue: YtTrack[];
    currentIndex: number;
    currentTime: number;
  }

  function loadSavedPlayback(): SavedPlayback {
    const raw = loadJson<Partial<SavedPlayback> | null>(LAST_PLAYBACK_KEY, null);
    if (raw && Array.isArray(raw.queue) && raw.queue.length > 0) {
      const validQueue = raw.queue
        .filter((t): t is YtTrack => Boolean(t && typeof t.videoId === 'string' && typeof t.title === 'string'))
        .slice(0, 60);
      if (validQueue.length > 0) {
        const normalizedQueue = normalizeTrackList(validQueue);
        const idx =
          typeof raw.currentIndex === 'number' && raw.currentIndex >= 0 && raw.currentIndex < normalizedQueue.length
            ? raw.currentIndex
            : 0;
        const pos = typeof raw.currentTime === 'number' && Number.isFinite(raw.currentTime) && raw.currentTime > 0
          ? raw.currentTime
          : 0;
        return { queue: normalizedQueue, currentIndex: idx, currentTime: pos };
      }
    }
    return { queue: [...CURATED_DEMO_TRACKS], currentIndex: 0, currentTime: 0 };
  }

  interface SavedPlayerPrefs {
    volume: number;
    muted: boolean;
    repeatMode: RepeatMode;
  }

  function loadPlayerPrefs(): SavedPlayerPrefs {
    const raw = loadJson<Partial<SavedPlayerPrefs> | null>(PLAYER_PREFS_KEY, null);
    const vol =
      typeof raw?.volume === 'number' && Number.isFinite(raw.volume)
        ? Math.max(0, Math.min(1, raw.volume))
        : 0.8;
    const mode: RepeatMode =
      raw?.repeatMode === 'one' || raw?.repeatMode === 'shuffle' || raw?.repeatMode === 'list'
        ? raw.repeatMode
        : 'list';
    return { volume: vol, muted: Boolean(raw?.muted), repeatMode: mode };
  }

  const initialPrefs = loadPlayerPrefs();
  const initialPlayback = loadSavedPlayback();
  const queue = ref<YtTrack[]>(initialPlayback.queue);
  const currentIndex = ref<number>(initialPlayback.currentIndex);
  const playing = ref(false);
  const loadingTrack = ref(false);
  const currentTime = ref(initialPlayback.currentTime);
  const duration = ref(initialPlayback.queue[initialPlayback.currentIndex]?.duration || 0);
  const bufferedEnd = ref(0);
  const volume = ref(initialPrefs.muted ? 0 : initialPrefs.volume);
  const repeatMode = ref<RepeatMode>(initialPrefs.repeatMode);
  const errorMsg = ref('');

  const currentTrack = computed<YtTrack | null>(() => {
    if (currentIndex.value < 0 || currentIndex.value >= queue.value.length) return null;
    return queue.value[currentIndex.value] || null;
  });

  watch(
    () => Boolean(currentTrack.value && (playing.value || loadingTrack.value)),
    (active) => setDynamicIslandLiveActivity('ytmusic', active),
    { immediate: true }
  );

  let audioEl: HTMLAudioElement | null = null;
  let loadedVideoId = '';
  let pendingResumeSec = 0;
  let lastPersistAt = 0;
  let lastPositionSyncAt = 0;
  let retriedCurrentTrack = false;
  let consecutiveTrackErrors = 0;
  let lastAudioProgressSec = -1;
  let stallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;

  function clearStallWatchdog() {
    if (stallWatchdogTimer) {
      clearTimeout(stallWatchdogTimer);
      stallWatchdogTimer = null;
    }
  }

  function buildTrackStreamUrl(track: YtTrack, retry = false): string {
    const qs = new URLSearchParams();
    if (track.title) qs.set('title', track.title);
    if (track.artist) qs.set('artist', track.artist);
    if (pipedApi.value) qs.set('pipedApi', pipedApi.value);
    if (retry) qs.set('retry', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return `/api/ytmusic/stream/${encodeURIComponent(track.videoId)}${suffix}`;
  }

  function armStallWatchdog(el: HTMLAudioElement) {
    clearStallWatchdog();
    const cur = currentTrack.value;
    if (!cur || el.paused || el.ended) return;
    const expectedId = cur.videoId;
    const startSec = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    const timeoutMs = retriedCurrentTrack ? 12000 : 8500;
    stallWatchdogTimer = setTimeout(() => {
      stallWatchdogTimer = null;
      const latest = currentTrack.value;
      if (!latest || latest.videoId !== expectedId || loadedVideoId !== expectedId) return;
      if (el.paused || el.ended) return;
      const nowSec = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      if (Math.abs(nowSec - startSec) >= 0.15) {
        loadingTrack.value = false;
        return;
      }
      if (!retriedCurrentTrack) {
        retriedCurrentTrack = true;
        pendingResumeSec = nowSec > 1 ? nowSec : pendingResumeSec;
        loadingTrack.value = true;
        el.src = buildTrackStreamUrl(latest, true);
        el.load();
        el.play().catch(() => {
          loadingTrack.value = false;
        });
        armStallWatchdog(el);
        return;
      }
      loadingTrack.value = false;
      errorMsg.value = '音频缓冲超时，已尝试重连，可点击播放重试或切换下一曲';
    }, timeoutMs);
  }

  const muted = ref(initialPrefs.muted);
  let lastNonZeroVolume = initialPrefs.volume > 0 ? initialPrefs.volume : 0.85;

  function persistPlayerPrefs() {
    try {
      localStorage.setItem(
        PLAYER_PREFS_KEY,
        JSON.stringify({
          volume: muted.value ? lastNonZeroVolume : volume.value,
          muted: muted.value,
          repeatMode: repeatMode.value,
        })
      );
    } catch {}
  }
  const sleepMode = ref<'off' | 'end-of-track' | 'timer'>('off');
  const sleepRemainingSec = ref(0);
  let sleepEndAt = 0;
  let sleepTickInterval: ReturnType<typeof setInterval> | null = null;

  function clearSleepInterval() {
    if (sleepTickInterval) {
      clearInterval(sleepTickInterval);
      sleepTickInterval = null;
    }
  }

  const sleepLabel = computed(() => {
    if (sleepMode.value === 'off') return '';
    if (sleepMode.value === 'end-of-track') return '播完本曲';
    const sec = Math.max(0, sleepRemainingSec.value);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  });

  function setSleepTimer(option: 0 | 'end-of-track' | number) {
    clearSleepInterval();
    sleepEndAt = 0;
    if (option === 0) {
      sleepMode.value = 'off';
      sleepRemainingSec.value = 0;
      toast.info('已关闭睡眠定时');
      return;
    }
    if (option === 'end-of-track') {
      sleepMode.value = 'end-of-track';
      sleepRemainingSec.value = 0;
      toast.success('已设为播完当前曲目后自动停止');
      return;
    }
    const mins = Math.max(1, Math.min(240, Math.round(option)));
    sleepMode.value = 'timer';
    sleepEndAt = Date.now() + mins * 60_000;
    sleepRemainingSec.value = mins * 60;
    sleepTickInterval = setInterval(() => {
      const rem = Math.ceil((sleepEndAt - Date.now()) / 1000);
      if (rem <= 0) {
        clearSleepInterval();
        sleepMode.value = 'off';
        sleepRemainingSec.value = 0;
        pause();
        toast.info('睡眠定时已到，音乐已自动停止');
      } else {
        sleepRemainingSec.value = rem;
      }
    }, 1000);
    toast.success(`已开启睡眠定时：${mins} 分钟后自动停止`);
  }

  function syncMediaSessionPlaybackState(state: MediaSessionPlaybackState) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.playbackState = state;
    } catch {}
  }

  function syncMediaSessionPosition(force = false) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (typeof navigator.mediaSession.setPositionState !== 'function') return;
    const now = Date.now();
    if (!force && now - lastPositionSyncAt < 1500) return;
    const total = Number.isFinite(duration.value) && duration.value > 0 ? duration.value : 0;
    if (total <= 0) return;
    lastPositionSyncAt = now;
    try {
      const pos = Math.max(0, Math.min(currentTime.value || 0, total));
      navigator.mediaSession.setPositionState({
        duration: total,
        playbackRate: audioEl?.playbackRate || 1,
        position: pos,
      });
    } catch {}
  }

  function persistPlayback(force = false) {
    const now = Date.now();
    if (!force && now - lastPersistAt < 4000) return;
    lastPersistAt = now;
    try {
      localStorage.setItem(
        LAST_PLAYBACK_KEY,
        JSON.stringify({
          queue: queue.value.slice(0, 50),
          currentIndex: currentIndex.value,
          currentTime: Math.floor(currentTime.value || 0),
        })
      );
    } catch {}
  }

  function ensureAudio(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    if (audioEl) return audioEl;
    const el = new Audio();
    el.preload = 'auto';
    el.volume = muted.value ? 0 : volume.value;
    el.muted = muted.value;

    const updateBuffered = () => {
      try {
        if (el.buffered && el.buffered.length > 0) {
          bufferedEnd.value = el.buffered.end(el.buffered.length - 1);
        }
      } catch {}
    };

    el.addEventListener('play', () => {
      playing.value = true;
      errorMsg.value = '';
      consecutiveTrackErrors = 0;
      if (el.readyState >= 3) {
        loadingTrack.value = false;
        clearStallWatchdog();
      } else {
        armStallWatchdog(el);
      }
      syncMediaSessionPlaybackState('playing');
      syncMediaSessionPosition(true);
    });
    el.addEventListener('playing', () => {
      playing.value = true;
      loadingTrack.value = false;
      errorMsg.value = '';
      consecutiveTrackErrors = 0;
      clearStallWatchdog();
      updateBuffered();
      syncMediaSessionPlaybackState('playing');
      syncMediaSessionPosition(true);
    });
    el.addEventListener('pause', () => {
      playing.value = false;
      loadingTrack.value = false;
      clearStallWatchdog();
      persistPlayback(true);
      syncMediaSessionPlaybackState('paused');
      syncMediaSessionPosition(true);
    });
    el.addEventListener('waiting', () => {
      if (!el.paused) {
        loadingTrack.value = true;
        armStallWatchdog(el);
      }
    });
    el.addEventListener('stalled', () => {
      if (!el.paused && el.readyState < 3) {
        loadingTrack.value = true;
        armStallWatchdog(el);
      }
    });
    el.addEventListener('canplay', () => {
      loadingTrack.value = false;
      clearStallWatchdog();
      updateBuffered();
    });
    el.addEventListener('canplaythrough', () => {
      loadingTrack.value = false;
      clearStallWatchdog();
      updateBuffered();
    });
    el.addEventListener('seeked', () => {
      if (el.readyState >= 2) {
        loadingTrack.value = false;
      }
      if (!el.paused) {
        if (el.readyState >= 3) clearStallWatchdog();
        else armStallWatchdog(el);
      }
      updateBuffered();
      syncMediaSessionPosition(true);
    });
    el.addEventListener('progress', updateBuffered);
    el.addEventListener('timeupdate', () => {
      const nowSec = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      currentTime.value = nowSec;
      if (!el.paused && Math.abs(nowSec - lastAudioProgressSec) > 0.05) {
        lastAudioProgressSec = nowSec;
        if (loadingTrack.value) loadingTrack.value = false;
        clearStallWatchdog();
      }
      if (Number.isFinite(el.duration) && el.duration > 0) {
        duration.value = el.duration;
      }
      updateBuffered();
      persistPlayback(false);
      syncMediaSessionPosition(false);
    });
    el.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        duration.value = el.duration;
      }
      if (pendingResumeSec > 1 && (!el.duration || pendingResumeSec < el.duration - 2)) {
        try {
          el.currentTime = pendingResumeSec;
          currentTime.value = pendingResumeSec;
        } catch {}
      }
      pendingResumeSec = 0;
      syncMediaSessionPosition(true);
    });
    el.addEventListener('ended', () => {
      clearStallWatchdog();
      loadingTrack.value = false;
      if (sleepMode.value === 'end-of-track') {
        clearSleepInterval();
        sleepMode.value = 'off';
        sleepRemainingSec.value = 0;
        playing.value = false;
        syncMediaSessionPlaybackState('paused');
        toast.info('当前曲目播完，音乐已自动停止');
        return;
      }
      if (repeatMode.value === 'one') {
        el.currentTime = 0;
        el.play().catch(() => {});
      } else {
        nextTrack();
      }
    });
    el.addEventListener('error', () => {
      clearStallWatchdog();
      const cur = currentTrack.value;
      // 瞬时流错误自动静默重试一次（带 retry=1 刷新上游地址并保留播放进度）
      if (cur && !retriedCurrentTrack && loadedVideoId === cur.videoId) {
        retriedCurrentTrack = true;
        if (Number.isFinite(el.currentTime) && el.currentTime > 1) {
          pendingResumeSec = el.currentTime;
        }
        loadingTrack.value = true;
        el.src = buildTrackStreamUrl(cur, true);
        el.load();
        el.play().catch(() => {
          loadingTrack.value = false;
        });
        armStallWatchdog(el);
        return;
      }

      loadingTrack.value = false;
      playing.value = false;
      syncMediaSessionPlaybackState('none');
      consecutiveTrackErrors += 1;

      if (queue.value.length > 1 && consecutiveTrackErrors <= 2 && repeatMode.value !== 'one') {
        toast.warning(`「${cur?.title || '当前曲目'}」音源不可用，已自动切换下一曲`);
        nextTrack(true);
        return;
      }

      const msg = cookieConfigured.value
        ? '音频流加载失败，请切换曲目或在右上角设置中检查 YouTube Cookie'
        : '该曲目暂未匹配到免登录音源，可在右上角设置中配置 YouTube Cookie 获取原版音源';
      errorMsg.value = msg;
      toast.warning(msg);
    });

    audioEl = el;
    return el;
  }

  function persistPlaylists() {
    try {
      localStorage.setItem(
        authStore.isLoggedIn ? AUTH_PLAYLISTS_KEY : GUEST_PLAYLISTS_KEY,
        JSON.stringify(playlists.value.slice(0, 30))
      );
    } catch {}
  }

  function persistFavorites() {
    try {
      localStorage.setItem(
        authStore.isLoggedIn ? AUTH_FAVS_KEY : GUEST_FAVS_KEY,
        JSON.stringify(favorites.value.slice(0, 200))
      );
    } catch {}
  }

  function setPipedApi(url: string) {
    pipedApi.value = url.trim();
    try {
      localStorage.setItem(PIPED_API_KEY, JSON.stringify(pipedApi.value));
    } catch {}
  }

  function persistChannelCache() {
    try {
      if (!savedChannel.value) {
        localStorage.removeItem(CHANNEL_CACHE_KEY);
        return;
      }
      localStorage.setItem(
        CHANNEL_CACHE_KEY,
        JSON.stringify({
          channel: savedChannel.value,
          channelTitle: channelTitle.value,
          playlists: channelPlaylists.value.slice(0, 40),
          fetchedAt: channelFetchedAt.value,
        })
      );
    } catch {}
  }

  function setSavedChannel(channel: string) {
    const cleaned = channel.trim();
    if (cleaned.toLowerCase() !== savedChannel.value.toLowerCase()) {
      channelTitle.value = '';
      channelPlaylists.value = [];
      channelFetchedAt.value = 0;
      channelTracksMap.value = {};
    }
    savedChannel.value = cleaned;
    try {
      localStorage.setItem(CHANNEL_SOURCE_KEY, JSON.stringify(savedChannel.value));
    } catch {}
    persistChannelCache();
  }

  let recsReqSeq = 0;

  async function fetchRecommendations(force = false): Promise<YtTrack[]> {
    if (!authStore.isLoggedIn && !siteStore.ytmusicPublicEnabled) return recommendedTracks.value;
    const now = Date.now();
    if (
      !force &&
      recsFetchedAt.value > 0 &&
      now - recsFetchedAt.value < RECS_TTL_MS &&
      recommendedTracks.value.length >= 6 &&
      recommendedPlaylists.value.length >= 6
    ) {
      return recommendedTracks.value;
    }
    if (loadingRecs.value && !force) return recommendedTracks.value;
    const seq = ++recsReqSeq;
    loadingRecs.value = true;
    try {
      const { data } = await api.get<{
        items: YtTrack[];
        playlists?: YtChannelPlaylistSummary[];
        source?: string;
      }>('/ytmusic/recommendations', {
        params: force ? { force: '1' } : undefined,
        timeout: 20000,
      });
      if (seq !== recsReqSeq) return recommendedTracks.value;
      const items = Array.isArray(data?.items)
        ? normalizeTrackList(data.items.filter((t) => Boolean(t && t.videoId && t.title)))
        : [];
      const recPlaylists = Array.isArray(data?.playlists)
        ? data.playlists
            .filter((p) => Boolean(p && p.playlistId && p.title))
            .map((p) => ({ ...p, thumbnail: normalizeYtCover(p.thumbnail) }))
        : [];
      if (items.length > 0) {
        recommendedTracks.value = items;
        if (recPlaylists.length > 0) {
          recommendedPlaylists.value = recPlaylists;
        }
        recommendationsSource.value = data?.source || 'YouTube Music 推荐';
        recsFetchedAt.value = Date.now();
        try {
          localStorage.setItem(
            RECS_CACHE_KEY,
            JSON.stringify({
              items: items.slice(0, 30),
              playlists: recommendedPlaylists.value.slice(0, 10),
              source: recommendationsSource.value,
              fetchedAt: recsFetchedAt.value,
            })
          );
        } catch {}
      } else if (recPlaylists.length > 0) {
        recommendedPlaylists.value = recPlaylists;
      }
      return recommendedTracks.value;
    } catch {
      return recommendedTracks.value;
    } finally {
      if (seq === recsReqSeq) {
        loadingRecs.value = false;
      }
    }
  }

  function persistAccountCache() {
    try {
      if (!authStore.isLoggedIn || !cookieConfigured.value || accountPlaylists.value.length === 0) {
        localStorage.removeItem(ACCOUNT_CACHE_KEY);
        return;
      }
      localStorage.setItem(
        ACCOUNT_CACHE_KEY,
        JSON.stringify({
          accountTitle: accountTitle.value,
          playlists: accountPlaylists.value.slice(0, 50),
          fetchedAt: accountFetchedAt.value,
        })
      );
    } catch {}
  }

  function clearAccountPlaylistsState() {
    accountTitle.value = '';
    accountPlaylists.value = [];
    accountFetchedAt.value = 0;
    accountError.value = '';
    try {
      localStorage.removeItem(ACCOUNT_CACHE_KEY);
    } catch {}
  }

  let accountReqSeq = 0;
  let cookieStatusReqSeq = 0;
  let channelReqSeq = 0;

  async function fetchAccountPlaylists(force = false): Promise<YtChannelPlaylistSummary[]> {
    if (!authStore.isLoggedIn || !cookieConfigured.value) {
      clearAccountPlaylistsState();
      return [];
    }
    const now = Date.now();
    if (
      !force &&
      accountPlaylists.value.length > 0 &&
      accountFetchedAt.value > 0 &&
      now - accountFetchedAt.value < ACCOUNT_SYNC_TTL_MS
    ) {
      return accountPlaylists.value;
    }
    if (loadingAccountPlaylists.value && !force) return accountPlaylists.value;
    const seq = ++accountReqSeq;
    loadingAccountPlaylists.value = true;
    accountError.value = '';
    try {
      const { data } = await api.get<{
        configured: boolean;
        accountTitle?: string;
        playlists?: YtChannelPlaylistSummary[];
        error?: string;
      }>('/ytmusic/account-playlists', {
        params: force ? { force: '1' } : undefined,
        timeout: 22000,
      });
      if (seq !== accountReqSeq || !authStore.isLoggedIn) return accountPlaylists.value;
      if (!data?.configured) {
        cookieConfigured.value = false;
        clearAccountPlaylistsState();
        return [];
      }
      const list = Array.isArray(data?.playlists)
        ? data.playlists.map((p) => ({ ...p, thumbnail: normalizeYtCover(p.thumbnail) }))
        : [];
      accountTitle.value = data?.accountTitle || accountTitle.value || '谷歌账号';
      accountPlaylists.value = list;
      accountFetchedAt.value = Date.now();
      accountError.value = list.length === 0 ? data?.error || '' : '';
      persistAccountCache();
      return list;
    } catch (err: any) {
      if (seq === accountReqSeq && authStore.isLoggedIn) {
        accountError.value = err?.response?.data?.error || '获取谷歌账号歌单失败，请检查 Cookie 或网络连通性';
      }
      return accountPlaylists.value;
    } finally {
      if (seq === accountReqSeq) {
        loadingAccountPlaylists.value = false;
      }
    }
  }

  async function fetchCookieStatus() {
    const seq = ++cookieStatusReqSeq;
    const requestedAuth = authStore.isLoggedIn;
    try {
      const { data } = await api.get<{ configured: boolean; cookieCount: number; hasYtDlp: boolean }>(
        '/ytmusic/cookie-status'
      );
      if (seq !== cookieStatusReqSeq || authStore.isLoggedIn !== requestedAuth) return;
      cookieConfigured.value = Boolean(data?.configured);
      cookieCount.value = Number(data?.cookieCount) || 0;
      hasYtDlp.value = Boolean(data?.hasYtDlp);
      if (authStore.isLoggedIn && cookieConfigured.value) {
        void fetchAccountPlaylists(false);
      } else {
        clearAccountPlaylistsState();
      }
    } catch {}
  }

  async function saveCookies(cookies: string) {
    const { data } = await api.post<{ configured: boolean; cookieCount: number }>('/ytmusic/cookie', { cookies });
    cookieConfigured.value = Boolean(data?.configured);
    cookieCount.value = Number(data?.cookieCount) || 0;
    if (cookieConfigured.value) {
      void fetchAccountPlaylists(true);
    }
    return data;
  }

  async function clearCookies() {
    await api.delete('/ytmusic/cookie');
    cookieConfigured.value = false;
    cookieCount.value = 0;
    clearAccountPlaylistsState();
    if (savedChannel.value.trim()) {
      void syncBoundChannel(false);
    }
  }

  async function testCookies(): Promise<{ ok: boolean; message: string }> {
    const { data } = await api.post<{ ok: boolean; message: string }>('/ytmusic/cookie/test', {}, { timeout: 28000 });
    return data;
  }

  watch(
    () => authStore.isLoggedIn,
    (logged) => {
      accountReqSeq += 1;
      cookieStatusReqSeq += 1;
      loadingAccountPlaylists.value = false;
      playlists.value = loadArray<YtPlaylist>(logged ? AUTH_PLAYLISTS_KEY : GUEST_PLAYLISTS_KEY)
        .filter((pl): pl is YtPlaylist => Boolean(pl && typeof pl === 'object' && typeof pl.id === 'string'))
        .map((pl) => ({
          ...pl,
          tracks: Array.isArray(pl.tracks) ? normalizeTrackList(pl.tracks) : [],
        }));
      favorites.value = normalizeTrackList(
        loadArray<YtTrack>(logged ? AUTH_FAVS_KEY : GUEST_FAVS_KEY).filter(
          (t): t is YtTrack => Boolean(t && typeof t === 'object' && typeof t.videoId === 'string')
        )
      );
      if (logged) {
        void fetchCookieStatus();
      } else {
        cookieConfigured.value = false;
        cookieCount.value = 0;
        clearAccountPlaylistsState();
      }
    }
  );

  function updateMediaSession(track: YtTrack) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        artwork: track.thumbnail ? [{ src: track.thumbnail, sizes: '480x360', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => play());
      navigator.mediaSession.setActionHandler('pause', () => pause());
      navigator.mediaSession.setActionHandler('stop', () => stop());
      navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack());
      navigator.mediaSession.setActionHandler('previoustrack', () => prevTrack());
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
          seek(details.seekTime);
        }
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        const offset = details.seekOffset && details.seekOffset > 0 ? details.seekOffset : 10;
        seek(Math.max(0, currentTime.value - offset));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        const offset = details.seekOffset && details.seekOffset > 0 ? details.seekOffset : 10;
        const maxDur = duration.value > 0 ? duration.value : currentTime.value + offset;
        seek(Math.min(maxDur, currentTime.value + offset));
      });
    } catch {}
  }

  async function playTrack(track: YtTrack, newQueue?: YtTrack[], resumeSec = 0, isAutoSkip = false) {
    if (!isAutoSkip) {
      consecutiveTrackErrors = 0;
    }
    retriedCurrentTrack = false;
    bufferedEnd.value = 0;

    if (newQueue && newQueue.length > 0) {
      queue.value = normalizeTrackList(newQueue);
      const idx = queue.value.findIndex((t) => t.videoId === track.videoId);
      currentIndex.value = idx >= 0 ? idx : 0;
    } else {
      const idx = queue.value.findIndex((t) => t.videoId === track.videoId);
      if (idx >= 0) {
        currentIndex.value = idx;
      } else {
        queue.value = [normalizeTrackList([track])[0], ...queue.value];
        currentIndex.value = 0;
      }
    }

    const el = ensureAudio();
    if (!el) return;
    clearStallWatchdog();
    lastAudioProgressSec = -1;
    loadingTrack.value = true;
    errorMsg.value = '';
    const safeResume = Number.isFinite(resumeSec) && resumeSec > 1 ? resumeSec : 0;
    currentTime.value = safeResume;
    pendingResumeSec = safeResume;
    duration.value = track.duration || 0;
    loadedVideoId = track.videoId;
    persistPlayback(true);

    el.src = buildTrackStreamUrl(track, false);
    el.load();
    updateMediaSession(track);

    try {
      await el.play();
      if (loadedVideoId !== track.videoId) return;
      if (el.readyState < 3) {
        armStallWatchdog(el);
      }
    } catch {
      if (loadedVideoId === track.videoId) {
        loadingTrack.value = false;
        clearStallWatchdog();
      }
    }
  }

  function playOrToggleTrack(track: YtTrack, newQueue?: YtTrack[]) {
    if (currentTrack.value?.videoId === track.videoId && loadedVideoId === track.videoId && audioEl?.src) {
      togglePlay();
      return;
    }
    void playTrack(track, newQueue);
  }

  function shufflePlay(tracks: YtTrack[]) {
    if (!tracks || tracks.length === 0) return;
    repeatMode.value = 'shuffle';
    persistPlayerPrefs();
    const idx = Math.floor(Math.random() * tracks.length);
    void playTrack(tracks[idx], tracks);
  }

  function addToQueueNext(track: YtTrack) {
    const normalized = normalizeTrackList([track])[0];
    const existingIdx = queue.value.findIndex((t) => t.videoId === normalized.videoId);
    if (queue.value.length === 0) {
      queue.value = [normalized];
      currentIndex.value = 0;
      persistPlayback(true);
      toast.success(`已加入播放队列：「${normalized.title}」`);
      return;
    }
    if (existingIdx === currentIndex.value) {
      toast.info('该曲目正在播放中');
      return;
    }
    const nextQueue = [...queue.value];
    let curIdx = currentIndex.value;
    if (existingIdx >= 0) {
      nextQueue.splice(existingIdx, 1);
      if (existingIdx < curIdx) curIdx -= 1;
    }
    const insertAt = Math.min(nextQueue.length, Math.max(0, curIdx + 1));
    nextQueue.splice(insertAt, 0, normalized);
    queue.value = nextQueue;
    currentIndex.value = curIdx;
    persistPlayback(true);
    toast.success(`已添加到下一首播放：「${normalized.title}」`);
  }

  function removeFromQueue(idx: number) {
    if (idx < 0 || idx >= queue.value.length) return;
    const nextQueue = [...queue.value];
    nextQueue.splice(idx, 1);
    if (nextQueue.length === 0) {
      stop();
      queue.value = [];
      currentIndex.value = 0;
      loadedVideoId = '';
      persistPlayback(true);
      return;
    }
    if (idx === currentIndex.value) {
      const nextIdx = Math.min(idx, nextQueue.length - 1);
      queue.value = nextQueue;
      currentIndex.value = nextIdx;
      if (playing.value) {
        void playTrack(nextQueue[nextIdx]);
      } else {
        loadedVideoId = '';
        currentTime.value = 0;
        duration.value = nextQueue[nextIdx]?.duration || 0;
        persistPlayback(true);
      }
    } else {
      queue.value = nextQueue;
      if (idx < currentIndex.value) {
        currentIndex.value = Math.max(0, currentIndex.value - 1);
      }
      persistPlayback(true);
    }
  }

  function clearUpcomingQueue() {
    const cur = currentTrack.value;
    if (!cur) {
      queue.value = [];
      currentIndex.value = 0;
    } else {
      queue.value = [cur];
      currentIndex.value = 0;
    }
    persistPlayback(true);
    toast.success('已清空待播队列');
  }

  function play() {
    const el = ensureAudio();
    if (!el) return;
    if (!currentTrack.value) {
      if (queue.value.length > 0) {
        void playTrack(queue.value[0]);
      }
      return;
    }
    if (!el.src || loadedVideoId !== currentTrack.value.videoId) {
      void playTrack(currentTrack.value, undefined, currentTime.value);
      return;
    }
    if (el.paused) {
      el.play().catch(() => {});
    }
  }

  function pause() {
    if (audioEl && !audioEl.paused) {
      audioEl.pause();
    }
  }

  function togglePlay() {
    const el = ensureAudio();
    if (!el) return;
    if (!currentTrack.value || !el.src || loadedVideoId !== currentTrack.value.videoId || el.paused) {
      play();
    } else {
      pause();
    }
  }

  function nextTrack(isAutoSkip = false) {
    if (queue.value.length === 0) return;
    let nextIdx = currentIndex.value + 1;
    if (repeatMode.value === 'shuffle' && queue.value.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * queue.value.length);
      } while (nextIdx === currentIndex.value);
    } else if (nextIdx >= queue.value.length) {
      nextIdx = 0;
    }
    void playTrack(queue.value[nextIdx], undefined, 0, isAutoSkip);
  }

  function prevTrack() {
    if (queue.value.length === 0) return;
    // 播放超过 5 秒时，点上一曲先回到本曲开头，5 秒内再点切换上一首
    if (currentTime.value > 5 && loadedVideoId && audioEl?.src) {
      seek(0);
      return;
    }
    const prevIdx = currentIndex.value <= 0 ? queue.value.length - 1 : currentIndex.value - 1;
    void playTrack(queue.value[prevIdx]);
  }

  function seek(sec: number) {
    const el = ensureAudio();
    if (!el || !Number.isFinite(sec)) return;
    const clamped = Math.max(0, Math.min(sec, duration.value || sec));
    if (loadedVideoId && el.src) {
      el.currentTime = clamped;
    }
    currentTime.value = clamped;
    persistPlayback(true);
    syncMediaSessionPosition(true);
  }

  function setVolume(v: number) {
    const clamped = Math.max(0, Math.min(1, v));
    volume.value = clamped;
    if (clamped > 0) {
      lastNonZeroVolume = clamped;
      muted.value = false;
    } else {
      muted.value = true;
    }
    if (audioEl) {
      audioEl.volume = clamped;
      audioEl.muted = muted.value;
    }
    persistPlayerPrefs();
  }

  function toggleMute() {
    if (muted.value || volume.value === 0) {
      const restored = lastNonZeroVolume > 0 ? lastNonZeroVolume : 0.85;
      muted.value = false;
      volume.value = restored;
      if (audioEl) {
        audioEl.muted = false;
        audioEl.volume = restored;
      }
    } else {
      if (volume.value > 0) lastNonZeroVolume = volume.value;
      muted.value = true;
      volume.value = 0;
      if (audioEl) {
        audioEl.muted = true;
        audioEl.volume = 0;
      }
    }
    persistPlayerPrefs();
  }

  function cycleRepeatMode() {
    const order: RepeatMode[] = ['list', 'one', 'shuffle'];
    repeatMode.value = order[(order.indexOf(repeatMode.value) + 1) % order.length];
    persistPlayerPrefs();
  }

  function stop() {
    clearStallWatchdog();
    loadingTrack.value = false;
    if (audioEl) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }
    playing.value = false;
    loadingTrack.value = false;
    syncMediaSessionPlaybackState('none');
  }

  function isFavorite(videoId: string): boolean {
    return favorites.value.some((f) => f.videoId === videoId);
  }

  function toggleFavorite(track: YtTrack): boolean {
    if (isFavorite(track.videoId)) {
      favorites.value = favorites.value.filter((f) => f.videoId !== track.videoId);
      persistFavorites();
      return false;
    }
    favorites.value = [track, ...favorites.value].slice(0, 200);
    persistFavorites();
    return true;
  }

  async function searchTracks(q: string): Promise<YtTrack[]> {
    const { data } = await api.get<{ items: YtTrack[] }>('/ytmusic/search', {
      params: { q, ...(pipedApi.value ? { pipedApi: pipedApi.value } : {}) },
      timeout: 20000,
    });
    return Array.isArray(data?.items) ? normalizeTrackList(data.items) : [];
  }

  async function importPlaylistByUrl(url: string): Promise<YtPlaylist> {
    const { data } = await api.post<{ playlistId: string; title: string; tracks: YtTrack[] }>(
      '/ytmusic/playlist',
      { url, ...(pipedApi.value ? { pipedApi: pipedApi.value } : {}) },
      { timeout: 25000 }
    );
    const tracks = Array.isArray(data?.tracks) ? normalizeTrackList(data.tracks) : [];
    if (tracks.length === 0) {
      throw new Error('该歌单未包含可播放曲目');
    }
    const pl: YtPlaylist = {
      id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: data.title || '导入的歌单',
      sourceUrl: url,
      tracks,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    playlists.value = [pl, ...playlists.value].slice(0, 30);
    persistPlaylists();
    toast.success(`已导入歌单「${pl.title}」(${tracks.length} 首)`);
    return pl;
  }

  async function fetchChannelPlaylists(channel: string): Promise<{
    channelTitle: string;
    playlists: YtChannelPlaylistSummary[];
  }> {
    const cleaned = channel.trim();
    setSavedChannel(cleaned);
    const seq = ++channelReqSeq;
    loadingChannel.value = true;
    try {
      const { data } = await api.post<{
        channelTitle: string;
        playlists: YtChannelPlaylistSummary[];
      }>('/ytmusic/channel-playlists', { channel: cleaned }, { timeout: 25000 });
      const title = data?.channelTitle || cleaned || 'YouTube 频道';
      const list = Array.isArray(data?.playlists)
        ? data.playlists.map((item) => ({ ...item, thumbnail: normalizeYtCover(item.thumbnail) }))
        : [];
      if (seq !== channelReqSeq) {
        return { channelTitle: channelTitle.value, playlists: channelPlaylists.value };
      }
      channelTitle.value = title;
      channelPlaylists.value = list;
      channelFetchedAt.value = Date.now();
      persistChannelCache();
      return { channelTitle: title, playlists: list };
    } finally {
      if (seq === channelReqSeq) {
        loadingChannel.value = false;
      }
    }
  }

  async function bindChannel(channel: string) {
    return fetchChannelPlaylists(channel);
  }

  function unbindChannel() {
    setSavedChannel('');
  }

  async function syncBoundChannel(force = false): Promise<void> {
    const ch = savedChannel.value.trim();
    if (!ch) return;
    if (
      !force &&
      channelPlaylists.value.length > 0 &&
      channelFetchedAt.value > 0 &&
      Date.now() - channelFetchedAt.value < CHANNEL_SYNC_TTL_MS
    ) {
      return;
    }
    if (loadingChannel.value) return;
    try {
      await fetchChannelPlaylists(ch);
    } catch {
      // 保留已有缓存，后台静默失败避免打扰用户
    }
  }

  let channelPlaylistTrackReqSeq = 0;

  async function loadChannelPlaylistTracks(item: YtChannelPlaylistSummary, force = false): Promise<YtTrack[]> {
    const cached = channelTracksMap.value[item.playlistId];
    if (!force && Array.isArray(cached) && cached.length > 0) {
      return cached;
    }
    const seq = ++channelPlaylistTrackReqSeq;
    loadingChannelPlaylistId.value = item.playlistId;
    try {
      const { data } = await api.post<{ playlistId: string; title: string; tracks: YtTrack[] }>(
        '/ytmusic/playlist',
        { url: item.url, ...(pipedApi.value ? { pipedApi: pipedApi.value } : {}) },
        { timeout: 25000 }
      );
      const tracks = Array.isArray(data?.tracks) ? normalizeTrackList(data.tracks) : [];
      channelTracksMap.value = {
        ...channelTracksMap.value,
        [item.playlistId]: tracks,
      };
      return tracks;
    } finally {
      if (seq === channelPlaylistTrackReqSeq && loadingChannelPlaylistId.value === item.playlistId) {
        loadingChannelPlaylistId.value = null;
      }
    }
  }

  const lyricsCacheMap = new Map<string, YtLyricsData>();

  async function fetchLyrics(title: string, artist?: string, force = false): Promise<YtLyricsData> {
    const cleanT = String(title || '').trim();
    const cleanA = String(artist || '').trim();
    if (!cleanT) {
      return { synced: false, lines: [], plain: '', source: '' };
    }
    const key = `${cleanT.toLowerCase()}::${cleanA.toLowerCase()}`;
    if (!force && lyricsCacheMap.has(key)) {
      return lyricsCacheMap.get(key)!;
    }
    try {
      const { data } = await api.get<YtLyricsData>('/ytmusic/lyrics', {
        params: { title: cleanT, ...(cleanA ? { artist: cleanA } : {}) },
        timeout: 12000,
      });
      const res: YtLyricsData = {
        synced: Boolean(data?.synced),
        lines: Array.isArray(data?.lines) ? data.lines : [],
        plain: typeof data?.plain === 'string' ? data.plain : '',
        source: typeof data?.source === 'string' ? data.source : '',
      };
      if (lyricsCacheMap.size > 100) {
        const first = lyricsCacheMap.keys().next().value;
        if (first) lyricsCacheMap.delete(first);
      }
      lyricsCacheMap.set(key, res);
      return res;
    } catch {
      return { synced: false, lines: [], plain: '', source: '' };
    }
  }

  function createPlaylist(title: string, initialTracks: YtTrack[] = []): YtPlaylist {
    const cleanTitle = title.trim().slice(0, 60) || '新建歌单';
    const pl: YtPlaylist = {
      id: `pl-local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      sourceUrl: 'local',
      tracks: normalizeTrackList(initialTracks),
      createdAt: new Date().toISOString().slice(0, 10),
    };
    playlists.value = [pl, ...playlists.value].slice(0, 30);
    persistPlaylists();
    toast.success(`已创建歌单「${pl.title}」`);
    return pl;
  }

  function renamePlaylist(id: string, title: string) {
    const cleanTitle = title.trim().slice(0, 60);
    if (!cleanTitle) return;
    playlists.value = playlists.value.map((p) => (p.id === id ? { ...p, title: cleanTitle } : p));
    persistPlaylists();
  }

  function addTrackToPlaylist(playlistId: string, track: YtTrack): boolean {
    const target = playlists.value.find((p) => p.id === playlistId);
    if (!target) return false;
    const normalized = normalizeTrackList([track])[0];
    if (target.tracks.some((t) => t.videoId === normalized.videoId)) {
      toast.info(`「${normalized.title}」已在歌单「${target.title}」中`);
      return false;
    }
    playlists.value = playlists.value.map((p) =>
      p.id === playlistId ? { ...p, tracks: [normalized, ...p.tracks].slice(0, 200) } : p
    );
    persistPlaylists();
    toast.success(`已加入歌单「${target.title}」`);
    return true;
  }

  function removeTrackFromPlaylist(playlistId: string, videoId: string) {
    const target = playlists.value.find((p) => p.id === playlistId);
    if (!target) return;
    playlists.value = playlists.value.map((p) =>
      p.id === playlistId ? { ...p, tracks: p.tracks.filter((t) => t.videoId !== videoId) } : p
    );
    persistPlaylists();
    toast.success(`已从「${target.title}」移出`);
  }

  function removePlaylist(id: string) {
    playlists.value = playlists.value.filter((p) => p.id !== id);
    persistPlaylists();
    toast.success('已移除歌单');
  }

  return {
    playlists,
    favorites,
    pipedApi,
    savedChannel,
    channelTitle,
    channelPlaylists,
    channelTracksMap,
    loadingChannel,
    loadingChannelPlaylistId,
    recommendedTracks,
    recommendedPlaylists,
    recommendationsSource,
    loadingRecs,
    cookieConfigured,
    cookieCount,
    hasYtDlp,
    accountTitle,
    accountPlaylists,
    accountError,
    loadingAccountPlaylists,
    librarySource,
    queue,
    currentIndex,
    currentTrack,
    playing,
    loadingTrack,
    currentTime,
    duration,
    bufferedEnd,
    volume,
    muted,
    sleepMode,
    sleepRemainingSec,
    sleepLabel,
    repeatMode,
    errorMsg,
    curatedTracks: CURATED_DEMO_TRACKS,
    setPipedApi,
    setSavedChannel,
    fetchRecommendations,
    bindChannel,
    unbindChannel,
    syncBoundChannel,
    loadChannelPlaylistTracks,
    fetchCookieStatus,
    fetchAccountPlaylists,
    saveCookies,
    clearCookies,
    testCookies,
    playTrack,
    playOrToggleTrack,
    shufflePlay,
    addToQueueNext,
    removeFromQueue,
    clearUpcomingQueue,
    play,
    pause,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleMute,
    setSleepTimer,
    cycleRepeatMode,
    stop,
    isFavorite,
    toggleFavorite,
    searchTracks,
    fetchLyrics,
    importPlaylistByUrl,
    fetchChannelPlaylists,
    createPlaylist,
    renamePlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    removePlaylist,
  };
});
