<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import {
  Search,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Heart,
  ListMusic,
  Link2,
  Loader2,
  Trash2,
  Volume2,
  VolumeX,
  Moon,
  Repeat,
  Repeat1,
  Shuffle,
  Music,
  Sparkles,
  Server,
  UserSearch,
  RefreshCw,
  Check,
  KeyRound,
  Globe,
  X,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import {
  useYtMusicStore,
  type YtTrack,
  type YtChannelPlaylistSummary,
} from '@/stores/ytmusic';

const authStore = useAuthStore();
const siteStore = useSiteStore();
const music = useYtMusicStore();
const savingGuestAccess = ref(false);

async function handleToggleGuestAccess(next: boolean) {
  if (savingGuestAccess.value) return;
  savingGuestAccess.value = true;
  try {
    await siteStore.saveYtMusicPublicEnabled(next);
    toast.success(next ? '已向游客开放 YouTube Music' : '已关闭游客访问，仅管理员可用');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存访客权限设置失败');
  } finally {
    savingGuestAccess.value = false;
  }
}
const rootEl = ref<HTMLElement | null>(null);
const sleepPopoverOpen = ref(false);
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
}

const activeView = ref<'discover' | 'favorites' | 'playlist' | 'channel-playlist' | 'settings'>('discover');
const lastNonSettingsView = ref<'discover' | 'favorites' | 'playlist' | 'channel-playlist'>('discover');
const selectedPlaylistId = ref<string>('');
const selectedChannelPlaylistId = ref<string>('');
const searchQuery = ref('');
const lastSearchKeyword = ref('');
const searching = ref(false);
const searchResults = ref<YtTrack[]>([]);
const hasSearched = ref(false);

const playlistUrlInput = ref('');
const pipedApiInput = ref(music.pipedApi || '');
const channelInput = ref(music.savedChannel || '');
const cookieInput = ref('');
const savingCookie = ref(false);
const testingCookie = ref(false);
const bindingChannel = ref(false);
const importing = ref(false);
const failedThumbs = ref<Record<string, boolean>>({});

function isThumbOk(url?: string): boolean {
  return Boolean(url && !failedThumbs.value[url]);
}

function markThumbFailed(url?: string) {
  if (!url) return;
  failedThumbs.value = { ...failedThumbs.value, [url]: true };
}

function handleSavePipedNode() {
  const raw = pipedApiInput.value.trim();
  if (raw && !/^https:\/\//i.test(raw)) {
    toast.error('自定义音频节点必须以 https:// 开头');
    return;
  }
  music.setPipedApi(raw);
  toast.success(raw ? '已保存自定义 Piped 音频节点' : '已恢复默认解析策略');
}

function handleResetPipedNode() {
  pipedApiInput.value = '';
  music.setPipedApi('');
  toast.success('已清除自定义节点');
}

async function handleSaveCookies() {
  const raw = cookieInput.value.trim();
  if (!raw || savingCookie.value) return;
  savingCookie.value = true;
  try {
    const res = await music.saveCookies(raw);
    cookieInput.value = '';
    toast.success(`已加密保存 YouTube Cookie (${res.cookieCount} 条)`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存 Cookie 失败，请确认已登录管理员账户');
  } finally {
    savingCookie.value = false;
  }
}

async function handleClearCookies() {
  if (savingCookie.value) return;
  savingCookie.value = true;
  try {
    await music.clearCookies();
    cookieInput.value = '';
    toast.success('已清除 YouTube Cookie');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '清除 Cookie 失败');
  } finally {
    savingCookie.value = false;
  }
}

async function handleTestCookies() {
  if (testingCookie.value) return;
  testingCookie.value = true;
  try {
    const res = await music.testCookies();
    if (res.ok) {
      toast.success(res.message);
    } else {
      toast.warning(res.message);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '连通性测试失败');
  } finally {
    testingCookie.value = false;
  }
}

async function handleBindChannel() {
  const ch = channelInput.value.trim();
  if (!ch || bindingChannel.value) return;
  bindingChannel.value = true;
  try {
    const res = await music.bindChannel(ch);
    toast.success(`已绑定「${res.channelTitle}」，侧边栏已自动加载 ${res.playlists.length} 个歌单`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '绑定用户歌单失败，请检查用户名或频道链接');
  } finally {
    bindingChannel.value = false;
  }
}

function handleUnbindChannel() {
  music.unbindChannel();
  channelInput.value = '';
  if (activeView.value === 'channel-playlist') {
    activeView.value = 'discover';
    selectedChannelPlaylistId.value = '';
  }
  toast.success('已解除用户绑定');
}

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
    pipedApiInput.value = music.pipedApi || '';
    channelInput.value = music.savedChannel || '';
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
    pipedApiInput.value = music.pipedApi || '';
    channelInput.value = music.savedChannel || '';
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
  } else if (e.key.toLowerCase() === 'm') {
    e.preventDefault();
    music.toggleMute();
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

const displayedTracks = computed<YtTrack[]>(() => {
  if (activeView.value === 'favorites') return music.favorites;
  if (activeView.value === 'playlist') return activePlaylist.value?.tracks || [];
  if (activeView.value === 'channel-playlist') {
    return music.channelTracksMap[selectedChannelPlaylistId.value] || [];
  }
  return hasSearched.value ? searchResults.value : music.recommendedTracks;
});

const progressModel = computed({
  get: () => [Math.floor(music.currentTime)],
  set: (v: number[]) => music.seek(v[0] ?? 0),
});

const volumeModel = computed({
  get: () => [Math.round(music.volume * 100)],
  set: (v: number[]) => music.setVolume((v[0] ?? 80) / 100),
});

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

async function handleImportPlaylist() {
  const url = playlistUrlInput.value.trim();
  if (!url || importing.value) return;
  importing.value = true;
  try {
    const pl = await music.importPlaylistByUrl(url);
    playlistUrlInput.value = '';
    selectedPlaylistId.value = pl.id;
    activeView.value = 'playlist';
  } catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '导入歌单失败');
  } finally {
    importing.value = false;
  }
}

function handleToggleFav(track: YtTrack) {
  const added = music.toggleFavorite(track);
  toast.success(added ? `已收藏「${track.title}」` : `已取消收藏「${track.title}」`);
}
</script>

<template>
  <div ref="rootEl" class="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
    <div class="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
      <!-- Left Sidebar -->
      <aside
        class="w-full md:w-56 border-b md:border-b-0 md:border-r flex flex-col shrink-0 overflow-hidden"
        :style="{
          backgroundColor: 'var(--zen-window-header)',
          borderColor: 'var(--zen-glass-border)',
        }"
      >
        <div class="p-3 flex items-center gap-2 shrink-0">
          <div class="relative flex-1 min-w-0">
            <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="搜索歌曲、歌手..."
              class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.07] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.11] transition-all"
              @keyup.enter="handleSearch()"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground cursor-pointer"
              @click="searchQuery = ''; hasSearched = false"
            >
              <X class="size-2.5" />
            </button>
          </div>
          <button
            type="button"
            class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 cursor-pointer shadow-xs transition-all"
            title="搜索曲目"
            @click="handleSearch()"
          >
            <Loader2 v-if="searching" class="size-3.5 animate-spin" />
            <Search v-else class="size-3.5" />
          </button>
        </div>

        <nav class="flex md:flex-col gap-1 px-2 pb-2 md:flex-1 overflow-x-auto md:overflow-y-auto scrollbar-none">
          <button
            type="button"
            class="shrink-0 md:w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs whitespace-nowrap transition-colors cursor-pointer text-left"
            :class="activeView === 'discover' ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
            @click="activeView = 'discover'; hasSearched = false"
          >
            <Sparkles class="size-3.5 shrink-0" />
            <span>发现歌曲</span>
          </button>

          <button
            type="button"
            class="shrink-0 md:w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs whitespace-nowrap transition-colors cursor-pointer text-left"
            :class="activeView === 'favorites' ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
            @click="activeView = 'favorites'"
          >
            <span class="flex items-center gap-2">
              <Heart class="size-3.5 shrink-0" />
              <span>我的收藏</span>
            </span>
            <span class="text-[10px] font-mono opacity-75">{{ music.favorites.length }}</span>
          </button>

          <!-- Mobile: Bound User Playlists & Imported Playlists as horizontal pills -->
          <template v-if="music.channelPlaylists.length > 0">
            <button
              v-for="item in music.channelPlaylists"
              :key="`m-ch-${item.playlistId}`"
              type="button"
              class="md:hidden shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs whitespace-nowrap transition-colors cursor-pointer max-w-[160px]"
              :class="activeView === 'channel-playlist' && selectedChannelPlaylistId === item.playlistId ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
              @click="handleSelectChannelPlaylist(item)"
            >
              <ListMusic class="size-3.5 shrink-0 opacity-80" />
              <span class="truncate">{{ item.title }}</span>
            </button>
          </template>
          <template v-if="music.playlists.length > 0">
            <div
              v-for="pl in music.playlists"
              :key="`m-pl-${pl.id}`"
              class="md:hidden shrink-0 inline-flex items-center gap-1 pl-3 pr-1.5 py-1.5 rounded-xl text-xs whitespace-nowrap transition-colors cursor-pointer max-w-[180px]"
              :class="activeView === 'playlist' && selectedPlaylistId === pl.id ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
              @click="selectedPlaylistId = pl.id; activeView = 'playlist'"
            >
              <ListMusic class="size-3.5 shrink-0 opacity-80" />
              <span class="truncate">{{ pl.title }}</span>
              <button
                type="button"
                class="size-4 rounded-full hover:bg-black/15 flex items-center justify-center shrink-0 cursor-pointer"
                title="删除歌单"
                aria-label="删除歌单"
                @click.stop="music.removePlaylist(pl.id); if (activeView === 'playlist' && selectedPlaylistId === pl.id) activeView = 'discover'"
              >
                <X class="size-2.5" />
              </button>
            </div>
          </template>

          <!-- Desktop: Bound User Playlists (auto-synced from Settings username) -->
          <div
            v-if="music.savedChannel"
            class="hidden md:block pt-2 mt-1 border-t space-y-0.5"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="px-3 py-1 flex items-center justify-between gap-1">
              <span class="text-[10px] font-semibold tracking-wider text-muted-foreground truncate" :title="music.channelTitle || music.savedChannel">
                {{ music.channelTitle || music.savedChannel }} 的歌单
              </span>
              <button
                type="button"
                class="size-5 rounded-full hover:bg-foreground/10 flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0 cursor-pointer transition-colors"
                title="刷新用户歌单"
                :disabled="music.loadingChannel"
                @click="handleRefreshBoundChannel"
              >
                <RefreshCw class="size-3" :class="music.loadingChannel ? 'animate-spin' : ''" />
              </button>
            </div>
            <div v-if="music.loadingChannel && music.channelPlaylists.length === 0" class="px-3 py-2 text-[11px] text-muted-foreground flex items-center gap-1.5">
              <Loader2 class="size-3 animate-spin shrink-0" />
              <span>正在同步歌单...</span>
            </div>
            <div v-else-if="music.channelPlaylists.length === 0" class="px-3 py-1.5 text-[11px] text-muted-foreground">
              暂无公开歌单
            </div>
            <button
              v-for="item in music.channelPlaylists"
              :key="item.playlistId"
              type="button"
              class="w-full flex items-center justify-between gap-1.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
              :class="activeView === 'channel-playlist' && selectedChannelPlaylistId === item.playlistId ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
              @click="handleSelectChannelPlaylist(item)"
            >
              <span class="flex items-center gap-2 min-w-0">
                <Loader2
                  v-if="music.loadingChannelPlaylistId === item.playlistId"
                  class="size-3.5 shrink-0 animate-spin"
                />
                <ListMusic v-else class="size-3.5 shrink-0 opacity-80" />
                <span class="truncate">{{ item.title }}</span>
              </span>
              <span v-if="item.trackCountText" class="text-[10px] opacity-65 shrink-0 truncate max-w-[44px]">
                {{ item.trackCountText }}
              </span>
            </button>
          </div>

          <!-- Desktop: Manually Imported URL Playlists -->
          <div
            v-if="music.playlists.length > 0"
            class="hidden md:block pt-2 mt-1 border-t space-y-0.5"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              已导入歌单
            </div>
            <div
              v-for="pl in music.playlists"
              :key="pl.id"
              class="group flex items-center justify-between gap-1 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer"
              :class="activeView === 'playlist' && selectedPlaylistId === pl.id ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
              @click="selectedPlaylistId = pl.id; activeView = 'playlist'"
            >
              <span class="flex items-center gap-2 min-w-0">
                <ListMusic class="size-3.5 shrink-0 opacity-80" />
                <span class="truncate">{{ pl.title }}</span>
              </span>
              <button
                type="button"
                class="opacity-0 group-hover:opacity-100 size-5 rounded-full hover:bg-black/15 flex items-center justify-center shrink-0 cursor-pointer"
                title="删除歌单"
                @click.stop="music.removePlaylist(pl.id)"
              >
                <Trash2 class="size-3" />
              </button>
            </div>
          </div>
        </nav>
      </aside>

      <!-- Main Workspace -->
      <section class="flex-1 min-w-0 flex flex-col overflow-hidden">
        <!-- Settings View (Triggered by Top-Right Gear Button) -->
        <div v-if="activeView === 'settings'" class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          <div>
            <h3 class="text-sm font-semibold text-foreground m-0">YouTube Music 设置</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5">
              绑定 YouTube / YouTube Music 用户自动在侧边栏显示歌单、导入歌单链接，以及配置播放引擎、访客权限与解析节点
            </p>
          </div>

          <!-- 0.0 访客访问权限开关（仅管理员可见） -->
          <div
            v-if="authStore.isLoggedIn"
            class="rounded-2xl border p-4 flex items-center justify-between gap-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <Globe class="size-4 text-sky-500 shrink-0" />
              <div class="min-w-0">
                <div class="text-xs font-semibold text-foreground">开放给游客使用</div>
                <div class="text-[11px] text-muted-foreground">
                  关闭后未登录访客将无法打开 YouTube Music 或调用音乐搜索/播放接口，仅管理员登录后可用
                </div>
              </div>
            </div>
            <Switch
              :model-value="siteStore.ytmusicPublicEnabled"
              :disabled="savingGuestAccess"
              aria-label="开放 YouTube Music 给游客"
              @update:model-value="handleToggleGuestAccess"
            />
          </div>

          <!-- 0. YouTube Cookie 登录（纯音频无广告播放） -->
          <div
            class="rounded-2xl border p-4 space-y-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 min-w-0">
                <KeyRound class="size-4 text-amber-500 shrink-0" />
                <div class="min-w-0">
                  <div class="text-xs font-semibold text-foreground">YouTube Cookie 登录</div>
                  <div class="text-[11px] text-muted-foreground">
                    纯音频直连无广告播放（不显示视频画面）。粘贴浏览器导出的 Netscape cookies.txt 或 Cookie 请求头，服务端 AES-256 加密保存
                  </div>
                </div>
              </div>
              <span
                class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0"
                :class="
                  music.cookieConfigured
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                "
              >
                {{ music.cookieConfigured ? `已登录 (${music.cookieCount} 条 Cookie)` : '未登录' }}
              </span>
            </div>

            <div v-if="!authStore.isLoggedIn" class="text-[11px] text-amber-600 dark:text-amber-400 bg-amber-500/10 rounded-xl px-3 py-2">
              请先登录 ZenLink 管理员账户，再保存或清除 YouTube Cookie。
            </div>

            <template v-else>
              <textarea
                v-model="cookieInput"
                rows="3"
                placeholder="粘贴 Netscape cookies.txt 全文，或从浏览器 F12 复制 YouTube 请求头中的 Cookie 字符串..."
                class="w-full rounded-xl border bg-background/60 px-3 py-2 text-xs font-mono text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-primary resize-y"
                :style="{ borderColor: 'var(--zen-glass-border)' }"
              />
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  class="h-8 px-3 text-xs gap-1.5 cursor-pointer"
                  :disabled="savingCookie || !cookieInput.trim()"
                  @click="handleSaveCookies"
                >
                  <Loader2 v-if="savingCookie" class="size-3.5 animate-spin" />
                  <span>{{ music.cookieConfigured ? '更新 Cookie' : '保存 Cookie' }}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  class="h-8 px-3 text-xs gap-1.5 cursor-pointer"
                  :disabled="testingCookie"
                  @click="handleTestCookies"
                >
                  <Loader2 v-if="testingCookie" class="size-3.5 animate-spin" />
                  <span>{{ testingCookie ? '测试中...' : '测试音频解析' }}</span>
                </Button>
                <Button
                  v-if="music.cookieConfigured"
                  size="sm"
                  variant="outline"
                  class="h-8 px-3 text-xs text-destructive hover:text-destructive cursor-pointer"
                  :disabled="savingCookie"
                  @click="handleClearCookies"
                >
                  清除 Cookie
                </Button>
              </div>
            </template>
          </div>

          <!-- 1. 导入歌单 / 单曲 URL -->
          <div
            class="rounded-2xl border p-4 space-y-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center gap-2">
              <Link2 class="size-4 text-rose-500 shrink-0" />
              <div>
                <div class="text-xs font-semibold text-foreground">导入歌单或单曲 URL</div>
                <div class="text-[11px] text-muted-foreground">
                  粘贴任意公开的 YouTube / YouTube Music 歌单或单曲链接，自动解析并加入左侧歌单
                </div>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Input
                v-model="playlistUrlInput"
                placeholder="https://music.youtube.com/playlist?list=... 或单曲链接"
                class="flex-1 min-w-[200px] h-8 text-xs"
                @keyup.enter="handleImportPlaylist"
              />
              <Button
                size="sm"
                class="h-8 px-3 text-xs whitespace-nowrap shrink-0 cursor-pointer"
                :disabled="importing || !playlistUrlInput.trim()"
                @click="handleImportPlaylist"
              >
                <Loader2 v-if="importing" class="size-3.5 mr-1 animate-spin" />
                <span>{{ importing ? '解析中...' : '导入歌单' }}</span>
              </Button>
            </div>
          </div>

          <!-- 2. 绑定 YouTube / YouTube Music 用户（默认在侧边栏展示歌单） -->
          <div
            class="rounded-2xl border p-4 space-y-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 min-w-0">
                <UserSearch class="size-4 text-primary shrink-0" />
                <div class="min-w-0">
                  <div class="text-xs font-semibold text-foreground">绑定 YouTube / YouTube Music 用户</div>
                  <div class="text-[11px] text-muted-foreground">
                    填入用户名（如 LofiGirl、@LofiGirl）、频道 ID（UC...）或频道主页链接，保存后自动在左侧边栏持续展示该用户的公开歌单
                  </div>
                </div>
              </div>
              <span
                v-if="music.savedChannel"
                class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
              >
                已绑定 · {{ music.channelPlaylists.length }} 个歌单
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <Input
                v-model="channelInput"
                placeholder="例如：@LofiGirl、LofiGirl 或 https://music.youtube.com/channel/UC..."
                class="flex-1 min-w-[200px] h-8 text-xs"
                @keyup.enter="handleBindChannel"
              />
              <Button
                size="sm"
                class="h-8 px-3 text-xs gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                :disabled="bindingChannel || !channelInput.trim()"
                @click="handleBindChannel"
              >
                <Loader2 v-if="bindingChannel" class="size-3.5 animate-spin" />
                <Check v-else class="size-3.5" />
                <span>{{ bindingChannel ? '同步中...' : '保存并绑定' }}</span>
              </Button>
              <Button
                v-if="music.savedChannel"
                size="sm"
                variant="outline"
                class="h-8 px-2.5 text-xs text-destructive hover:text-destructive whitespace-nowrap shrink-0 cursor-pointer"
                :disabled="bindingChannel"
                @click="handleUnbindChannel"
              >
                解除绑定
              </Button>
            </div>

            <div
              v-if="music.savedChannel && music.channelPlaylists.length > 0"
              class="rounded-xl bg-foreground/[0.04] px-3 py-2 text-[11px] text-muted-foreground flex items-center justify-between gap-2 flex-wrap"
            >
              <span>
                已将「<strong class="text-foreground">{{ music.channelTitle || music.savedChannel }}</strong>」的 {{ music.channelPlaylists.length }} 个公开歌单固定到侧边栏，点击即可直接播放。
              </span>
              <button
                type="button"
                class="text-primary hover:underline font-medium shrink-0 cursor-pointer"
                @click="handleSelectChannelPlaylist(music.channelPlaylists[0])"
              >
                立即查看 →
              </button>
            </div>
          </div>

          <!-- 3. 自定义 Piped 解析节点（选填备用） -->
          <div
            class="rounded-2xl border p-4 space-y-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center gap-2">
              <Server class="size-4 text-primary shrink-0" />
              <div>
                <div class="text-xs font-semibold text-foreground">自定义 Piped 解析节点（选填备用）</div>
                <div class="text-[11px] text-muted-foreground">
                  当服务端未安装 yt-dlp 时，可通过自建或可用的 Piped API 节点解析无广告音频流
                </div>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 pt-1">
              <Input
                v-model="pipedApiInput"
                placeholder="自定义 Piped API 节点（选填，如 https://api.piped.private.coffee）"
                class="flex-1 min-w-[220px] h-8 text-xs font-mono"
                @keyup.enter="handleSavePipedNode"
              />
              <Button size="sm" class="h-8 px-3 text-xs cursor-pointer" @click="handleSavePipedNode">
                保存节点
              </Button>
              <Button
                v-if="music.pipedApi || pipedApiInput"
                size="sm"
                variant="outline"
                class="h-8 px-2.5 text-xs cursor-pointer"
                @click="handleResetPipedNode"
              >
                清除
              </Button>
            </div>
          </div>
        </div>

        <!-- Track List Body -->
        <div v-else class="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          <!-- Error Status Banner (Only shown when a specific track fails to resolve) -->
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

          <!-- Apple Music Style Featured / Now Playing Hero Banner -->
          <div
            v-if="displayedTracks.length > 0"
            class="relative rounded-3xl overflow-hidden border p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center gap-4 shadow-sm"
            :style="{
              backgroundColor: 'var(--zen-window-card)',
              borderColor: 'var(--zen-glass-border)',
            }"
          >
            <img
              v-if="isThumbOk((music.currentTrack || displayedTracks[0])?.thumbnail)"
              :src="(music.currentTrack || displayedTracks[0]).thumbnail"
              alt=""
              referrerpolicy="no-referrer"
              class="absolute inset-0 w-full h-full object-cover opacity-20 dark:opacity-25 blur-3xl scale-125 pointer-events-none select-none"
              @error="markThumbFailed((music.currentTrack || displayedTracks[0]).thumbnail)"
            />
            <div class="absolute inset-0 bg-gradient-to-r from-background/80 via-background/55 to-background/30 pointer-events-none" />

            <div class="relative z-10 size-20 sm:size-24 rounded-2xl overflow-hidden bg-gradient-to-br from-rose-500/20 via-pink-500/10 to-muted shrink-0 shadow-lg ring-1 ring-black/10 dark:ring-white/15 flex items-center justify-center">
              <img
                v-if="isThumbOk((music.currentTrack || displayedTracks[0])?.thumbnail)"
                :src="(music.currentTrack || displayedTracks[0]).thumbnail"
                :alt="(music.currentTrack || displayedTracks[0]).title"
                referrerpolicy="no-referrer"
                class="w-full h-full object-cover"
                @error="markThumbFailed((music.currentTrack || displayedTracks[0]).thumbnail)"
              />
              <Music v-else class="size-8 text-rose-500/75" />
            </div>

            <div class="relative z-10 min-w-0 flex-1 space-y-1.5">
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
                {{ (music.currentTrack || displayedTracks[0]).title }}
              </h3>
              <p class="text-xs text-muted-foreground truncate m-0">
                {{ (music.currentTrack || displayedTracks[0]).artist }} · 共 {{ displayedTracks.length }} 首曲目 · 无广告后台播放
              </p>
              <div class="flex items-center gap-2 pt-1 flex-nowrap overflow-x-auto scrollbar-none">
                <Button
                  size="sm"
                  class="h-8 px-4 text-xs gap-1.5 rounded-full shadow-sm shrink-0 whitespace-nowrap cursor-pointer"
                  @click="
                    music.currentTrack
                      ? music.togglePlay()
                      : music.playTrack(displayedTracks[0], displayedTracks)
                  "
                >
                  <Loader2 v-if="music.loadingTrack" class="size-3.5 animate-spin" />
                  <Pause v-else-if="music.playing" class="size-3.5 fill-current" />
                  <Play v-else class="size-3.5 fill-current" />
                  <span>{{ music.playing ? '暂停播放' : music.currentTrack ? '继续播放' : '播放全部' }}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  class="h-8 px-3 text-xs gap-1.5 rounded-full shrink-0 whitespace-nowrap cursor-pointer"
                  @click="music.playTrack(displayedTracks[0], displayedTracks)"
                >
                  <ListMusic class="size-3.5" />
                  <span>从头播列表</span>
                </Button>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 flex-nowrap">
            <div class="flex items-center gap-2 min-w-0 shrink-0">
              <h4 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground m-0 whitespace-nowrap">
                <template v-if="activeView === 'favorites'">收藏曲目 ({{ music.favorites.length }})</template>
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

            <!-- Hot Search Pills -->
            <div v-if="activeView === 'discover'" class="flex-1 min-w-0 flex items-center justify-end gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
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
          </div>

          <div v-if="searching || loadingActiveChannelPlaylist" class="py-16 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 class="size-6 animate-spin text-primary" />
            <span>{{ searching ? '正在检索 YouTube Music 曲库...' : '正在加载歌单曲目...' }}</span>
          </div>

          <div v-else-if="displayedTracks.length === 0" class="py-16 text-center text-xs text-muted-foreground space-y-2">
            <Music class="size-8 mx-auto opacity-30" />
            <div>
              {{
                activeView === 'favorites'
                  ? '还没有收藏歌曲，点击任意曲目红心即可收藏'
                  : activeView === 'channel-playlist'
                    ? '该歌单暂无公开曲目，可点击右上角刷新重试'
                    : '暂无曲目，请搜索歌曲或在右上角设置绑定用户 / 导入歌单'
              }}
            </div>
          </div>

          <div v-else class="space-y-1">
            <div
              v-for="(track, idx) in displayedTracks"
              :key="track.videoId"
              class="group flex items-center gap-3 px-3 py-2 rounded-2xl border transition-all cursor-pointer"
              :class="
                music.currentTrack?.videoId === track.videoId
                  ? 'border-primary/50 bg-primary/[0.10] shadow-xs'
                  : 'border-transparent hover:border-border/60 hover:bg-card'
              "
              @click="music.playTrack(track, displayedTracks)"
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
    </div>

    <!-- Persistent Bottom iOS Player Dock (Compact 2-row on mobile, 3-col on desktop) -->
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
          <Popover>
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
                @click="music.setSleepTimer(opt.value)"
              >
                {{ opt.label }}
              </button>
            </PopoverContent>
          </Popover>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-muted-foreground cursor-pointer"
            title="切换循环模式"
            @click="music.cycleRepeatMode()"
          >
            <Repeat1 v-if="music.repeatMode === 'one'" class="size-3.5 text-primary" />
            <Shuffle v-else-if="music.repeatMode === 'shuffle'" class="size-3.5 text-primary" />
            <Repeat v-else class="size-3.5" />
          </button>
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

      <!-- Center Controls (Desktop) & Scrubber -->
      <div class="flex-1 w-full flex flex-col items-center gap-1 min-w-0">
        <div class="hidden sm:flex items-center gap-3">
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
            title="切换循环模式"
            @click="music.cycleRepeatMode()"
          >
            <Repeat1 v-if="music.repeatMode === 'one'" class="size-3.5 text-primary" />
            <Shuffle v-else-if="music.repeatMode === 'shuffle'" class="size-3.5 text-primary" />
            <Repeat v-else class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-foreground cursor-pointer"
            title="上一曲"
            @click="music.prevTrack()"
          >
            <SkipBack class="size-4 fill-current" />
          </button>
          <button
            type="button"
            class="size-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-sm hover:opacity-90 active:scale-95 transition-all cursor-pointer"
            :title="music.playing ? '暂停' : '播放'"
            @click="music.togglePlay()"
          >
            <Loader2 v-if="music.loadingTrack" class="size-4 animate-spin" />
            <Pause v-else-if="music.playing" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current ml-0.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-foreground cursor-pointer"
            title="下一曲"
            @click="music.nextTrack()"
          >
            <SkipForward class="size-4 fill-current" />
          </button>
        </div>

        <div class="w-full max-w-md flex items-center gap-2 text-[10px] font-mono tabular-nums text-muted-foreground">
          <span>{{ formatTime(music.currentTime) }}</span>
          <Slider
            v-model="progressModel"
            :min="0"
            :max="Math.max(1, Math.floor(music.duration))"
            :step="1"
            class="flex-1"
          />
          <span>{{ formatTime(music.duration) }}</span>
        </div>
      </div>

      <!-- Sleep Timer & Volume -->
      <div class="hidden sm:flex items-center gap-2 shrink-0">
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
