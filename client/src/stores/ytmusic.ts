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
export type YtEngineMode = 'auto' | 'embed' | 'stream';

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
const ENGINE_MODE_KEY = 'zl_ytmusic_engine_mode_v1';
const CHANNEL_SOURCE_KEY = 'zl_ytmusic_channel_source_v1';

const CURATED_DEMO_TRACKS: YtTrack[] = [
  {
    videoId: 'lTRiuFIWV54',
    title: '1 A.M Study Session — lofi hip hop / chill beats',
    artist: 'Lofi Girl',
    duration: 3684,
    durationText: '1:01:24',
    thumbnail: 'https://i.ytimg.com/vi/lTRiuFIWV54/hqdefault.jpg',
  },
  {
    videoId: '_tV5LEBDs7w',
    title: 'Cozy Winter — lofi hip hop / study beats',
    artist: 'Lofi Girl',
    duration: 3600,
    durationText: '1:00:00',
    thumbnail: 'https://i.ytimg.com/vi/_tV5LEBDs7w/hqdefault.jpg',
  },
  {
    videoId: 'DWcJFNfaw9c',
    title: '2 A.M Study Session — lofi hip hop / chill beats',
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
  const engineMode = ref<YtEngineMode>(loadJson(ENGINE_MODE_KEY, 'auto'));
  const savedChannel = ref<string>(loadJson(CHANNEL_SOURCE_KEY, ''));

  const queue = ref<YtTrack[]>([...CURATED_DEMO_TRACKS]);
  const currentIndex = ref<number>(-1);
  const playing = ref(false);
  const loadingTrack = ref(false);
  const currentTime = ref(0);
  const duration = ref(0);
  const volume = ref(0.8);
  const repeatMode = ref<RepeatMode>('list');
  const errorMsg = ref('');

  // Dual-engine state: 'stream' (direct HTML5 audio via Piped/Invidious) vs 'embed' (YouTube NoCookie IFrame engine)
  const activeEngine = ref<'stream' | 'embed'>('embed');
  const embedVideoId = ref<string>('');
  const embedLoadKey = ref<number>(0);
  const embedCommandSeq = ref<number>(0);
  const lastEmbedCommand = ref<{ func: string; args: unknown[] } | null>(null);

  function dispatchEmbedCommand(func: string, args: unknown[] = []) {
    lastEmbedCommand.value = { func, args };
    embedCommandSeq.value += 1;
  }

  function syncEmbedProgress(cur: number, dur?: number) {
    if (activeEngine.value !== 'embed') return;
    currentTime.value = Math.max(0, cur);
    if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
      duration.value = dur;
    }
  }

  function syncEmbedState(ytState: number) {
    if (activeEngine.value !== 'embed') return;
    // YT.PlayerState: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
    if (ytState === 1) {
      playing.value = true;
      loadingTrack.value = false;
      errorMsg.value = '';
    } else if (ytState === 2) {
      playing.value = false;
      loadingTrack.value = false;
    } else if (ytState === 3) {
      loadingTrack.value = true;
    } else if (ytState === 0) {
      playing.value = false;
      if (repeatMode.value === 'one') {
        dispatchEmbedCommand('seekTo', [0, true]);
        dispatchEmbedCommand('playVideo');
      } else {
        nextTrack();
      }
    }
  }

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
      if (activeEngine.value !== 'stream') return;
      if (engineMode.value === 'auto' && currentTrack.value) {
        // 音频流上游不可用时自动无缝切换至直连内嵌播放引擎
        startEmbedPlayback(currentTrack.value);
        return;
      }
      loadingTrack.value = false;
      playing.value = false;
      errorMsg.value = '音频流加载失败，请在右上角设置中切换播放引擎或更换 Piped 节点';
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

  function setEngineMode(mode: YtEngineMode) {
    engineMode.value = mode;
    try {
      localStorage.setItem(ENGINE_MODE_KEY, JSON.stringify(mode));
    } catch {}
  }

  function setSavedChannel(channel: string) {
    savedChannel.value = channel.trim();
    try {
      localStorage.setItem(CHANNEL_SOURCE_KEY, JSON.stringify(savedChannel.value));
    } catch {}
  }

  function startEmbedPlayback(track: YtTrack) {
    if (audioEl) {
      audioEl.pause();
      audioEl.removeAttribute('src');
    }
    activeEngine.value = 'embed';
    loadingTrack.value = true;
    errorMsg.value = '';
    currentTime.value = 0;
    duration.value = track.duration || 0;
    embedVideoId.value = track.videoId;
    embedLoadKey.value += 1;
    updateMediaSession(track);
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

    // 若用户选择直连内嵌引擎，或自动模式下未配置自定义 Piped 节点，直接走高可用内嵌播放引擎
    const shouldUseEmbedDirectly =
      engineMode.value === 'embed' || (engineMode.value === 'auto' && !pipedApi.value);

    if (shouldUseEmbedDirectly) {
      startEmbedPlayback(track);
      return;
    }

    embedVideoId.value = '';
    activeEngine.value = 'stream';
    const el = ensureAudio();
    if (!el) return;
    loadingTrack.value = true;
    errorMsg.value = '';
    currentTime.value = 0;
    duration.value = track.duration || 0;

    const params = pipedApi.value ? `?pipedApi=${encodeURIComponent(pipedApi.value)}` : '';
    el.src = `/api/ytmusic/stream/${encodeURIComponent(track.videoId)}${params}`;
    el.load();
    updateMediaSession(track);

    try {
      await el.play();
    } catch {
      loadingTrack.value = false;
    }
  }

  function togglePlay() {
    if (!currentTrack.value) {
      if (queue.value.length > 0) {
        void playTrack(queue.value[0]);
      }
      return;
    }
    if (activeEngine.value === 'embed') {
      if (playing.value) {
        dispatchEmbedCommand('pauseVideo');
        playing.value = false;
      } else {
        dispatchEmbedCommand('playVideo');
        playing.value = true;
      }
      return;
    }
    const el = ensureAudio();
    if (!el) return;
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
    if (!Number.isFinite(sec)) return;
    const clamped = Math.max(0, Math.min(sec, duration.value || sec));
    currentTime.value = clamped;
    if (activeEngine.value === 'embed') {
      dispatchEmbedCommand('seekTo', [clamped, true]);
      return;
    }
    const el = ensureAudio();
    if (!el) return;
    el.currentTime = clamped;
  }

  function setVolume(v: number) {
    const clamped = Math.max(0, Math.min(1, v));
    volume.value = clamped;
    if (audioEl) audioEl.volume = clamped;
    if (activeEngine.value === 'embed') {
      dispatchEmbedCommand('setVolume', [Math.round(clamped * 100)]);
    }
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
    if (activeEngine.value === 'embed') {
      dispatchEmbedCommand('stopVideo');
      embedVideoId.value = '';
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
    engineMode,
    savedChannel,
    activeEngine,
    embedVideoId,
    embedLoadKey,
    embedCommandSeq,
    lastEmbedCommand,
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
    setEngineMode,
    setSavedChannel,
    syncEmbedProgress,
    syncEmbedState,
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
