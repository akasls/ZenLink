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
  X,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from '@/components/ui/sonner';
import {
  useYtMusicStore,
  type YtTrack,
  type YtChannelPlaylistSummary,
} from '@/stores/ytmusic';
import YtMusicSettings from './YtMusicSettings.vue';

const music = useYtMusicStore();
const rootEl = ref<HTMLElement | null>(null);
const sleepPopoverOpen = ref(false);
const queuePopoverOpen = ref(false);
const mobileSleepOpen = ref(false);
const mobileQueueOpen = ref(false);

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
  sleepPopoverOpen.value = false;
  mobileSleepOpen.value = false;
}

const activeView = ref<'discover' | 'favorites' | 'playlist' | 'channel-playlist' | 'settings'>('discover');
const lastNonSettingsView = ref<'discover' | 'favorites' | 'playlist' | 'channel-playlist'>('discover');
const selectedPlaylistId = ref<string>('');
const selectedChannelPlaylistId = ref<string>('');
const searchQuery = ref('');
const lastSearchKeyword = ref('');
const listFilterQuery = ref('');
const searching = ref(false);
const searchResults = ref<YtTrack[]>([]);
const hasSearched = ref(false);
const failedThumbs = ref<Record<string, boolean>>({});

// Smooth non-stuttering scrubber state
const progressBarRef = ref<HTMLDivElement | null>(null);
const isScrubbing = ref(false);
const scrubTime = ref(0);

function isThumbOk(url?: string): boolean {
  return Boolean(url && !failedThumbs.value[url]);
}

function markThumbFailed(url?: string) {
  if (!url) return;
  failedThumbs.value = { ...failedThumbs.value, [url]: true };
}

watch(activeView, (view) => {
  listFilterQuery.value = '';
  window.dispatchEvent(
    new CustomEvent('zenlink:plugin-settings-state', {
      detail: { viewId: 'ytmusic', open: view === 'settings' },
    })
  );
});

async function handleRefreshBoundChannel() {
  if (!music.savedChannel || music.loadingChannel) return;
  try {
    const res = await music.bindChannel(music.savedChannel);
    toast.success(`已同步「${res.channelTitle}」(${res.playlists.length} 个歌单)`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '刷新用户歌单失败');
  }
}

async function handleSelectChannelPlaylist(item: YtChannelPlaylistSummary) {
  selectedChannelPlaylistId.value = item.playlistId;
  activeView.value = 'channel-playlist';
  try {
    await music.loadChannelPlaylistTracks(item);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || `加载歌单「${item.title}」失败`);
  }
}

async function handleRefreshRecommendations() {
  const items = await music.fetchRecommendations(true);
  if (items.length > 0) {
    toast.success('已更新 YouTube Music 推荐曲目');
  }
}

function openSettingsPanel() {
  if (activeView.value !== 'settings') {
    lastNonSettingsView.value = activeView.value;
    activeView.value = 'settings';
  }
}

function onPluginSettingsToggle(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string }>)?.detail;
  if (detail?.viewId !== 'ytmusic') return;
  if (activeView.value === 'settings') {
    activeView.value = lastNonSettingsView.value;
  } else {
    lastNonSettingsView.value = activeView.value;
    activeView.value = 'settings';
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
    if (e.shiftKey) {
      music.prevTrack();
    } else {
      music.seek(Math.max(0, music.currentTime - 10));
    }
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    if (e.shiftKey) {
      music.nextTrack();
    } else {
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
  } else if (e.key === 'Escape' && (sleepPopoverOpen.value || queuePopoverOpen.value || mobileSleepOpen.value || mobileQueueOpen.value)) {
    e.stopPropagation();
    sleepPopoverOpen.value = false;
    queuePopoverOpen.value = false;
    mobileSleepOpen.value = false;
    mobileQueueOpen.value = false;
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

const HOT_QUERIES = ['周杰伦', '陈奕迅', 'Lofi Hip Hop', '久石让', 'City Pop', '林俊杰'];

const activePlaylist = computed(
  () => music.playlists.find((p) => p.id === selectedPlaylistId.value) || null
);

const activeChannelPlaylist = computed(
  () => music.channelPlaylists.find((p) => p.playlistId === selectedChannelPlaylistId.value) || null
);

const loadingActiveChannelPlaylist = computed(
  () =>
    activeView.value === 'channel-playlist' &&
    Boolean(selectedChannelPlaylistId.value) &&
    music.loadingChannelPlaylistId === selectedChannelPlaylistId.value
);

const rawTracks = computed<YtTrack[]>(() => {
  if (activeView.value === 'favorites') return music.favorites;
  if (activeView.value === 'playlist') return activePlaylist.value?.tracks || [];
  if (activeView.value === 'channel-playlist') {
    return music.channelTracksMap[selectedChannelPlaylistId.value] || [];
  }
  return hasSearched.value ? searchResults.value : music.recommendedTracks;
});

const displayedTracks = computed<YtTrack[]>(() => {
  const q = listFilterQuery.value.trim().toLowerCase();
  if (!q || activeView.value === 'discover') return rawTracks.value;
  return rawTracks.value.filter(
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

const volumeModel = computed({
  get: () => [Math.round(music.volume * 100)],
  set: (v: number[]) => music.setVolume((v[0] ?? 80) / 100),
});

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
  scrubTime.value = calcRatioFromPointer(e) * music.duration;
}

function onProgressPointerMove(e: PointerEvent) {
  if (!isScrubbing.value || music.duration <= 0) return;
  scrubTime.value = calcRatioFromPointer(e) * music.duration;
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

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

async function handleSearch(q?: string) {
  const keyword = (q ?? searchQuery.value).trim();
  if (!keyword || searching.value) return;
  searchQuery.value = keyword;
  lastSearchKeyword.value = keyword;
  activeView.value = 'discover';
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

function handleToggleFav(track: YtTrack) {
  const added = music.toggleFavorite(track);
  toast.success(added ? `已收藏「${track.title}」` : `已取消收藏「${track.title}」`);
}

function handleImportedPlaylist(playlistId: string) {
  selectedPlaylistId.value = playlistId;
  activeView.value = 'playlist';
}

function handleUnboundChannel() {
  if (activeView.value === 'channel-playlist') {
    activeView.value = 'discover';
    selectedChannelPlaylistId.value = '';
  }
}
</script>

<template>
  <div ref="rootEl" class="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
    <!-- Top Navigation & Integrated Search Pill -->
    <div
      class="px-3.5 sm:px-5 py-2.5 border-b flex flex-col md:flex-row md:items-center justify-between gap-2.5 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <!-- Top Horizontal Pill Tabs + Bound/Imported Playlists -->
      <nav class="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto scrollbar-none py-0.5">
        <button
          type="button"
          class="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeView === 'discover'
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
          "
          @click="activeView = 'discover'; hasSearched = false"
        >
          <Sparkles class="size-3.5 shrink-0" />
          <span>发现歌曲</span>
        </button>

        <button
          type="button"
          class="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeView === 'favorites'
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
          "
          @click="activeView = 'favorites'"
        >
          <Heart class="size-3.5 shrink-0" />
          <span>我的收藏</span>
          <span class="text-[10px] font-mono tabular-nums opacity-75">{{ music.favorites.length }}</span>
        </button>

        <!-- Bound User Channel Playlists -->
        <template v-if="music.savedChannel">
          <span class="w-px h-4 bg-foreground/15 shrink-0 mx-0.5" aria-hidden="true" />
          <button
            type="button"
            class="shrink-0 size-7 rounded-full bg-foreground/[0.05] hover:bg-foreground/[0.12] flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
            :title="`刷新 ${music.channelTitle || music.savedChannel} 的歌单`"
            :disabled="music.loadingChannel"
            @click="handleRefreshBoundChannel"
          >
            <RefreshCw class="size-3" :class="music.loadingChannel ? 'animate-spin' : ''" />
          </button>
          <span
            v-if="music.loadingChannel && music.channelPlaylists.length === 0"
            class="shrink-0 text-[11px] text-muted-foreground inline-flex items-center gap-1 px-1 whitespace-nowrap"
          >
            <Loader2 class="size-3 animate-spin" />
            <span>同步歌单...</span>
          </span>
          <button
            v-for="item in music.channelPlaylists"
            :key="item.playlistId"
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer max-w-[168px]"
            :class="
              activeView === 'channel-playlist' && selectedChannelPlaylistId === item.playlistId
                ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
            "
            @click="handleSelectChannelPlaylist(item)"
          >
            <Loader2
              v-if="music.loadingChannelPlaylistId === item.playlistId"
              class="size-3 shrink-0 animate-spin"
            />
            <ListMusic v-else class="size-3 shrink-0 opacity-80" />
            <span class="truncate">{{ item.title }}</span>
          </button>
        </template>

        <!-- Imported URL Playlists -->
        <template v-if="music.playlists.length > 0">
          <span class="w-px h-4 bg-foreground/15 shrink-0 mx-0.5" aria-hidden="true" />
          <div
            v-for="pl in music.playlists"
            :key="pl.id"
            class="group shrink-0 inline-flex items-center gap-1 h-8 pl-3 pr-1.5 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer max-w-[180px]"
            :class="
              activeView === 'playlist' && selectedPlaylistId === pl.id
                ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
            "
            @click="selectedPlaylistId = pl.id; activeView = 'playlist'"
          >
            <ListMusic class="size-3 shrink-0 opacity-80" />
            <span class="truncate">{{ pl.title }}</span>
            <button
              type="button"
              class="size-4 rounded-full hover:bg-black/15 flex items-center justify-center shrink-0 cursor-pointer opacity-70 group-hover:opacity-100 transition-opacity"
              title="删除歌单"
              aria-label="删除歌单"
              @click.stop="music.removePlaylist(pl.id); if (activeView === 'playlist' && selectedPlaylistId === pl.id) activeView = 'discover'"
            >
              <X class="size-2.5" />
            </button>
          </div>
        </template>
      </nav>

      <!-- Right Integrated Search Pill (Search button embedded inside right edge) -->
      <form
        class="relative w-full md:w-60 lg:w-68 shrink-0"
        @submit.prevent="handleSearch()"
      >
        <input
          v-model="searchQuery"
          type="text"
          placeholder="搜索歌曲、歌手..."
          class="w-full h-8 pl-3.5 pr-14 rounded-full bg-foreground/[0.07] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.11] focus:ring-2 focus:ring-primary/20 transition-all"
        />
        <button
          v-if="searchQuery"
          type="button"
          aria-label="清空搜索"
          class="absolute right-8 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground cursor-pointer transition-colors"
          @click="searchQuery = ''; hasSearched = false"
        >
          <X class="size-2.5" />
        </button>
        <button
          type="submit"
          class="absolute right-1 top-1/2 -translate-y-1/2 size-6 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center cursor-pointer shadow-xs transition-all"
          title="搜索曲目"
          aria-label="搜索曲目"
        >
          <Loader2 v-if="searching" class="size-3 animate-spin" />
          <Search v-else class="size-3" />
        </button>
      </form>
    </div>

    <!-- Main Full-Width Workspace -->
    <section class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <!-- Settings View (Extracted Component) -->
      <YtMusicSettings
        v-if="activeView === 'settings'"
        @imported-playlist="handleImportedPlaylist"
        @select-channel-playlist="handleSelectChannelPlaylist"
        @unbound-channel="handleUnboundChannel"
      />

      <!-- Track List Body -->
      <div v-else class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
        <!-- Error Status Banner -->
        <div
          v-if="music.errorMsg"
          class="rounded-2xl border border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap"
        >
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <KeyRound class="size-4 shrink-0" />
            <span class="text-xs leading-snug">{{ music.errorMsg }}</span>
          </div>
          <Button
            size="sm"
            class="h-7 px-3 text-xs shrink-0 cursor-pointer"
            @click="openSettingsPanel"
          >
            前往设置
          </Button>
        </div>

        <!-- Featured / Now Playing Hero Card -->
        <div
          v-if="rawTracks.length > 0"
          class="relative rounded-3xl overflow-hidden border p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4 shadow-sm"
          :style="{
            backgroundColor: 'var(--zen-window-card)',
            borderColor: 'var(--zen-glass-border)',
          }"
        >
          <img
            v-if="isThumbOk((music.currentTrack || rawTracks[0])?.thumbnail)"
            :src="(music.currentTrack || rawTracks[0]).thumbnail"
            alt=""
            referrerpolicy="no-referrer"
            class="absolute inset-0 w-full h-full object-cover opacity-15 dark:opacity-20 blur-3xl scale-125 pointer-events-none select-none"
            @error="markThumbFailed((music.currentTrack || rawTracks[0]).thumbnail)"
          />
          <div class="absolute inset-0 bg-gradient-to-r from-background/85 via-background/60 to-background/35 pointer-events-none" />

          <div class="relative z-10 size-20 sm:size-24 rounded-2xl overflow-hidden bg-muted shrink-0 shadow-md ring-1 ring-black/10 dark:ring-white/15 flex items-center justify-center">
            <img
              v-if="isThumbOk((music.currentTrack || rawTracks[0])?.thumbnail)"
              :src="(music.currentTrack || rawTracks[0]).thumbnail"
              :alt="(music.currentTrack || rawTracks[0]).title"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover"
              @error="markThumbFailed((music.currentTrack || rawTracks[0]).thumbnail)"
            />
            <Music v-else class="size-8 text-muted-foreground/70" />
          </div>

          <div class="relative z-10 w-full sm:w-auto min-w-0 flex-1 space-y-1.5">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[10px] font-semibold">
                {{
                  music.playing
                    ? '正在播放'
                    : activeView === 'favorites'
                      ? '我的收藏'
                      : activeView === 'channel-playlist'
                        ? music.channelTitle || '用户歌单'
                        : activeView === 'playlist'
                          ? '导入歌单'
                          : '发现歌曲'
                }}
              </span>
              <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-medium">
                {{ music.cookieConfigured ? '已登录原版音源' : '免登录纯音频直连' }}
              </span>
            </div>
            <h3 class="text-base sm:text-lg font-bold text-foreground truncate m-0 leading-tight">
              {{ (music.currentTrack || rawTracks[0]).title }}
            </h3>
            <p class="text-xs text-muted-foreground truncate m-0">
              {{ (music.currentTrack || rawTracks[0]).artist }} · 共 {{ rawTracks.length }} 首曲目
            </p>
            <div class="flex items-center gap-1.5 sm:gap-2 pt-1 flex-nowrap overflow-x-auto scrollbar-none">
              <Button
                size="sm"
                class="h-8 px-3 sm:px-4 text-xs gap-1.5 rounded-full shadow-sm shrink-0 whitespace-nowrap cursor-pointer"
                @click="
                  music.currentTrack
                    ? music.togglePlay()
                    : music.playTrack(rawTracks[0], rawTracks)
                "
              >
                <Loader2 v-if="music.loadingTrack" class="size-3.5 animate-spin" />
                <Pause v-else-if="music.playing" class="size-3.5 fill-current" />
                <Play v-else class="size-3.5 fill-current" />
                <span>{{ music.playing ? '暂停' : music.currentTrack ? '继续播放' : '播放全部' }}</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                class="h-8 px-2.5 sm:px-3 text-xs gap-1 rounded-full shrink-0 whitespace-nowrap cursor-pointer"
                @click="music.shufflePlay(rawTracks)"
              >
                <Shuffle class="size-3.5" />
                <span>随机播放</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                class="h-8 px-2.5 sm:px-3 text-xs gap-1 rounded-full shrink-0 whitespace-nowrap cursor-pointer"
                @click="music.playTrack(rawTracks[0], rawTracks)"
              >
                <ListMusic class="size-3.5" />
                <span>从头播放</span>
              </Button>
            </div>
          </div>
        </div>

        <!-- Section Title + Hot Queries / Local Playlist Filter -->
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0 shrink-0">
            <h4 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground m-0 truncate">
              <template v-if="activeView === 'favorites'">收藏曲目 ({{ displayedTracks.length }})</template>
              <template v-else-if="activeView === 'playlist'">{{ activePlaylist?.title || '歌单' }} ({{ displayedTracks.length }})</template>
              <template v-else-if="activeView === 'channel-playlist'">{{ activeChannelPlaylist?.title || '用户歌单' }} ({{ displayedTracks.length }})</template>
              <template v-else-if="hasSearched">搜索「{{ lastSearchKeyword || searchQuery }}」({{ searchResults.length }})</template>
              <template v-else>{{ music.recommendationsSource || 'YouTube Music 推荐' }}</template>
            </h4>
            <button
              v-if="activeView === 'discover' && !hasSearched"
              type="button"
              class="size-6 rounded-full hover:bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0 cursor-pointer transition-colors"
              title="刷新推荐歌曲"
              :disabled="music.loadingRecs"
              @click="handleRefreshRecommendations"
            >
              <RefreshCw class="size-3" :class="music.loadingRecs ? 'animate-spin' : ''" />
            </button>
            <button
              v-else-if="activeView === 'channel-playlist' && activeChannelPlaylist"
              type="button"
              class="size-6 rounded-full hover:bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0 cursor-pointer transition-colors"
              title="刷新当前歌单"
              :disabled="loadingActiveChannelPlaylist"
              @click="music.loadChannelPlaylistTracks(activeChannelPlaylist, true)"
            >
              <RefreshCw class="size-3" :class="loadingActiveChannelPlaylist ? 'animate-spin' : ''" />
            </button>
          </div>

          <!-- Hot Search Pills in Discover -->
          <div v-if="activeView === 'discover'" class="w-full sm:w-auto sm:flex-1 min-w-0 flex items-center sm:justify-end gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
            <button
              v-for="tag in HOT_QUERIES"
              :key="tag"
              type="button"
              class="shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] border border-border/70 bg-card hover:bg-primary hover:text-primary-foreground hover:border-primary transition-colors cursor-pointer"
              @click="handleSearch(tag)"
            >
              {{ tag }}
            </button>
          </div>

          <!-- Local Filter Input for Long Favorites / Playlists -->
          <div v-else-if="rawTracks.length > 6" class="relative w-full sm:w-52 shrink-0">
            <Search class="size-3 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              v-model="listFilterQuery"
              type="text"
              placeholder="筛选本列表歌名/歌手..."
              class="w-full h-7 pl-7 pr-6 rounded-full bg-foreground/[0.06] text-[11px] text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1]"
            />
            <button
              v-if="listFilterQuery"
              type="button"
              aria-label="清空筛选"
              class="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 rounded-full hover:bg-foreground/15 flex items-center justify-center text-muted-foreground cursor-pointer"
              @click="listFilterQuery = ''"
            >
              <X class="size-2.5" />
            </button>
          </div>
        </div>

        <div v-if="searching || loadingActiveChannelPlaylist" class="py-16 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 class="size-6 animate-spin text-primary" />
          <span>{{ searching ? '正在检索 YouTube Music 曲库...' : '正在加载歌单曲目...' }}</span>
        </div>

        <div v-else-if="displayedTracks.length === 0" class="py-16 text-center text-xs text-muted-foreground space-y-2">
          <Music class="size-8 mx-auto opacity-30" />
          <div>
            {{
              listFilterQuery
                ? `列表内没有匹配「${listFilterQuery}」的歌曲`
                : activeView === 'favorites'
                  ? '还没有收藏歌曲，点击任意曲目红心即可收藏'
                  : activeView === 'channel-playlist'
                    ? '该歌单暂无公开曲目，可点击刷新重试'
                    : '暂无曲目，请搜索歌曲或在右上角设置绑定用户 / 导入歌单'
            }}
          </div>
        </div>

        <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-1.5 sm:gap-2">
          <div
            v-for="(track, idx) in displayedTracks"
            :key="track.videoId"
            class="group flex items-center gap-3 px-3 py-2 rounded-2xl border transition-all cursor-pointer"
            :class="
              music.currentTrack?.videoId === track.videoId
                ? 'border-primary/50 bg-primary/[0.10] shadow-xs'
                : 'border-transparent hover:border-border/60 hover:bg-card'
            "
            @click="music.playOrToggleTrack(track, displayedTracks)"
          >
            <div class="w-5 text-center shrink-0">
              <span
                v-if="music.currentTrack?.videoId === track.videoId && music.playing"
                class="inline-flex items-end justify-center gap-[2px] h-3.5"
              >
                <span class="w-[2.5px] h-2 bg-primary rounded-full animate-pulse" />
                <span class="w-[2.5px] h-3.5 bg-primary rounded-full animate-pulse [animation-delay:120ms]" />
                <span class="w-[2.5px] h-2.5 bg-primary rounded-full animate-pulse [animation-delay:240ms]" />
              </span>
              <span v-else class="text-[11px] font-mono tabular-nums text-muted-foreground/75">
                {{ String(idx + 1).padStart(2, '0') }}
              </span>
            </div>

            <div class="relative size-11 rounded-xl overflow-hidden bg-muted shrink-0 shadow-xs flex items-center justify-center">
              <img
                v-if="isThumbOk(track.thumbnail)"
                :src="track.thumbnail"
                :alt="track.title"
                referrerpolicy="no-referrer"
                class="w-full h-full object-cover"
                loading="lazy"
                @error="markThumbFailed(track.thumbnail)"
              />
              <Music v-else class="size-4 text-muted-foreground/70" />
              <div
                class="absolute inset-0 bg-black/40 flex items-center justify-center transition-opacity"
                :class="music.currentTrack?.videoId === track.videoId ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
              >
                <Loader2 v-if="music.currentTrack?.videoId === track.videoId && music.loadingTrack" class="size-4 text-white animate-spin" />
                <Pause v-else-if="music.currentTrack?.videoId === track.videoId && music.playing" class="size-4 text-white fill-current" />
                <Play v-else class="size-4 text-white fill-current ml-0.5" />
              </div>
            </div>

            <div class="min-w-0 flex-1">
              <div
                class="text-xs font-semibold truncate"
                :class="music.currentTrack?.videoId === track.videoId ? 'text-primary' : 'text-foreground'"
              >
                {{ track.title }}
              </div>
              <div class="text-[11px] text-muted-foreground truncate mt-0.5">{{ track.artist }}</div>
            </div>

            <span v-if="track.durationText" class="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
              {{ track.durationText }}
            </span>

            <button
              type="button"
              class="size-7 rounded-full flex items-center justify-center shrink-0 text-muted-foreground hover:text-foreground hover:bg-foreground/[0.08] opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
              title="下一首播放"
              aria-label="下一首播放"
              @click.stop="music.addToQueueNext(track)"
            >
              <ListPlus class="size-3.5" />
            </button>

            <button
              type="button"
              class="size-7 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              :class="music.isFavorite(track.videoId) ? 'text-rose-500' : 'text-muted-foreground hover:text-foreground'"
              :title="music.isFavorite(track.videoId) ? '取消收藏' : '收藏'"
              @click.stop="handleToggleFav(track)"
            >
              <Heart class="size-3.5" :class="music.isFavorite(track.videoId) ? 'fill-current' : ''" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Persistent Bottom iOS Player Dock -->
    <footer
      class="px-3 sm:px-4 py-2 sm:py-2.5 border-t flex flex-col sm:flex-row items-center gap-1.5 sm:gap-3 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <!-- Track Info + Mobile Compact Controls -->
      <div class="flex items-center justify-between gap-2 w-full sm:w-56 min-w-0 shrink-0">
        <div class="flex items-center gap-2.5 min-w-0 flex-1">
          <div class="size-9 sm:size-10 rounded-xl overflow-hidden bg-muted shrink-0 flex items-center justify-center">
            <img
              v-if="isThumbOk(music.currentTrack?.thumbnail)"
              :src="music.currentTrack!.thumbnail"
              :alt="music.currentTrack!.title"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover"
              @error="markThumbFailed(music.currentTrack!.thumbnail)"
            />
            <Music v-else class="size-4 text-muted-foreground" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-xs font-semibold text-foreground truncate">
              {{ music.currentTrack?.title || '未在播放' }}
            </div>
            <div class="text-[11px] text-muted-foreground truncate">
              {{ music.errorMsg || music.currentTrack?.artist || '点击任意歌曲开始播放' }}
            </div>
          </div>
        </div>

        <!-- Mobile-only Inline Controls -->
        <div class="flex sm:hidden items-center gap-1 shrink-0">
          <!-- Mobile Queue Popover -->
          <Popover v-model:open="mobileQueueOpen">
            <PopoverTrigger as-child>
              <button
                type="button"
                class="h-7 px-1.5 rounded-full hover:bg-foreground/[0.08] flex items-center gap-0.5 justify-center text-muted-foreground cursor-pointer transition-colors"
                title="播放队列"
                aria-label="播放队列"
              >
                <ListMusic class="size-3.5 shrink-0" />
                <span class="text-[10px] font-mono tabular-nums">{{ music.queue.length }}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" side="top" class="w-72 p-2 space-y-2">
              <div class="flex items-center justify-between px-1.5">
                <span class="text-xs font-semibold text-foreground">播放队列 ({{ music.queue.length }})</span>
                <button
                  v-if="music.queue.length > 1"
                  type="button"
                  class="text-[11px] text-muted-foreground hover:text-destructive inline-flex items-center gap-1 cursor-pointer"
                  @click="music.clearUpcomingQueue()"
                >
                  <Trash2 class="size-3" />
                  <span>清空待播</span>
                </button>
              </div>
              <div class="max-h-64 overflow-y-auto space-y-0.5">
                <div
                  v-for="(qt, qi) in music.queue"
                  :key="`${qt.videoId}-${qi}`"
                  class="flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors"
                  :class="qi === music.currentIndex ? 'bg-primary/12 text-primary font-medium' : 'hover:bg-foreground/[0.06] text-foreground'"
                  @click="music.playOrToggleTrack(qt)"
                >
                  <div class="min-w-0 flex-1">
                    <div class="text-xs truncate">{{ qt.title }}</div>
                    <div class="text-[10px] text-muted-foreground truncate">{{ qt.artist }}</div>
                  </div>
                  <button
                    type="button"
                    class="size-5 rounded-full hover:bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-destructive shrink-0 cursor-pointer"
                    title="移出队列"
                    @click.stop="music.removeFromQueue(qi)"
                  >
                    <X class="size-3" />
                  </button>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          <Popover v-model:open="mobileSleepOpen">
            <PopoverTrigger as-child>
              <button
                type="button"
                class="h-7 px-1.5 rounded-full hover:bg-foreground/[0.08] flex items-center gap-1 justify-center cursor-pointer transition-colors"
                :class="music.sleepMode !== 'off' ? 'text-primary bg-primary/10' : 'text-muted-foreground'"
                :title="music.sleepLabel ? `睡眠定时：${music.sleepLabel}` : '睡眠定时'"
                aria-label="睡眠定时"
              >
                <Moon class="size-3.5 shrink-0" />
                <span v-if="music.sleepMode === 'timer'" class="text-[10px] font-mono tabular-nums">{{ music.sleepLabel }}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" side="top" class="w-40 p-1.5 space-y-0.5">
              <div class="px-2 py-1 text-[11px] font-medium text-muted-foreground">睡眠定时</div>
              <button
                v-for="opt in SLEEP_OPTIONS"
                :key="String(opt.value)"
                type="button"
                class="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer"
                :class="
                  (opt.value === 0 && music.sleepMode === 'off') ||
                  (opt.value === 'end-of-track' && music.sleepMode === 'end-of-track')
                    ? 'text-primary font-semibold bg-primary/10'
                    : 'text-foreground/90'
                "
                @click="selectSleepOption(opt.value)"
              >
                {{ opt.label }}
              </button>
            </PopoverContent>
          </Popover>

          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-foreground cursor-pointer"
            title="上一曲"
            @click="music.prevTrack()"
          >
            <SkipBack class="size-3.5 fill-current" />
          </button>
          <button
            type="button"
            class="size-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-sm active:scale-95 transition-all cursor-pointer"
            :title="music.playing ? '暂停' : '播放'"
            @click="music.togglePlay()"
          >
            <Loader2 v-if="music.loadingTrack" class="size-3.5 animate-spin" />
            <Pause v-else-if="music.playing" class="size-3.5 fill-current" />
            <Play v-else class="size-3.5 fill-current ml-0.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-foreground cursor-pointer"
            title="下一曲"
            @click="music.nextTrack()"
          >
            <SkipForward class="size-3.5 fill-current" />
          </button>
        </div>
      </div>

      <!-- Center Controls (Desktop) & Smooth Non-Stuttering Scrubber with Buffer Track -->
      <div class="flex-1 w-full flex flex-col items-center gap-1 min-w-0">
        <div class="hidden sm:flex items-center gap-3">
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
            :title="music.repeatMode === 'one' ? '单曲循环' : music.repeatMode === 'shuffle' ? '随机播放' : '列表循环'"
            @click="music.cycleRepeatMode()"
          >
            <Repeat1 v-if="music.repeatMode === 'one'" class="size-3.5 text-primary" />
            <Shuffle v-else-if="music.repeatMode === 'shuffle'" class="size-3.5 text-primary" />
            <Repeat v-else class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-foreground cursor-pointer"
            title="上一曲 (Shift+←)"
            @click="music.prevTrack()"
          >
            <SkipBack class="size-4 fill-current" />
          </button>
          <button
            type="button"
            class="size-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-sm hover:opacity-90 active:scale-95 transition-all cursor-pointer"
            :title="music.playing ? '暂停 (Space)' : '播放 (Space)'"
            @click="music.togglePlay()"
          >
            <Loader2 v-if="music.loadingTrack" class="size-4 animate-spin" />
            <Pause v-else-if="music.playing" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current ml-0.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-foreground cursor-pointer"
            title="下一曲 (Shift+→)"
            @click="music.nextTrack()"
          >
            <SkipForward class="size-4 fill-current" />
          </button>
        </div>

        <div class="w-full max-w-md flex items-center gap-2 text-[10px] font-mono tabular-nums text-muted-foreground">
          <span class="w-8 text-right shrink-0">{{ formatTime(displayCurrentTime) }}</span>
          <div
            ref="progressBarRef"
            class="relative flex-1 h-4 flex items-center cursor-pointer group/scrubber touch-none"
            @pointerdown="onProgressPointerDown"
            @pointermove="onProgressPointerMove"
            @pointerup="onProgressPointerUp"
            @pointercancel="onProgressPointerUp"
          >
            <div class="relative w-full h-1 group-hover/scrubber:h-1.5 rounded-full bg-foreground/15 transition-all">
              <div
                class="absolute inset-y-0 left-0 rounded-full bg-foreground/20"
                :style="{ width: `${bufferedPercent}%` }"
              />
              <div
                class="absolute inset-y-0 left-0 rounded-full bg-primary"
                :style="{ width: `${progressPercent}%` }"
              />
              <div
                v-if="music.duration > 0"
                class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3 rounded-full bg-primary shadow-sm ring-2 ring-background transition-opacity"
                :class="isScrubbing ? 'opacity-100 scale-110' : 'opacity-0 group-hover/scrubber:opacity-100'"
                :style="{ left: `${progressPercent}%` }"
              />
            </div>
          </div>
          <span class="w-8 shrink-0">{{ formatTime(music.duration) }}</span>
        </div>
      </div>

      <!-- Desktop Right Controls: Queue, Sleep Timer & Volume -->
      <div class="hidden sm:flex items-center gap-1.5 shrink-0">
        <!-- Play Queue Popover -->
        <Popover v-model:open="queuePopoverOpen">
          <PopoverTrigger as-child>
            <button
              type="button"
              class="h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer"
              title="当前播放队列"
              aria-label="当前播放队列"
            >
              <ListMusic class="size-3.5 shrink-0" />
              <span class="font-mono tabular-nums">{{ music.queue.length }}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" side="top" class="w-72 p-2.5 space-y-2">
            <div class="flex items-center justify-between px-1">
              <span class="text-xs font-semibold text-foreground">播放队列 ({{ music.queue.length }})</span>
              <button
                v-if="music.queue.length > 1"
                type="button"
                class="text-[11px] text-muted-foreground hover:text-destructive inline-flex items-center gap-1 cursor-pointer"
                @click="music.clearUpcomingQueue()"
              >
                <Trash2 class="size-3" />
                <span>清空待播</span>
              </button>
            </div>
            <div v-if="music.queue.length === 0" class="py-6 text-center text-xs text-muted-foreground">
              播放队列为空
            </div>
            <div v-else class="max-h-72 overflow-y-auto space-y-0.5 pr-0.5">
              <div
                v-for="(qt, qi) in music.queue"
                :key="`${qt.videoId}-${qi}`"
                class="group/q flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors"
                :class="qi === music.currentIndex ? 'bg-primary/12 text-primary font-medium' : 'hover:bg-foreground/[0.06] text-foreground'"
                @click="music.playOrToggleTrack(qt)"
              >
                <span class="w-4 text-[10px] font-mono tabular-nums text-muted-foreground shrink-0 text-center">
                  {{ qi + 1 }}
                </span>
                <div class="min-w-0 flex-1">
                  <div class="text-xs truncate">{{ qt.title }}</div>
                  <div class="text-[10px] text-muted-foreground truncate">{{ qt.artist }}</div>
                </div>
                <button
                  type="button"
                  class="size-5 rounded-full hover:bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-destructive shrink-0 opacity-70 group-hover/q:opacity-100 cursor-pointer"
                  title="移出队列"
                  @click.stop="music.removeFromQueue(qi)"
                >
                  <X class="size-3" />
                </button>
              </div>
            </div>
          </PopoverContent>
        </Popover>

        <!-- Sleep Timer -->
        <Popover v-model:open="sleepPopoverOpen">
          <PopoverTrigger as-child>
            <button
              type="button"
              class="h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] transition-colors cursor-pointer"
              :class="
                music.sleepMode !== 'off'
                  ? 'bg-primary/15 text-primary font-medium'
                  : 'text-muted-foreground hover:text-foreground hover:bg-foreground/[0.08]'
              "
              :title="music.sleepLabel ? `睡眠定时：${music.sleepLabel}` : '睡眠定时'"
              aria-label="睡眠定时"
            >
              <Moon class="size-3.5 shrink-0" />
              <span v-if="music.sleepLabel" class="font-mono tabular-nums whitespace-nowrap">{{ music.sleepLabel }}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" side="top" class="w-40 p-1.5 space-y-0.5">
            <div class="px-2 py-1 text-[11px] font-medium text-muted-foreground">睡眠定时</div>
            <button
              v-for="opt in SLEEP_OPTIONS"
              :key="String(opt.value)"
              type="button"
              class="w-full text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-foreground/[0.07] transition-colors cursor-pointer"
              :class="
                (opt.value === 0 && music.sleepMode === 'off') ||
                (opt.value === 'end-of-track' && music.sleepMode === 'end-of-track')
                  ? 'text-primary font-semibold bg-primary/10'
                  : 'text-foreground/90'
              "
              @click="selectSleepOption(opt.value)"
            >
              {{ opt.label }}
            </button>
          </PopoverContent>
        </Popover>

        <div class="flex items-center gap-1.5 w-28">
          <button
            type="button"
            class="size-6 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer shrink-0 transition-colors"
            :title="music.muted || music.volume === 0 ? '取消静音 (M)' : '静音 (M)'"
            :aria-label="music.muted || music.volume === 0 ? '取消静音' : '静音'"
            @click="music.toggleMute()"
          >
            <VolumeX v-if="music.muted || music.volume === 0" class="size-3.5 text-rose-500" />
            <Volume2 v-else class="size-3.5" />
          </button>
          <Slider v-model="volumeModel" :min="0" :max="100" :step="1" class="flex-1" />
        </div>
      </div>
    </footer>
  </div>
</template>
