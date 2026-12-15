import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import api from '@/api/client';
import { useAuthStore } from './auth';
import { toast } from '@/components/ui/sonner';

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

const AUTH_PLAYLISTS_KEY = 'zl_ytmusic_playlists_v1';
const GUEST_PLAYLISTS_KEY = 'zl_ytmusic_playlists_guest_v1';
const AUTH_FAVS_KEY = 'zl_ytmusic_favs_v1';
const GUEST_FAVS_KEY = 'zl_ytmusic_favs_guest_v1';
const PIPED_API_KEY = 'zl_ytmusic_piped_api_v1';
const CHANNEL_SOURCE_KEY = 'zl_ytmusic_channel_source_v1';

const CURATED_DEMO_TRACKS: YtTrack[] = [
  {
    videoId: 'DYptgVvkVLQ',
    title: '晴天',
    artist: '周杰伦',
    duration: 269,
    durationText: '4:29',
    thumbnail: 'https://i.ytimg.com/vi/DYptgVvkVLQ/hqdefault.jpg',
  },
  {
    videoId: 'bu7nU9Mhpyo',
    title: '告白气球',
    artist: '周杰伦',
    duration: 215,
    durationText: '3:35',
    thumbnail: 'https://i.ytimg.com/vi/bu7nU9Mhpyo/hqdefault.jpg',
  },
  {
    videoId: 'lTRiuFIWV54',
    title: '1 A.M Study Session — lofi hip hop',
    artist: 'Lofi Girl',
    duration: 3684,
    durationText: '1:01:24',
    thumbnail: 'https://i.ytimg.com/vi/lTRiuFIWV54/hqdefault.jpg',
  },
  {
    videoId: '_tV5LEBDs7w',
    title: 'Cozy Winter — lofi hip hop',
    artist: 'Lofi Girl',
    duration: 3600,
    durationText: '1:00:00',
    thumbnail: 'https://i.ytimg.com/vi/_tV5LEBDs7w/hqdefault.jpg',
  },
  {
    videoId: 'DWcJFNfaw9c',
    title: '2 A.M Study Session — chill beats',
    artist: 'Lofi Girl',
    duration: 3600,
    durationText: '1:00:00',
    thumbnail: 'https://i.ytimg.com/vi/DWcJFNfaw9c/hqdefault.jpg',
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

export const useYtMusicStore = defineStore('ytmusic', () => {
  const authStore = useAuthStore();

  const playlists = ref<YtPlaylist[]>(
    loadJson(authStore.isLoggedIn ? AUTH_PLAYLISTS_KEY : GUEST_PLAYLISTS_KEY, [])
  );
  const favorites = ref<YtTrack[]>(
    loadJson(authStore.isLoggedIn ? AUTH_FAVS_KEY : GUEST_FAVS_KEY, [])
  );
  const pipedApi = ref<string>(loadJson(PIPED_API_KEY, ''));
  const savedChannel = ref<string>(loadJson(CHANNEL_SOURCE_KEY, ''));
  const cookieConfigured = ref(false);
  const cookieCount = ref(0);
  const hasYtDlp = ref(false);

  const queue = ref<YtTrack[]>([...CURATED_DEMO_TRACKS]);
  const currentIndex = ref<number>(-1);
  const playing = ref(false);
  const loadingTrack = ref(false);
  const currentTime = ref(0);
  const duration = ref(0);
  const volume = ref(0.8);
  const repeatMode = ref<RepeatMode>('list');
  const errorMsg = ref('');

  const currentTrack = computed<YtTrack | null>(() => {
    if (currentIndex.value < 0 || currentIndex.value >= queue.value.length) return null;
    return queue.value[currentIndex.value] || null;
  });

  let audioEl: HTMLAudioElement | null = null;

  function ensureAudio(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    if (audioEl) return audioEl;
    const el = new Audio();
    el.preload = 'auto';
    el.volume = volume.value;

    el.addEventListener('play', () => {
      playing.value = true;
      loadingTrack.value = false;
      errorMsg.value = '';
    });
    el.addEventListener('pause', () => {
      playing.value = false;
    });
    el.addEventListener('waiting', () => {
      loadingTrack.value = true;
    });
    el.addEventListener('canplay', () => {
      loadingTrack.value = false;
    });
    el.addEventListener('timeupdate', () => {
      currentTime.value = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        duration.value = el.duration;
      }
    });
    el.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        duration.value = el.duration;
      }
    });
    el.addEventListener('ended', () => {
      if (repeatMode.value === 'one') {
        el.currentTime = 0;
        el.play().catch(() => {});
      } else {
        nextTrack();
      }
    });
    el.addEventListener('error', () => {
      loadingTrack.value = false;
      playing.value = false;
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

  function setSavedChannel(channel: string) {
    savedChannel.value = channel.trim();
    try {
      localStorage.setItem(CHANNEL_SOURCE_KEY, JSON.stringify(savedChannel.value));
    } catch {}
  }

  async function fetchCookieStatus() {
    try {
      const { data } = await api.get<{ configured: boolean; cookieCount: number; hasYtDlp: boolean }>(
        '/ytmusic/cookie-status'
      );
      cookieConfigured.value = Boolean(data?.configured);
      cookieCount.value = Number(data?.cookieCount) || 0;
      hasYtDlp.value = Boolean(data?.hasYtDlp);
    } catch {}
  }

  async function saveCookies(cookies: string) {
    const { data } = await api.post<{ configured: boolean; cookieCount: number }>('/ytmusic/cookie', { cookies });
    cookieConfigured.value = Boolean(data?.configured);
    cookieCount.value = Number(data?.cookieCount) || 0;
    return data;
  }

  async function clearCookies() {
    await api.delete('/ytmusic/cookie');
    cookieConfigured.value = false;
    cookieCount.value = 0;
  }

  async function testCookies(): Promise<{ ok: boolean; message: string }> {
    const { data } = await api.post<{ ok: boolean; message: string }>('/ytmusic/cookie/test', {}, { timeout: 28000 });
    return data;
  }

  watch(
    () => authStore.isLoggedIn,
    (logged) => {
      playlists.value = loadJson(logged ? AUTH_PLAYLISTS_KEY : GUEST_PLAYLISTS_KEY, []);
      favorites.value = loadJson(logged ? AUTH_FAVS_KEY : GUEST_FAVS_KEY, []);
    }
  );

  function updateMediaSession(track: YtTrack) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        artwork: [{ src: track.thumbnail, sizes: '480x360', type: 'image/jpeg' }],
      });
      navigator.mediaSession.setActionHandler('play', () => togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => togglePlay());
      navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack());
      navigator.mediaSession.setActionHandler('previoustrack', () => prevTrack());
    } catch {}
  }

  async function playTrack(track: YtTrack, newQueue?: YtTrack[]) {
    if (newQueue && newQueue.length > 0) {
      queue.value = [...newQueue];
      const idx = queue.value.findIndex((t) => t.videoId === track.videoId);
      currentIndex.value = idx >= 0 ? idx : 0;
    } else {
      const idx = queue.value.findIndex((t) => t.videoId === track.videoId);
      if (idx >= 0) {
        currentIndex.value = idx;
      } else {
        queue.value = [track, ...queue.value];
        currentIndex.value = 0;
      }
    }

    const el = ensureAudio();
    if (!el) return;
    loadingTrack.value = true;
    errorMsg.value = '';
    currentTime.value = 0;
    duration.value = track.duration || 0;

    const qs = new URLSearchParams();
    if (track.title) qs.set('title', track.title);
    if (track.artist) qs.set('artist', track.artist);
    if (pipedApi.value) qs.set('pipedApi', pipedApi.value);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    el.src = `/api/ytmusic/stream/${encodeURIComponent(track.videoId)}${suffix}`;
    el.load();
    updateMediaSession(track);

    try {
      await el.play();
    } catch {
      loadingTrack.value = false;
    }
  }

  function togglePlay() {
    const el = ensureAudio();
    if (!el) return;
    if (!currentTrack.value) {
      if (queue.value.length > 0) {
        void playTrack(queue.value[0]);
      }
      return;
    }
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }

  function nextTrack() {
    if (queue.value.length === 0) return;
    let nextIdx = currentIndex.value + 1;
    if (repeatMode.value === 'shuffle' && queue.value.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * queue.value.length);
      } while (nextIdx === currentIndex.value);
    } else if (nextIdx >= queue.value.length) {
      nextIdx = 0;
    }
    void playTrack(queue.value[nextIdx]);
  }

  function prevTrack() {
    if (queue.value.length === 0) return;
    const prevIdx = currentIndex.value <= 0 ? queue.value.length - 1 : currentIndex.value - 1;
    void playTrack(queue.value[prevIdx]);
  }

  function seek(sec: number) {
    const el = ensureAudio();
    if (!el || !Number.isFinite(sec)) return;
    const clamped = Math.max(0, Math.min(sec, duration.value || sec));
    el.currentTime = clamped;
    currentTime.value = clamped;
  }

  function setVolume(v: number) {
    const clamped = Math.max(0, Math.min(1, v));
    volume.value = clamped;
    if (audioEl) audioEl.volume = clamped;
  }

  function cycleRepeatMode() {
    const order: RepeatMode[] = ['list', 'one', 'shuffle'];
    repeatMode.value = order[(order.indexOf(repeatMode.value) + 1) % order.length];
  }

  function stop() {
    if (audioEl) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }
    playing.value = false;
    loadingTrack.value = false;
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
    return Array.isArray(data?.items) ? data.items : [];
  }

  async function importPlaylistByUrl(url: string): Promise<YtPlaylist> {
    const { data } = await api.post<{ playlistId: string; title: string; tracks: YtTrack[] }>(
      '/ytmusic/playlist',
      { url, ...(pipedApi.value ? { pipedApi: pipedApi.value } : {}) },
      { timeout: 25000 }
    );
    const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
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
    const { data } = await api.post<{
      channelTitle: string;
      playlists: YtChannelPlaylistSummary[];
    }>('/ytmusic/channel-playlists', { channel: cleaned }, { timeout: 25000 });
    return {
      channelTitle: data?.channelTitle || 'YouTube 频道',
      playlists: Array.isArray(data?.playlists) ? data.playlists : [],
    };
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
    cookieConfigured,
    cookieCount,
    hasYtDlp,
    queue,
    currentIndex,
    currentTrack,
    playing,
    loadingTrack,
    currentTime,
    duration,
    volume,
    repeatMode,
    errorMsg,
    curatedTracks: CURATED_DEMO_TRACKS,
    setPipedApi,
    setSavedChannel,
    fetchCookieStatus,
    saveCookies,
    clearCookies,
    testCookies,
    playTrack,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    cycleRepeatMode,
    stop,
    isFavorite,
    toggleFavorite,
    searchTracks,
    importPlaylistByUrl,
    fetchChannelPlaylists,
    removePlaylist,
  };
});
