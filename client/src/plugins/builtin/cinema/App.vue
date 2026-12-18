<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import type HlsType from 'hls.js';
import {
  Search,
  Film,
  Tv,
  Play,
  Star,
  Plus,
  Trash2,
  Loader2,
  RefreshCw,
  ArrowLeft,
  ExternalLink,
  X,
  Check,
  History,
  Activity,
  SkipForward,
  ArrowUpDown,
  Gauge,
  Globe,
} from 'lucide-vue-next';
import api from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';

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
  proxyUrl?: string;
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

const SOURCES_KEY = 'zl_cinema_cms_sources_v2';
const HISTORY_ADMIN_KEY = 'zl_cinema_history_v1';
const HISTORY_GUEST_KEY = 'zl_cinema_history_guest_v1';

interface CinemaHistoryEntry {
  key: string;
  vod: CinemaVodItem;
  groupIdx: number;
  episodeIdx: number;
  episodeName: string;
  currentTime: number;
  duration: number;
  updatedAt: number;
}

interface SourcePingResult {
  ok: boolean;
  latencyMs: number;
  status: number;
}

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

// Player state
const activeVod = ref<CinemaVodItem | null>(null);
const activeGroupIdx = ref(0);
const activeEpisodeIdx = ref(0);
const playbackRate = ref<number>(1);
const episodeDescOrder = ref(false);
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];
const videoRef = ref<HTMLVideoElement | null>(null);

const displayedEpisodes = computed(() => {
  const eps = activeGroup.value?.episodes || [];
  const indexed = eps.map((ep, idx) => ({ ep, idx }));
  return episodeDescOrder.value ? indexed.reverse() : indexed;
});

function setPlaybackRate(rate: number) {
  playbackRate.value = rate;
  if (videoRef.value) {
    videoRef.value.playbackRate = rate;
  }
}
const playerError = ref('');
let hlsInstance: HlsType | null = null;
let pendingResumeSec = 0;
let lastHistorySaveAt = 0;

function formatSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function persistHistory() {
  try {
    localStorage.setItem(getHistoryKey(), JSON.stringify(historyList.value.slice(0, 30)));
  } catch {}
}

function saveWatchProgress(force = false) {
  const vod = activeVod.value;
  const ep = activeEpisode.value;
  const video = videoRef.value;
  if (!vod || !ep || !video) return;
  const now = Date.now();
  if (!force && now - lastHistorySaveAt < 5000) return;
  lastHistorySaveAt = now;
  const key = `${vod.sourceName}::${vod.vodId || vod.title}`;
  const cur = Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0;
  const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.floor(video.duration) : 0;
  const entry: CinemaHistoryEntry = {
    key,
    vod,
    groupIdx: activeGroupIdx.value,
    episodeIdx: activeEpisodeIdx.value,
    episodeName: ep.name,
    currentTime: cur,
    duration: dur,
    updatedAt: now,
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
  toast.success('已清空观看历史');
}

async function pingAllSources() {
  if (pingingSources.value || sources.value.length === 0) return;
  pingingSources.value = true;
  try {
    const { data } = await api.post<{ results: Array<{ id: string; ok: boolean; latencyMs: number; status: number }> }>(
      '/cinema/ping',
      { sources: sources.value.map((s) => ({ id: s.id, name: s.name, apiUrl: s.apiUrl })) },
      { timeout: 15000 }
    );
    const map: Record<string, SourcePingResult> = {};
    let okCount = 0;
    for (const r of data?.results || []) {
      map[r.id] = { ok: r.ok, latencyMs: r.latencyMs, status: r.status };
      if (r.ok) okCount++;
    }
    pingResults.value = map;
    // 测速完成后自动按可用性与响应速度重新排序资源站，优先请求最健康低延迟节点
    sources.value = [...sources.value].sort((a, b) => {
      const pa = map[a.id];
      const pb = map[b.id];
      if (pa?.ok !== pb?.ok) return pa?.ok ? -1 : 1;
      if (pa?.ok && pb?.ok) return pa.latencyMs - pb.latencyMs;
      return 0;
    });
    persistSources();
    toast.success(`测速完成：${okCount}/${sources.value.length} 个资源站可用，已按响应速度排序`);
  } catch {
    toast.error('资源站测速失败');
  } finally {
    pingingSources.value = false;
  }
}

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
  sources.value = cloneDefaultSources();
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
  const enabledSources = [...sources.value]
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
  if (enabledSources.length === 0) {
    toast.warning('请先在「资源站管理」中至少启用一个苹果 CMS 资源站');
    activeTab.value = 'sources';
    return;
  }

  searchQuery.value = kw;
  lastSearchKeyword.value = kw;
  selectedSourceFilter.value = '全部';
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

let pendingSeekCleanup: (() => void) | null = null;

function clearPendingSeek() {
  if (pendingSeekCleanup) {
    pendingSeekCleanup();
    pendingSeekCleanup = null;
  }
}

function destroyHls() {
  clearPendingSeek();
  if (hlsInstance) {
    hlsInstance.destroy();
    hlsInstance = null;
  }
}

function attachPendingResume(video: HTMLVideoElement, targetSec: number) {
  clearPendingSeek();
  if (!(targetSec > 3)) return;
  const seekOnce = () => {
    clearPendingSeek();
    if (Number.isFinite(video.duration) && targetSec < video.duration - 2) {
      video.currentTime = targetSec;
      toast.info(`已自动续播至 ${formatSec(targetSec)}`);
    }
  };
  video.addEventListener('loadedmetadata', seekOnce);
  pendingSeekCleanup = () => video.removeEventListener('loadedmetadata', seekOnce);
}

async function playCurrentEpisode() {
  destroyHls();
  playerError.value = '';
  const ep = activeEpisode.value;
  const video = videoRef.value;
  if (!video) return;
  if (!ep) {
    playerError.value = '该片源暂无可播放剧集，请切换其他资源站';
    return;
  }

  const resumeTarget = pendingResumeSec;
  pendingResumeSec = 0;

  if (ep.isM3u8) {
    const proxiedUrl = ep.proxyUrl || ep.url;
    const { default: Hls } = await import('hls.js');
    if (activeEpisode.value?.url !== ep.url || !videoRef.value) return;
    if (Hls.isSupported()) {
      const hls = new Hls({ maxBufferLength: 30, enableWorker: true });
      hlsInstance = hls;
      attachPendingResume(video, resumeTarget);
      hls.loadSource(proxiedUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.playbackRate = playbackRate.value;
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          clearPendingSeek();
          playerError.value = '当前线路播放失败，请切换其他线路或资源站';
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      attachPendingResume(video, resumeTarget);
      video.src = proxiedUrl;
      video.play().catch(() => {});
    } else {
      playerError.value = '当前浏览器不支持 HLS 播放';
    }
  } else {
    attachPendingResume(video, resumeTarget);
    video.src = ep.url;
    video.play().catch(() => {});
  }
}

const alternativeVod = computed<CinemaVodItem | null>(() => {
  if (!activeVod.value) return null;
  const cur = activeVod.value;
  return (
    vodResults.value.find(
      (v) =>
        (v.sourceName !== cur.sourceName || v.vodId !== cur.vodId) &&
        v.title.trim() === cur.title.trim()
    ) ||
    vodResults.value.find((v) => v.sourceName !== cur.sourceName) ||
    null
  );
});

function switchToAlternativeVod() {
  if (!alternativeVod.value) return;
  const next = alternativeVod.value;
  toast.info(`正在切换至「${next.sourceName}」源...`);
  openVodPlayer(next);
}

const hasNextEpisode = computed(() => {
  const g = activeGroup.value;
  return Boolean(g && activeEpisodeIdx.value + 1 < g.episodes.length);
});

function playNextEpisode() {
  if (!hasNextEpisode.value) return;
  pendingResumeSec = 0;
  activeEpisodeIdx.value += 1;
  const epName = activeEpisode.value?.name || '';
  if (epName) toast.info(`即将播放 ${epName}`);
  nextTick(playCurrentEpisode);
}

function onVideoEnded() {
  saveWatchProgress(true);
  if (hasNextEpisode.value) {
    playNextEpisode();
  }
}

function openVodPlayer(vod: CinemaVodItem, resumeEntry?: CinemaHistoryEntry) {
  activeVod.value = vod;
  activeTab.value = 'search';
  const key = `${vod.sourceName}::${vod.vodId || vod.title}`;
  const existing = resumeEntry || historyList.value.find((h) => h.key === key);
  if (existing) {
    activeGroupIdx.value = Math.min(existing.groupIdx, Math.max(0, vod.groups.length - 1));
    const grp = vod.groups[activeGroupIdx.value];
    activeEpisodeIdx.value = grp ? Math.min(existing.episodeIdx, Math.max(0, grp.episodes.length - 1)) : 0;
    pendingResumeSec = existing.currentTime || 0;
  } else {
    activeGroupIdx.value = 0;
    activeEpisodeIdx.value = 0;
    pendingResumeSec = 0;
  }
  nextTick(playCurrentEpisode);
}

function selectEpisode(epIdx: number) {
  pendingResumeSec = 0;
  activeEpisodeIdx.value = epIdx;
  nextTick(playCurrentEpisode);
}

function selectGroup(gIdx: number) {
  pendingResumeSec = 0;
  activeGroupIdx.value = gIdx;
  activeEpisodeIdx.value = 0;
  nextTick(playCurrentEpisode);
}

function switchTab(tab: 'movie' | 'tv' | 'search' | 'history' | 'sources') {
  activeTab.value = tab;
  if (tab === 'movie' || tab === 'tv') {
    activeTag.value = '热门';
    activeVod.value = null;
    destroyHls();
    fetchDouban(true);
  } else if (tab === 'history' || tab === 'sources') {
    saveWatchProgress(true);
  }
}

function toggleVideoFullscreen() {
  const video = videoRef.value;
  if (!video) return;
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    video.requestFullscreen?.().catch(() => {});
  }
}

function onPlayerKeydown(e: KeyboardEvent) {
  if (!activeVod.value || !videoRef.value) return;
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
  const video = videoRef.value;
  if (e.code === 'Space') {
    e.preventDefault();
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    video.currentTime = Math.min(video.duration || video.currentTime + 10, video.currentTime + 10);
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    video.currentTime = Math.max(0, video.currentTime - 10);
  } else if (e.key === 'f' || e.key === 'F') {
    e.preventDefault();
    toggleVideoFullscreen();
  }
}

watch(activeTag, () => {
  if (activeTab.value === 'movie' || activeTab.value === 'tv') {
    fetchDouban(true);
  }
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

const lastNonSettingsTab = ref<'movie' | 'tv' | 'search' | 'history'>('movie');

function onPluginSettingsToggle(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string; open?: boolean }>)?.detail;
  if (detail?.viewId !== 'cinema') return;
  if (activeTab.value === 'sources') {
    activeTab.value = lastNonSettingsTab.value;
  } else {
    lastNonSettingsTab.value = activeTab.value;
    saveWatchProgress(true);
    activeTab.value = 'sources';
  }
}

onMounted(() => {
  const jumped = consumePendingSearch();
  if (!jumped) fetchDouban();
  window.addEventListener('keydown', onPlayerKeydown);
  window.addEventListener('zenlink:cinema-search', onExternalCinemaSearch);
  window.addEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
});

onUnmounted(() => {
  saveWatchProgress(true);
  window.removeEventListener('keydown', onPlayerKeydown);
  window.removeEventListener('zenlink:cinema-search', onExternalCinemaSearch);
  window.removeEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
  destroyHls();
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
    <!-- Apple TV Style Unified Top Navigation & Search Bar -->
    <div
      class="px-3.5 sm:px-5 py-2.5 border-b flex flex-col md:flex-row md:items-center justify-between gap-2.5 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <nav class="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto scrollbar-none py-0.5">
        <button
          type="button"
          class="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeTab === 'movie'
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
          "
          @click="switchTab('movie')"
        >
          <Film class="size-3.5 shrink-0" />
          <span>热门电影</span>
        </button>

        <button
          type="button"
          class="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeTab === 'tv'
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
          "
          @click="switchTab('tv')"
        >
          <Tv class="size-3.5 shrink-0" />
          <span>热门剧集</span>
        </button>

        <button
          type="button"
          class="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeTab === 'search'
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
          "
          @click="activeTab = 'search'"
        >
          <Play class="size-3.5 shrink-0" />
          <span>搜索观影</span>
          <span v-if="vodResults.length > 0" class="text-[10px] font-mono tabular-nums opacity-80">{{ vodResults.length }}</span>
        </button>

        <button
          type="button"
          class="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeTab === 'history'
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
          "
          @click="switchTab('history')"
        >
          <History class="size-3.5 shrink-0" />
          <span>观看历史</span>
          <span v-if="historyList.length > 0" class="text-[10px] font-mono tabular-nums opacity-80">{{ historyList.length }}</span>
        </button>
      </nav>

      <!-- Right Compact Search Input -->
      <div class="flex items-center gap-1.5 w-full md:w-64 lg:w-72 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜片名直连资源站..."
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.07] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.11] focus:ring-2 focus:ring-primary/20 transition-all"
            @keyup.enter="searchCmsVod()"
          />
          <button
            v-if="searchQuery"
            type="button"
            aria-label="清空搜索"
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
          aria-label="搜索影片"
          @click="searchCmsVod()"
        >
          <Loader2 v-if="searchingVod" class="size-3.5 animate-spin" />
          <Search v-else class="size-3.5" />
        </button>
      </div>
    </div>

    <!-- Main Full-Width Content -->
    <section
      class="flex-1 min-h-0 min-w-0 p-4 sm:p-5"
      :class="
        activeTab === 'search' && activeVod
          ? 'overflow-y-auto lg:overflow-hidden flex flex-col gap-3'
          : 'overflow-y-auto space-y-4'
      "
    >
      <!-- 1. 豆瓣影片/剧集推荐网格 -->
      <template v-if="activeTab === 'movie' || activeTab === 'tv'">
        <div class="flex items-center justify-between gap-2 flex-nowrap">
          <div class="flex-1 min-w-0 flex items-center gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
            <button
              v-for="t in currentTags"
              :key="t"
              type="button"
              class="shrink-0 whitespace-nowrap h-7 px-3 rounded-full text-xs font-medium border transition-colors cursor-pointer"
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
          <Button
            size="sm"
            variant="outline"
            class="h-7 px-2.5 text-xs gap-1 shrink-0 whitespace-nowrap cursor-pointer"
            :disabled="loadingDouban"
            @click="fetchDouban(true)"
          >
            <RefreshCw class="size-3" :class="{ 'animate-spin': loadingDouban }" />
            <span>刷新</span>
          </Button>
        </div>

        <div v-if="loadingDouban && doubanItems.length === 0" class="py-20 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
          <Loader2 class="size-6 animate-spin text-primary" />
          <span>正在加载{{ activeTab === 'tv' ? '热门剧集' : '热门电影' }}...</span>
        </div>

        <div v-else-if="doubanItems.length === 0" class="py-20 text-center text-xs text-muted-foreground space-y-2">
          <div>暂未获取到片单，可直接在顶部搜索影片名称观影</div>
        </div>

        <div v-else class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-3.5">
          <button
            v-for="item in doubanItems"
            :key="item.id || item.title"
            type="button"
            class="group text-left rounded-2xl overflow-hidden border bg-card hover:border-primary/60 hover:-translate-y-0.5 hover:shadow-md transition-all cursor-pointer flex flex-col"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            :title="`点击搜索「${item.title}」在线观影`"
            @click="searchCmsVod(item.title)"
          >
            <div class="aspect-[2/3] w-full bg-gradient-to-br from-zinc-800 via-zinc-900 to-zinc-950 relative overflow-hidden flex items-center justify-center">
              <img
                v-if="isImageOk(item.cover)"
                :src="item.cover"
                :alt="item.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                @error="markImageFailed(item.cover)"
              />
              <div v-else class="flex flex-col items-center justify-center gap-1.5 px-3 text-center text-white/60">
                <Film class="size-7 text-orange-400/75" />
                <span class="text-[11px] font-medium line-clamp-2 text-white/75">{{ item.title }}</span>
              </div>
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
            <div class="p-2 sm:p-2.5">
              <div class="text-xs font-semibold text-foreground truncate">{{ item.title }}</div>
            </div>
          </button>
        </div>
      </template>

      <!-- 2. 在线播放器 + 聚合搜索结果 -->
      <template v-else-if="activeTab === 'search'">
        <!-- Active Video Player (Single-Screen Split: Player Left, Episodes Right) -->
        <div v-if="activeVod" class="flex-1 min-h-0 flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2 flex-nowrap shrink-0">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground shrink-0 whitespace-nowrap cursor-pointer"
              @click="activeVod = null; destroyHls()"
            >
              <ArrowLeft class="size-3.5" />
              <span>返回</span>
            </button>
            <div class="flex items-center gap-2 min-w-0">
              <div class="text-xs font-semibold text-foreground truncate">
                {{ activeVod.title }}
                <span v-if="activeEpisode" class="text-primary ml-1">· {{ activeEpisode.name }}</span>
                <span class="text-muted-foreground ml-1">({{ activeVod.sourceName }})</span>
              </div>
              <Button
                v-if="hasNextEpisode"
                size="sm"
                variant="outline"
                class="h-7 px-2.5 text-xs gap-1 shrink-0 whitespace-nowrap cursor-pointer"
                @click="playNextEpisode"
              >
                <SkipForward class="size-3" />
                <span>下一集</span>
              </Button>
            </div>
          </div>

          <div class="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
            <!-- Left: Single-Screen Constrained Player + Speed Bar -->
            <div class="flex-1 min-w-0 min-h-0 flex flex-col gap-2">
              <div
                class="flex-1 min-w-0 min-h-[220px] lg:min-h-0 aspect-video lg:aspect-auto rounded-2xl overflow-hidden bg-black relative border shadow-lg"
                :style="{ borderColor: 'var(--zen-glass-border)' }"
              >
                <video
                  ref="videoRef"
                  controls
                  playsinline
                  class="w-full h-full object-contain bg-black"
                  @timeupdate="saveWatchProgress(false)"
                  @pause="saveWatchProgress(true)"
                  @ended="onVideoEnded"
                  @dblclick="toggleVideoFullscreen"
                />
                <div
                  v-if="playerError"
                  class="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2.5 p-4 text-center text-xs text-white/90"
                >
                  <div>{{ playerError }}</div>
                  <div class="flex items-center gap-2 flex-wrap justify-center">
                    <button
                      v-if="alternativeVod"
                      type="button"
                      class="px-3 py-1.5 rounded-full bg-primary text-primary-foreground hover:opacity-90 text-xs font-medium cursor-pointer"
                      @click="switchToAlternativeVod"
                    >
                      切换「{{ alternativeVod.sourceName }}」试播
                    </button>
                    <a
                      v-if="activeEpisode"
                      :href="activeEpisode.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center gap-1 text-white"
                    >
                      <ExternalLink class="size-3" />
                      <span>外部打开链接</span>
                    </a>
                  </div>
                </div>
              </div>

              <!-- Compact Playback Controls Footer (Speed + Shortcut Hints) -->
              <div class="flex items-center justify-between gap-2 flex-nowrap px-1 shrink-0 text-[11px] text-muted-foreground">
                <div class="flex-1 min-w-0 flex items-center gap-1 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
                  <Gauge class="size-3.5 mr-0.5 opacity-75 shrink-0" />
                  <button
                    v-for="r in PLAYBACK_RATES"
                    :key="r"
                    type="button"
                    class="shrink-0 whitespace-nowrap h-6 px-2 rounded-full text-[11px] font-mono tabular-nums transition-colors cursor-pointer"
                    :class="
                      playbackRate === r
                        ? 'bg-primary text-primary-foreground font-semibold'
                        : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.12]'
                    "
                    @click="setPlaybackRate(r)"
                  >
                    {{ r }}x
                  </button>
                </div>
                <span class="hidden xl:inline text-[10px] opacity-75">
                  Space 暂停 · ←/→ 快退快进 · F 全屏
                </span>
              </div>
            </div>

            <!-- Right: Play Source Groups & Episodes Sidebar -->
            <div
              class="w-full lg:w-72 xl:w-80 shrink-0 min-h-0 max-h-[320px] lg:max-h-none rounded-2xl border p-3 flex flex-col gap-2.5 overflow-hidden"
              :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center justify-between gap-2 shrink-0">
                <span class="text-xs font-semibold text-foreground">选集与线路</span>
                <div class="flex items-center gap-1.5">
                  <span v-if="activeGroup" class="text-[11px] font-mono text-muted-foreground">
                    {{ activeEpisodeIdx + 1 }} / {{ activeGroup.episodes.length }}
                  </span>
                  <button
                    v-if="activeGroup && activeGroup.episodes.length > 1"
                    type="button"
                    class="h-6 px-2 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-[10px] text-foreground/85 inline-flex items-center gap-1 cursor-pointer transition-colors"
                    :title="episodeDescOrder ? '切换为正序' : '切换为倒序'"
                    @click="episodeDescOrder = !episodeDescOrder"
                  >
                    <ArrowUpDown class="size-2.5" />
                    <span>{{ episodeDescOrder ? '倒序' : '正序' }}</span>
                  </button>
                </div>
              </div>

              <div class="flex items-center gap-1.5 flex-nowrap overflow-x-auto scrollbar-none shrink-0 py-0.5">
                <button
                  v-for="(g, gi) in activeVod.groups"
                  :key="g.name + gi"
                  type="button"
                  class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer"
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

              <div
                v-if="activeGroup"
                class="flex-1 min-h-0 overflow-y-auto grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-3 gap-1.5 content-start pr-0.5"
              >
                <button
                  v-for="row in displayedEpisodes"
                  :key="row.ep.name + row.idx"
                  type="button"
                  class="h-8 px-2 rounded-xl text-xs font-medium border truncate transition-colors cursor-pointer"
                  :class="
                    activeEpisodeIdx === row.idx
                      ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                      : 'border-border/70 bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.08]'
                  "
                  @click="selectEpisode(row.idx)"
                >
                  {{ row.ep.name }}
                </button>
              </div>

              <div
                v-if="activeVod.content"
                class="pt-2 border-t text-[11px] text-muted-foreground leading-relaxed line-clamp-3 shrink-0"
                :style="{ borderColor: 'var(--zen-glass-border)' }"
              >
                {{ activeVod.content }}
              </div>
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
            <div>{{ lastSearchKeyword ? `未找到「${lastSearchKeyword}」的相关播放源` : '在顶部搜索框输入片名，或从热门推荐点击影片直接搜源观影' }}</div>
          </div>

          <div v-else class="space-y-3">
            <div class="flex items-center justify-between gap-2 flex-nowrap">
              <div class="text-xs text-muted-foreground truncate shrink-0 max-w-[45%]">
                「<span class="text-foreground font-semibold">{{ lastSearchKeyword }}</span>」{{ vodResults.length }} 条资源
              </div>
              <div v-if="availableResultSources.length > 1" class="flex-1 min-w-0 flex items-center justify-end gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
                <button
                  type="button"
                  class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer"
                  :class="
                    selectedSourceFilter === '全部'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/70 bg-card text-foreground/80 hover:bg-foreground/[0.06]'
                  "
                  @click="selectedSourceFilter = '全部'"
                >
                  全部 ({{ vodResults.length }})
                </button>
                <button
                  v-for="s in availableResultSources"
                  :key="s.name"
                  type="button"
                  class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer"
                  :class="
                    selectedSourceFilter === s.name
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/70 bg-card text-foreground/80 hover:bg-foreground/[0.06]'
                  "
                  @click="selectedSourceFilter = s.name"
                >
                  {{ s.name }} ({{ s.count }})
                </button>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div
                v-for="vod in filteredVodResults"
                :key="`${vod.sourceName}-${vod.vodId}`"
                class="group rounded-2xl border p-3 flex gap-3 hover:border-primary/60 transition-all cursor-pointer"
                :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
                @click="openVodPlayer(vod)"
              >
                <div class="w-20 aspect-[2/3] rounded-xl overflow-hidden bg-gradient-to-br from-orange-500/15 via-muted to-muted shrink-0 flex items-center justify-center">
                  <img
                    v-if="isImageOk(vod.pic)"
                    :src="vod.pic"
                    :alt="vod.title"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    class="w-full h-full object-cover"
                    @error="markImageFailed(vod.pic)"
                  />
                  <Film v-else class="size-6 text-muted-foreground/55" />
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

      <!-- 2.5 观看历史与断点续播 -->
      <template v-else-if="activeTab === 'history'">
        <div class="flex items-center justify-between gap-2 flex-nowrap">
          <div class="min-w-0">
            <h3 class="text-sm font-semibold text-foreground m-0 truncate">观看历史与断点续播</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5 truncate">自动记录每部影片的线路、集数与播放进度，点击即可续播</p>
          </div>
          <Button
            v-if="historyList.length > 0"
            size="sm"
            variant="outline"
            class="h-7 px-2.5 text-xs shrink-0 whitespace-nowrap cursor-pointer"
            @click="clearHistory"
          >
            清空历史
          </Button>
        </div>

        <div v-if="historyList.length === 0" class="py-20 text-center text-xs text-muted-foreground space-y-2">
          <History class="size-8 mx-auto opacity-30" />
          <div>暂无观看记录，播放任意影片后将自动保存续播进度</div>
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div
            v-for="item in historyList"
            :key="item.key"
            class="group rounded-2xl border p-3 flex gap-3 hover:border-primary/60 transition-all cursor-pointer relative"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            @click="openVodPlayer(item.vod, item)"
          >
            <div class="w-16 aspect-[2/3] rounded-xl overflow-hidden bg-gradient-to-br from-orange-500/15 via-muted to-muted shrink-0 flex items-center justify-center">
              <img
                v-if="isImageOk(item.vod.pic)"
                :src="item.vod.pic"
                :alt="item.vod.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="w-full h-full object-cover"
                @error="markImageFailed(item.vod.pic)"
              />
              <Film v-else class="size-5 text-muted-foreground/55" />
            </div>
            <div class="min-w-0 flex-1 flex flex-col justify-between">
              <div>
                <div class="text-xs font-semibold text-foreground truncate pr-6">{{ item.vod.title }}</div>
                <div class="flex items-center gap-1.5 flex-wrap mt-1 text-[10px]">
                  <span class="px-1.5 py-0.5 rounded-md bg-primary/15 text-primary font-medium">{{ item.vod.sourceName }}</span>
                  <span class="text-muted-foreground">{{ item.episodeName }}</span>
                </div>
              </div>
              <div class="text-[11px] text-primary font-medium inline-flex items-center gap-1 mt-2 tabular-nums">
                <Play class="size-3 fill-current" />
                <span>
                  继续观看
                  <template v-if="item.currentTime > 3">· {{ formatSec(item.currentTime) }}</template>
                </span>
              </div>
            </div>
            <button
              type="button"
              class="absolute top-2 right-2 size-6 rounded-full hover:bg-destructive/15 hover:text-destructive text-muted-foreground flex items-center justify-center opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
              title="删除记录"
              @click.stop="removeHistoryItem(item.key)"
            >
              <X class="size-3" />
            </button>
          </div>
        </div>
      </template>

      <!-- 3. 苹果 CMS 资源站管理 -->
      <template v-else>
        <div class="max-w-3xl mx-auto space-y-4">
        <!-- 访客访问权限开关（仅管理员可见） -->
        <div
          v-if="authStore.isLoggedIn"
          class="rounded-2xl border p-3.5 sm:p-4 flex items-center justify-between gap-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <Globe class="size-4 text-sky-500 shrink-0" />
            <div class="min-w-0">
              <div class="text-xs font-semibold text-foreground">开放给游客使用</div>
              <div class="text-[11px] text-muted-foreground">
                关闭后未登录访客将无法打开在线观影或调用片单/搜索/流媒体接口，仅管理员登录后可用
              </div>
            </div>
          </div>
          <Switch
            :model-value="siteStore.cinemaPublicEnabled"
            :disabled="savingGuestAccess"
            aria-label="开放在线观影给游客"
            @update:model-value="handleToggleGuestAccess"
          />
        </div>

        <div class="flex items-center justify-between gap-2 flex-nowrap">
          <div class="min-w-0">
            <h3 class="text-sm font-semibold text-foreground m-0 truncate">苹果 CMS v10 资源站管理</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5 truncate">支持添加任意标准苹果 CMS JSON 采集接口（/api.php/provide/vod/）</p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-2.5 text-xs gap-1 shrink-0 whitespace-nowrap cursor-pointer"
              :disabled="pingingSources"
              @click="pingAllSources"
            >
              <Loader2 v-if="pingingSources" class="size-3 animate-spin" />
              <Activity v-else class="size-3" />
              <span>一键测速</span>
            </Button>
            <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs shrink-0 whitespace-nowrap cursor-pointer" @click="resetDefaultSources">
              恢复默认源
            </Button>
          </div>
        </div>

        <div
          class="rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-2"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <Input v-model="newSourceName" placeholder="资源站名称（如：极速资源）" class="w-full sm:w-40 h-8 text-xs" />
          <Input
            v-model="newSourceUrl"
            placeholder="苹果 CMS JSON 接口地址 (https://.../api.php/provide/vod/)"
            class="w-full sm:flex-1 h-8 text-xs"
            @keyup.enter="addSource"
          />
          <Button size="sm" class="h-8 px-3 text-xs gap-1 shrink-0 whitespace-nowrap cursor-pointer" @click="addSource">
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
                <div class="flex items-center gap-2">
                  <span class="text-xs font-semibold text-foreground truncate">{{ src.name }}</span>
                  <span
                    v-if="pingResults[src.id]"
                    class="px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums shrink-0"
                    :class="
                      pingResults[src.id].ok
                        ? pingResults[src.id].latencyMs < 1200
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                        : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    "
                  >
                    {{ pingResults[src.id].ok ? `${pingResults[src.id].latencyMs}ms` : '不可用' }}
                  </span>
                </div>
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
        </div>
      </template>
    </section>
  </div>
</template>
