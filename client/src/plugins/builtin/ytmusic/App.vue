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
  RefreshCw,
  KeyRound,
  Trash2,
  ArrowLeft,
  User,
  SlidersHorizontal,
  ChevronUp,
  ChevronDown,
  Check,
  Plus,
  FolderPlus,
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
import YtMusicNowPlaying from './YtMusicNowPlaying.vue';

const music = useYtMusicStore();
const rootEl = ref<HTMLElement | null>(null);

// Self-contained floating dock panels + bulletproof outside-click close
const activeDockMenu = ref<'none' | 'queue' | 'sleep'>('none');
const dockMenuRef = ref<HTMLElement | null>(null);
const dockMenuTriggersRef = ref<HTMLElement | null>(null);
const nowPlayingOpen = ref(false);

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

// Primary views: discover | library | settings
const activeTab = ref<'discover' | 'library' | 'settings'>('discover');
const lastNonSettingsTab = ref<'discover' | 'library'>('discover');

// Shared playlist detail overlay (accessible from both Discover recommended playlists & Library)
type OpenedPlaylistRef =
  | { kind: 'remote'; summary: YtChannelPlaylistSummary; sourceLabel: string; fromTab: 'discover' | 'library' }
  | { kind: 'local'; playlistId: string; fromTab: 'discover' | 'library' };

const openedPlaylist = ref<OpenedPlaylistRef | null>(null);
const peekLocalFavorites = ref(false);

// Local custom playlist creation & add-to-playlist picker
const creatingPlaylist = ref(false);
const newPlaylistName = ref('');
const playlistPickerTrack = ref<YtTrack | null>(null);
const quickPlaylistName = ref('');

const searchQuery = ref('');
const lastSearchKeyword = ref('');
const listFilterQuery = ref('');
const searching = ref(false);
const searchResults = ref<YtTrack[]>([]);
const hasSearched = ref(false);
const failedThumbs = ref<Record<string, boolean>>({});

// Smooth Pointer-Events scrubber state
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
    if (openedPlaylist.value?.kind === 'remote' && openedPlaylist.value.fromTab === 'library') {
      openedPlaylist.value = null;
    }
  }
);

const HOT_QUERIES = ['周杰伦', '陈奕迅', 'Lofi Hip Hop', '久石让', 'City Pop', '林俊杰'];

const libraryBadgeCount = computed(() => {
  if (music.librarySource === 'cookie') return music.accountPlaylists.length;
  if (music.librarySource === 'channel') return music.channelPlaylists.length;
  return music.favorites.length > 0 ? music.favorites.length : music.playlists.length;
});

const canAddToLocalPlaylist = computed(
  () => music.librarySource === 'local' || music.playlists.length > 0
);

const isSyncedRemotePlaylist = computed(
  () => openedPlaylist.value?.kind === 'remote' && openedPlaylist.value.fromTab === 'library'
);

const openedLocalPlaylist = computed<YtPlaylist | null>(() => {
  const cur = openedPlaylist.value;
  if (!cur || cur.kind !== 'local') return null;
  return music.playlists.find((p) => p.id === cur.playlistId) || null;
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
  if (cur.kind === 'local') return openedLocalPlaylist.value?.tracks || [];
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
  openedPlaylist.value = null;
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
    toast.success('已刷新推荐内容');
  }
}

async function handleRefreshLibrary() {
  if (music.librarySource === 'cookie') {
    const list = await music.fetchAccountPlaylists(true);
    if (list.length > 0) {
      toast.success(`已同步账号歌单 (${list.length})`);
    }
  } else if (music.librarySource === 'channel' && music.savedChannel) {
    try {
      const res = await music.bindChannel(music.savedChannel);
      toast.success(`已同步「${res.channelTitle}」(${res.playlists.length})`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || '刷新歌单失败');
    }
  }
}

async function openRemotePlaylist(item: YtChannelPlaylistSummary, fromTab: 'discover' | 'library', sourceLabel: string) {
  listFilterQuery.value = '';
  openedPlaylist.value = { kind: 'remote', summary: item, sourceLabel, fromTab };
  try {
    await music.loadChannelPlaylistTracks(item);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || `加载歌单「${item.title}」失败`);
  }
}

function openLocalPlaylist(pl: YtPlaylist) {
  listFilterQuery.value = '';
  openedPlaylist.value = { kind: 'local', playlistId: pl.id, fromTab: 'library' };
}

function submitCreatePlaylist() {
  const name = newPlaylistName.value.trim();
  if (!name) {
    toast.warning('请输入歌单名称');
    return;
  }
  music.createPlaylist(name);
  newPlaylistName.value = '';
  creatingPlaylist.value = false;
}

function openPlaylistPicker(track: YtTrack) {
  quickPlaylistName.value = '';
  playlistPickerTrack.value = track;
}

function handlePickPlaylistForTrack(pl: YtPlaylist) {
  const track = playlistPickerTrack.value;
  if (!track) return;
  music.addTrackToPlaylist(pl.id, track);
  playlistPickerTrack.value = null;
}

function handleCreateAndAddTrack() {
  const track = playlistPickerTrack.value;
  const name = quickPlaylistName.value.trim();
  if (!track || !name) return;
  music.createPlaylist(name, [track]);
  quickPlaylistName.value = '';
  playlistPickerTrack.value = null;
}

function handleRemoveLocalPlaylist(pl: YtPlaylist) {
  if (openedPlaylist.value?.kind === 'local' && openedPlaylist.value.playlistId === pl.id) {
    openedPlaylist.value = null;
  }
  music.removePlaylist(pl.id);
}

function handleImportedFromSettings(playlistId: string) {
  const found = music.playlists.find((p) => p.id === playlistId);
  activeTab.value = 'library';
  peekLocalFavorites.value = false;
  if (found) {
    openedPlaylist.value = { kind: 'local', playlistId: found.id, fromTab: 'library' };
  }
}

function handleToggleFav(track: YtTrack) {
  const added = music.toggleFavorite(track);
  toast.success(added ? `已收藏「${track.title}」` : `已取消收藏「${track.title}」`);
}

function openSettingsPanel() {
  nowPlayingOpen.value = false;
  if (activeTab.value !== 'settings') {
    lastNonSettingsTab.value = activeTab.value;
    activeTab.value = 'settings';
  }
}

function toggleNowPlaying() {
  if (!music.currentTrack) return;
  activeDockMenu.value = 'none';
  if (activeTab.value === 'settings') {
    activeTab.value = lastNonSettingsTab.value;
  }
  nowPlayingOpen.value = !nowPlayingOpen.value;
}

function onDocumentPointerDown(e: PointerEvent) {
  if (activeDockMenu.value === 'none') return;
  const target = e.target as Node | null;
  if (!target) return;
  if (dockMenuRef.value?.contains(target)) return;
  if (dockMenuTriggersRef.value?.contains(target)) return;
  activeDockMenu.value = 'none';
}

function onPluginSettingsToggle(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string }>)?.detail;
  if (detail?.viewId !== 'ytmusic') return;
  nowPlayingOpen.value = false;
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
  } else if (e.key === 'Escape' && playlistPickerTrack.value) {
    e.preventDefault();
    e.stopImmediatePropagation();
    playlistPickerTrack.value = null;
  } else if (e.key === 'Escape' && creatingPlaylist.value) {
    e.preventDefault();
    e.stopImmediatePropagation();
    creatingPlaylist.value = false;
  } else if (e.key === 'Escape' && activeDockMenu.value !== 'none') {
    e.preventDefault();
    e.stopImmediatePropagation();
    activeDockMenu.value = 'none';
  }
}

onMounted(() => {
  void music.fetchCookieStatus();
  void music.fetchRecommendations();
  void music.syncBoundChannel();
  window.addEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
  window.addEventListener('keydown', onPlayerKeydown, true);
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
  window.removeEventListener('keydown', onPlayerKeydown, true);
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
});
</script>

<template>
  <div
    ref="rootEl"
    class="relative flex-1 min-h-0 h-full flex flex-col overflow-hidden text-white select-none"
    style="background: radial-gradient(ellipse 65% 42% at 14% 0%, rgba(250, 45, 72, 0.11) 0%, transparent 70%), linear-gradient(180deg, #141218 0%, #0d0b10 100%)"
  >
    <!-- Distinct Editorial Top Header (Hidden during full-window Now Playing Lyrics view) -->
    <header
      v-if="!nowPlayingOpen || activeTab === 'settings'"
      class="relative z-10 px-4 sm:px-6 pt-3 pb-2.5 border-b border-white/[0.06] flex flex-col md:flex-row md:items-center justify-between gap-2.5 shrink-0"
    >
      <div class="flex items-center gap-6 min-w-0 pr-24 md:pr-0">
        <button
          type="button"
          class="relative py-1 text-sm font-semibold tracking-tight transition-colors cursor-pointer whitespace-nowrap"
          :class="activeTab === 'discover' ? 'text-white' : 'text-white/45 hover:text-white/80'"
          @click="activeTab = 'discover'; openedPlaylist = null; hasSearched = false"
        >
          <span>发现</span>
          <span
            v-if="activeTab === 'discover'"
            class="absolute inset-x-0 -bottom-[11px] h-[2px] rounded-full bg-[#fa2d48]"
          />
        </button>

        <button
          type="button"
          class="relative py-1 text-sm font-semibold tracking-tight inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          :class="activeTab === 'library' ? 'text-white' : 'text-white/45 hover:text-white/80'"
          @click="activeTab = 'library'; openedPlaylist = null; peekLocalFavorites = false"
        >
          <span>收藏</span>
          <span
            v-if="libraryBadgeCount > 0"
            class="text-[11px] font-mono tabular-nums px-1.5 py-0.2 rounded-md bg-white/[0.08] text-white/70"
          >
            {{ libraryBadgeCount }}
          </span>
          <span
            v-if="activeTab === 'library'"
            class="absolute inset-x-0 -bottom-[11px] h-[2px] rounded-full bg-[#fa2d48]"
          />
        </button>
      </div>

      <!-- Translucent Rounded-XL Music Search Box -->
      <form
        class="relative w-full md:w-60 lg:w-72 md:mr-[6.8rem] shrink-0"
        @submit.prevent="handleSearch()"
      >
        <input
          v-model="searchQuery"
          type="text"
          placeholder="搜索歌曲、歌手或专辑..."
          class="w-full h-8 pl-3.5 pr-14 rounded-xl bg-white/[0.06] hover:bg-white/[0.09] focus:bg-white/[0.11] ring-1 ring-white/[0.06] focus:ring-[#fa2d48]/50 text-xs text-white placeholder:text-white/35 outline-none transition-all"
        />
        <button
          v-if="searchQuery"
          type="button"
          aria-label="清空搜索"
          class="absolute right-8 top-1/2 -translate-y-1/2 size-4 rounded-full bg-white/12 hover:bg-white/25 flex items-center justify-center text-white/75 cursor-pointer transition-colors"
          @click="searchQuery = ''; hasSearched = false"
        >
          <X class="size-2.5" />
        </button>
        <button
          type="submit"
          class="absolute right-1 top-1/2 -translate-y-1/2 size-6 rounded-lg bg-[#fa2d48]/85 hover:bg-[#fa2d48] active:scale-95 text-white flex items-center justify-center cursor-pointer transition-all"
          title="搜索曲目"
          aria-label="搜索曲目"
        >
          <Loader2 v-if="searching" class="size-3 animate-spin" />
          <Search v-else class="size-3" />
        </button>
      </form>
    </header>

    <!-- Main Scrollable Content Area -->
    <section class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <!-- 0. Immersive Full-Window Now Playing & Live Synced Lyrics View -->
      <YtMusicNowPlaying
        v-if="nowPlayingOpen && activeTab !== 'settings'"
        @close="nowPlayingOpen = false"
      />

      <!-- 1. Ultra-Clean Minimal Settings View -->
      <YtMusicSettings
        v-else-if="activeTab === 'settings'"
        @imported-playlist="handleImportedFromSettings"
        @close-settings="activeTab = lastNonSettingsTab"
        @unbound-channel="openedPlaylist = null"
      />

      <!-- 2. Shared Playlist Detail View (Works seamlessly from both Discover & Library) -->
      <div v-else-if="openedPlaylist" class="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-5">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <button
              type="button"
              class="h-7 px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 whitespace-nowrap cursor-pointer transition-colors"
              @click="openedPlaylist = null; listFilterQuery = ''"
            >
              <ArrowLeft class="size-3.5" />
              <span>返回</span>
            </button>
            <span class="text-xs text-white/45 truncate">
              {{
                openedPlaylist.kind === 'remote'
                  ? openedPlaylist.sourceLabel
                  : openedLocalPlaylist?.sourceUrl === 'local'
                    ? '本地歌单'
                    : '导入歌单'
              }}
            </span>
          </div>

          <div class="flex items-center gap-2">
            <div v-if="openedPlaylistTracks.length > 6" class="relative w-full sm:w-48">
              <Search class="size-3 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                v-model="listFilterQuery"
                type="text"
                placeholder="筛选歌单内曲目..."
                class="w-full h-7 pl-7 pr-6 rounded-lg bg-white/[0.06] text-[11px] text-white placeholder:text-white/35 outline-none focus:bg-white/[0.1]"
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
              class="size-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.13] flex items-center justify-center text-white/70 hover:text-white shrink-0 cursor-pointer transition-colors"
              title="刷新歌单"
              :disabled="loadingOpenedPlaylist"
              @click="music.loadChannelPlaylistTracks(openedPlaylist.summary, true)"
            >
              <RefreshCw class="size-3.5" :class="{ 'animate-spin': loadingOpenedPlaylist }" />
            </button>
          </div>
        </div>

        <!-- Album / Playlist Editorial Header -->
        <div class="flex flex-col sm:flex-row items-start sm:items-end gap-4 sm:gap-5 pb-2">
          <div class="size-28 sm:size-32 rounded-2xl overflow-hidden bg-white/[0.05] shrink-0 shadow-2xl shadow-black/50 ring-1 ring-white/10 flex items-center justify-center">
            <img
              v-if="
                openedPlaylist.kind === 'remote'
                  ? isThumbOk(openedPlaylist.summary.thumbnail)
                  : isThumbOk(openedLocalPlaylist?.tracks[0]?.thumbnail)
              "
              :src="
                openedPlaylist.kind === 'remote'
                  ? openedPlaylist.summary.thumbnail
                  : openedLocalPlaylist?.tracks[0]?.thumbnail
              "
              :alt="openedPlaylist.kind === 'remote' ? openedPlaylist.summary.title : openedLocalPlaylist?.title || '本地歌单'"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover"
              @error="
                markThumbFailed(
                  openedPlaylist.kind === 'remote'
                    ? openedPlaylist.summary.thumbnail
                    : openedLocalPlaylist?.tracks[0]?.thumbnail
                )
              "
            />
            <ListMusic v-else class="size-9 text-white/30" />
          </div>
          <div class="min-w-0 flex-1 space-y-2">
            <h2 class="text-lg sm:text-xl font-bold text-white truncate m-0 tracking-tight">
              {{ openedPlaylist.kind === 'remote' ? openedPlaylist.summary.title : openedLocalPlaylist?.title || '本地歌单' }}
            </h2>
            <div class="text-xs text-white/45">
              {{ openedPlaylistTracks.length }} 首歌曲
              <template v-if="openedPlaylist.kind === 'remote' && openedPlaylist.summary.trackCountText">
                · {{ openedPlaylist.summary.trackCountText }}
              </template>
            </div>
            <div v-if="openedPlaylistTracks.length > 0" class="flex items-center gap-2 pt-1">
              <button
                type="button"
                class="h-8 px-4 rounded-xl bg-[#fa2d48] hover:bg-[#ff3b56] text-xs text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-md shadow-[#fa2d48]/20 transition-colors"
                @click="music.playTrack(openedPlaylistTracks[0], openedPlaylistTracks)"
              >
                <Play class="size-3.5 fill-current ml-0.5" />
                <span>播放全部</span>
              </button>
              <button
                type="button"
                class="h-8 px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/90 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                @click="music.shufflePlay(openedPlaylistTracks)"
              >
                <Shuffle class="size-3.5" />
                <span>随机播放</span>
              </button>
            </div>
          </div>
        </div>

        <div v-if="loadingOpenedPlaylist" class="py-16 flex flex-col items-center justify-center gap-2 text-xs text-white/50">
          <Loader2 class="size-6 animate-spin text-[#fa2d48]" />
          <span>正在加载歌单...</span>
        </div>

        <div v-else-if="filteredOpenedPlaylistTracks.length === 0" class="py-16 text-center text-xs text-white/45 space-y-2">
          <Music class="size-8 mx-auto opacity-30" />
          <div>
            {{
              listFilterQuery
                ? `未找到「${listFilterQuery}」`
                : openedPlaylist.kind === 'local'
                  ? '歌单暂无歌曲，可在发现或本地收藏中点击「加入歌单」添加'
                  : '该歌单暂无可播放曲目'
            }}
          </div>
        </div>

        <div v-else class="divide-y divide-white/[0.05] pb-2">
          <div
            v-for="(track, idx) in filteredOpenedPlaylistTracks"
            :key="track.videoId"
            class="group flex items-center gap-3 px-2.5 py-2 rounded-xl transition-colors cursor-pointer"
            :class="music.currentTrack?.videoId === track.videoId ? 'bg-[#fa2d48]/12' : 'hover:bg-white/[0.045]'"
            @click="music.playOrToggleTrack(track, filteredOpenedPlaylistTracks)"
          >
            <div class="w-5 text-center shrink-0">
              <span
                v-if="music.currentTrack?.videoId === track.videoId && music.playing"
                class="inline-flex items-end justify-center gap-[2px] h-3.5"
              >
                <span class="w-[2px] h-2 bg-[#fa2d48] rounded-full animate-pulse" />
                <span class="w-[2px] h-3.5 bg-[#fa2d48] rounded-full animate-pulse [animation-delay:120ms]" />
                <span class="w-[2px] h-2.5 bg-[#fa2d48] rounded-full animate-pulse [animation-delay:240ms]" />
              </span>
              <span v-else class="text-[11px] font-mono tabular-nums text-white/30">{{ idx + 1 }}</span>
            </div>
            <div class="relative size-10 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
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
              <div
                class="text-xs font-medium truncate"
                :class="music.currentTrack?.videoId === track.videoId ? 'text-[#ff6478]' : 'text-white/90'"
              >
                {{ track.title }}
              </div>
              <div class="text-[11px] text-white/45 truncate mt-0.5">{{ track.artist }}</div>
            </div>
            <span v-if="track.durationText" class="text-[11px] font-mono tabular-nums text-white/35 shrink-0">
              {{ track.durationText }}
            </span>
            <button
              type="button"
              class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/45 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
              title="下一首播放"
              @click.stop="music.addToQueueNext(track)"
            >
              <ListPlus class="size-3.5" />
            </button>
            <button
              v-if="openedPlaylist.kind === 'local' && openedLocalPlaylist"
              type="button"
              class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/40 hover:text-rose-300 hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
              title="移出歌单"
              aria-label="移出歌单"
              @click.stop="music.removeTrackFromPlaylist(openedLocalPlaylist.id, track.videoId)"
            >
              <Trash2 class="size-3.5" />
            </button>
            <button
              v-if="!isSyncedRemotePlaylist && openedPlaylist.kind === 'remote' && canAddToLocalPlaylist"
              type="button"
              class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/45 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
              title="加入歌单"
              aria-label="加入歌单"
              @click.stop="openPlaylistPicker(track)"
            >
              <FolderPlus class="size-3.5" />
            </button>
            <button
              v-if="!isSyncedRemotePlaylist"
              type="button"
              class="size-7 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              :class="music.isFavorite(track.videoId) ? 'text-[#fa2d48]' : 'text-white/35 hover:text-white'"
              :title="music.isFavorite(track.videoId) ? '取消收藏' : '收藏'"
              @click.stop="handleToggleFav(track)"
            >
              <Heart class="size-3.5" :class="music.isFavorite(track.videoId) ? 'fill-current' : ''" />
            </button>
          </div>
        </div>
      </div>

      <!-- 3. Discover View: Recommended Playlists + Quick-Pick Recommended Songs (NO "Continue Playing" Banner) -->
      <div v-else-if="activeTab === 'discover'" class="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-6">
        <!-- Error Banner -->
        <div
          v-if="music.errorMsg"
          class="rounded-xl bg-[#fa2d48]/12 ring-1 ring-[#fa2d48]/30 text-rose-200 px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap"
        >
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <KeyRound class="size-4 text-[#ff6478] shrink-0" />
            <span class="text-xs leading-snug">{{ music.errorMsg }}</span>
          </div>
          <button
            type="button"
            class="h-7 px-3 rounded-lg bg-[#fa2d48] text-white text-xs font-medium shrink-0 cursor-pointer hover:bg-[#ff3b56] transition-colors"
            @click="openSettingsPanel"
          >
            打开设置
          </button>
        </div>

        <!-- Search Results Mode -->
        <template v-if="hasSearched">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <button
                type="button"
                class="h-7 px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 cursor-pointer transition-colors"
                @click="hasSearched = false; searchQuery = ''"
              >
                <ArrowLeft class="size-3.5" />
                <span>返回发现</span>
              </button>
              <h3 class="text-sm font-semibold text-white truncate m-0">
                「{{ lastSearchKeyword || searchQuery }}」· {{ searchResults.length }} 首
              </h3>
            </div>
            <button
              v-if="searchResults.length > 0"
              type="button"
              class="h-7 px-3 rounded-lg bg-[#fa2d48]/15 hover:bg-[#fa2d48]/25 text-[#ff6478] text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
              @click="music.playTrack(searchResults[0], searchResults)"
            >
              <Play class="size-3 fill-current" />
              <span>播放全部</span>
            </button>
          </div>

          <div v-if="searching" class="py-20 flex flex-col items-center justify-center gap-2 text-xs text-white/50">
            <Loader2 class="size-6 animate-spin text-[#fa2d48]" />
            <span>正在检索曲库...</span>
          </div>

          <div v-else-if="searchResults.length === 0" class="py-20 text-center text-xs text-white/45 space-y-2">
            <Music class="size-8 mx-auto opacity-30" />
            <div>未找到相关歌曲</div>
          </div>

          <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 pb-2">
            <div
              v-for="track in searchResults"
              :key="track.videoId"
              class="group flex items-center gap-3 p-2 rounded-xl transition-colors cursor-pointer"
              :class="music.currentTrack?.videoId === track.videoId ? 'bg-[#fa2d48]/14 ring-1 ring-[#fa2d48]/30' : 'bg-white/[0.025] hover:bg-white/[0.06]'"
              @click="music.playOrToggleTrack(track, searchResults)"
            >
              <div class="relative size-12 rounded-xl overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center shadow">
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
                  :class="music.currentTrack?.videoId === track.videoId ? 'text-[#ff6478]' : 'text-white/90'"
                >
                  {{ track.title }}
                </div>
                <div class="text-[11px] text-white/45 truncate mt-0.5">{{ track.artist }}</div>
              </div>
              <button
                type="button"
                class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/45 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                title="下一首播放"
                @click.stop="music.addToQueueNext(track)"
              >
                <ListPlus class="size-3.5" />
              </button>
              <button
                v-if="canAddToLocalPlaylist"
                type="button"
                class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/45 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                title="加入歌单"
                aria-label="加入歌单"
                @click.stop="openPlaylistPicker(track)"
              >
                <FolderPlus class="size-3.5" />
              </button>
              <button
                type="button"
                class="size-7 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                :class="music.isFavorite(track.videoId) ? 'text-[#fa2d48]' : 'text-white/35 hover:text-white'"
                :title="music.isFavorite(track.videoId) ? '取消收藏' : '收藏'"
                @click.stop="handleToggleFav(track)"
              >
                <Heart class="size-3.5" :class="music.isFavorite(track.videoId) ? 'fill-current' : ''" />
              </button>
            </div>
          </div>
        </template>

        <!-- Default Discover Mode: Recommended Playlists + Quick-Pick Recommended Songs -->
        <template v-else>
          <!-- Section 1: 推荐歌单 (Album Cover Row) -->
          <div v-if="music.recommendedPlaylists.length > 0" class="space-y-3">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-[15px] font-semibold text-white tracking-tight m-0">推荐歌单</h3>
              <button
                type="button"
                class="size-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center text-white/65 hover:text-white shrink-0 cursor-pointer transition-colors"
                title="刷新推荐"
                aria-label="刷新推荐"
                :disabled="music.loadingRecs"
                @click="handleRefreshRecommendations"
              >
                <RefreshCw class="size-3.5" :class="{ 'animate-spin': music.loadingRecs }" />
              </button>
            </div>

            <div class="flex gap-3 overflow-x-auto scrollbar-none pb-1 -mx-1 px-1">
              <div
                v-for="pl in music.recommendedPlaylists"
                :key="pl.playlistId"
                class="group w-32 sm:w-36 shrink-0 cursor-pointer flex flex-col gap-2"
                @click="openRemotePlaylist(pl, 'discover', '推荐歌单')"
              >
                <div class="relative aspect-square rounded-2xl overflow-hidden bg-white/[0.05] ring-1 ring-white/[0.08] shadow-lg shadow-black/35 group-hover:ring-[#fa2d48]/45 transition-all flex items-center justify-center">
                  <img
                    v-if="isThumbOk(pl.thumbnail)"
                    :src="pl.thumbnail"
                    :alt="pl.title"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    @error="markThumbFailed(pl.thumbnail)"
                  />
                  <ListMusic v-else class="size-8 text-white/30" />

                  <span class="absolute right-2.5 bottom-2.5 size-9 rounded-full bg-[#fa2d48] text-white flex items-center justify-center shadow-lg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200">
                    <Play class="size-4 fill-current ml-0.5" />
                  </span>
                </div>
                <div class="min-w-0 px-0.5">
                  <div class="text-xs font-medium text-white/90 group-hover:text-white truncate transition-colors" :title="pl.title">
                    {{ pl.title }}
                  </div>
                  <div v-if="pl.trackCountText" class="text-[11px] text-white/40 truncate mt-0.5">
                    {{ pl.trackCountText }}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Section 2: 推荐歌曲 (3-Column Quick Picks Grid) -->
          <div class="space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <h3 class="text-[15px] font-semibold text-white tracking-tight m-0 truncate">推荐歌曲</h3>
                <button
                  v-if="music.recommendedPlaylists.length === 0"
                  type="button"
                  class="size-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] flex items-center justify-center text-white/65 hover:text-white shrink-0 cursor-pointer transition-colors"
                  title="刷新推荐"
                  aria-label="刷新推荐"
                  :disabled="music.loadingRecs"
                  @click="handleRefreshRecommendations"
                >
                  <RefreshCw class="size-3.5" :class="{ 'animate-spin': music.loadingRecs }" />
                </button>
                <button
                  v-if="discoverTracks.length > 0"
                  type="button"
                  class="h-6 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-white/75 hover:text-white inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                  title="随机播放推荐歌曲"
                  @click="music.shufflePlay(discoverTracks)"
                >
                  <Shuffle class="size-3 text-[#ff6478]" />
                  <span>随心听</span>
                </button>
              </div>

              <div class="w-full sm:w-auto sm:flex-1 min-w-0 flex items-center sm:justify-end gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
                <button
                  v-for="tag in HOT_QUERIES"
                  :key="tag"
                  type="button"
                  class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-lg text-[11px] bg-white/[0.05] text-white/60 hover:bg-[#fa2d48]/20 hover:text-[#ff7a8b] transition-colors cursor-pointer"
                  @click="handleSearch(tag)"
                >
                  {{ tag }}
                </button>
              </div>
            </div>

            <div v-if="discoverTracks.length === 0" class="py-16 text-center text-xs text-white/45 space-y-2">
              <Music class="size-8 mx-auto opacity-30" />
              <div>暂无推荐歌曲</div>
            </div>

            <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 pb-2">
              <div
                v-for="track in discoverTracks"
                :key="track.videoId"
                class="group flex items-center gap-3 p-2 rounded-xl transition-colors cursor-pointer"
                :class="
                  music.currentTrack?.videoId === track.videoId
                    ? 'bg-[#fa2d48]/14 ring-1 ring-[#fa2d48]/30'
                    : 'bg-white/[0.025] hover:bg-white/[0.06]'
                "
                @click="music.playOrToggleTrack(track, discoverTracks)"
              >
                <div class="relative size-12 rounded-xl overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center shadow">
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
                    <span
                      v-else-if="music.currentTrack?.videoId === track.videoId && music.playing"
                      class="inline-flex items-end justify-center gap-[2px] h-3.5"
                    >
                      <span class="w-[2px] h-2 bg-[#fa2d48] rounded-full animate-pulse" />
                      <span class="w-[2px] h-3.5 bg-[#fa2d48] rounded-full animate-pulse [animation-delay:120ms]" />
                      <span class="w-[2px] h-2.5 bg-[#fa2d48] rounded-full animate-pulse [animation-delay:240ms]" />
                    </span>
                    <Play v-else class="size-4 text-white fill-current ml-0.5" />
                  </div>
                </div>

                <div class="min-w-0 flex-1">
                  <div
                    class="text-xs font-medium truncate"
                    :class="music.currentTrack?.videoId === track.videoId ? 'text-[#ff6478]' : 'text-white/90'"
                  >
                    {{ track.title }}
                  </div>
                  <div class="text-[11px] text-white/45 truncate mt-0.5 flex items-center gap-1.5">
                    <span class="truncate">{{ track.artist }}</span>
                    <span v-if="track.durationText" class="text-[10px] font-mono tabular-nums text-white/30 shrink-0">
                      · {{ track.durationText }}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/45 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                  title="下一首播放"
                  aria-label="下一首播放"
                  @click.stop="music.addToQueueNext(track)"
                >
                  <ListPlus class="size-3.5" />
                </button>

                <button
                  v-if="canAddToLocalPlaylist"
                  type="button"
                  class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/45 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                  title="加入歌单"
                  aria-label="加入歌单"
                  @click.stop="openPlaylistPicker(track)"
                >
                  <FolderPlus class="size-3.5" />
                </button>

                <button
                  type="button"
                  class="size-7 rounded-lg flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  :class="music.isFavorite(track.videoId) ? 'text-[#fa2d48]' : 'text-white/35 hover:text-white'"
                  :title="music.isFavorite(track.videoId) ? '取消收藏' : '收藏'"
                  @click.stop="handleToggleFav(track)"
                >
                  <Heart class="size-3.5" :class="music.isFavorite(track.videoId) ? 'fill-current' : ''" />
                </button>
              </div>
            </div>
          </div>
        </template>
      </div>

      <!-- 4. Library / Favorites View (Strict 3-Tier Priority: Cookie > Channel > Local) -->
      <div v-else class="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-5">
        <!-- Tier 1 (Cookie Account Playlists) & Tier 2 (Username Public Playlists) -->
        <template v-if="(music.librarySource === 'cookie' || music.librarySource === 'channel') && !peekLocalFavorites">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-2.5 min-w-0">
              <h3 class="text-[15px] font-semibold text-white m-0 truncate">
                {{ music.librarySource === 'cookie' ? '账号歌单' : '公开歌单' }}
              </h3>
              <span class="px-2 py-0.5 rounded-lg bg-white/[0.06] text-[11px] text-white/65 inline-flex items-center gap-1 max-w-[180px] truncate">
                <KeyRound v-if="music.librarySource === 'cookie'" class="size-2.5 text-[#ff6478] shrink-0" />
                <User v-else class="size-2.5 text-white/60 shrink-0" />
                <span class="truncate">
                  {{
                    music.librarySource === 'cookie'
                      ? music.accountTitle || '谷歌账号'
                      : music.channelTitle || music.savedChannel
                  }}
                </span>
              </span>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button
                v-if="music.favorites.length > 0"
                type="button"
                class="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-white/75 hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                @click="peekLocalFavorites = true"
              >
                <Heart class="size-3 text-[#fa2d48]" />
                <span>本地 ({{ music.favorites.length }})</span>
              </button>
              <button
                type="button"
                class="size-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white/70 hover:text-white cursor-pointer transition-colors"
                title="同步歌单"
                aria-label="同步歌单"
                :disabled="loadingLibraryPlaylists"
                @click="handleRefreshLibrary"
              >
                <RefreshCw class="size-3.5" :class="{ 'animate-spin': loadingLibraryPlaylists }" />
              </button>
            </div>
          </div>

          <div
            v-if="loadingLibraryPlaylists && activeRemotePlaylists.length === 0"
            class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4"
          >
            <div v-for="n in 10" :key="n" class="space-y-2">
              <div class="aspect-square rounded-2xl bg-white/[0.05] animate-pulse" />
              <div class="h-3 w-3/4 rounded bg-white/[0.05] animate-pulse" />
            </div>
          </div>

          <div
            v-else-if="activeRemotePlaylists.length === 0"
            class="rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.07] py-14 px-4 text-center space-y-3"
          >
            <ListMusic class="size-8 mx-auto text-white/25" />
            <div class="text-xs text-white/65 max-w-md mx-auto">
              {{
                music.librarySource === 'cookie'
                  ? music.accountError || '未同步到账号歌单，请检查 Cookie 或网络'
                  : '未获取到该用户的公开歌单'
              }}
            </div>
            <div class="flex items-center justify-center gap-2 flex-wrap pt-1">
              <button
                type="button"
                class="h-8 px-4 rounded-xl bg-[#fa2d48] hover:bg-[#ff3b56] text-xs text-white font-medium cursor-pointer transition-colors"
                @click="handleRefreshLibrary"
              >
                重试同步
              </button>
              <button
                type="button"
                class="h-8 px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs text-white/85 cursor-pointer transition-colors"
                @click="openSettingsPanel"
              >
                打开设置
              </button>
              <button
                type="button"
                class="h-8 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] text-xs text-white/70 cursor-pointer transition-colors"
                @click="peekLocalFavorites = true"
              >
                本地收藏 ({{ music.favorites.length }})
              </button>
            </div>
          </div>

          <div v-else class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 pb-2">
            <div
              v-for="item in activeRemotePlaylists"
              :key="item.playlistId"
              class="group cursor-pointer flex flex-col gap-2"
              @click="
                openRemotePlaylist(
                  item,
                  'library',
                  music.librarySource === 'cookie'
                    ? music.accountTitle || '谷歌账号'
                    : music.channelTitle || music.savedChannel || '公开歌单'
                )
              "
            >
              <div class="relative aspect-square rounded-2xl overflow-hidden bg-white/[0.05] ring-1 ring-white/[0.08] shadow-lg shadow-black/35 group-hover:ring-[#fa2d48]/45 transition-all flex items-center justify-center">
                <img
                  v-if="isThumbOk(item.thumbnail)"
                  :src="item.thumbnail"
                  :alt="item.title"
                  referrerpolicy="no-referrer"
                  loading="lazy"
                  class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  @error="markThumbFailed(item.thumbnail)"
                />
                <div v-else class="flex flex-col items-center justify-center text-white/30">
                  <Heart v-if="item.playlistId === 'LM' || item.playlistId === 'LL'" class="size-8 text-[#fa2d48]/85 fill-current" />
                  <ListMusic v-else class="size-8" />
                </div>

                <span class="absolute right-2.5 bottom-2.5 size-9 rounded-full bg-[#fa2d48] text-white flex items-center justify-center shadow-lg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200">
                  <Play class="size-4 fill-current ml-0.5" />
                </span>
              </div>
              <div class="min-w-0 px-0.5">
                <div class="text-xs font-medium text-white/90 group-hover:text-white truncate transition-colors" :title="item.title">
                  {{ item.title }}
                </div>
                <div v-if="item.trackCountText" class="text-[11px] text-white/40 truncate mt-0.5">
                  {{ item.trackCountText }}
                </div>
              </div>
            </div>
          </div>

          <div v-if="music.playlists.length > 0" class="pt-4 border-t border-white/[0.06] space-y-3">
            <div class="text-xs font-medium text-white/50">本地 / 导入歌单 ({{ music.playlists.length }})</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              <div
                v-for="pl in music.playlists"
                :key="pl.id"
                class="group rounded-xl bg-white/[0.03] hover:bg-white/[0.07] ring-1 ring-white/[0.06] p-2.5 flex items-center gap-3 cursor-pointer transition-colors"
                @click="openLocalPlaylist(pl)"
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
                  <ListMusic v-else class="size-4 text-white/35" />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-medium text-white truncate">{{ pl.title }}</div>
                  <div class="text-[11px] text-white/40 mt-0.5">{{ pl.tracks.length }} 首</div>
                </div>
                <button
                  type="button"
                  class="size-7 rounded-lg hover:bg-white/10 text-white/40 hover:text-rose-300 flex items-center justify-center shrink-0 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  title="删除歌单"
                  @click.stop="handleRemoveLocalPlaylist(pl)"
                >
                  <X class="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- Tier 3 (Local Favorites & Custom Local Playlists) or Peeking Local Favorites -->
        <template v-else>
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <button
                v-if="peekLocalFavorites && music.librarySource !== 'local'"
                type="button"
                class="h-7 px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 cursor-pointer transition-colors"
                @click="peekLocalFavorites = false"
              >
                <ArrowLeft class="size-3.5" />
                <span>返回歌单</span>
              </button>
              <h3 class="text-[15px] font-semibold text-white m-0 truncate">
                本地收藏 ({{ music.favorites.length }})
              </h3>
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <div v-if="music.favorites.length > 6" class="relative w-full sm:w-44">
                <Search class="size-3 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="listFilterQuery"
                  type="text"
                  placeholder="筛选..."
                  class="w-full h-7 pl-7 pr-6 rounded-lg bg-white/[0.06] text-[11px] text-white placeholder:text-white/35 outline-none focus:bg-white/[0.1]"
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
                type="button"
                class="h-7 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/90 hover:text-white inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="creatingPlaylist = !creatingPlaylist; newPlaylistName = ''"
              >
                <Plus class="size-3.5 text-[#ff6478]" />
                <span>新建歌单</span>
              </button>

              <button
                v-if="music.librarySource === 'local'"
                type="button"
                class="h-7 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-xs text-white/80 hover:text-white inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="openSettingsPanel"
              >
                <SlidersHorizontal class="size-3 text-[#ff6478]" />
                <span>同步账号歌单</span>
              </button>
            </div>
          </div>

          <!-- Inline Create Local Playlist Bar -->
          <form
            v-if="creatingPlaylist"
            class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.09] p-2.5 flex items-center gap-2"
            @submit.prevent="submitCreatePlaylist"
          >
            <input
              v-model="newPlaylistName"
              type="text"
              maxlength="60"
              autofocus
              placeholder="输入新歌单名称（例如：深夜单曲循环）..."
              class="flex-1 min-w-0 h-8 px-3 rounded-lg bg-black/30 ring-1 ring-white/10 focus:ring-[#fa2d48]/55 text-xs text-white placeholder:text-white/35 outline-none"
            />
            <button
              type="submit"
              class="h-8 px-3.5 rounded-lg bg-[#fa2d48] hover:bg-[#ff3b56] text-xs text-white font-medium shrink-0 cursor-pointer transition-colors"
            >
              创建
            </button>
            <button
              type="button"
              class="h-8 px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-xs text-white/70 hover:text-white shrink-0 cursor-pointer transition-colors"
              @click="creatingPlaylist = false; newPlaylistName = ''"
            >
              取消
            </button>
          </form>

          <!-- Custom Local / Imported Playlists Grid -->
          <div v-if="music.playlists.length > 0" class="space-y-2.5">
            <div class="text-xs font-medium text-white/50">我的歌单 ({{ music.playlists.length }})</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              <div
                v-for="pl in music.playlists"
                :key="pl.id"
                class="group rounded-xl bg-white/[0.03] hover:bg-white/[0.07] ring-1 ring-white/[0.06] p-2.5 flex items-center gap-3 cursor-pointer transition-colors"
                @click="openLocalPlaylist(pl)"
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
                  <ListMusic v-else class="size-4 text-white/35" />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-medium text-white truncate">{{ pl.title }}</div>
                  <div class="text-[11px] text-white/40 mt-0.5">{{ pl.tracks.length }} 首</div>
                </div>
                <button
                  type="button"
                  class="size-7 rounded-lg hover:bg-white/10 text-white/40 hover:text-rose-300 flex items-center justify-center shrink-0 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                  title="删除歌单"
                  @click.stop="handleRemoveLocalPlaylist(pl)"
                >
                  <X class="size-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div v-if="music.favorites.length > 0" class="flex items-center gap-2">
            <button
              type="button"
              class="h-8 px-4 rounded-xl bg-[#fa2d48] hover:bg-[#ff3b56] text-xs text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-md shadow-[#fa2d48]/20 transition-colors"
              @click="music.playTrack(filteredLocalFavorites[0], filteredLocalFavorites)"
            >
              <Play class="size-3.5 fill-current ml-0.5" />
              <span>播放全部</span>
            </button>
            <button
              type="button"
              class="h-8 px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs text-white/90 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              @click="music.shufflePlay(filteredLocalFavorites)"
            >
              <Shuffle class="size-3.5" />
              <span>随机播放</span>
            </button>
          </div>

          <div
            v-if="filteredLocalFavorites.length === 0"
            class="rounded-2xl bg-white/[0.025] ring-1 ring-white/[0.06] py-14 px-4 text-center space-y-2"
          >
            <Heart class="size-7 mx-auto text-white/25" />
            <div class="text-xs text-white/50">
              {{ listFilterQuery ? `没有匹配「${listFilterQuery}」的歌曲` : '点击曲目红心即可加入本地收藏' }}
            </div>
          </div>

          <div v-else class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 pb-2">
            <div
              v-for="track in filteredLocalFavorites"
              :key="track.videoId"
              class="group flex items-center gap-3 p-2 rounded-xl transition-colors cursor-pointer"
              :class="music.currentTrack?.videoId === track.videoId ? 'bg-[#fa2d48]/14 ring-1 ring-[#fa2d48]/30' : 'bg-white/[0.025] hover:bg-white/[0.06]'"
              @click="music.playOrToggleTrack(track, filteredLocalFavorites)"
            >
              <div class="relative size-11 rounded-xl overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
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
                <div
                  class="text-xs font-medium truncate"
                  :class="music.currentTrack?.videoId === track.videoId ? 'text-[#ff6478]' : 'text-white/90'"
                >
                  {{ track.title }}
                </div>
                <div class="text-[11px] text-white/45 truncate mt-0.5">{{ track.artist }}</div>
              </div>
              <button
                type="button"
                class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/45 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                title="下一首播放"
                @click.stop="music.addToQueueNext(track)"
              >
                <ListPlus class="size-3.5" />
              </button>
              <button
                type="button"
                class="size-7 rounded-lg flex items-center justify-center shrink-0 text-white/45 hover:text-white hover:bg-white/10 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                title="加入歌单"
                aria-label="加入歌单"
                @click.stop="openPlaylistPicker(track)"
              >
                <FolderPlus class="size-3.5" />
              </button>
              <button
                type="button"
                class="size-7 rounded-lg flex items-center justify-center shrink-0 text-[#fa2d48] cursor-pointer"
                title="取消收藏"
                @click.stop="handleToggleFav(track)"
              >
                <Heart class="size-3.5 fill-current" />
              </button>
            </div>
          </div>
        </template>
      </div>
    </section>

    <!-- Floating Rounded Capsule Player Dock (Signature Music Player Look) -->
    <div class="relative z-30 px-3 sm:px-4 pb-3 pt-1 shrink-0">
      <footer class="relative rounded-2xl bg-[#1a1720]/92 ring-1 ring-white/[0.1] shadow-2xl shadow-black/50 backdrop-blur-2xl overflow-visible">
        <!-- Top-Edge Full-Width Interactive Scrubber -->
        <div
          ref="progressBarRef"
          class="relative h-3 -mt-1.5 px-3 flex items-center cursor-pointer group/scrubber touch-none"
          @pointerdown="onProgressPointerDown"
          @pointermove="onProgressPointerMove"
          @pointerup="onProgressPointerUp"
          @pointercancel="onProgressPointerUp"
          @pointerleave="onProgressPointerLeave"
        >
          <div
            v-if="hoverTime !== null && music.duration > 0"
            class="pointer-events-none absolute -top-6 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/90 border border-white/12 text-[10px] font-mono tabular-nums text-white whitespace-nowrap shadow"
            :style="{ left: `${Math.max(4, Math.min(96, hoverPercent))}%` }"
          >
            {{ formatTime(hoverTime) }}
          </div>
          <div class="relative w-full h-[3px] group-hover/scrubber:h-[5px] rounded-full bg-white/12 transition-all">
            <div
              class="absolute inset-y-0 left-0 rounded-full bg-white/22"
              :style="{ width: `${bufferedPercent}%` }"
            />
            <div
              class="absolute inset-y-0 left-0 rounded-full bg-[#fa2d48]"
              :style="{ width: `${progressPercent}%` }"
            />
            <div
              v-if="music.duration > 0"
              class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3 rounded-full bg-white shadow transition-opacity"
              :class="isScrubbing ? 'opacity-100 scale-110' : 'opacity-0 group-hover/scrubber:opacity-100'"
              :style="{ left: `${progressPercent}%` }"
            />
          </div>
        </div>

        <div class="px-3.5 sm:px-4 pt-1 pb-2.5 flex items-center justify-between gap-2 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center sm:gap-4">
          <!-- Left: Clickable Album Art + Track Info (Tightly Paired with Heart) -->
          <div class="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial sm:justify-self-start sm:max-w-full">
            <button
              type="button"
              class="group/np flex items-center gap-2.5 min-w-0 max-w-full text-left cursor-pointer focus-visible:outline-none"
              :title="nowPlayingOpen ? '收起歌词播放页' : '打开歌词播放页'"
              :aria-label="nowPlayingOpen ? '收起歌词播放页' : '打开歌词播放页'"
              @click="toggleNowPlaying"
            >
              <div class="relative size-10 rounded-xl overflow-hidden bg-white/[0.07] shrink-0 flex items-center justify-center ring-1 ring-white/10 shadow">
                <img
                  v-if="isThumbOk(music.currentTrack?.thumbnail)"
                  :src="music.currentTrack!.thumbnail"
                  :alt="music.currentTrack!.title"
                  referrerpolicy="no-referrer"
                  class="w-full h-full object-cover"
                  :class="/hqdefault\.jpg/i.test(music.currentTrack?.thumbnail || '') ? 'scale-[1.36]' : ''"
                  @error="markThumbFailed(music.currentTrack!.thumbnail)"
                />
                <Music v-else class="size-4 text-white/35" />
                <div
                  v-if="music.currentTrack"
                  class="absolute inset-0 bg-black/50 opacity-0 group-hover/np:opacity-100 transition-opacity flex items-center justify-center text-white"
                >
                  <ChevronDown v-if="nowPlayingOpen" class="size-4" />
                  <ChevronUp v-else class="size-4" />
                </div>
              </div>
              <div class="min-w-0">
                <div class="text-xs font-medium text-white/95 truncate group-hover/np:text-white transition-colors">
                  {{ music.currentTrack?.title || '未在播放' }}
                </div>
                <div class="text-[11px] text-white/45 truncate group-hover/np:text-white/65 transition-colors">
                  {{ music.errorMsg || music.currentTrack?.artist || '点击任意歌曲播放' }}
                </div>
              </div>
            </button>
            <button
              v-if="music.currentTrack"
              type="button"
              class="hidden sm:flex size-7 items-center justify-center shrink-0 transition-all active:scale-90 cursor-pointer"
              :class="music.isFavorite(music.currentTrack.videoId) ? 'text-[#fa2d48]' : 'text-white/40 hover:text-white'"
              :title="music.isFavorite(music.currentTrack.videoId) ? '取消收藏' : '收藏'"
              @click="handleToggleFav(music.currentTrack)"
            >
              <Heart class="size-3.5" :class="music.isFavorite(music.currentTrack.videoId) ? 'fill-current' : ''" />
            </button>
          </div>

          <!-- Center: Transport Controls + Timestamps -->
          <div class="flex items-center gap-1.5 sm:gap-2.5 shrink-0 sm:justify-self-center">
            <button
              type="button"
              class="hidden sm:flex size-7 items-center justify-center text-white/50 hover:text-white active:scale-90 cursor-pointer transition-all"
              :title="music.repeatMode === 'one' ? '单曲循环' : music.repeatMode === 'shuffle' ? '随机播放' : '列表循环'"
              @click="music.cycleRepeatMode()"
            >
              <Repeat1 v-if="music.repeatMode === 'one'" class="size-3.5 text-[#ff6478]" />
              <Shuffle v-else-if="music.repeatMode === 'shuffle'" class="size-3.5 text-[#ff6478]" />
              <Repeat v-else class="size-3.5" />
            </button>
            <button
              type="button"
              class="size-7 sm:size-8 flex items-center justify-center text-white/85 hover:text-white active:scale-90 cursor-pointer transition-all"
              title="上一曲 (Shift+←)"
              @click="music.prevTrack()"
            >
              <SkipBack class="size-3.5 sm:size-4 fill-current" />
            </button>
            <button
              type="button"
              class="size-9 rounded-full bg-[#fa2d48] hover:bg-[#ff3b56] text-white flex items-center justify-center shadow-lg shadow-[#fa2d48]/25 active:scale-95 transition-all cursor-pointer"
              :title="music.playing ? '暂停 (Space)' : '播放 (Space)'"
              @click="music.togglePlay()"
            >
              <Loader2 v-if="music.loadingTrack" class="size-4 animate-spin" />
              <Pause v-else-if="music.playing" class="size-4 fill-current" />
              <Play v-else class="size-4 fill-current ml-0.5" />
            </button>
            <button
              type="button"
              class="size-7 sm:size-8 flex items-center justify-center text-white/85 hover:text-white active:scale-90 cursor-pointer transition-all"
              title="下一曲 (Shift+→)"
              @click="music.nextTrack()"
            >
              <SkipForward class="size-3.5 sm:size-4 fill-current" />
            </button>
            <span class="hidden md:inline text-[10.5px] font-mono tabular-nums text-white/40 ml-1 whitespace-nowrap">
              {{ formatTime(displayCurrentTime) }} / {{ formatTime(music.duration) }}
            </span>
          </div>

          <!-- Right: Queue, Sleep Timer & Volume -->
          <div class="flex items-center gap-1 sm:gap-1.5 shrink-0 sm:justify-self-end">
            <div ref="dockMenuTriggersRef" class="flex items-center gap-1.5">
              <button
                type="button"
                class="h-7 px-1 inline-flex items-center gap-1 text-[11px] active:scale-95 transition-all cursor-pointer"
                :class="
                  activeDockMenu === 'queue'
                    ? 'text-[#ff6478] font-medium'
                    : 'text-white/60 hover:text-white'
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
                class="h-7 px-1 inline-flex items-center gap-1 text-[11px] active:scale-95 transition-all cursor-pointer"
                :class="
                  music.sleepMode !== 'off' || activeDockMenu === 'sleep'
                    ? 'text-[#ff6478] font-medium'
                    : 'text-white/60 hover:text-white'
                "
                :title="music.sleepLabel ? `睡眠定时：${music.sleepLabel}` : '睡眠定时'"
                aria-label="睡眠定时"
                @click.stop="activeDockMenu = activeDockMenu === 'sleep' ? 'none' : 'sleep'"
              >
                <Moon class="size-3.5 shrink-0" />
                <span v-if="music.sleepLabel" class="hidden sm:inline font-mono tabular-nums whitespace-nowrap">{{ music.sleepLabel }}</span>
              </button>
            </div>

            <div class="hidden sm:flex items-center gap-1.5 w-24 ml-1">
              <button
                type="button"
                class="size-7 flex items-center justify-center text-white/60 hover:text-white active:scale-90 cursor-pointer shrink-0 transition-all"
                :title="music.muted || music.volume === 0 ? '取消静音 (M)' : '静音 (M)'"
                :aria-label="music.muted || music.volume === 0 ? '取消静音' : '静音'"
                @click="music.toggleMute()"
              >
                <VolumeX v-if="music.muted || music.volume === 0" class="size-3.5 text-[#ff6478]" />
                <Volume2 v-else class="size-3.5" />
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.02"
                :value="music.muted ? 0 : music.volume"
                aria-label="音量"
                class="w-16 h-1 accent-[#fa2d48] cursor-pointer opacity-85 hover:opacity-100"
                @input="onVolumeInput"
              />
            </div>
          </div>
        </div>

        <!-- Refined Frosted Glass Play Queue Panel (Soft Highlight, Mini Covers, Click-Outside Auto-Close) -->
        <div
          v-if="activeDockMenu === 'queue'"
          ref="dockMenuRef"
          class="absolute right-0 bottom-[calc(100%+10px)] z-40 w-72 sm:w-80 rounded-2xl bg-[#16131c]/90 backdrop-blur-2xl ring-1 ring-white/[0.11] p-2.5 text-white shadow-[0_20px_50px_rgba(0,0,0,0.65)] space-y-2"
          @click.stop
        >
          <div class="flex items-center justify-between px-1.5 pt-0.5">
            <span class="text-xs font-medium text-white/80">播放队列 · {{ music.queue.length }}</span>
            <button
              v-if="music.queue.length > 1"
              type="button"
              class="text-[11px] text-white/45 hover:text-[#ff6478] inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="music.clearUpcomingQueue()"
            >
              <Trash2 class="size-3" />
              <span>清空待播</span>
            </button>
          </div>
          <div v-if="music.queue.length === 0" class="py-6 text-center text-xs text-white/45">
            播放队列为空
          </div>
          <div v-else class="max-h-72 overflow-y-auto space-y-1 pr-0.5">
            <div
              v-for="(qt, qi) in music.queue"
              :key="`${qt.videoId}-${qi}`"
              class="group/q flex items-center gap-2.5 px-2 py-1.5 rounded-xl cursor-pointer transition-colors"
              :class="
                qi === music.currentIndex
                  ? 'bg-white/[0.09] ring-1 ring-white/[0.08]'
                  : 'hover:bg-white/[0.05]'
              "
              @click="music.playOrToggleTrack(qt)"
            >
              <div class="relative size-8 rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                <img
                  v-if="isThumbOk(qt.thumbnail)"
                  :src="qt.thumbnail"
                  :alt="qt.title"
                  referrerpolicy="no-referrer"
                  class="w-full h-full object-cover"
                  @error="markThumbFailed(qt.thumbnail)"
                />
                <Music v-else class="size-3.5 text-white/35" />
                <div
                  v-if="qi === music.currentIndex && music.playing"
                  class="absolute inset-0 bg-black/45 flex items-center justify-center"
                >
                  <span class="inline-flex items-end gap-[1.5px] h-2.5">
                    <span class="w-[2px] h-1.5 bg-[#fa2d48] rounded-full animate-pulse" />
                    <span class="w-[2px] h-2.5 bg-[#fa2d48] rounded-full animate-pulse [animation-delay:120ms]" />
                    <span class="w-[2px] h-2 bg-[#fa2d48] rounded-full animate-pulse [animation-delay:240ms]" />
                  </span>
                </div>
              </div>
              <div class="min-w-0 flex-1">
                <div
                  class="text-xs truncate"
                  :class="qi === music.currentIndex ? 'text-[#ff6478] font-medium' : 'text-white/85'"
                >
                  {{ qt.title }}
                </div>
                <div class="text-[10px] text-white/40 truncate">{{ qt.artist }}</div>
              </div>
              <button
                type="button"
                class="size-6 rounded-lg flex items-center justify-center shrink-0 opacity-70 group-hover/q:opacity-100 text-white/40 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
                title="移出队列"
                @click.stop="music.removeFromQueue(qi)"
              >
                <X class="size-3" />
              </button>
            </div>
          </div>
        </div>

        <!-- Refined Frosted Glass Sleep Timer Panel -->
        <div
          v-if="activeDockMenu === 'sleep'"
          ref="dockMenuRef"
          class="absolute right-0 sm:right-24 bottom-[calc(100%+10px)] z-40 w-44 rounded-2xl bg-[#16131c]/90 backdrop-blur-2xl ring-1 ring-white/[0.11] p-1.5 text-white shadow-[0_20px_50px_rgba(0,0,0,0.65)] space-y-0.5"
          @click.stop
        >
          <div class="px-2.5 py-1 text-[11px] font-medium text-white/45">睡眠定时</div>
          <button
            v-for="opt in SLEEP_OPTIONS"
            :key="String(opt.value)"
            type="button"
            class="w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer"
            :class="
              (opt.value === 0 && music.sleepMode === 'off') ||
              (opt.value === 'end-of-track' && music.sleepMode === 'end-of-track')
                ? 'bg-white/[0.1] text-white font-medium'
                : 'text-white/75 hover:bg-white/[0.06] hover:text-white'
            "
            @click="selectSleepOption(opt.value)"
          >
            <span>{{ opt.label }}</span>
            <Check
              v-if="
                (opt.value === 0 && music.sleepMode === 'off') ||
                (opt.value === 'end-of-track' && music.sleepMode === 'end-of-track')
              "
              class="size-3.5 text-[#ff6478]"
            />
          </button>
        </div>
      </footer>
    </div>

    <!-- Compact Add-to-Local-Playlist Picker Overlay -->
    <div
      v-if="playlistPickerTrack"
      class="absolute inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
      @click="playlistPickerTrack = null"
    >
      <div
        class="w-full max-w-xs rounded-2xl bg-[#18151f]/95 ring-1 ring-white/[0.12] shadow-2xl p-4 space-y-3 text-white"
        @click.stop
      >
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="text-xs font-semibold text-white">加入本地歌单</div>
            <div class="text-[11px] text-white/45 truncate mt-0.5">{{ playlistPickerTrack.title }}</div>
          </div>
          <button
            type="button"
            class="size-6 rounded-lg text-white/50 hover:text-white flex items-center justify-center cursor-pointer"
            @click="playlistPickerTrack = null"
          >
            <X class="size-3.5" />
          </button>
        </div>

        <div v-if="music.playlists.length > 0" class="max-h-48 overflow-y-auto space-y-1 pr-0.5">
          <button
            v-for="pl in music.playlists"
            :key="pl.id"
            type="button"
            class="w-full px-2.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
            @click="handlePickPlaylistForTrack(pl)"
          >
            <div class="min-w-0">
              <div class="text-xs font-medium text-white/90 truncate">{{ pl.title }}</div>
              <div class="text-[10.5px] text-white/40">{{ pl.tracks.length }} 首</div>
            </div>
            <Check
              v-if="pl.tracks.some((t) => t.videoId === playlistPickerTrack?.videoId)"
              class="size-3.5 text-[#ff6478] shrink-0"
            />
            <Plus v-else class="size-3.5 text-white/45 shrink-0" />
          </button>
        </div>
        <div v-else class="py-3 text-center text-[11px] text-white/45">
          暂无本地歌单，在下方输入名称直接新建
        </div>

        <form class="flex items-center gap-1.5 pt-1 border-t border-white/[0.07]" @submit.prevent="handleCreateAndAddTrack">
          <input
            v-model="quickPlaylistName"
            type="text"
            maxlength="60"
            placeholder="新建歌单并加入..."
            class="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-black/35 ring-1 ring-white/10 focus:ring-[#fa2d48]/55 text-xs text-white placeholder:text-white/35 outline-none"
          />
          <button
            type="submit"
            :disabled="!quickPlaylistName.trim()"
            class="h-8 px-3 rounded-lg bg-[#fa2d48] hover:bg-[#ff3b56] disabled:opacity-45 text-xs text-white font-medium shrink-0 cursor-pointer transition-colors"
          >
            新建
          </button>
        </form>
      </div>
    </div>
  </div>
</template>
