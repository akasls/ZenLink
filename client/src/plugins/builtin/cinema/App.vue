<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import Hls from 'hls.js';
import {
  Search,
  Film,
  Tv,
  Play,
  Star,
  Server,
  Plus,
  Trash2,
  Loader2,
  RefreshCw,
  ArrowLeft,
  ExternalLink,
  X,
  Check,
} from 'lucide-vue-next';
import api from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/sonner';

interface DoubanItem {
  id: string;
  title: string;
  rate: string;
  cover: string;
  url: string;
  isNew: boolean;
}

interface CmsSource {
  id: string;
  name: string;
  apiUrl: string;
  enabled: boolean;
}

interface CinemaEpisode {
  name: string;
  url: string;
  isM3u8: boolean;
}

interface CinemaPlayGroup {
  name: string;
  episodes: CinemaEpisode[];
}

interface CinemaVodItem {
  sourceName: string;
  vodId: string;
  title: string;
  pic: string;
  year: string;
  area: string;
  typeName: string;
  remarks: string;
  actor: string;
  content: string;
  groups: CinemaPlayGroup[];
}

const SOURCES_KEY = 'zl_cinema_cms_sources_v1';

const DEFAULT_CMS_SOURCES: CmsSource[] = [
  { id: 'src-ffzy', name: '非凡资源', apiUrl: 'https://cj.ffzyapi.com/api.php/provide/vod/', enabled: true },
  { id: 'src-lzzy', name: '量子资源', apiUrl: 'https://cj.lziapi.com/api.php/provide/vod/', enabled: true },
  { id: 'src-bfzy', name: '暴风资源', apiUrl: 'https://bfzyapi.com/api.php/provide/vod/', enabled: true },
  { id: 'src-hwba', name: '华为吧资源', apiUrl: 'https://cj.hwba.live/api.php/provide/vod/', enabled: true },
];

function loadSources(): CmsSource[] {
  try {
    const raw = localStorage.getItem(SOURCES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return [...DEFAULT_CMS_SOURCES];
}

const sources = ref<CmsSource[]>(loadSources());
const activeTab = ref<'movie' | 'tv' | 'search' | 'sources'>('movie');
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

// Player state
const activeVod = ref<CinemaVodItem | null>(null);
const activeGroupIdx = ref(0);
const activeEpisodeIdx = ref(0);
const videoRef = ref<HTMLVideoElement | null>(null);
const playerError = ref('');
let hlsInstance: Hls | null = null;

// Add CMS source form
const newSourceName = ref('');
const newSourceUrl = ref('');

function persistSources() {
  try {
    localStorage.setItem(SOURCES_KEY, JSON.stringify(sources.value));
  } catch {}
}

function addSource() {
  const name = newSourceName.value.trim();
  const apiUrl = newSourceUrl.value.trim();
  if (!name || !apiUrl) {
    toast.warning('请填写资源站名称和苹果 CMS JSON 接口地址');
    return;
  }
  if (!/^https?:\/\//i.test(apiUrl)) {
    toast.error('接口地址必须以 http:// 或 https:// 开头');
    return;
  }
  sources.value.push({
    id: `src-${Date.now()}`,
    name,
    apiUrl,
    enabled: true,
  });
  persistSources();
  newSourceName.value = '';
  newSourceUrl.value = '';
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
  sources.value = [...DEFAULT_CMS_SOURCES];
  persistSources();
  toast.success('已恢复默认苹果 CMS 资源站');
}

async function fetchDouban(force = false) {
  const type = activeTab.value === 'tv' ? 'tv' : 'movie';
  if (loadingDouban.value && !force) return;
  loadingDouban.value = true;
  try {
    const { data } = await api.get<{ items: DoubanItem[] }>('/cinema/douban', {
      params: { type, tag: activeTag.value, page_limit: 24 },
      timeout: 15000,
    });
    doubanItems.value = Array.isArray(data?.items) ? data.items : [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载豆瓣片单失败');
  } finally {
    loadingDouban.value = false;
  }
}

async function searchCmsVod(keyword?: string) {
  const kw = (keyword ?? searchQuery.value).trim();
  if (!kw || searchingVod.value) return;
  const enabledSources = sources.value.filter((s) => s.enabled);
  if (enabledSources.length === 0) {
    toast.warning('请先在「资源站管理」中至少启用一个苹果 CMS 资源站');
    activeTab.value = 'sources';
    return;
  }

  searchQuery.value = kw;
  lastSearchKeyword.value = kw;
  activeTab.value = 'search';
  activeVod.value = null;
  destroyHls();
  searchingVod.value = true;
  try {
    const { data } = await api.post<{ results: CinemaVodItem[]; failedSources: string[] }>(
      '/cinema/search',
      {
        keyword: kw,
        sources: enabledSources.map((s) => ({ name: s.name, apiUrl: s.apiUrl })),
      },
      { timeout: 25000 }
    );
    vodResults.value = Array.isArray(data?.results) ? data.results : [];
    if (vodResults.value.length === 0) {
      toast.info(`未在已启用资源站找到「${kw}」`);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '聚合搜索资源站失败');
  } finally {
    searchingVod.value = false;
  }
}

const activeGroup = computed<CinemaPlayGroup | null>(() => {
  if (!activeVod.value) return null;
  return activeVod.value.groups[activeGroupIdx.value] || activeVod.value.groups[0] || null;
});

const activeEpisode = computed<CinemaEpisode | null>(() => {
  if (!activeGroup.value) return null;
  return activeGroup.value.episodes[activeEpisodeIdx.value] || activeGroup.value.episodes[0] || null;
});

function destroyHls() {
  if (hlsInstance) {
    hlsInstance.destroy();
    hlsInstance = null;
  }
}

function playCurrentEpisode() {
  destroyHls();
  playerError.value = '';
  const ep = activeEpisode.value;
  const video = videoRef.value;
  if (!ep || !video) return;

  if (ep.isM3u8) {
    const proxiedUrl = `/api/cinema/hls?url=${encodeURIComponent(ep.url)}`;
    if (Hls.isSupported()) {
      const hls = new Hls({ maxBufferLength: 30, enableWorker: true });
      hlsInstance = hls;
      hls.loadSource(proxiedUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          playerError.value = '当前线路播放失败，请切换其他线路或资源站';
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = proxiedUrl;
      video.play().catch(() => {});
    } else {
      playerError.value = '当前浏览器不支持 HLS 播放';
    }
  } else {
    video.src = ep.url;
    video.play().catch(() => {});
  }
}

function openVodPlayer(vod: CinemaVodItem) {
  activeVod.value = vod;
  activeGroupIdx.value = 0;
  activeEpisodeIdx.value = 0;
  nextTick(playCurrentEpisode);
}

function selectEpisode(epIdx: number) {
  activeEpisodeIdx.value = epIdx;
  nextTick(playCurrentEpisode);
}

function selectGroup(gIdx: number) {
  activeGroupIdx.value = gIdx;
  activeEpisodeIdx.value = 0;
  nextTick(playCurrentEpisode);
}

function switchTab(tab: 'movie' | 'tv' | 'search' | 'sources') {
  activeTab.value = tab;
  if (tab === 'movie' || tab === 'tv') {
    activeTag.value = '热门';
    activeVod.value = null;
    destroyHls();
    fetchDouban(true);
  }
}

watch(activeTag, () => {
  if (activeTab.value === 'movie' || activeTab.value === 'tv') {
    fetchDouban(true);
  }
});

onMounted(() => {
  fetchDouban();
});

onUnmounted(() => {
  destroyHls();
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col md:flex-row overflow-hidden">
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
            placeholder="搜片名直连资源站..."
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.07] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.11] transition-all"
            @keyup.enter="searchCmsVod()"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 cursor-pointer shadow-xs transition-all"
          title="搜索影片"
          @click="searchCmsVod()"
        >
          <Loader2 v-if="searchingVod" class="size-3.5 animate-spin" />
          <Search v-else class="size-3.5" />
        </button>
      </div>

      <nav class="flex md:flex-col gap-1 px-2 pb-2 md:flex-1 overflow-x-auto md:overflow-y-auto scrollbar-none">
        <button
          type="button"
          class="shrink-0 md:w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="activeTab === 'movie' ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
          @click="switchTab('movie')"
        >
          <Film class="size-3.5 shrink-0" />
          <span>豆瓣电影</span>
        </button>

        <button
          type="button"
          class="shrink-0 md:w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="activeTab === 'tv' ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
          @click="switchTab('tv')"
        >
          <Tv class="size-3.5 shrink-0" />
          <span>热门剧集</span>
        </button>

        <button
          type="button"
          class="shrink-0 md:w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="activeTab === 'search' ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
          @click="activeTab = 'search'"
        >
          <span class="flex items-center gap-2">
            <Play class="size-3.5 shrink-0" />
            <span>搜索观影</span>
          </span>
          <span v-if="vodResults.length > 0" class="text-[10px] font-mono opacity-80">{{ vodResults.length }}</span>
        </button>
      </nav>

      <div class="hidden md:block p-2 border-t shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <button
          type="button"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
          :class="activeTab === 'sources' ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'"
          @click="activeTab = 'sources'"
        >
          <span class="flex items-center gap-2">
            <Server class="size-3.5 opacity-80" />
            <span>苹果 CMS 资源站</span>
          </span>
          <span class="text-[10px] font-mono opacity-75">{{ sources.filter((s) => s.enabled).length }}</span>
        </button>
      </div>
    </aside>

    <!-- Main Content -->
    <section class="flex-1 min-w-0 overflow-y-auto p-4 sm:p-6 space-y-4">
      <!-- 1. 豆瓣影片/剧集推荐网格 -->
      <template v-if="activeTab === 'movie' || activeTab === 'tv'">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 flex-wrap">
            <button
              v-for="t in currentTags"
              :key="t"
              type="button"
              class="h-7 px-3 rounded-full text-xs font-medium border transition-colors cursor-pointer"
              :class="
                activeTag === t
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border/70 bg-card text-foreground/85 hover:bg-foreground/[0.06]'
              "
              @click="activeTag = t"
            >
              {{ t }}
            </button>
          </div>
          <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs gap-1 cursor-pointer" :disabled="loadingDouban" @click="fetchDouban(true)">
            <RefreshCw class="size-3" :class="{ 'animate-spin': loadingDouban }" />
            <span>刷新</span>
          </Button>
        </div>

        <div v-if="loadingDouban && doubanItems.length === 0" class="py-20 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 class="size-6 animate-spin text-primary" />
          <span>正在加载豆瓣{{ activeTab === 'tv' ? '剧集' : '电影' }}推荐...</span>
        </div>

        <div v-else-if="doubanItems.length === 0" class="py-20 text-center text-xs text-muted-foreground space-y-2">
          <div>暂未获取到豆瓣片单，可直接在左侧搜索影片名称观影</div>
        </div>

        <div v-else class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
          <button
            v-for="item in doubanItems"
            :key="item.id || item.title"
            type="button"
            class="group text-left rounded-2xl overflow-hidden border bg-card hover:border-primary/60 hover:-translate-y-0.5 transition-all cursor-pointer flex flex-col"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            :title="`点击搜索「${item.title}」在线观影`"
            @click="searchCmsVod(item.title)"
          >
            <div class="aspect-[2/3] w-full bg-muted relative overflow-hidden">
              <img
                :src="item.cover"
                :alt="item.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              />
              <span
                v-if="item.rate"
                class="absolute top-2 right-2 px-1.5 py-0.5 rounded-lg bg-black/70 backdrop-blur-sm text-[11px] font-bold text-amber-400 inline-flex items-center gap-0.5 tabular-nums"
              >
                <Star class="size-2.5 fill-current" />
                {{ item.rate }}
              </span>
              <span
                v-if="item.isNew"
                class="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-emerald-500 text-white text-[10px] font-semibold"
              >
                新片
              </span>
              <div class="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <span class="px-3 py-1.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 shadow">
                  <Play class="size-3 fill-current" />
                  <span>搜源播放</span>
                </span>
              </div>
            </div>
            <div class="p-2.5">
              <div class="text-xs font-semibold text-foreground truncate">{{ item.title }}</div>
            </div>
          </button>
        </div>
      </template>

      <!-- 2. 在线播放器 + 聚合搜索结果 -->
      <template v-else-if="activeTab === 'search'">
        <!-- Active Video Player -->
        <div v-if="activeVod" class="space-y-4">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
              @click="activeVod = null; destroyHls()"
            >
              <ArrowLeft class="size-3.5" />
              <span>返回搜索结果</span>
            </button>
            <div class="text-xs font-semibold text-foreground truncate">
              {{ activeVod.title }}
              <span v-if="activeEpisode" class="text-primary ml-1">· {{ activeEpisode.name }}</span>
              <span class="text-muted-foreground ml-1">({{ activeVod.sourceName }})</span>
            </div>
          </div>

          <div class="rounded-2xl overflow-hidden bg-black aspect-video w-full relative border" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <video
              ref="videoRef"
              controls
              playsinline
              class="w-full h-full object-contain bg-black"
            />
            <div
              v-if="playerError"
              class="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-white/90"
            >
              <div>{{ playerError }}</div>
              <a
                v-if="activeEpisode"
                :href="activeEpisode.url"
                target="_blank"
                rel="noopener noreferrer"
                class="px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center gap-1 text-white"
              >
                <ExternalLink class="size-3" />
                <span>外部打开播放链接</span>
              </a>
            </div>
          </div>

          <!-- Play Source Groups & Episodes -->
          <div
            class="rounded-2xl border p-4 space-y-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center gap-1.5 flex-wrap">
              <button
                v-for="(g, gi) in activeVod.groups"
                :key="g.name + gi"
                type="button"
                class="h-7 px-3 rounded-full text-xs font-medium border transition-colors cursor-pointer"
                :class="
                  activeGroupIdx === gi
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border/70 text-muted-foreground hover:text-foreground'
                "
                @click="selectGroup(gi)"
              >
                {{ g.name }} ({{ g.episodes.length }})
              </button>
            </div>

            <div v-if="activeGroup" class="grid grid-cols-3 sm:grid-cols-6 md:grid-cols-8 gap-1.5 max-h-48 overflow-y-auto">
              <button
                v-for="(ep, ei) in activeGroup.episodes"
                :key="ep.name + ei"
                type="button"
                class="h-8 px-2 rounded-xl text-xs font-medium border truncate transition-colors cursor-pointer"
                :class="
                  activeEpisodeIdx === ei
                    ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                    : 'border-border/70 bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.08]'
                "
                @click="selectEpisode(ei)"
              >
                {{ ep.name }}
              </button>
            </div>

            <div v-if="activeVod.content" class="pt-2 border-t text-xs text-muted-foreground leading-relaxed" :style="{ borderColor: 'var(--zen-glass-border)' }">
              {{ activeVod.content }}
            </div>
          </div>
        </div>

        <!-- Search Results Grid -->
        <template v-else>
          <div v-if="searchingVod" class="py-20 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 class="size-6 animate-spin text-primary" />
            <span>正在聚合检索苹果 CMS 资源站「{{ lastSearchKeyword }}」...</span>
          </div>

          <div v-else-if="vodResults.length === 0" class="py-20 text-center text-xs text-muted-foreground space-y-2">
            <Film class="size-8 mx-auto opacity-30" />
            <div>{{ lastSearchKeyword ? `未找到「${lastSearchKeyword}」的相关播放源` : '在左侧输入片名，或从豆瓣推荐点击影片直接搜源观影' }}</div>
          </div>

          <div v-else class="space-y-3">
            <div class="text-xs text-muted-foreground">
              搜索「<span class="text-foreground font-semibold">{{ lastSearchKeyword }}</span>」共找到 {{ vodResults.length }} 条资源
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div
                v-for="vod in vodResults"
                :key="`${vod.sourceName}-${vod.vodId}`"
                class="group rounded-2xl border p-3 flex gap-3 hover:border-primary/60 transition-all cursor-pointer"
                :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
                @click="openVodPlayer(vod)"
              >
                <div class="w-20 aspect-[2/3] rounded-xl overflow-hidden bg-muted shrink-0">
                  <img
                    v-if="vod.pic"
                    :src="vod.pic"
                    :alt="vod.title"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    class="w-full h-full object-cover"
                  />
                </div>
                <div class="min-w-0 flex-1 flex flex-col justify-between">
                  <div>
                    <div class="flex items-center gap-1.5">
                      <span class="text-xs font-semibold text-foreground truncate">{{ vod.title }}</span>
                    </div>
                    <div class="flex items-center gap-1.5 flex-wrap mt-1 text-[10px]">
                      <span class="px-1.5 py-0.5 rounded-md bg-primary/15 text-primary font-medium">{{ vod.sourceName }}</span>
                      <span v-if="vod.remarks" class="px-1.5 py-0.5 rounded-md bg-foreground/[0.07] text-muted-foreground">{{ vod.remarks }}</span>
                      <span v-if="vod.year" class="text-muted-foreground">{{ vod.year }}</span>
                    </div>
                    <p v-if="vod.content" class="text-[11px] text-muted-foreground line-clamp-2 mt-1.5 m-0">
                      {{ vod.content }}
                    </p>
                  </div>
                  <div class="text-[11px] text-primary font-medium inline-flex items-center gap-1 mt-2">
                    <Play class="size-3 fill-current" />
                    <span>立即播放 ({{ vod.groups[0]?.episodes.length || 0 }} 集)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </template>

      <!-- 3. 苹果 CMS 资源站管理 -->
      <template v-else>
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 class="text-sm font-semibold text-foreground m-0">苹果 CMS v10 资源站管理</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5">支持添加任意标准苹果 CMS JSON 采集接口（/api.php/provide/vod/）</p>
          </div>
          <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs cursor-pointer" @click="resetDefaultSources">
            恢复默认源
          </Button>
        </div>

        <div
          class="rounded-2xl border p-4 flex flex-wrap items-center gap-2"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <Input v-model="newSourceName" placeholder="资源站名称（如：极速资源）" class="w-40 h-8 text-xs" />
          <Input
            v-model="newSourceUrl"
            placeholder="苹果 CMS JSON 接口地址 (https://.../api.php/provide/vod/)"
            class="flex-1 min-w-[220px] h-8 text-xs"
            @keyup.enter="addSource"
          />
          <Button size="sm" class="h-8 px-3 text-xs gap-1 cursor-pointer" @click="addSource">
            <Plus class="size-3.5" />
            <span>添加</span>
          </Button>
        </div>

        <div class="space-y-2">
          <div
            v-for="src in sources"
            :key="src.id"
            class="rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                class="size-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                :class="src.enabled ? 'bg-primary border-primary text-primary-foreground' : 'border-border'"
                @click="toggleSource(src.id)"
              >
                <Check v-if="src.enabled" class="size-3" />
              </button>
              <div class="min-w-0">
                <div class="text-xs font-semibold text-foreground truncate">{{ src.name }}</div>
                <div class="text-[11px] font-mono text-muted-foreground truncate">{{ src.apiUrl }}</div>
              </div>
            </div>
            <button
              type="button"
              class="size-7 rounded-full hover:bg-destructive/15 hover:text-destructive text-muted-foreground flex items-center justify-center shrink-0 cursor-pointer"
              title="删除资源站"
              @click="removeSource(src.id)"
            >
              <Trash2 class="size-3.5" />
            </button>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>
