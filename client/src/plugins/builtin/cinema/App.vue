<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import {
  Search,
  Film,
  Tv,
  Play,
  Star,
  Loader2,
  RefreshCw,
  ArrowLeft,
  X,
  History,
} from 'lucide-vue-next';
import api from '@/api/client';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import CinemaPlayer from './CinemaPlayer.vue';
import CinemaSourcesPanel from './CinemaSourcesPanel.vue';
import {
  formatSec,
  type DoubanItem,
  type CmsSource,
  type CinemaVodItem,
  type CinemaHistoryEntry,
  type SourcePingResult,
} from './types';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const SOURCES_KEY = 'zl_cinema_cms_sources_v2';
const HISTORY_ADMIN_KEY = 'zl_cinema_history_v1';
const HISTORY_GUEST_KEY = 'zl_cinema_history_guest_v1';

const DEFAULT_CMS_SOURCES: CmsSource[] = [
  { id: 'src-bfzy', name: '暴风资源', apiUrl: 'https://bfzyapi.com/api.php/provide/vod/', enabled: true },
  { id: 'src-ryzy', name: '如意资源', apiUrl: 'https://cj.rycjapi.com/api.php/provide/vod/', enabled: true },
  { id: 'src-jszy', name: '极速资源', apiUrl: 'https://jszyapi.com/api.php/provide/vod/', enabled: true },
  { id: 'src-wjzy', name: '无尽资源', apiUrl: 'https://api.wujinapi.me/api.php/provide/vod/', enabled: true },
  { id: 'src-ffzy', name: '非凡资源', apiUrl: 'https://ffzy5.tv/api.php/provide/vod/', enabled: true },
];

function cloneDefaultSources(): CmsSource[] {
  return DEFAULT_CMS_SOURCES.map((s) => ({ ...s }));
}

function loadSources(): CmsSource[] {
  try {
    const raw = localStorage.getItem(SOURCES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return cloneDefaultSources();
}

function loadHistory(key: string): CinemaHistoryEntry[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

const authStore = useAuthStore();
const siteStore = useSiteStore();

function getHistoryKey(): string {
  return authStore.isLoggedIn ? HISTORY_ADMIN_KEY : HISTORY_GUEST_KEY;
}

const sources = ref<CmsSource[]>(loadSources());
const historyList = ref<CinemaHistoryEntry[]>(loadHistory(getHistoryKey()));

watch(
  () => authStore.isLoggedIn,
  () => {
    historyList.value = loadHistory(getHistoryKey());
  }
);

const failedImages = ref<Record<string, boolean>>({});
function isImageOk(url?: string): boolean {
  return Boolean(url && !failedImages.value[url]);
}
function markImageFailed(url?: string) {
  if (!url) return;
  failedImages.value = { ...failedImages.value, [url]: true };
}

const pingResults = ref<Record<string, SourcePingResult>>({});
const pingingSources = ref(false);
const savingGuestAccess = ref(false);

async function handleToggleGuestAccess(next: boolean) {
  if (savingGuestAccess.value) return;
  savingGuestAccess.value = true;
  try {
    await siteStore.saveCinemaPublicEnabled(next);
    toast.success(next ? '已向游客开放在线观影' : '已关闭游客访问，仅管理员可用');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存访客权限设置失败');
  } finally {
    savingGuestAccess.value = false;
  }
}

const activeTab = ref<'movie' | 'tv' | 'search' | 'history' | 'sources'>('movie');
const lastNonSettingsTab = ref<'movie' | 'tv' | 'search' | 'history'>('movie');
const lastBrowseTab = ref<'movie' | 'tv' | 'history'>('movie');
const activeTag = ref('热门');

const MOVIE_TAGS = ['热门', '最新', '豆瓣高分', '华语', '欧美', '日本', '韩国', '冷门佳片'];
const TV_TAGS = ['热门', '美剧', '英剧', '韩剧', '日剧', '国产剧', '动漫'];
const currentTags = computed(() => (activeTab.value === 'tv' ? TV_TAGS : MOVIE_TAGS));

const doubanItems = ref<DoubanItem[]>([]);
const loadingDouban = ref(false);

const searchQuery = ref('');
const searchingVod = ref(false);
const vodResults = ref<CinemaVodItem[]>([]);
const lastSearchKeyword = ref('');
const selectedSourceFilter = ref('全部');
const loadingAltSources = ref(false);

const availableResultSources = computed(() => {
  const counts = new Map<string, number>();
  for (const r of vodResults.value) {
    counts.set(r.sourceName, (counts.get(r.sourceName) || 0) + 1);
  }
  return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
});

const filteredVodResults = computed(() => {
  if (selectedSourceFilter.value === '全部') return vodResults.value;
  return vodResults.value.filter((v) => v.sourceName === selectedSourceFilter.value);
});

// Active Player State
const playerCompRef = ref<InstanceType<typeof CinemaPlayer> | null>(null);
const activeVod = ref<CinemaVodItem | null>(null);
const playerInitGroupIdx = ref(0);
const playerInitEpisodeIdx = ref(0);
const playerInitResumeSec = ref(0);

const switchableSources = computed<CinemaVodItem[]>(() => {
  const cur = activeVod.value;
  if (!cur) return [];
  const norm = cur.title.trim().toLowerCase();
  const exact = vodResults.value.filter((v) => v.title.trim().toLowerCase() === norm);
  const pool = exact.length > 1 ? exact : vodResults.value;
  const list: CinemaVodItem[] = [];
  const seen = new Set<string>();
  const addItem = (item: CinemaVodItem) => {
    const key = `${item.sourceName}::${item.vodId}`;
    if (!seen.has(key)) {
      seen.add(key);
      list.push(item);
    }
  };
  addItem(cur);
  for (const item of pool) addItem(item);
  return list;
});

function persistHistory() {
  try {
    localStorage.setItem(getHistoryKey(), JSON.stringify(historyList.value.slice(0, 30)));
  } catch {}
}

function handleSaveHistory(payload: {
  vod: CinemaVodItem;
  groupIdx: number;
  episodeIdx: number;
  episodeName: string;
  currentTime: number;
  duration: number;
  force: boolean;
}) {
  const key = `${payload.vod.sourceName}::${payload.vod.vodId || payload.vod.title}`;
  const entry: CinemaHistoryEntry = {
    key,
    vod: payload.vod,
    groupIdx: payload.groupIdx,
    episodeIdx: payload.episodeIdx,
    episodeName: payload.episodeName,
    currentTime: payload.currentTime,
    duration: payload.duration,
    updatedAt: Date.now(),
  };
  historyList.value = [entry, ...historyList.value.filter((h) => h.key !== key)].slice(0, 30);
  persistHistory();
}

function removeHistoryItem(key: string) {
  historyList.value = historyList.value.filter((h) => h.key !== key);
  persistHistory();
}

function clearHistory() {
  historyList.value = [];
  persistHistory();
  toast.success('已清空观看记录');
}

function historyProgressPct(item: CinemaHistoryEntry): number {
  if (!item.duration || item.duration <= 0 || !item.currentTime) return 0;
  return Math.max(4, Math.min(100, Math.round((item.currentTime / item.duration) * 100)));
}

function persistSources() {
  try {
    localStorage.setItem(SOURCES_KEY, JSON.stringify(sources.value));
  } catch {}
}

async function pingAllSources() {
  if (pingingSources.value || sources.value.length === 0) return;
  pingingSources.value = true;
  try {
    const { data } = await api.post<{
      results: Array<{ name: string; apiUrl: string; ok: boolean; latencyMs: number; status: number }>;
    }>(
      '/cinema/ping-sources',
      { sources: sources.value.map((s) => ({ name: s.name, apiUrl: s.apiUrl })) },
      { timeout: 15000 }
    );
    const next: Record<string, SourcePingResult> = {};
    for (const r of data?.results || []) {
      const matched = sources.value.find((s) => s.apiUrl === r.apiUrl);
      if (matched) next[matched.id] = { ok: r.ok, latencyMs: r.latencyMs, status: r.status };
    }
    pingResults.value = next;
    const okCount = Object.values(next).filter((x) => x.ok).length;
    toast.success(`资源站测速完成：${okCount} / ${sources.value.length} 个可用`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '测速请求失败');
  } finally {
    pingingSources.value = false;
  }
}

function addSource(payload: { name: string; apiUrl: string }) {
  const { name, apiUrl } = payload;
  if (!name || !apiUrl) {
    toast.error('请填写资源站名称和苹果 CMS 接口地址');
    return;
  }
  if (!/^https?:\/\//i.test(apiUrl)) {
    toast.error('接口地址必须以 http:// 或 https:// 开头');
    return;
  }
  sources.value.push({ id: `src-${Date.now()}`, name, apiUrl, enabled: true });
  persistSources();
  toast.success(`已添加资源站「${name}」`);
}

function toggleSource(id: string) {
  const s = sources.value.find((x) => x.id === id);
  if (!s) return;
  s.enabled = !s.enabled;
  persistSources();
}

function removeSource(id: string) {
  sources.value = sources.value.filter((x) => x.id !== id);
  persistSources();
  toast.success('已删除资源站');
}

function resetDefaultSources() {
  sources.value = cloneDefaultSources();
  persistSources();
  toast.success('已恢复默认苹果 CMS 资源站');
}

let doubanReqSeq = 0;

async function fetchDouban(force = false) {
  const type = activeTab.value === 'tv' ? 'tv' : 'movie';
  const tag = activeTag.value;
  if (loadingDouban.value && !force) return;
  const seq = ++doubanReqSeq;
  loadingDouban.value = true;
  try {
    const { data } = await api.get<{ items: DoubanItem[] }>('/cinema/douban', {
      params: { type, tag, page_limit: 24 },
      timeout: 15000,
    });
    if (seq !== doubanReqSeq) return;
    doubanItems.value = Array.isArray(data?.items) ? data.items : [];
  } catch (err: any) {
    if (seq === doubanReqSeq) toast.error(err?.response?.data?.error || '加载豆瓣片单失败');
  } finally {
    if (seq === doubanReqSeq) loadingDouban.value = false;
  }
}

function getSortedEnabledSources() {
  return [...sources.value]
    .filter((s) => s.enabled)
    .sort((a, b) => {
      const pa = pingResults.value[a.id];
      const pb = pingResults.value[b.id];
      if (pa && pb) {
        if (pa.ok !== pb.ok) return pa.ok ? -1 : 1;
        return pa.latencyMs - pb.latencyMs;
      }
      if (pa) return pa.ok ? -1 : 1;
      if (pb) return pb.ok ? 1 : -1;
      return 0;
    });
}

let vodSearchReqSeq = 0;
let altSourcesReqSeq = 0;

async function searchCmsVod(keyword?: string) {
  const kw = (keyword ?? searchQuery.value).trim();
  if (!kw) return;
  const enabledSources = getSortedEnabledSources();
  if (enabledSources.length === 0) {
    toast.warning('请先在「资源站管理」中至少启用一个苹果 CMS 资源站');
    activeTab.value = 'sources';
    return;
  }
  if (activeTab.value === 'movie' || activeTab.value === 'tv' || activeTab.value === 'history') {
    lastBrowseTab.value = activeTab.value;
  }
  const seq = ++vodSearchReqSeq;
  searchQuery.value = kw;
  lastSearchKeyword.value = kw;
  selectedSourceFilter.value = '全部';
  activeTab.value = 'search';
  activeVod.value = null;
  searchingVod.value = true;
  try {
    const { data } = await api.post<{ results: CinemaVodItem[] }>(
      '/cinema/search',
      {
        keyword: kw,
        sources: enabledSources.map((s) => ({ name: s.name, apiUrl: s.apiUrl })),
      },
      { timeout: 25000 }
    );
    if (seq !== vodSearchReqSeq) return;
    vodResults.value = Array.isArray(data?.results) ? data.results : [];
    if (vodResults.value.length === 0) {
      toast.info(`未在已启用资源站找到「${kw}」`);
    }
  } catch (err: any) {
    if (seq === vodSearchReqSeq) toast.error(err?.response?.data?.error || '聚合搜索资源站失败');
  } finally {
    if (seq === vodSearchReqSeq) searchingVod.value = false;
  }
}

async function loadSwitchableSourcesForActiveVod() {
  const cur = activeVod.value;
  if (!cur) return;
  const enabledSources = getSortedEnabledSources();
  if (enabledSources.length === 0) return;
  const seq = ++altSourcesReqSeq;
  const targetTitle = cur.title;
  loadingAltSources.value = true;
  try {
    const { data } = await api.post<{ results: CinemaVodItem[] }>(
      '/cinema/search',
      {
        keyword: targetTitle,
        sources: enabledSources.map((s) => ({ name: s.name, apiUrl: s.apiUrl })),
      },
      { timeout: 20000 }
    );
    if (seq !== altSourcesReqSeq || activeVod.value?.vodId !== cur.vodId) return;
    if (Array.isArray(data?.results) && data.results.length > 0) {
      vodResults.value = data.results;
      lastSearchKeyword.value = targetTitle;
    }
  } catch {
    if (seq === altSourcesReqSeq) toast.error('获取其他播放源失败');
  } finally {
    if (seq === altSourcesReqSeq) loadingAltSources.value = false;
  }
}

function openVodPlayer(vod: CinemaVodItem, resumeEntry?: CinemaHistoryEntry) {
  const key = `${vod.sourceName}::${vod.vodId || vod.title}`;
  const existing = resumeEntry || historyList.value.find((h) => h.key === key);
  if (existing) {
    playerInitGroupIdx.value = Math.min(existing.groupIdx, Math.max(0, vod.groups.length - 1));
    const grp = vod.groups[playerInitGroupIdx.value];
    playerInitEpisodeIdx.value = grp ? Math.min(existing.episodeIdx, Math.max(0, grp.episodes.length - 1)) : 0;
    playerInitResumeSec.value = existing.currentTime || 0;
  } else {
    playerInitGroupIdx.value = 0;
    playerInitEpisodeIdx.value = 0;
    playerInitResumeSec.value = 0;
  }
  activeVod.value = vod;
  activeTab.value = 'search';
}

function handleSwitchSource(payload: { next: CinemaVodItem; keepEpIdx: number; keepTime: number }) {
  const { next, keepEpIdx, keepTime } = payload;
  const grp = next.groups[0];
  playerInitGroupIdx.value = 0;
  playerInitEpisodeIdx.value = grp ? Math.min(keepEpIdx, Math.max(0, grp.episodes.length - 1)) : 0;
  playerInitResumeSec.value = keepTime > 3 ? keepTime : 0;
  activeVod.value = next;
  toast.info(`已切换至「${next.sourceName}」源`);
}

function switchTab(tab: 'movie' | 'tv' | 'search' | 'history' | 'sources') {
  if (activeVod.value) {
    playerCompRef.value?.saveProgress();
  }
  activeTab.value = tab;
  if (tab === 'movie' || tab === 'tv') {
    activeTag.value = '热门';
    activeVod.value = null;
    fetchDouban(true);
  }
}

function returnToBrowse() {
  playerCompRef.value?.saveProgress();
  activeVod.value = null;
  activeTab.value = lastBrowseTab.value;
}

watch(activeTag, () => {
  if (activeTab.value === 'movie' || activeTab.value === 'tv') {
    fetchDouban(true);
  }
});

watch(activeTab, (tab) => {
  window.dispatchEvent(
    new CustomEvent('zenlink:plugin-settings-state', {
      detail: { viewId: 'cinema', open: tab === 'sources' },
    })
  );
});

function consumePendingSearch(explicitTitle?: string) {
  let kw = explicitTitle?.trim() || '';
  if (!kw) {
    try {
      kw = sessionStorage.getItem('zl_cinema_pending_search') || '';
      if (kw) sessionStorage.removeItem('zl_cinema_pending_search');
    } catch {}
  } else {
    try {
      sessionStorage.removeItem('zl_cinema_pending_search');
    } catch {}
  }
  if (kw) {
    void searchCmsVod(kw);
    return true;
  }
  return false;
}

function onExternalCinemaSearch(e: Event) {
  const title = (e as CustomEvent<{ title?: string }>)?.detail?.title;
  if (title) consumePendingSearch(title);
}

function onPluginSettingsToggle(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string; open?: boolean }>)?.detail;
  if (detail?.viewId !== 'cinema') return;
  if (activeTab.value === 'sources') {
    activeTab.value = lastNonSettingsTab.value;
  } else {
    lastNonSettingsTab.value = activeTab.value;
    playerCompRef.value?.saveProgress();
    activeTab.value = 'sources';
  }
}

onMounted(() => {
  const jumped = consumePendingSearch();
  if (!jumped) fetchDouban();
  window.addEventListener('zenlink:cinema-search', onExternalCinemaSearch);
  window.addEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
});

onUnmounted(() => {
  playerCompRef.value?.saveProgress();
  window.removeEventListener('zenlink:cinema-search', onExternalCinemaSearch);
  window.removeEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
});
</script>

<template>
  <div
    class="relative flex-1 min-h-0 h-full flex flex-col overflow-hidden text-white select-none"
    style="background: linear-gradient(180deg, #17181d 0%, #101115 100%)"
  >
    <!-- Minimal Quiet Top Navigation Bar -->
    <header class="relative z-10 px-4 sm:px-5 pt-3 pb-2.5 border-b border-white/[0.07] flex flex-col md:flex-row md:items-center justify-between gap-2.5 shrink-0">
      <div class="flex items-center min-w-0 pr-24 md:pr-0">
        <nav class="inline-flex items-center gap-1 p-1 rounded-full bg-white/[0.05] overflow-x-auto scrollbar-none max-w-full">
          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-colors cursor-pointer"
            :class="
              activeTab === 'movie'
                ? 'bg-white text-zinc-950 font-semibold'
                : 'text-white/70 hover:text-white'
            "
            @click="switchTab('movie')"
          >
            <Film class="size-3.5 shrink-0" />
            <span>电影</span>
          </button>

          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-colors cursor-pointer"
            :class="
              activeTab === 'tv'
                ? 'bg-white text-zinc-950 font-semibold'
                : 'text-white/70 hover:text-white'
            "
            @click="switchTab('tv')"
          >
            <Tv class="size-3.5 shrink-0" />
            <span>剧集</span>
          </button>

          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-colors cursor-pointer"
            :class="
              activeTab === 'history'
                ? 'bg-white text-zinc-950 font-semibold'
                : 'text-white/70 hover:text-white'
            "
            @click="switchTab('history')"
          >
            <History class="size-3.5 shrink-0" />
            <span>记录</span>
            <span v-if="historyList.length > 0" class="text-[10px] font-mono tabular-nums opacity-70">{{ historyList.length }}</span>
          </button>
        </nav>
      </div>

      <!-- Integrated Search Pill (Search icon embedded inside right side; clears top-right floating window controls on desktop) -->
      <form
        class="relative w-full md:w-56 lg:w-64 md:mr-[6.8rem] shrink-0"
        @submit.prevent="searchCmsVod()"
      >
        <input
          v-model="searchQuery"
          type="text"
          placeholder="搜索影片名称..."
          class="w-full h-8 pl-3.5 pr-14 rounded-full bg-white/[0.07] hover:bg-white/[0.1] focus:bg-white/[0.12] text-xs text-white placeholder:text-white/40 outline-none transition-colors"
        />
        <button
          v-if="searchQuery"
          type="button"
          aria-label="清空搜索"
          class="absolute right-8 top-1/2 -translate-y-1/2 size-4 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white/80 cursor-pointer transition-colors"
          @click="searchQuery = ''"
        >
          <X class="size-2.5" />
        </button>
        <button
          type="submit"
          class="absolute right-1 top-1/2 -translate-y-1/2 size-6 rounded-full bg-white/[0.1] hover:bg-white/[0.2] active:scale-95 text-white/85 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          title="搜索影片"
          aria-label="搜索影片"
        >
          <Loader2 v-if="searchingVod" class="size-3 animate-spin" />
          <Search v-else class="size-3" />
        </button>
      </form>
    </header>

    <!-- Main Full-Width Content -->
    <section
      class="flex-1 min-h-0 min-w-0 px-4 sm:px-5 py-3.5"
      :class="
        activeTab === 'search' && activeVod
          ? 'overflow-y-auto lg:overflow-hidden flex flex-col gap-3'
          : 'overflow-y-auto space-y-3.5'
      "
    >
      <!-- 1. Douban Movie / TV Compact Poster Wall -->
      <template v-if="activeTab === 'movie' || activeTab === 'tv'">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5 min-w-0 flex-1">
            <button
              v-for="tag in currentTags"
              :key="tag"
              type="button"
              class="shrink-0 whitespace-nowrap h-7 px-3 rounded-full text-xs transition-colors cursor-pointer"
              :class="
                activeTag === tag
                  ? 'bg-white text-zinc-950 font-medium'
                  : 'bg-white/[0.06] text-white/65 hover:bg-white/[0.12] hover:text-white'
              "
              @click="activeTag = tag"
            >
              {{ tag }}
            </button>
          </div>
          <button
            type="button"
            class="size-7 rounded-full bg-white/[0.06] hover:bg-white/[0.14] text-white/75 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            title="刷新片单"
            aria-label="刷新片单"
            @click="fetchDouban(true)"
          >
            <RefreshCw class="size-3.5" :class="{ 'animate-spin': loadingDouban }" />
          </button>
        </div>

        <div v-if="loadingDouban && doubanItems.length === 0" class="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-7 2xl:grid-cols-8 gap-3">
          <div v-for="n in 14" :key="n" class="space-y-1.5">
            <div class="aspect-[2/3] rounded-lg bg-white/[0.06] animate-pulse" />
            <div class="h-3 w-3/4 rounded bg-white/[0.06] animate-pulse" />
          </div>
        </div>

        <div v-else-if="doubanItems.length === 0" class="py-24 text-center text-xs text-white/45 space-y-2">
          <Film class="size-8 mx-auto opacity-30" />
          <div>暂时无法获取豆瓣片单，可点击刷新或直接顶部搜索影片</div>
        </div>

        <div v-else class="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-7 2xl:grid-cols-8 gap-x-3 gap-y-4 pb-2">
          <div
            v-for="item in doubanItems"
            :key="item.id || item.title"
            class="group cursor-pointer flex flex-col gap-1.5"
            @click="searchCmsVod(item.title)"
          >
            <div class="relative aspect-[2/3] rounded-lg overflow-hidden bg-white/[0.05] ring-1 ring-white/[0.08] group-hover:ring-white/30 transition-all duration-200 flex items-center justify-center">
              <img
                v-if="isImageOk(item.cover)"
                :src="item.cover"
                :alt="item.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                @error="markImageFailed(item.cover)"
              />
              <Film v-else class="size-6 text-white/30" />

              <span
                v-if="item.rate"
                class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono font-medium text-amber-300 inline-flex items-center gap-0.5"
              >
                <Star class="size-2.5 fill-amber-300" />
                {{ item.rate }}
              </span>

              <div class="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
                <span class="size-9 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-lg">
                  <Play class="size-3.5 fill-current ml-0.5" />
                </span>
              </div>
            </div>

            <div class="text-xs text-white/85 group-hover:text-white truncate leading-snug px-0.5 transition-colors" :title="item.title">
              {{ item.title }}
            </div>
          </div>
        </div>
      </template>

      <!-- 2. Search Results & Modular Player View -->
      <template v-else-if="activeTab === 'search'">
        <CinemaPlayer
          v-if="activeVod"
          ref="playerCompRef"
          :active="props.active"
          :vod="activeVod"
          :initial-group-idx="playerInitGroupIdx"
          :initial-episode-idx="playerInitEpisodeIdx"
          :initial-resume-sec="playerInitResumeSec"
          :switchable-sources="switchableSources"
          :loading-alt-sources="loadingAltSources"
          :is-logged-in="authStore.isLoggedIn"
          @back="activeVod = null"
          @switch-source="handleSwitchSource"
          @refresh-sources="loadSwitchableSourcesForActiveVod"
          @save-history="handleSaveHistory"
        />

        <!-- Search Results Grid -->
        <template v-else>
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <button
                type="button"
                class="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="returnToBrowse"
              >
                <ArrowLeft class="size-3.5" />
                <span>返回</span>
              </button>
              <div v-if="lastSearchKeyword" class="text-xs text-white/55 truncate">
                「<span class="text-white font-medium">{{ lastSearchKeyword }}</span>」{{ vodResults.length }} 条片源
              </div>
            </div>

            <div v-if="availableResultSources.length > 1" class="w-full sm:w-auto sm:flex-1 min-w-0 flex items-center sm:justify-end gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
              <button
                type="button"
                class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] transition-colors cursor-pointer"
                :class="
                  selectedSourceFilter === '全部'
                    ? 'bg-white text-zinc-950 font-medium'
                    : 'bg-white/[0.06] text-white/65 hover:bg-white/[0.12] hover:text-white'
                "
                @click="selectedSourceFilter = '全部'"
              >
                全部 ({{ vodResults.length }})
              </button>
              <button
                v-for="s in availableResultSources"
                :key="s.name"
                type="button"
                class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] transition-colors cursor-pointer"
                :class="
                  selectedSourceFilter === s.name
                    ? 'bg-white text-zinc-950 font-medium'
                    : 'bg-white/[0.06] text-white/65 hover:bg-white/[0.12] hover:text-white'
                "
                @click="selectedSourceFilter = s.name"
              >
                {{ s.name }} ({{ s.count }})
              </button>
            </div>
          </div>

          <div v-if="searchingVod" class="py-24 flex flex-col items-center justify-center gap-2 text-xs text-white/55">
            <Loader2 class="size-6 animate-spin text-white/75" />
            <span>正在检索资源站「{{ lastSearchKeyword }}」...</span>
          </div>

          <div v-else-if="vodResults.length === 0" class="py-24 text-center text-xs text-white/50 space-y-2">
            <Film class="size-8 mx-auto opacity-30" />
            <div>{{ lastSearchKeyword ? `未找到「${lastSearchKeyword}」的相关播放源` : '请在顶部搜索影片名称' }}</div>
          </div>

          <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5 pb-2">
            <div
              v-for="vod in filteredVodResults"
              :key="`${vod.sourceName}-${vod.vodId}`"
              class="group rounded-xl bg-white/[0.04] hover:bg-white/[0.08] ring-1 ring-white/[0.07] hover:ring-white/20 p-2.5 flex gap-3 transition-colors cursor-pointer"
              @click="openVodPlayer(vod)"
            >
              <div class="w-16 aspect-[2/3] rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center">
                <img
                  v-if="isImageOk(vod.pic)"
                  :src="vod.pic"
                  :alt="vod.title"
                  referrerpolicy="no-referrer"
                  loading="lazy"
                  class="w-full h-full object-cover"
                  @error="markImageFailed(vod.pic)"
                />
                <Film v-else class="size-5 text-white/35" />
              </div>
              <div class="min-w-0 flex-1 flex flex-col justify-between">
                <div>
                  <div class="text-xs font-medium text-white truncate">{{ vod.title }}</div>
                  <div class="flex items-center gap-1.5 flex-wrap mt-1 text-[10px]">
                    <span class="px-1.5 py-0.5 rounded bg-white/12 text-white/90 font-medium">{{ vod.sourceName }}</span>
                    <span v-if="vod.remarks" class="px-1.5 py-0.5 rounded bg-white/[0.06] text-white/60">{{ vod.remarks }}</span>
                    <span v-if="vod.year" class="text-white/40">{{ vod.year }}</span>
                  </div>
                  <p v-if="vod.content" class="text-[11px] text-white/45 line-clamp-2 mt-1 m-0">
                    {{ vod.content }}
                  </p>
                </div>
                <div class="text-[11px] text-white/80 group-hover:text-white font-medium inline-flex items-center gap-1 mt-1.5">
                  <Play class="size-3 fill-current" />
                  <span>播放 ({{ vod.groups[0]?.episodes.length || 0 }} 集)</span>
                </div>
              </div>
            </div>
          </div>
        </template>
      </template>

      <!-- 2.5 Watch History -->
      <template v-else-if="activeTab === 'history'">
        <div class="flex items-center justify-between gap-2 flex-nowrap">
          <div class="text-xs text-white/55 truncate">
            观看历史与断点续播
          </div>
          <button
            v-if="historyList.length > 0"
            type="button"
            class="h-7 px-2.5 rounded-full text-white/60 hover:text-white hover:bg-white/[0.08] text-xs shrink-0 whitespace-nowrap cursor-pointer transition-colors"
            @click="clearHistory"
          >
            清空记录
          </button>
        </div>

        <div v-if="historyList.length === 0" class="py-24 text-center text-xs text-white/45 space-y-2">
          <History class="size-8 mx-auto opacity-30" />
          <div>暂无观看记录</div>
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5 pb-2">
          <div
            v-for="item in historyList"
            :key="item.key"
            class="group rounded-xl bg-white/[0.04] hover:bg-white/[0.08] ring-1 ring-white/[0.07] hover:ring-white/20 p-2.5 flex gap-3 transition-colors cursor-pointer relative"
            @click="openVodPlayer(item.vod, item)"
          >
            <div class="w-14 aspect-[2/3] rounded-lg overflow-hidden bg-white/[0.06] shrink-0 flex items-center justify-center relative">
              <img
                v-if="isImageOk(item.vod.pic)"
                :src="item.vod.pic"
                :alt="item.vod.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="w-full h-full object-cover"
                @error="markImageFailed(item.vod.pic)"
              />
              <Film v-else class="size-5 text-white/35" />
              <div
                v-if="historyProgressPct(item) > 0"
                class="absolute inset-x-0 bottom-0 h-1 bg-black/70"
              >
                <div
                  class="h-full bg-white"
                  :style="{ width: `${historyProgressPct(item)}%` }"
                />
              </div>
            </div>
            <div class="min-w-0 flex-1 flex flex-col justify-between">
              <div>
                <div class="text-xs font-medium text-white truncate pr-6">{{ item.vod.title }}</div>
                <div class="flex items-center gap-1.5 flex-wrap mt-1 text-[10px]">
                  <span class="px-1.5 py-0.5 rounded bg-white/12 text-white/90">{{ item.vod.sourceName }}</span>
                  <span class="text-white/55">{{ item.episodeName }}</span>
                </div>
              </div>
              <div class="text-[11px] text-white/75 group-hover:text-white inline-flex items-center gap-1 mt-1.5 tabular-nums">
                <Play class="size-3 fill-current" />
                <span>
                  继续观看
                  <template v-if="item.currentTime > 3">· {{ formatSec(item.currentTime) }}</template>
                </span>
              </div>
            </div>
            <button
              type="button"
              class="absolute top-2 right-2 size-6 rounded-full hover:bg-white/15 text-white/45 hover:text-white flex items-center justify-center opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
              title="删除记录"
              @click.stop="removeHistoryItem(item.key)"
            >
              <X class="size-3" />
            </button>
          </div>
        </div>
      </template>

      <!-- 3. Clean Dark CMS Sources & Settings -->
      <CinemaSourcesPanel
        v-else
        :is-logged-in="authStore.isLoggedIn"
        :cinema-public-enabled="siteStore.cinemaPublicEnabled"
        :saving-guest-access="savingGuestAccess"
        :sources="sources"
        :ping-results="pingResults"
        :pinging-sources="pingingSources"
        @toggle-guest-access="handleToggleGuestAccess"
        @ping-all="pingAllSources"
        @reset-defaults="resetDefaultSources"
        @add-source="addSource"
        @toggle-source="toggleSource"
        @remove-source="removeSource"
      />
    </section>
  </div>
</template>
