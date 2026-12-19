<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import {
  Search,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Volume2,
  VolumeX,
  Moon,
  Repeat,
  Repeat1,
  Shuffle,
  Music,
  Sparkles,
  RefreshCw,
  KeyRound,
  Trash2,
  ArrowLeft,
  User,
  SlidersHorizontal,
  X,
} from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import {
  useYtMusicStore,
  type YtTrack,
  type YtPlaylist,
  type YtChannelPlaylistSummary,
} from '@/stores/ytmusic';
import YtMusicSettings from './YtMusicSettings.vue';

const music = useYtMusicStore();
const rootEl = ref<HTMLElement | null>(null);

// Self-contained dark dock popovers (zero light-mode theme leakage)
const activeDockMenu = ref<'none' | 'queue' | 'sleep'>('none');

const SLEEP_OPTIONS: Array<{ label: string; value: 0 | 'end-of-track' | number }> = [
  { label: '关闭定时', value: 0 },
  { label: '播完当前曲目', value: 'end-of-track' },
  { label: '15 分钟', value: 15 },
  { label: '30 分钟', value: 30 },
  { label: '45 分钟', value: 45 },
  { label: '60 分钟', value: 60 },
];

function selectSleepOption(val: 0 | 'end-of-track' | number) {
  music.setSleepTimer(val);
  activeDockMenu.value = 'none';
}

// Top-level navigation: Discover | Library (3-tier smart Favorites) | Settings
const activeTab = ref<'discover' | 'library' | 'settings'>('discover');
const lastNonSettingsTab = ref<'discover' | 'library'>('discover');

// Inside 'library': optional drill-down into a specific playlist or peeking local favorites
type OpenedPlaylistRef =
  | { kind: 'remote'; summary: YtChannelPlaylistSummary; sourceLabel: string }
  | { kind: 'imported'; playlist: YtPlaylist };

const openedPlaylist = ref<OpenedPlaylistRef | null>(null);
const peekLocalFavorites = ref(false);

const searchQuery = ref('');
const lastSearchKeyword = ref('');
const listFilterQuery = ref('');
const searching = ref(false);
const searchResults = ref<YtTrack[]>([]);
const hasSearched = ref(false);
const failedThumbs = ref<Record<string, boolean>>({});

// Smooth Pointer-Events scrubber state (with hover time preview)
const progressBarRef = ref<HTMLDivElement | null>(null);
const isScrubbing = ref(false);
const scrubTime = ref(0);
const hoverTime = ref<number | null>(null);
const hoverPercent = ref(0);

function isThumbOk(url?: string): boolean {
  return Boolean(url && !failedThumbs.value[url]);
}

function markThumbFailed(url?: string) {
  if (!url) return;
  failedThumbs.value = { ...failedThumbs.value, [url]: true };
}

watch(activeTab, (tab) => {
  listFilterQuery.value = '';
  window.dispatchEvent(
    new CustomEvent('zenlink:plugin-settings-state', {
      detail: { viewId: 'ytmusic', open: tab === 'settings' },
    })
  );
});

watch(
  () => music.librarySource,
  () => {
    peekLocalFavorites.value = false;
    if (openedPlaylist.value?.kind === 'remote') {
      openedPlaylist.value = null;
    }
  }
);

const HOT_QUERIES = ['周杰伦', '陈奕迅', 'Lofi Hip Hop', '久石让', 'City Pop', '林俊杰'];

const libraryBadgeCount = computed(() => {
  if (music.librarySource === 'cookie') return music.accountPlaylists.length;
  if (music.librarySource === 'channel') return music.channelPlaylists.length;
  return music.favorites.length;
});

const activeRemotePlaylists = computed<YtChannelPlaylistSummary[]>(() => {
  if (music.librarySource === 'cookie') return music.accountPlaylists;
  if (music.librarySource === 'channel') return music.channelPlaylists;
  return [];
});

const loadingLibraryPlaylists = computed(() =>
  music.librarySource === 'cookie' ? music.loadingAccountPlaylists : music.loadingChannel
);

const discoverTracks = computed<YtTrack[]>(() =>
  hasSearched.value ? searchResults.value : music.recommendedTracks
);

const openedPlaylistTracks = computed<YtTrack[]>(() => {
  const cur = openedPlaylist.value;
  if (!cur) return [];
  if (cur.kind === 'imported') return cur.playlist.tracks;
  return music.channelTracksMap[cur.summary.playlistId] || [];
});

const loadingOpenedPlaylist = computed(() => {
  const cur = openedPlaylist.value;
  return cur?.kind === 'remote' && music.loadingChannelPlaylistId === cur.summary.playlistId;
});

const filteredOpenedPlaylistTracks = computed<YtTrack[]>(() => {
  const q = listFilterQuery.value.trim().toLowerCase();
  if (!q) return openedPlaylistTracks.value;
  return openedPlaylistTracks.value.filter(
    (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
  );
});

const filteredLocalFavorites = computed<YtTrack[]>(() => {
  const q = listFilterQuery.value.trim().toLowerCase();
  if (!q) return music.favorites;
  return music.favorites.filter(
    (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q)
  );
});

const heroTrack = computed<YtTrack | null>(() => {
  return music.currentTrack || discoverTracks.value[0] || music.curatedTracks[0] || null;
});

const displayCurrentTime = computed(() => (isScrubbing.value ? scrubTime.value : music.currentTime));

const progressPercent = computed(() =>
  music.duration > 0 ? Math.max(0, Math.min(100, (displayCurrentTime.value / music.duration) * 100)) : 0
);

const bufferedPercent = computed(() =>
  music.duration > 0 ? Math.max(0, Math.min(100, (music.bufferedEnd / music.duration) * 100)) : 0
);

function calcRatioFromPointer(e: PointerEvent): number {
  const bar = progressBarRef.value;
  if (!bar) return 0;
  const rect = bar.getBoundingClientRect();
  return Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
}

function onProgressPointerDown(e: PointerEvent) {
  if (music.duration <= 0) return;
  const bar = progressBarRef.value;
  if (bar && typeof bar.setPointerCapture === 'function') {
    try {
      bar.setPointerCapture(e.pointerId);
    } catch {}
  }
  isScrubbing.value = true;
  const ratio = calcRatioFromPointer(e);
  scrubTime.value = ratio * music.duration;
  hoverPercent.value = ratio * 100;
  hoverTime.value = scrubTime.value;
}

function onProgressPointerMove(e: PointerEvent) {
  if (music.duration <= 0) return;
  const ratio = calcRatioFromPointer(e);
  hoverPercent.value = ratio * 100;
  hoverTime.value = ratio * music.duration;
  if (isScrubbing.value) {
    scrubTime.value = ratio * music.duration;
  }
}

function onProgressPointerUp(e: PointerEvent) {
  if (!isScrubbing.value) return;
  const bar = progressBarRef.value;
  if (bar && typeof bar.releasePointerCapture === 'function') {
    try {
      bar.releasePointerCapture(e.pointerId);
    } catch {}
  }
  const target = music.duration > 0 ? calcRatioFromPointer(e) * music.duration : 0;
  isScrubbing.value = false;
  music.seek(target);
}

function onProgressPointerLeave() {
  if (!isScrubbing.value) {
    hoverTime.value = null;
  }
}

function onVolumeInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value);
  if (!Number.isFinite(val)) return;
  music.setVolume(val);
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

async function handleSearch(q?: string) {
  const keyword = (q ?? searchQuery.value).trim();
  if (!keyword || searching.value) return;
  searchQuery.value = keyword;
  lastSearchKeyword.value = keyword;
  activeTab.value = 'discover';
  searching.value = true;
  try {
    searchResults.value = await music.searchTracks(keyword);
    hasSearched.value = true;
    if (searchResults.value.length === 0) {
      toast.info('未找到匹配曲目，请尝试更换关键词');
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '搜索失败，请稍后重试');
  } finally {
    searching.value = false;
  }
}

async function handleRefreshRecommendations() {
  const items = await music.fetchRecommendations(true);
  if (items.length > 0) {
    toast.success('已更新推荐曲目');
  }
}

async function handleRefreshLibrary() {
  if (music.librarySource === 'cookie') {
    const list = await music.fetchAccountPlaylists(true);
    if (list.length > 0) {
      toast.success(`已同步谷歌账号歌单 (${list.length} 个)`);
    }
  } else if (music.librarySource === 'channel' && music.savedChannel) {
    try {
      const res = await music.bindChannel(music.savedChannel);
      toast.success(`已同步「${res.channelTitle}」(${res.playlists.length} 个歌单)`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || '刷新用户歌单失败');
    }
  }
}

async function openRemotePlaylist(item: YtChannelPlaylistSummary) {
  listFilterQuery.value = '';
  openedPlaylist.value = {
    kind: 'remote',
    summary: item,
    sourceLabel:
      music.librarySource === 'cookie'
        ? music.accountTitle || '谷歌账号歌单'
        : music.channelTitle || music.savedChannel || '用户公开歌单',
  };
  try {
    await music.loadChannelPlaylistTracks(item);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || `加载歌单「${item.title}」失败`);
  }
}

function openImportedPlaylist(pl: YtPlaylist) {
  listFilterQuery.value = '';
  openedPlaylist.value = { kind: 'imported', playlist: pl };
}

function handleImportedFromSettings(playlistId: string) {
  const found = music.playlists.find((p) => p.id === playlistId);
  activeTab.value = 'library';
  peekLocalFavorites.value = false;
  if (found) {
    openedPlaylist.value = { kind: 'imported', playlist: found };
  }
}

function handleToggleFav(track: YtTrack) {
  const added = music.toggleFavorite(track);
  toast.success(added ? `已收藏「${track.title}」` : `已取消收藏「${track.title}」`);
}

function openSettingsPanel() {
  if (activeTab.value !== 'settings') {
    lastNonSettingsTab.value = activeTab.value;
    activeTab.value = 'settings';
  }
}

function onPluginSettingsToggle(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string }>)?.detail;
  if (detail?.viewId !== 'ytmusic') return;
  if (activeTab.value === 'settings') {
    activeTab.value = lastNonSettingsTab.value;
  } else {
    lastNonSettingsTab.value = activeTab.value;
    activeTab.value = 'settings';
  }
}

function onPlayerKeydown(e: KeyboardEvent) {
  if (!rootEl.value || rootEl.value.offsetParent === null) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (document.querySelector('[role="dialog"]:not([data-zen-window-shell="true"])')) return;
  const target = e.target as HTMLElement | null;
  const tag = (target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;

  if (e.code === 'Space' || e.key === ' ') {
    if (tag === 'button' || tag === 'a') return;
    e.preventDefault();
    music.togglePlay();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    if (e.shiftKey) music.prevTrack();
    else music.seek(Math.max(0, music.currentTime - 10));
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    if (e.shiftKey) music.nextTrack();
    else {
      const cap = music.duration > 0 ? music.duration : music.currentTime + 10;
      music.seek(Math.min(cap, music.currentTime + 10));
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    music.setVolume(music.volume + 0.05);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    music.setVolume(music.volume - 0.05);
  } else if (e.key.toLowerCase() === 'm') {
    e.preventDefault();
    music.toggleMute();
  } else if (e.key === 'Escape' && activeDockMenu.value !== 'none') {
    e.stopPropagation();
    activeDockMenu.value = 'none';
  }
}

onMounted(() => {
  void music.fetchCookieStatus();
  void music.fetchRecommendations();
  void music.syncBoundChannel();
  window.addEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
  window.addEventListener('keydown', onPlayerKeydown);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
  window.removeEventListener('keydown', onPlayerKeydown);
});
</script>

<template>
  <div
    ref="rootEl"
    class="relative flex-1 min-h-0 h-full flex flex-col overflow-hidden text-white select-none"
    style="background: linear-gradient(180deg, #17181d 0%, #101115 100%)"
  >
    <!-- Minimal Quiet Single-Row Top Bar (Matches Cinema's Native Studio Style) -->
    <header class="relative z-10 px-4 sm:px-5 pt-3 pb-2.5 border-b border-white/[0.07] flex flex-col md:flex-row md:items-center justify-between gap-2.5 shrink-0">
      <div class="flex items-center min-w-0 pr-24 md:pr-0">
        <nav class="inline-flex items-center gap-1 p-1 rounded-full bg-white/[0.05] overflow-x-auto scrollbar-none max-w-full">
          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-colors cursor-pointer"
            :class="
              activeTab === 'discover'
                ? 'bg-white text-zinc-950 font-semibold'
                : 'text-white/70 hover:text-white'
            "
            @click="activeTab = 'discover'; hasSearched = false"
          >
            <Sparkles class="size-3.5 shrink-0" />
            <span>发现</span>
          </button>

          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-colors cursor-pointer"
            :class="
              activeTab === 'library'
                ? 'bg-white text-zinc-950 font-semibold'
                : 'text-white/70 hover:text-white'
            "
            @click="activeTab = 'library'; openedPlaylist = null; peekLocalFavorites = false"
          >
            <Heart class="size-3.5 shrink-0" />
            <span>收藏</span>
            <span v-if="libraryBadgeCount > 0" class="text-[10px] font-mono tabular-nums opacity-70">
              {{ libraryBadgeCount }}
            </span>
          </button>
        </nav>
      </div>

      <!-- Integrated Search Pill (Embedded search button on right; clears top-right floating window controls on desktop) -->
      <form
        class="relative w-full md:w-56 lg:w-64 md:mr-[6.8rem] shrink-0"
        @submit.prevent="handleSearch()"
      >
        <input
          v-model="searchQuery"
          type="text"
          placeholder="搜索歌曲、歌手..."
          class="w-full h-8 pl-3.5 pr-14 rounded-full bg-white/[0.07] hover:bg-white/[0.1] focus:bg-white/[0.12] text-xs text-white placeholder:text-white/40 outline-none transition-colors"
        />
        <button
          v-if="searchQuery"
          type="button"
          aria-label="清空搜索"
          class="absolute right-8 top-1/2 -translate-y-1/2 size-4 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white/80 cursor-pointer transition-colors"
          @click="searchQuery = ''; hasSearched = false"
        >
          <X class="size-2.5" />
        </button>
        <button
          type="submit"
          class="absolute right-1 top-1/2 -translate-y-1/2 size-6 rounded-full bg-white/[0.1] hover:bg-white/[0.2] active:scale-95 text-white/85 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          title="搜索曲目"
          aria-label="搜索曲目"
        >
          <Loader2 v-if="searching" class="size-3 animate-spin" />
          <Search v-else class="size-3" />
        </button>
      </form>
    </header>

    <!-- Main Full-Width Content -->
    <section class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <!-- 1. Settings View -->
      <YtMusicSettings
        v-if="activeTab === 'settings'"
        @imported-playlist="handleImportedFromSettings"
        @open-library="activeTab = 'library'; openedPlaylist = null"
        @unbound-channel="openedPlaylist = null"
      />

      <!-- 2. Discover & Search View -->
      <div v-else-if="activeTab === 'discover'" class="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-5">
        <!-- Error Banner -->
        <div
          v-if="music.errorMsg"
          class="rounded-xl bg-rose-500/12 ring-1 ring-rose-400/25 text-rose-200 px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap"
        >
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <KeyRound class="size-4 text-rose-300 shrink-0" />
            <span class="text-xs leading-snug">{{ music.errorMsg }}</span>
          </div>
          <button
            type="button"
            class="h-7 px-3 rounded-full bg-white text-zinc-950 text-xs font-medium shrink-0 cursor-pointer hover:bg-white/90 transition-colors"
            @click="openSettingsPanel"
          >
            前往设置
          </button>
        </div>

        <!-- Calm Studio Now-Playing / Featured Hero Strip -->
        <div
          v-if="heroTrack && !hasSearched"
          class="relative rounded-2xl overflow-hidden bg-white/[0.04] ring-1 ring-white/[0.08] p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4"
        >
          <img
            v-if="isThumbOk(heroTrack.thumbnail)"
            :src="heroTrack.thumbnail"
            alt=""
            referrerpolicy="no-referrer"
            class="absolute inset-0 w-full h-full object-cover opacity-15 blur-3xl scale-125 pointer-events-none select-none"
            @error="markThumbFailed(heroTrack.thumbnail)"
          />
          <div class="absolute inset-0 bg-gradient-to-r from-[#14151a]/90 via-[#14151a]/70 to-[#14151a]/45 pointer-events-none" />

          <div class="relative z-10 size-20 sm:size-24 rounded-xl overflow-hidden bg-white/[0.06] shrink-0 shadow-xl ring-1 ring-white/15 flex items-center justify-center">
            <img
              v-if="isThumbOk(heroTrack.thumbnail)"
              :src="heroTrack.thumbnail"
              :alt="heroTrack.title"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover"
              @error="markThumbFailed(heroTrack.thumbnail)"
            />
            <Music v-else class="size-7 text-white/40" />
          </div>

          <div class="relative z-10 w-full sm:w-auto min-w-0 flex-1 space-y-1.5">
            <h3 class="text-base sm:text-lg font-semibold text-white truncate m-0 leading-snug">
              {{ heroTrack.title }}
            </h3>
            <p class="text-xs text-white/55 truncate m-0">
              {{ heroTrack.artist }} · {{ discoverTracks.length }} 首推荐曲目
            </p>
            <div class="flex items-center gap-2 pt-1.5 flex-nowrap overflow-x-auto scrollbar-none">
              <button
                type="button"
                class="h-8 px-4 rounded-full bg-white text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer hover:bg-white/90 active:scale-95 transition-all"
                @click="
                  music.currentTrack
                    ? music.togglePlay()
                    : music.playTrack(discoverTracks[0], discoverTracks)
                "
              >
                <Loader2 v-if="music.loadingTrack" class="size-3.5 animate-spin" />
                <Pause v-else-if="music.playing" class="size-3.5 fill-current" />
                <Play v-else class="size-3.5 fill-current ml-0.5" />
                <span>{{ music.playing ? '暂停' : music.currentTrack ? '继续播放' : '播放全部' }}</span>
              </button>
              <button
                type="button"
                class="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/90 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="music.shufflePlay(discoverTracks)"
              >
                <Shuffle class="size-3.5" />
                <span>随机播放</span>
              </button>
              <button
                type="button"
                class="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/85 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="discoverTracks[0] && music.playTrack(discoverTracks[0], discoverTracks)"
              >
                <ListMusic class="size-3.5" />
                <span>从头播放</span>
              </button>
            </div>
          </div>
        </div>

        <!-- Section Header + Hot Topic Pills -->
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0 shrink-0">
            <button
              v-if="hasSearched"
              type="button"
              class="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 cursor-pointer transition-colors"
              @click="hasSearched = false; searchQuery = ''"
            >
              <ArrowLeft class="size-3.5" />
              <span>返回</span>
            </button>
            <h4 class="text-xs font-medium text-white/60 m-0 truncate">
              <template v-if="hasSearched">搜索「{{ lastSearchKeyword || searchQuery }}」({{ searchResults.length }})</template>
              <template v-else>{{ music.recommendationsSource || 'YouTube Music 推荐' }}</template>
            </h4>
            <button
              v-if="!hasSearched"
              type="button"
              class="size-7 rounded-full bg-white/[0.06] hover:bg-white/[0.14] flex items-center justify-center text-white/70 hover:text-white shrink-0 cursor-pointer transition-colors"
              title="刷新推荐"
              aria-label="刷新推荐"
              :disabled="music.loadingRecs"
              @click="handleRefreshRecommendations"
            >
              <RefreshCw class="size-3.5" :class="{ 'animate-spin': music.loadingRecs }" />
            </button>
          </div>

          <div class="w-full sm:w-auto sm:flex-1 min-w-0 flex items-center sm:justify-end gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
            <button
              v-for="tag in HOT_QUERIES"
              :key="tag"
              type="button"
              class="shrink-0 whitespace-nowrap h-7 px-3 rounded-full text-xs bg-white/[0.06] text-white/70 hover:bg-white hover:text-zinc-950 transition-colors cursor-pointer"
              @click="handleSearch(tag)"
            >
              {{ tag }}
            </button>
          </div>
        </div>

        <div v-if="searching" class="py-20 flex flex-col items-center justify-center gap-2 text-xs text-white/55">
          <Loader2 class="size-6 animate-spin text-white/75" />
          <span>正在检索曲库...</span>
        </div>

        <div v-else-if="discoverTracks.length === 0" class="py-20 text-center text-xs text-white/45 space-y-2">
          <Music class="size-8 mx-auto opacity-30" />
          <div>暂无曲目，请尝试搜索歌曲或歌手</div>
        </div>

        <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-1.5 pb-2">
          <div
            v-for="(track, idx) in discoverTracks"
            :key="track.videoId"
            class="group flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors cursor-pointer"
            :class="
              music.currentTrack?.videoId === track.videoId
                ? 'bg-white/[0.1] ring-1 ring-white/15'
                : 'hover:bg-white/[0.05]'
            "
            @click="music.playOrToggleTrack(track, discoverTracks)"
          >
            <div class="w-5 text-center shrink-0">
              <span
                v-if="music.currentTrack?.videoId === track.videoId && music.playing"
                class="inline-flex items-end justify-center gap-[2px] h-3.5"
              >
                <span class="w-[2px] h-2 bg-rose-400 rounded-full animate-pulse" />
                <span class="w-[2px] h-3.5 bg-rose-400 rounded-full animate-pulse [animation-delay:120ms]" />
                <span class="w-[2px] h-2.5 bg-rose-400 rounded-full animate-pulse [animation-delay:240ms]" />
              </span>
              <span v-else class="text-[11px] font-mono tabular-nums text-white/35">
                {{ String(idx + 1).padStart(2, '0') }}
              </span>
            </div>

            <div class="relative size-11 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
              <img
                v-if="isThumbOk(track.thumbnail)"
                :src="track.thumbnail"
                :alt="track.title"
                referrerpolicy="no-referrer"
                class="w-full h-full object-cover"
                loading="lazy"
                @error="markThumbFailed(track.thumbnail)"
              />
              <Music v-else class="size-4 text-white/35" />
              <div
                class="absolute inset-0 bg-black/45 flex items-center justify-center transition-opacity"
                :class="music.currentTrack?.videoId === track.videoId ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
              >
                <Loader2 v-if="music.currentTrack?.videoId === track.videoId && music.loadingTrack" class="size-4 text-white animate-spin" />
                <Pause v-else-if="music.currentTrack?.videoId === track.videoId && music.playing" class="size-4 text-white fill-current" />
                <Play v-else class="size-4 text-white fill-current ml-0.5" />
              </div>
            </div>

            <div class="min-w-0 flex-1">
              <div
                class="text-xs font-medium truncate"
                :class="music.currentTrack?.videoId === track.videoId ? 'text-white' : 'text-white/90'"
              >
                {{ track.title }}
              </div>
              <div class="text-[11px] text-white/45 truncate mt-0.5">{{ track.artist }}</div>
            </div>

            <span v-if="track.durationText" class="text-[11px] font-mono tabular-nums text-white/40 shrink-0">
              {{ track.durationText }}
            </span>

            <button
              type="button"
              class="size-7 rounded-full flex items-center justify-center shrink-0 text-white/50 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
              title="下一首播放"
              aria-label="下一首播放"
              @click.stop="music.addToQueueNext(track)"
            >
              <ListPlus class="size-3.5" />
            </button>

            <button
              type="button"
              class="size-7 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              :class="music.isFavorite(track.videoId) ? 'text-rose-400' : 'text-white/40 hover:text-white'"
              :title="music.isFavorite(track.videoId) ? '取消收藏' : '收藏'"
              @click.stop="handleToggleFav(track)"
            >
              <Heart class="size-3.5" :class="music.isFavorite(track.videoId) ? 'fill-current' : ''" />
            </button>
          </div>
        </div>
      </div>

      <!-- 3. Smart 3-Tier Library / Favorites View -->
      <div v-else class="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-5">
        <!-- 3A. Opened Playlist Detail View -->
        <template v-if="openedPlaylist">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <button
                type="button"
                class="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="openedPlaylist = null; listFilterQuery = ''"
              >
                <ArrowLeft class="size-3.5" />
                <span>返回收藏</span>
              </button>
              <span class="text-xs text-white/45 truncate">
                {{ openedPlaylist.kind === 'remote' ? openedPlaylist.sourceLabel : '已导入歌单' }}
              </span>
            </div>

            <div class="flex items-center gap-2">
              <div v-if="openedPlaylistTracks.length > 6" class="relative w-full sm:w-48">
                <Search class="size-3 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="listFilterQuery"
                  type="text"
                  placeholder="筛选歌单曲目..."
                  class="w-full h-7 pl-7 pr-6 rounded-full bg-white/[0.07] text-[11px] text-white placeholder:text-white/35 outline-none focus:bg-white/[0.11]"
                />
                <button
                  v-if="listFilterQuery"
                  type="button"
                  aria-label="清空筛选"
                  class="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 rounded-full hover:bg-white/15 flex items-center justify-center text-white/60 cursor-pointer"
                  @click="listFilterQuery = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
              <button
                v-if="openedPlaylist.kind === 'remote'"
                type="button"
                class="size-7 rounded-full bg-white/[0.06] hover:bg-white/[0.14] flex items-center justify-center text-white/75 hover:text-white shrink-0 cursor-pointer transition-colors"
                title="刷新歌单曲目"
                :disabled="loadingOpenedPlaylist"
                @click="music.loadChannelPlaylistTracks(openedPlaylist.summary, true)"
              >
                <RefreshCw class="size-3.5" :class="{ 'animate-spin': loadingOpenedPlaylist }" />
              </button>
            </div>
          </div>

          <!-- Playlist Header Card -->
          <div class="rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] p-4 flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <div class="size-20 sm:size-24 rounded-xl overflow-hidden bg-white/[0.06] shrink-0 ring-1 ring-white/10 flex items-center justify-center">
              <img
                v-if="
                  openedPlaylist.kind === 'remote'
                    ? isThumbOk(openedPlaylist.summary.thumbnail)
                    : isThumbOk(openedPlaylist.playlist.tracks[0]?.thumbnail)
                "
                :src="
                  openedPlaylist.kind === 'remote'
                    ? openedPlaylist.summary.thumbnail
                    : openedPlaylist.playlist.tracks[0]?.thumbnail
                "
                :alt="openedPlaylist.kind === 'remote' ? openedPlaylist.summary.title : openedPlaylist.playlist.title"
                referrerpolicy="no-referrer"
                class="w-full h-full object-cover"
                @error="
                  markThumbFailed(
                    openedPlaylist.kind === 'remote'
                      ? openedPlaylist.summary.thumbnail
                      : openedPlaylist.playlist.tracks[0]?.thumbnail
                  )
                "
              />
              <ListMusic v-else class="size-7 text-white/35" />
            </div>
            <div class="min-w-0 flex-1 space-y-1.5">
              <h3 class="text-base sm:text-lg font-semibold text-white truncate m-0">
                {{ openedPlaylist.kind === 'remote' ? openedPlaylist.summary.title : openedPlaylist.playlist.title }}
              </h3>
              <p class="text-xs text-white/50 m-0">
                {{ openedPlaylistTracks.length }} 首曲目
                <template v-if="openedPlaylist.kind === 'remote' && openedPlaylist.summary.trackCountText">
                  · {{ openedPlaylist.summary.trackCountText }}
                </template>
              </p>
              <div v-if="openedPlaylistTracks.length > 0" class="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  class="h-8 px-4 rounded-full bg-white text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-white/90 transition-colors"
                  @click="music.playTrack(openedPlaylistTracks[0], openedPlaylistTracks)"
                >
                  <Play class="size-3.5 fill-current ml-0.5" />
                  <span>播放全部</span>
                </button>
                <button
                  type="button"
                  class="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/90 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  @click="music.shufflePlay(openedPlaylistTracks)"
                >
                  <Shuffle class="size-3.5" />
                  <span>随机播放</span>
                </button>
              </div>
            </div>
          </div>

          <div v-if="loadingOpenedPlaylist" class="py-16 flex flex-col items-center justify-center gap-2 text-xs text-white/55">
            <Loader2 class="size-6 animate-spin text-white/75" />
            <span>正在加载歌单曲目...</span>
          </div>

          <div v-else-if="filteredOpenedPlaylistTracks.length === 0" class="py-16 text-center text-xs text-white/45 space-y-2">
            <Music class="size-8 mx-auto opacity-30" />
            <div>{{ listFilterQuery ? `未匹配到「${listFilterQuery}」` : '该歌单暂无可播放曲目，可点击右上角刷新重试' }}</div>
          </div>

          <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-1.5 pb-2">
            <div
              v-for="(track, idx) in filteredOpenedPlaylistTracks"
              :key="track.videoId"
              class="group flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors cursor-pointer"
              :class="
                music.currentTrack?.videoId === track.videoId
                  ? 'bg-white/[0.1] ring-1 ring-white/15'
                  : 'hover:bg-white/[0.05]'
              "
              @click="music.playOrToggleTrack(track, filteredOpenedPlaylistTracks)"
            >
              <div class="w-5 text-center shrink-0">
                <span
                  v-if="music.currentTrack?.videoId === track.videoId && music.playing"
                  class="inline-flex items-end justify-center gap-[2px] h-3.5"
                >
                  <span class="w-[2px] h-2 bg-rose-400 rounded-full animate-pulse" />
                  <span class="w-[2px] h-3.5 bg-rose-400 rounded-full animate-pulse [animation-delay:120ms]" />
                  <span class="w-[2px] h-2.5 bg-rose-400 rounded-full animate-pulse [animation-delay:240ms]" />
                </span>
                <span v-else class="text-[11px] font-mono tabular-nums text-white/35">
                  {{ String(idx + 1).padStart(2, '0') }}
                </span>
              </div>
              <div class="relative size-11 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                <img
                  v-if="isThumbOk(track.thumbnail)"
                  :src="track.thumbnail"
                  :alt="track.title"
                  referrerpolicy="no-referrer"
                  class="w-full h-full object-cover"
                  loading="lazy"
                  @error="markThumbFailed(track.thumbnail)"
                />
                <Music v-else class="size-4 text-white/35" />
                <div
                  class="absolute inset-0 bg-black/45 flex items-center justify-center transition-opacity"
                  :class="music.currentTrack?.videoId === track.videoId ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                >
                  <Loader2 v-if="music.currentTrack?.videoId === track.videoId && music.loadingTrack" class="size-4 text-white animate-spin" />
                  <Pause v-else-if="music.currentTrack?.videoId === track.videoId && music.playing" class="size-4 text-white fill-current" />
                  <Play v-else class="size-4 text-white fill-current ml-0.5" />
                </div>
              </div>
              <div class="min-w-0 flex-1">
                <div class="text-xs font-medium text-white/90 truncate">{{ track.title }}</div>
                <div class="text-[11px] text-white/45 truncate mt-0.5">{{ track.artist }}</div>
              </div>
              <span v-if="track.durationText" class="text-[11px] font-mono tabular-nums text-white/40 shrink-0">
                {{ track.durationText }}
              </span>
              <button
                type="button"
                class="size-7 rounded-full flex items-center justify-center shrink-0 text-white/50 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                title="下一首播放"
                @click.stop="music.addToQueueNext(track)"
              >
                <ListPlus class="size-3.5" />
              </button>
              <button
                type="button"
                class="size-7 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                :class="music.isFavorite(track.videoId) ? 'text-rose-400' : 'text-white/40 hover:text-white'"
                :title="music.isFavorite(track.videoId) ? '取消收藏' : '收藏'"
                @click.stop="handleToggleFav(track)"
              >
                <Heart class="size-3.5" :class="music.isFavorite(track.videoId) ? 'fill-current' : ''" />
              </button>
            </div>
          </div>
        </template>

        <!-- 3B. Tier 1 (Google Cookie Account Playlists) & Tier 2 (Bound Username Public Playlists) -->
        <template v-else-if="(music.librarySource === 'cookie' || music.librarySource === 'channel') && !peekLocalFavorites">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-2 min-w-0">
              <h3 class="text-sm font-semibold text-white m-0 truncate">
                {{ music.librarySource === 'cookie' ? '账号歌单' : '公开歌单' }}
              </h3>
              <span class="px-2 py-0.5 rounded-full bg-white/[0.08] text-[11px] text-white/75 inline-flex items-center gap-1 max-w-[180px] truncate">
                <KeyRound v-if="music.librarySource === 'cookie'" class="size-2.5 text-amber-300 shrink-0" />
                <User v-else class="size-2.5 text-white/65 shrink-0" />
                <span class="truncate">
                  {{
                    music.librarySource === 'cookie'
                      ? music.accountTitle || '谷歌 Cookie 账号'
                      : music.channelTitle || music.savedChannel
                  }}
                </span>
              </span>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button
                v-if="music.favorites.length > 0"
                type="button"
                class="h-7 px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.13] text-xs text-white/75 hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                @click="peekLocalFavorites = true"
              >
                <Heart class="size-3 text-rose-400" />
                <span>本地收藏 ({{ music.favorites.length }})</span>
              </button>
              <button
                type="button"
                class="size-7 rounded-full bg-white/[0.06] hover:bg-white/[0.14] flex items-center justify-center text-white/75 hover:text-white cursor-pointer transition-colors"
                title="同步歌单"
                aria-label="同步歌单"
                :disabled="loadingLibraryPlaylists"
                @click="handleRefreshLibrary"
              >
                <RefreshCw class="size-3.5" :class="{ 'animate-spin': loadingLibraryPlaylists }" />
              </button>
            </div>
          </div>

          <!-- Loading Skeleton -->
          <div
            v-if="loadingLibraryPlaylists && activeRemotePlaylists.length === 0"
            class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5"
          >
            <div v-for="n in 10" :key="n" class="space-y-2">
              <div class="aspect-square rounded-xl bg-white/[0.06] animate-pulse" />
              <div class="h-3 w-3/4 rounded bg-white/[0.06] animate-pulse" />
            </div>
          </div>

          <!-- Empty / Cookie Sync Failed State -->
          <div
            v-else-if="activeRemotePlaylists.length === 0"
            class="rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.08] py-14 px-4 text-center space-y-3"
          >
            <ListMusic class="size-8 mx-auto text-white/30" />
            <div class="text-xs text-white/70 max-w-md mx-auto leading-relaxed">
              {{
                music.librarySource === 'cookie'
                  ? music.accountError || '尚未获取到该谷歌账号的歌单，请检查网络或确认 Cookie 未过期'
                  : '未获取到该用户的公开歌单，请检查用户名或在设置中重新同步'
              }}
            </div>
            <div class="flex items-center justify-center gap-2 flex-wrap pt-1">
              <button
                type="button"
                class="h-8 px-4 rounded-full bg-white text-zinc-950 text-xs font-medium cursor-pointer hover:bg-white/90 transition-colors"
                @click="handleRefreshLibrary"
              >
                重试同步
              </button>
              <button
                type="button"
                class="h-8 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/85 cursor-pointer transition-colors"
                @click="openSettingsPanel"
              >
                检查设置
              </button>
              <button
                type="button"
                class="h-8 px-3.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-xs text-white/75 cursor-pointer transition-colors"
                @click="peekLocalFavorites = true"
              >
                查看本地收藏 ({{ music.favorites.length }})
              </button>
            </div>
          </div>

          <!-- Modern Square Cover Playlist Grid -->
          <div v-else class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-3.5 gap-y-4">
            <div
              v-for="item in activeRemotePlaylists"
              :key="item.playlistId"
              class="group cursor-pointer flex flex-col gap-2"
              @click="openRemotePlaylist(item)"
            >
              <div class="relative aspect-square rounded-xl overflow-hidden bg-white/[0.05] ring-1 ring-white/[0.08] group-hover:ring-white/25 transition-all flex items-center justify-center">
                <img
                  v-if="isThumbOk(item.thumbnail)"
                  :src="item.thumbnail"
                  :alt="item.title"
                  referrerpolicy="no-referrer"
                  loading="lazy"
                  class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  @error="markThumbFailed(item.thumbnail)"
                />
                <div v-else class="flex flex-col items-center justify-center gap-1 text-white/35">
                  <Heart v-if="item.playlistId === 'LM' || item.playlistId === 'LL'" class="size-8 text-rose-400/80 fill-current" />
                  <ListMusic v-else class="size-8" />
                </div>

                <div class="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
                  <span class="size-10 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-lg">
                    <Play class="size-4 fill-current ml-0.5" />
                  </span>
                </div>
              </div>
              <div class="min-w-0 px-0.5">
                <div class="text-xs font-medium text-white/90 group-hover:text-white truncate transition-colors" :title="item.title">
                  {{ item.title }}
                </div>
                <div v-if="item.trackCountText" class="text-[11px] text-white/45 truncate mt-0.5">
                  {{ item.trackCountText }}
                </div>
              </div>
            </div>
          </div>

          <!-- Imported URL Playlists Section (if any) -->
          <div v-if="music.playlists.length > 0" class="pt-3 border-t border-white/[0.07] space-y-3">
            <div class="text-xs font-medium text-white/55">已导入的链接歌单 ({{ music.playlists.length }})</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              <div
                v-for="pl in music.playlists"
                :key="pl.id"
                class="group rounded-xl bg-white/[0.04] hover:bg-white/[0.08] ring-1 ring-white/[0.07] p-2.5 flex items-center gap-3 cursor-pointer transition-colors"
                @click="openImportedPlaylist(pl)"
              >
                <div class="size-11 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                  <img
                    v-if="isThumbOk(pl.tracks[0]?.thumbnail)"
                    :src="pl.tracks[0].thumbnail"
                    :alt="pl.title"
                    referrerpolicy="no-referrer"
                    class="w-full h-full object-cover"
                    @error="markThumbFailed(pl.tracks[0].thumbnail)"
                  />
                  <ListMusic v-else class="size-4 text-white/40" />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-medium text-white truncate">{{ pl.title }}</div>
                  <div class="text-[11px] text-white/45 mt-0.5">{{ pl.tracks.length }} 首曲目</div>
                </div>
                <button
                  type="button"
                  class="size-7 rounded-full hover:bg-white/10 text-white/40 hover:text-rose-300 flex items-center justify-center shrink-0 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  title="删除歌单"
                  @click.stop="music.removePlaylist(pl.id)"
                >
                  <X class="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- 3C. Tier 3 (Local Favorites Fallback) or Peeking Local Favorites -->
        <template v-else>
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <button
                v-if="peekLocalFavorites && music.librarySource !== 'local'"
                type="button"
                class="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 cursor-pointer transition-colors"
                @click="peekLocalFavorites = false"
              >
                <ArrowLeft class="size-3.5" />
                <span>返回歌单</span>
              </button>
              <h3 class="text-sm font-semibold text-white m-0 truncate">
                本地收藏 ({{ music.favorites.length }})
              </h3>
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <div v-if="music.favorites.length > 6" class="relative w-full sm:w-48">
                <Search class="size-3 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="listFilterQuery"
                  type="text"
                  placeholder="筛选收藏歌曲..."
                  class="w-full h-7 pl-7 pr-6 rounded-full bg-white/[0.07] text-[11px] text-white placeholder:text-white/35 outline-none focus:bg-white/[0.11]"
                />
                <button
                  v-if="listFilterQuery"
                  type="button"
                  aria-label="清空筛选"
                  class="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 rounded-full hover:bg-white/15 flex items-center justify-center text-white/60 cursor-pointer"
                  @click="listFilterQuery = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>

              <button
                v-if="music.librarySource === 'local'"
                type="button"
                class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white/80 hover:text-white inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="openSettingsPanel"
              >
                <SlidersHorizontal class="size-3" />
                <span>绑定 Cookie / 账号歌单</span>
              </button>
            </div>
          </div>

          <div v-if="music.favorites.length > 0" class="flex items-center gap-2">
            <button
              type="button"
              class="h-8 px-4 rounded-full bg-white text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-white/90 transition-colors"
              @click="music.playTrack(filteredLocalFavorites[0], filteredLocalFavorites)"
            >
              <Play class="size-3.5 fill-current ml-0.5" />
              <span>播放全部</span>
            </button>
            <button
              type="button"
              class="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/90 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              @click="music.shufflePlay(filteredLocalFavorites)"
            >
              <Shuffle class="size-3.5" />
              <span>随机播放</span>
            </button>
          </div>

          <div
            v-if="filteredLocalFavorites.length === 0"
            class="rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.07] py-16 px-4 text-center space-y-2.5"
          >
            <Heart class="size-8 mx-auto text-white/25" />
            <div class="text-xs text-white/55">
              {{ listFilterQuery ? `没有匹配「${listFilterQuery}」的收藏曲目` : '还没有本地收藏歌曲，点击曲目红心即可加入收藏' }}
            </div>
            <div v-if="!listFilterQuery && music.librarySource === 'local'" class="text-[11px] text-white/35">
              也可以在右上角设置中登录谷歌 Cookie 或绑定 YouTube 用户名，自动同步账号歌单
            </div>
          </div>

          <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-1.5 pb-2">
            <div
              v-for="(track, idx) in filteredLocalFavorites"
              :key="track.videoId"
              class="group flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors cursor-pointer"
              :class="
                music.currentTrack?.videoId === track.videoId
                  ? 'bg-white/[0.1] ring-1 ring-white/15'
                  : 'hover:bg-white/[0.05]'
              "
              @click="music.playOrToggleTrack(track, filteredLocalFavorites)"
            >
              <div class="w-5 text-center shrink-0">
                <span
                  v-if="music.currentTrack?.videoId === track.videoId && music.playing"
                  class="inline-flex items-end justify-center gap-[2px] h-3.5"
                >
                  <span class="w-[2px] h-2 bg-rose-400 rounded-full animate-pulse" />
                  <span class="w-[2px] h-3.5 bg-rose-400 rounded-full animate-pulse [animation-delay:120ms]" />
                  <span class="w-[2px] h-2.5 bg-rose-400 rounded-full animate-pulse [animation-delay:240ms]" />
                </span>
                <span v-else class="text-[11px] font-mono tabular-nums text-white/35">
                  {{ String(idx + 1).padStart(2, '0') }}
                </span>
              </div>
              <div class="relative size-11 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                <img
                  v-if="isThumbOk(track.thumbnail)"
                  :src="track.thumbnail"
                  :alt="track.title"
                  referrerpolicy="no-referrer"
                  class="w-full h-full object-cover"
                  loading="lazy"
                  @error="markThumbFailed(track.thumbnail)"
                />
                <Music v-else class="size-4 text-white/35" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="text-xs font-medium text-white/90 truncate">{{ track.title }}</div>
                <div class="text-[11px] text-white/45 truncate mt-0.5">{{ track.artist }}</div>
              </div>
              <span v-if="track.durationText" class="text-[11px] font-mono tabular-nums text-white/40 shrink-0">
                {{ track.durationText }}
              </span>
              <button
                type="button"
                class="size-7 rounded-full flex items-center justify-center shrink-0 text-white/50 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                title="下一首播放"
                @click.stop="music.addToQueueNext(track)"
              >
                <ListPlus class="size-3.5" />
              </button>
              <button
                type="button"
                class="size-7 rounded-full flex items-center justify-center shrink-0 text-rose-400 cursor-pointer"
                title="取消收藏"
                @click.stop="handleToggleFav(track)"
              >
                <Heart class="size-3.5 fill-current" />
              </button>
            </div>
          </div>

          <!-- Imported URL Playlists Section -->
          <div v-if="music.playlists.length > 0" class="pt-3 border-t border-white/[0.07] space-y-3">
            <div class="text-xs font-medium text-white/55">已导入的链接歌单 ({{ music.playlists.length }})</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              <div
                v-for="pl in music.playlists"
                :key="pl.id"
                class="group rounded-xl bg-white/[0.04] hover:bg-white/[0.08] ring-1 ring-white/[0.07] p-2.5 flex items-center gap-3 cursor-pointer transition-colors"
                @click="openImportedPlaylist(pl)"
              >
                <div class="size-11 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                  <img
                    v-if="isThumbOk(pl.tracks[0]?.thumbnail)"
                    :src="pl.tracks[0].thumbnail"
                    :alt="pl.title"
                    referrerpolicy="no-referrer"
                    class="w-full h-full object-cover"
                    @error="markThumbFailed(pl.tracks[0].thumbnail)"
                  />
                  <ListMusic v-else class="size-4 text-white/40" />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-medium text-white truncate">{{ pl.title }}</div>
                  <div class="text-[11px] text-white/45 mt-0.5">{{ pl.tracks.length }} 首曲目</div>
                </div>
                <button
                  type="button"
                  class="size-7 rounded-full hover:bg-white/10 text-white/40 hover:text-rose-300 flex items-center justify-center shrink-0 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  title="删除歌单"
                  @click.stop="music.removePlaylist(pl.id)"
                >
                  <X class="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        </template>
      </div>
    </section>

    <!-- Click-Outside Backdrop for Self-Contained Dark Dock Menus -->
    <div
      v-if="activeDockMenu !== 'none'"
      class="fixed inset-0 z-20"
      @click="activeDockMenu = 'none'"
    />

    <!-- Persistent Modern Studio Bottom Player Dock -->
    <footer class="relative z-30 px-3.5 sm:px-5 py-2.5 border-t border-white/[0.08] bg-[#14151a]/95 backdrop-blur-xl flex flex-col sm:flex-row items-center gap-2 sm:gap-4 shrink-0">
      <!-- Track Info + Mobile Compact Controls -->
      <div class="flex items-center justify-between gap-2 w-full sm:w-60 min-w-0 shrink-0">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="size-9 sm:size-10 rounded-lg overflow-hidden bg-white/[0.07] shrink-0 flex items-center justify-center ring-1 ring-white/10">
            <img
              v-if="isThumbOk(music.currentTrack?.thumbnail)"
              :src="music.currentTrack!.thumbnail"
              :alt="music.currentTrack!.title"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover"
              @error="markThumbFailed(music.currentTrack!.thumbnail)"
            />
            <Music v-else class="size-4 text-white/40" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-xs font-medium text-white truncate">
              {{ music.currentTrack?.title || '未在播放' }}
            </div>
            <div class="text-[11px] text-white/45 truncate">
              {{ music.errorMsg || music.currentTrack?.artist || '选择歌曲开始播放' }}
            </div>
          </div>
          <button
            v-if="music.currentTrack"
            type="button"
            class="hidden sm:flex size-7 rounded-full hover:bg-white/10 items-center justify-center shrink-0 transition-colors cursor-pointer"
            :class="music.isFavorite(music.currentTrack.videoId) ? 'text-rose-400' : 'text-white/40 hover:text-white'"
            :title="music.isFavorite(music.currentTrack.videoId) ? '取消收藏' : '收藏'"
            @click="handleToggleFav(music.currentTrack)"
          >
            <Heart class="size-3.5" :class="music.isFavorite(music.currentTrack.videoId) ? 'fill-current' : ''" />
          </button>
        </div>

        <!-- Mobile-only Inline Controls -->
        <div class="flex sm:hidden items-center gap-1 shrink-0">
          <button
            type="button"
            class="h-7 px-1.5 rounded-full hover:bg-white/10 flex items-center gap-0.5 text-white/70 cursor-pointer transition-colors"
            title="播放队列"
            aria-label="播放队列"
            @click.stop="activeDockMenu = activeDockMenu === 'queue' ? 'none' : 'queue'"
          >
            <ListMusic class="size-3.5 shrink-0" />
            <span class="text-[10px] font-mono tabular-nums">{{ music.queue.length }}</span>
          </button>
          <button
            type="button"
            class="h-7 px-1.5 rounded-full hover:bg-white/10 flex items-center gap-0.5 cursor-pointer transition-colors"
            :class="music.sleepMode !== 'off' ? 'text-white bg-white/15' : 'text-white/70'"
            title="睡眠定时"
            aria-label="睡眠定时"
            @click.stop="activeDockMenu = activeDockMenu === 'sleep' ? 'none' : 'sleep'"
          >
            <Moon class="size-3.5 shrink-0" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-white/10 flex items-center justify-center text-white cursor-pointer"
            title="上一曲"
            @click="music.prevTrack()"
          >
            <SkipBack class="size-3.5 fill-current" />
          </button>
          <button
            type="button"
            class="size-8 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow active:scale-95 transition-transform cursor-pointer"
            :title="music.playing ? '暂停' : '播放'"
            @click="music.togglePlay()"
          >
            <Loader2 v-if="music.loadingTrack" class="size-3.5 animate-spin" />
            <Pause v-else-if="music.playing" class="size-3.5 fill-current" />
            <Play v-else class="size-3.5 fill-current ml-0.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-white/10 flex items-center justify-center text-white cursor-pointer"
            title="下一曲"
            @click="music.nextTrack()"
          >
            <SkipForward class="size-3.5 fill-current" />
          </button>
        </div>
      </div>

      <!-- Center Controls (Desktop) & Pointer-Events Scrubber -->
      <div class="flex-1 w-full flex flex-col items-center gap-1 min-w-0">
        <div class="hidden sm:flex items-center gap-3">
          <button
            type="button"
            class="size-7 rounded-full hover:bg-white/10 flex items-center justify-center text-white/60 hover:text-white cursor-pointer transition-colors"
            :title="music.repeatMode === 'one' ? '单曲循环' : music.repeatMode === 'shuffle' ? '随机播放' : '列表循环'"
            @click="music.cycleRepeatMode()"
          >
            <Repeat1 v-if="music.repeatMode === 'one'" class="size-3.5 text-white" />
            <Shuffle v-else-if="music.repeatMode === 'shuffle'" class="size-3.5 text-white" />
            <Repeat v-else class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-white/10 flex items-center justify-center text-white cursor-pointer transition-colors"
            title="上一曲 (Shift+←)"
            @click="music.prevTrack()"
          >
            <SkipBack class="size-4 fill-current" />
          </button>
          <button
            type="button"
            class="size-9 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow hover:bg-white/90 active:scale-95 transition-all cursor-pointer"
            :title="music.playing ? '暂停 (Space)' : '播放 (Space)'"
            @click="music.togglePlay()"
          >
            <Loader2 v-if="music.loadingTrack" class="size-4 animate-spin" />
            <Pause v-else-if="music.playing" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current ml-0.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-white/10 flex items-center justify-center text-white cursor-pointer transition-colors"
            title="下一曲 (Shift+→)"
            @click="music.nextTrack()"
          >
            <SkipForward class="size-4 fill-current" />
          </button>
        </div>

        <div class="w-full max-w-md flex items-center gap-2 text-[10px] font-mono tabular-nums text-white/50">
          <span class="w-9 text-right shrink-0">{{ formatTime(displayCurrentTime) }}</span>
          <div
            ref="progressBarRef"
            class="relative flex-1 h-4 flex items-center cursor-pointer group/scrubber touch-none"
            @pointerdown="onProgressPointerDown"
            @pointermove="onProgressPointerMove"
            @pointerup="onProgressPointerUp"
            @pointercancel="onProgressPointerUp"
            @pointerleave="onProgressPointerLeave"
          >
            <div
              v-if="hoverTime !== null && music.duration > 0"
              class="pointer-events-none absolute -top-6 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/85 border border-white/12 text-[10px] font-mono tabular-nums text-white whitespace-nowrap shadow"
              :style="{ left: `${Math.max(4, Math.min(96, hoverPercent))}%` }"
            >
              {{ formatTime(hoverTime) }}
            </div>
            <div class="relative w-full h-1 group-hover/scrubber:h-1.5 rounded-full bg-white/15 transition-all">
              <div
                class="absolute inset-y-0 left-0 rounded-full bg-white/25"
                :style="{ width: `${bufferedPercent}%` }"
              />
              <div
                class="absolute inset-y-0 left-0 rounded-full bg-white"
                :style="{ width: `${progressPercent}%` }"
              />
              <div
                v-if="music.duration > 0"
                class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-2.5 rounded-full bg-white shadow transition-opacity"
                :class="isScrubbing ? 'opacity-100 scale-110' : 'opacity-0 group-hover/scrubber:opacity-100'"
                :style="{ left: `${progressPercent}%` }"
              />
            </div>
          </div>
          <span class="w-9 shrink-0">{{ formatTime(music.duration) }}</span>
        </div>
      </div>

      <!-- Desktop Right Controls: Queue, Sleep Timer & Volume -->
      <div class="hidden sm:flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          class="h-7 px-2.5 rounded-full inline-flex items-center gap-1 text-[11px] transition-colors cursor-pointer"
          :class="
            activeDockMenu === 'queue'
              ? 'bg-white text-zinc-950 font-medium'
              : 'text-white/70 hover:text-white hover:bg-white/10'
          "
          title="播放队列"
          aria-label="播放队列"
          @click.stop="activeDockMenu = activeDockMenu === 'queue' ? 'none' : 'queue'"
        >
          <ListMusic class="size-3.5 shrink-0" />
          <span class="font-mono tabular-nums">{{ music.queue.length }}</span>
        </button>

        <button
          type="button"
          class="h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] transition-colors cursor-pointer"
          :class="
            music.sleepMode !== 'off' || activeDockMenu === 'sleep'
              ? 'bg-white text-zinc-950 font-medium'
              : 'text-white/70 hover:text-white hover:bg-white/10'
          "
          :title="music.sleepLabel ? `睡眠定时：${music.sleepLabel}` : '睡眠定时'"
          aria-label="睡眠定时"
          @click.stop="activeDockMenu = activeDockMenu === 'sleep' ? 'none' : 'sleep'"
        >
          <Moon class="size-3.5 shrink-0" />
          <span v-if="music.sleepLabel" class="font-mono tabular-nums whitespace-nowrap">{{ music.sleepLabel }}</span>
        </button>

        <div class="flex items-center gap-1.5 w-24 ml-1">
          <button
            type="button"
            class="size-7 rounded-full hover:bg-white/10 flex items-center justify-center text-white/70 hover:text-white cursor-pointer shrink-0 transition-colors"
            :title="music.muted || music.volume === 0 ? '取消静音 (M)' : '静音 (M)'"
            :aria-label="music.muted || music.volume === 0 ? '取消静音' : '静音'"
            @click="music.toggleMute()"
          >
            <VolumeX v-if="music.muted || music.volume === 0" class="size-3.5 text-rose-400" />
            <Volume2 v-else class="size-3.5" />
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.02"
            :value="music.muted ? 0 : music.volume"
            aria-label="音量"
            class="w-16 h-1 accent-white cursor-pointer opacity-80 hover:opacity-100"
            @input="onVolumeInput"
          />
        </div>
      </div>

      <!-- Self-Contained Floating Play Queue Panel -->
      <div
        v-if="activeDockMenu === 'queue'"
        class="absolute right-3 sm:right-5 bottom-[calc(100%+8px)] z-40 w-72 sm:w-80 rounded-xl bg-[#18191e] border border-white/15 p-2.5 text-white shadow-2xl shadow-black/70 space-y-2"
        @click.stop
      >
        <div class="flex items-center justify-between px-1">
          <span class="text-xs font-medium text-white/85">播放队列 ({{ music.queue.length }})</span>
          <button
            v-if="music.queue.length > 1"
            type="button"
            class="text-[11px] text-white/50 hover:text-rose-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="music.clearUpcomingQueue()"
          >
            <Trash2 class="size-3" />
            <span>清空待播</span>
          </button>
        </div>
        <div v-if="music.queue.length === 0" class="py-6 text-center text-xs text-white/45">
          播放队列为空
        </div>
        <div v-else class="max-h-72 overflow-y-auto space-y-0.5 pr-0.5">
          <div
            v-for="(qt, qi) in music.queue"
            :key="`${qt.videoId}-${qi}`"
            class="group/q flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors"
            :class="qi === music.currentIndex ? 'bg-white text-zinc-950 font-medium' : 'hover:bg-white/[0.08] text-white/85'"
            @click="music.playOrToggleTrack(qt)"
          >
            <span
              class="w-4 text-[10px] font-mono tabular-nums shrink-0 text-center"
              :class="qi === music.currentIndex ? 'text-zinc-600' : 'text-white/40'"
            >
              {{ qi + 1 }}
            </span>
            <div class="min-w-0 flex-1">
              <div class="text-xs truncate">{{ qt.title }}</div>
              <div
                class="text-[10px] truncate"
                :class="qi === music.currentIndex ? 'text-zinc-600' : 'text-white/45'"
              >
                {{ qt.artist }}
              </div>
            </div>
            <button
              type="button"
              class="size-5 rounded-full flex items-center justify-center shrink-0 opacity-70 group-hover/q:opacity-100 cursor-pointer transition-colors"
              :class="qi === music.currentIndex ? 'hover:bg-black/10 text-zinc-700' : 'hover:bg-white/10 text-white/45 hover:text-rose-300'"
              title="移出队列"
              @click.stop="music.removeFromQueue(qi)"
            >
              <X class="size-3" />
            </button>
          </div>
        </div>
      </div>

      <!-- Self-Contained Floating Sleep Timer Panel -->
      <div
        v-if="activeDockMenu === 'sleep'"
        class="absolute right-3 sm:right-28 bottom-[calc(100%+8px)] z-40 w-44 rounded-xl bg-[#18191e] border border-white/15 p-1.5 text-white shadow-2xl shadow-black/70 space-y-0.5"
        @click.stop
      >
        <div class="px-2 py-1 text-[11px] font-medium text-white/55">睡眠定时</div>
        <button
          v-for="opt in SLEEP_OPTIONS"
          :key="String(opt.value)"
          type="button"
          class="w-full text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer"
          :class="
            (opt.value === 0 && music.sleepMode === 'off') ||
            (opt.value === 'end-of-track' && music.sleepMode === 'end-of-track')
              ? 'bg-white text-zinc-950 font-semibold'
              : 'text-white/80 hover:bg-white/[0.08] hover:text-white'
          "
          @click="selectSleepOption(opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>
    </footer>
  </div>
</template>
