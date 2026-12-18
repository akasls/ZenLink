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
const hoveredCover = ref('');

const ambientCover = computed(() => {
  if (activeTab.value === 'search' && activeVod.value && isImageOk(activeVod.value.pic)) {
    return activeVod.value.pic;
  }
  if (hoveredCover.value && isImageOk(hoveredCover.value)) {
    return hoveredCover.value;
  }
  const first = doubanItems.value.find((item) => isImageOk(item.cover));
  return first?.cover || '';
});

function historyProgressPct(item: CinemaHistoryEntry): number {
  if (!item.duration || item.duration <= 0 || !item.currentTime) return 0;
  return Math.max(4, Math.min(100, Math.round((item.currentTime / item.duration) * 100)));
}

watch(activeTab, (tab) => {
  window.dispatchEvent(
    new CustomEvent('zenlink:plugin-settings-state', {
      detail: { viewId: 'cinema', open: tab === 'sources' },
    })
  );
});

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
  <div
    class="relative flex-1 min-h-0 h-full flex flex-col overflow-hidden text-white select-none"
    style="background: radial-gradient(120% 85% at 12% 0%, #1c1612 0%, #0d0f17 48%, #07080d 100%)"
  >
    <!-- Dynamic Atmospheric Poster Ambient Backdrop (Signature Cinema Lighting) -->
    <div class="pointer-events-none absolute inset-x-0 top-0 h-72 sm:h-80 overflow-hidden z-0">
      <img
        v-if="ambientCover"
        :src="ambientCover"
        alt=""
        referrerpolicy="no-referrer"
        class="w-full h-full object-cover scale-125 blur-[72px] transition-all duration-700"
        :class="activeTab === 'search' && activeVod ? 'opacity-15' : 'opacity-28'"
      />
      <div
        class="absolute -top-24 -left-16 w-96 h-64 rounded-full blur-3xl opacity-30"
        style="background: radial-gradient(circle, rgba(245, 158, 11, 0.55) 0%, transparent 70%)"
      />
      <div
        class="absolute -top-20 right-10 w-80 h-56 rounded-full blur-3xl opacity-20"
        style="background: radial-gradient(circle, rgba(244, 63, 94, 0.45) 0%, transparent 70%)"
      />
      <div
        class="absolute inset-0"
        style="background: linear-gradient(180deg, rgba(7, 8, 13, 0.25) 0%, rgba(7, 8, 13, 0.72) 65%, #07080d 100%)"
      />
    </div>

    <!-- Floating Frameless Cinema Top Bar (Aligned with Floating Top-Right Window Controls) -->
    <header
      class="relative z-10 shrink-0 px-3.5 sm:px-5 pt-3 pb-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 border-b border-white/[0.07] bg-black/20 backdrop-blur-xl"
    >
      <!-- Row 1: Brand Emblem + Frosted Cinema Pill Navigation (Clears Top-Right Floating Controls) -->
      <div class="flex items-center gap-2.5 min-w-0 flex-1 pr-[4.8rem] md:pr-0">
        <div
          class="size-8 rounded-xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 flex items-center justify-center shrink-0 shadow-[0_4px_16px_rgba(245,158,11,0.35)] ring-1 ring-white/25"
          title="在线观影 · 私人影院"
        >
          <Film class="size-4 text-zinc-950 stroke-[2.3]" />
        </div>
        <span class="hidden lg:inline text-xs font-bold tracking-[0.18em] uppercase text-amber-200/90 shrink-0">
          CINEMA
        </span>

        <nav class="flex items-center gap-1 p-1 rounded-full bg-white/[0.06] ring-1 ring-white/[0.09] min-w-0 overflow-x-auto scrollbar-none">
          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
            :class="
              activeTab === 'movie'
                ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 font-semibold shadow-[0_2px_12px_rgba(251,191,36,0.35)]'
                : 'text-white/75 hover:text-white hover:bg-white/[0.08]'
            "
            @click="switchTab('movie')"
          >
            <Film class="size-3.5 shrink-0" />
            <span>电影</span>
          </button>

          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
            :class="
              activeTab === 'tv'
                ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 font-semibold shadow-[0_2px_12px_rgba(251,191,36,0.35)]'
                : 'text-white/75 hover:text-white hover:bg-white/[0.08]'
            "
            @click="switchTab('tv')"
          >
            <Tv class="size-3.5 shrink-0" />
            <span>剧集</span>
          </button>

          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
            :class="
              activeTab === 'search'
                ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 font-semibold shadow-[0_2px_12px_rgba(251,191,36,0.35)]'
                : 'text-white/75 hover:text-white hover:bg-white/[0.08]'
            "
            @click="activeTab = 'search'"
          >
            <Play class="size-3.5 shrink-0" />
            <span>放映厅</span>
            <span v-if="vodResults.length > 0" class="text-[10px] font-mono tabular-nums opacity-80">{{ vodResults.length }}</span>
          </button>

          <button
            type="button"
            class="shrink-0 inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
            :class="
              activeTab === 'history'
                ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 font-semibold shadow-[0_2px_12px_rgba(251,191,36,0.35)]'
                : 'text-white/75 hover:text-white hover:bg-white/[0.08]'
            "
            @click="switchTab('history')"
          >
            <History class="size-3.5 shrink-0" />
            <span>记录</span>
            <span v-if="historyList.length > 0" class="text-[10px] font-mono tabular-nums opacity-80">{{ historyList.length }}</span>
          </button>
        </nav>
      </div>

      <!-- Smoked-Glass Search Pill (Desktop sits cleanly left of floating Settings/Max/Close buttons) -->
      <div class="flex items-center gap-1.5 w-full md:w-64 lg:w-72 md:mr-[6.8rem] shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-white/45 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜片名直连高清资源站..."
            class="w-full h-8 pl-8 pr-8 rounded-full bg-white/[0.07] hover:bg-white/[0.11] focus:bg-white/[0.13] ring-1 ring-white/[0.1] focus:ring-amber-400/50 text-xs text-white placeholder:text-white/45 outline-none transition-all"
            @keyup.enter="searchCmsVod()"
          />
          <button
            v-if="searchQuery"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2.5 top-1/2 -translate-y-1/2 size-4 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center text-white/80 cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 text-zinc-950 hover:brightness-110 active:scale-95 flex items-center justify-center shrink-0 cursor-pointer shadow-[0_2px_12px_rgba(251,191,36,0.3)] transition-all"
          title="搜索影片"
          aria-label="搜索影片"
          @click="searchCmsVod()"
        >
          <Loader2 v-if="searchingVod" class="size-3.5 animate-spin" />
          <Search v-else class="size-3.5 stroke-[2.3]" />
        </button>
      </div>
    </header>

    <!-- Main Full-Width Theatre Content -->
    <section
      class="relative z-10 flex-1 min-h-0 min-w-0 px-3.5 sm:px-5 py-3.5 sm:py-4"
      :class="
        activeTab === 'search' && activeVod
          ? 'overflow-y-auto lg:overflow-hidden flex flex-col gap-3'
          : 'overflow-y-auto space-y-4'
      "
    >
      <!-- 1. Editorial Full-Bleed Cinema Poster Wall -->
      <template v-if="activeTab === 'movie' || activeTab === 'tv'">
        <div class="flex items-center justify-between gap-2 flex-nowrap">
          <div class="flex-1 min-w-0 flex items-center gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
            <button
              v-for="t in currentTags"
              :key="t"
              type="button"
              class="shrink-0 whitespace-nowrap h-7 px-3.5 rounded-full text-xs transition-all cursor-pointer"
              :class="
                activeTag === t
                  ? 'bg-white text-zinc-950 font-semibold shadow-sm'
                  : 'bg-white/[0.06] text-white/75 hover:bg-white/[0.13] hover:text-white ring-1 ring-white/[0.07]'
              "
              @click="activeTag = t"
            >
              {{ t }}
            </button>
          </div>
          <button
            type="button"
            class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] ring-1 ring-white/[0.09] text-xs text-white/85 hover:text-white inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer transition-all disabled:opacity-50"
            :disabled="loadingDouban"
            title="换一批片单"
            @click="fetchDouban(true)"
          >
            <RefreshCw class="size-3" :class="{ 'animate-spin': loadingDouban }" />
            <span>刷新</span>
          </button>
        </div>

        <div v-if="loadingDouban && doubanItems.length === 0" class="py-24 flex flex-col items-center justify-center gap-2.5 text-xs text-white/60">
          <Loader2 class="size-7 animate-spin text-amber-400" />
          <span>正在拉取{{ activeTab === 'tv' ? '热门剧集' : '院线热门' }}片单...</span>
        </div>

        <div v-else-if="doubanItems.length === 0" class="py-24 text-center text-xs text-white/55 space-y-2">
          <Film class="size-9 mx-auto text-amber-400/40" />
          <div>暂未获取到片单，可直接在顶部输入片名搜源观影</div>
        </div>

        <div v-else class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4 pb-2">
          <button
            v-for="item in doubanItems"
            :key="item.id || item.title"
            type="button"
            class="group relative aspect-[2/3] w-full rounded-2xl overflow-hidden bg-gradient-to-br from-zinc-800 via-zinc-900 to-black ring-1 ring-white/[0.1] hover:ring-amber-400/65 shadow-[0_12px_28px_rgba(0,0,0,0.55)] hover:shadow-[0_20px_44px_rgba(0,0,0,0.8)] hover:-translate-y-1 transition-all duration-300 cursor-pointer text-left"
            :title="`点击搜索「${item.title}」在线观影`"
            @mouseenter="hoveredCover = item.cover"
            @click="searchCmsVod(item.title)"
          >
            <img
              v-if="isImageOk(item.cover)"
              :src="item.cover"
              :alt="item.title"
              referrerpolicy="no-referrer"
              loading="lazy"
              class="w-full h-full object-cover group-hover:scale-[1.06] transition-transform duration-500 ease-out"
              @error="markImageFailed(item.cover)"
            />
            <div v-else class="w-full h-full flex flex-col items-center justify-center gap-2 px-3 text-center text-white/60">
              <Film class="size-8 text-amber-400/60" />
              <span class="text-xs font-medium line-clamp-2 text-white/80">{{ item.title }}</span>
            </div>

            <!-- Top-Left NEW Badge -->
            <span
              v-if="item.isNew"
              class="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 text-[9.5px] font-bold tracking-wider uppercase shadow-md"
            >
              NEW
            </span>

            <!-- Top-Right Cinema Gold Rating -->
            <span
              v-if="item.rate"
              class="absolute top-2 right-2 px-1.5 py-0.5 rounded-lg bg-black/65 backdrop-blur-md ring-1 ring-white/15 text-[11px] font-bold text-amber-300 inline-flex items-center gap-0.5 tabular-nums shadow"
            >
              <Star class="size-2.5 fill-current" />
              {{ item.rate }}
            </span>

            <!-- Center Hover Glowing Play Orb -->
            <div class="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center">
              <span class="size-11 rounded-full bg-gradient-to-br from-amber-300 to-orange-500 text-zinc-950 flex items-center justify-center shadow-[0_0_28px_rgba(251,191,36,0.65)] scale-90 group-hover:scale-100 transition-transform duration-200">
                <Play class="size-5 fill-current ml-0.5" />
              </span>
            </div>

            <!-- Bottom Cinema Vignette Title Overlay -->
            <div class="pointer-events-none absolute inset-x-0 bottom-0 pt-10 pb-2.5 px-2.5 bg-gradient-to-t from-black/95 via-black/55 to-transparent">
              <div class="text-xs sm:text-[13px] font-semibold text-white truncate drop-shadow-sm">
                {{ item.title }}
              </div>
            </div>
          </button>
        </div>
      </template>

      <!-- 2. Darkroom Screening Room Player & Search Results -->
      <template v-else-if="activeTab === 'search'">
        <!-- Active Video Player (Single-Screen Split: Darkroom Screen Left, Translucent Episodes Dock Right) -->
        <div v-if="activeVod" class="flex-1 min-h-0 flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2 flex-nowrap shrink-0">
            <button
              type="button"
              class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] ring-1 ring-white/[0.1] inline-flex items-center gap-1.5 text-xs font-medium text-white/85 hover:text-white shrink-0 whitespace-nowrap cursor-pointer transition-colors"
              @click="activeVod = null; destroyHls()"
            >
              <ArrowLeft class="size-3.5" />
              <span>返回列表</span>
            </button>
            <div class="flex items-center gap-2 min-w-0">
              <div class="text-xs sm:text-sm font-semibold text-white truncate">
                {{ activeVod.title }}
                <span v-if="activeEpisode" class="text-amber-300 ml-1.5">· {{ activeEpisode.name }}</span>
                <span class="text-white/45 font-normal ml-1.5 text-xs">{{ activeVod.sourceName }}</span>
              </div>
              <button
                v-if="hasNextEpisode"
                type="button"
                class="h-7 px-3 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer hover:brightness-110 active:scale-95 transition-all shadow-sm"
                @click="playNextEpisode"
              >
                <SkipForward class="size-3" />
                <span>下一集</span>
              </button>
            </div>
          </div>

          <div class="flex-1 min-h-0 flex flex-col lg:flex-row gap-3.5">
            <!-- Left: Single-Screen Constrained Darkroom Screen + Speed Bar -->
            <div class="flex-1 min-w-0 min-h-0 flex flex-col gap-2">
              <div
                class="flex-1 min-w-0 min-h-[220px] lg:min-h-0 aspect-video lg:aspect-auto rounded-2xl overflow-hidden bg-black relative ring-1 ring-white/[0.12] shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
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
                  class="absolute inset-0 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-4 text-center text-xs text-white/90"
                >
                  <div>{{ playerError }}</div>
                  <div class="flex items-center gap-2 flex-wrap justify-center">
                    <button
                      v-if="alternativeVod"
                      type="button"
                      class="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 font-semibold text-xs cursor-pointer hover:brightness-110 transition-all"
                      @click="switchToAlternativeVod"
                    >
                      切换「{{ alternativeVod.sourceName }}」试播
                    </button>
                    <a
                      v-if="activeEpisode"
                      :href="activeEpisode.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center gap-1 text-white"
                    >
                      <ExternalLink class="size-3" />
                      <span>外部打开链接</span>
                    </a>
                  </div>
                </div>
              </div>

              <!-- Compact Playback Controls Footer -->
              <div class="flex items-center justify-between gap-2 flex-nowrap px-1 shrink-0 text-[11px] text-white/55">
                <div class="flex-1 min-w-0 flex items-center gap-1 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
                  <Gauge class="size-3.5 mr-0.5 text-amber-300/80 shrink-0" />
                  <button
                    v-for="r in PLAYBACK_RATES"
                    :key="r"
                    type="button"
                    class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] font-mono tabular-nums transition-colors cursor-pointer"
                    :class="
                      playbackRate === r
                        ? 'bg-amber-400 text-zinc-950 font-semibold'
                        : 'bg-white/[0.06] text-white/75 hover:bg-white/[0.13] hover:text-white'
                    "
                    @click="setPlaybackRate(r)"
                  >
                    {{ r }}x
                  </button>
                </div>
                <span class="hidden xl:inline text-[10.5px] text-white/45">
                  Space 暂停 · ←/→ 10s · F / 双击全屏
                </span>
              </div>
            </div>

            <!-- Right: Translucent Obsidian Episode Dock -->
            <div
              class="w-full lg:w-72 xl:w-80 shrink-0 min-h-0 max-h-[320px] lg:max-h-none rounded-2xl bg-white/[0.04] backdrop-blur-xl ring-1 ring-white/[0.09] p-3.5 flex flex-col gap-2.5 overflow-hidden"
            >
              <div class="flex items-center justify-between gap-2 shrink-0">
                <span class="text-xs font-semibold text-white">选集与线路</span>
                <div class="flex items-center gap-1.5">
                  <span v-if="activeGroup" class="text-[11px] font-mono text-white/55">
                    {{ activeEpisodeIdx + 1 }} / {{ activeGroup.episodes.length }}
                  </span>
                  <button
                    v-if="activeGroup && activeGroup.episodes.length > 1"
                    type="button"
                    class="h-6 px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-[10px] text-white/80 inline-flex items-center gap-1 cursor-pointer transition-colors"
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
                  class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    activeGroupIdx === gi
                      ? 'bg-amber-400 text-zinc-950 font-semibold'
                      : 'bg-white/[0.06] text-white/70 hover:bg-white/[0.12] hover:text-white'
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
                  class="h-8 px-2 rounded-xl text-xs font-medium truncate transition-all cursor-pointer"
                  :class="
                    activeEpisodeIdx === row.idx
                      ? 'bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 font-semibold shadow-[0_2px_10px_rgba(251,191,36,0.3)]'
                      : 'bg-white/[0.06] text-white/80 hover:bg-white/[0.13] hover:text-white'
                  "
                  @click="selectEpisode(row.idx)"
                >
                  {{ row.ep.name }}
                </button>
              </div>

              <div
                v-if="activeVod.content"
                class="pt-2.5 border-t border-white/[0.08] text-[11px] text-white/55 leading-relaxed line-clamp-3 shrink-0"
              >
                {{ activeVod.content }}
              </div>
            </div>
          </div>
        </div>

        <!-- Search Results Grid -->
        <template v-else>
          <div v-if="searchingVod" class="py-24 flex flex-col items-center justify-center gap-2.5 text-xs text-white/60">
            <Loader2 class="size-7 animate-spin text-amber-400" />
            <span>正在聚合检索高清资源站「{{ lastSearchKeyword }}」...</span>
          </div>

          <div v-else-if="vodResults.length === 0" class="py-24 text-center text-xs text-white/55 space-y-2.5">
            <Film class="size-9 mx-auto text-amber-400/35" />
            <div>{{ lastSearchKeyword ? `未找到「${lastSearchKeyword}」的相关播放源` : '在顶部搜索框输入片名，或从电影 / 剧集海报墙点选影片即刻放映' }}</div>
          </div>

          <div v-else class="space-y-3.5 pb-2">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div class="text-xs text-white/60 truncate shrink-0">
                「<span class="text-amber-300 font-semibold">{{ lastSearchKeyword }}</span>」共 {{ vodResults.length }} 条片源
              </div>
              <div v-if="availableResultSources.length > 1" class="w-full sm:w-auto sm:flex-1 min-w-0 flex items-center sm:justify-end gap-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
                <button
                  type="button"
                  class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    selectedSourceFilter === '全部'
                      ? 'bg-white text-zinc-950 font-semibold'
                      : 'bg-white/[0.06] text-white/70 hover:bg-white/[0.13] hover:text-white'
                  "
                  @click="selectedSourceFilter = '全部'"
                >
                  全部 ({{ vodResults.length }})
                </button>
                <button
                  v-for="s in availableResultSources"
                  :key="s.name"
                  type="button"
                  class="shrink-0 whitespace-nowrap h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer"
                  :class="
                    selectedSourceFilter === s.name
                      ? 'bg-white text-zinc-950 font-semibold'
                      : 'bg-white/[0.06] text-white/70 hover:bg-white/[0.13] hover:text-white'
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
                class="group rounded-2xl bg-white/[0.045] hover:bg-white/[0.08] ring-1 ring-white/[0.08] hover:ring-amber-400/50 p-3 flex gap-3 transition-all cursor-pointer"
                @mouseenter="hoveredCover = vod.pic"
                @click="openVodPlayer(vod)"
              >
                <div class="w-20 aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 ring-1 ring-white/10 shrink-0 flex items-center justify-center relative">
                  <img
                    v-if="isImageOk(vod.pic)"
                    :src="vod.pic"
                    :alt="vod.title"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    @error="markImageFailed(vod.pic)"
                  />
                  <Film v-else class="size-6 text-amber-400/45" />
                </div>
                <div class="min-w-0 flex-1 flex flex-col justify-between">
                  <div>
                    <div class="text-xs sm:text-[13px] font-semibold text-white truncate">{{ vod.title }}</div>
                    <div class="flex items-center gap-1.5 flex-wrap mt-1.5 text-[10px]">
                      <span class="px-1.5 py-0.5 rounded-md bg-amber-400/18 text-amber-300 font-medium">{{ vod.sourceName }}</span>
                      <span v-if="vod.remarks" class="px-1.5 py-0.5 rounded-md bg-white/[0.08] text-white/70">{{ vod.remarks }}</span>
                      <span v-if="vod.year" class="text-white/45">{{ vod.year }}</span>
                    </div>
                    <p v-if="vod.content" class="text-[11px] text-white/55 line-clamp-2 mt-1.5 m-0">
                      {{ vod.content }}
                    </p>
                  </div>
                  <div class="text-[11px] text-amber-300 font-semibold inline-flex items-center gap-1 mt-2 group-hover:translate-x-0.5 transition-transform">
                    <Play class="size-3 fill-current" />
                    <span>立即放映 ({{ vod.groups[0]?.episodes.length || 0 }} 集)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </template>

      <!-- 2.5 Continue Watching / Watch History -->
      <template v-else-if="activeTab === 'history'">
        <div class="flex items-center justify-between gap-2 flex-nowrap">
          <div class="min-w-0">
            <h3 class="text-sm font-semibold text-white m-0 truncate">继续观看</h3>
            <p class="text-xs text-white/50 m-0 mt-0.5 truncate">自动记录线路、集数与精准播放进度，点选即可续播</p>
          </div>
          <button
            v-if="historyList.length > 0"
            type="button"
            class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-rose-500/20 hover:text-rose-300 ring-1 ring-white/[0.09] text-xs text-white/75 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
            @click="clearHistory"
          >
            清空记录
          </button>
        </div>

        <div v-if="historyList.length === 0" class="py-24 text-center text-xs text-white/50 space-y-2.5">
          <History class="size-9 mx-auto text-amber-400/35" />
          <div>暂无观看记录，播放任意影片后将自动保存续播进度</div>
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pb-2">
          <div
            v-for="item in historyList"
            :key="item.key"
            class="group rounded-2xl bg-white/[0.045] hover:bg-white/[0.08] ring-1 ring-white/[0.08] hover:ring-amber-400/50 p-3 flex gap-3 transition-all cursor-pointer relative"
            @mouseenter="hoveredCover = item.vod.pic"
            @click="openVodPlayer(item.vod, item)"
          >
            <div class="w-16 aspect-[2/3] rounded-xl overflow-hidden bg-zinc-900 ring-1 ring-white/10 shrink-0 flex items-center justify-center relative">
              <img
                v-if="isImageOk(item.vod.pic)"
                :src="item.vod.pic"
                :alt="item.vod.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="w-full h-full object-cover"
                @error="markImageFailed(item.vod.pic)"
              />
              <Film v-else class="size-5 text-amber-400/45" />
              <!-- Apple TV+ Style Poster Bottom Progress Bar -->
              <div
                v-if="historyProgressPct(item) > 0"
                class="absolute inset-x-0 bottom-0 h-1 bg-black/70"
              >
                <div
                  class="h-full bg-gradient-to-r from-amber-400 to-orange-500"
                  :style="{ width: `${historyProgressPct(item)}%` }"
                />
              </div>
            </div>
            <div class="min-w-0 flex-1 flex flex-col justify-between">
              <div>
                <div class="text-xs sm:text-[13px] font-semibold text-white truncate pr-6">{{ item.vod.title }}</div>
                <div class="flex items-center gap-1.5 flex-wrap mt-1 text-[10px]">
                  <span class="px-1.5 py-0.5 rounded-md bg-amber-400/18 text-amber-300 font-medium">{{ item.vod.sourceName }}</span>
                  <span class="text-white/60">{{ item.episodeName }}</span>
                </div>
              </div>
              <div class="text-[11px] text-amber-300 font-semibold inline-flex items-center gap-1 mt-2 tabular-nums">
                <Play class="size-3 fill-current" />
                <span>
                  继续观看
                  <template v-if="item.currentTime > 3">· {{ formatSec(item.currentTime) }}</template>
                </span>
              </div>
            </div>
            <button
              type="button"
              class="absolute top-2.5 right-2.5 size-6 rounded-full hover:bg-rose-500/20 hover:text-rose-300 text-white/45 flex items-center justify-center opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
              title="删除记录"
              @click.stop="removeHistoryItem(item.key)"
            >
              <X class="size-3" />
            </button>
          </div>
        </div>
      </template>

      <!-- 3. Obsidian CMS Sources & Settings -->
      <template v-else>
        <div class="max-w-3xl mx-auto space-y-4 pb-2">
          <!-- Guest Access Switch (Admin Only) -->
          <div
            v-if="authStore.isLoggedIn"
            class="rounded-2xl bg-white/[0.045] ring-1 ring-white/[0.09] p-4 flex items-center justify-between gap-3"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <Globe class="size-4 text-amber-300 shrink-0" />
              <div class="min-w-0">
                <div class="text-xs font-semibold text-white">开放给游客使用</div>
                <div class="text-[11px] text-white/55 mt-0.5">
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
              <h3 class="text-sm font-semibold text-white m-0 truncate">苹果 CMS v10 资源站管理</h3>
              <p class="text-xs text-white/50 m-0 mt-0.5 truncate">支持添加任意标准苹果 CMS JSON 采集接口（/api.php/provide/vod/）</p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] ring-1 ring-white/[0.09] text-xs text-white/85 inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
                :disabled="pingingSources"
                @click="pingAllSources"
              >
                <Loader2 v-if="pingingSources" class="size-3 animate-spin" />
                <Activity v-else class="size-3 text-amber-300" />
                <span>一键测速</span>
              </button>
              <button
                type="button"
                class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] ring-1 ring-white/[0.09] text-xs text-white/85 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="resetDefaultSources"
              >
                恢复默认源
              </button>
            </div>
          </div>

          <div class="rounded-2xl bg-white/[0.045] ring-1 ring-white/[0.09] p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              v-model="newSourceName"
              type="text"
              placeholder="资源站名称（如：极速资源）"
              class="w-full sm:w-40 h-8 px-3 rounded-xl bg-white/[0.07] ring-1 ring-white/[0.09] focus:ring-amber-400/50 text-xs text-white placeholder:text-white/40 outline-none"
            />
            <input
              v-model="newSourceUrl"
              type="text"
              placeholder="苹果 CMS JSON 接口地址 (https://.../api.php/provide/vod/)"
              class="w-full sm:flex-1 h-8 px-3 rounded-xl bg-white/[0.07] ring-1 ring-white/[0.09] focus:ring-amber-400/50 text-xs text-white placeholder:text-white/40 outline-none"
              @keyup.enter="addSource"
            />
            <button
              type="button"
              class="h-8 px-3.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-1 shrink-0 whitespace-nowrap cursor-pointer hover:brightness-110 transition-all"
              @click="addSource"
            >
              <Plus class="size-3.5 stroke-[2.3]" />
              <span>添加</span>
            </button>
          </div>

          <div class="space-y-2">
            <div
              v-for="src in sources"
              :key="src.id"
              class="rounded-2xl bg-white/[0.045] ring-1 ring-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  class="size-5 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  :class="src.enabled ? 'bg-amber-400 text-zinc-950' : 'ring-1 ring-white/25 bg-transparent'"
                  @click="toggleSource(src.id)"
                >
                  <Check v-if="src.enabled" class="size-3 stroke-[2.6]" />
                </button>
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-semibold text-white truncate">{{ src.name }}</span>
                    <span
                      v-if="pingResults[src.id]"
                      class="px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums shrink-0"
                      :class="
                        pingResults[src.id].ok
                          ? pingResults[src.id].latencyMs < 1200
                            ? 'bg-emerald-400/18 text-emerald-300'
                            : 'bg-amber-400/18 text-amber-300'
                          : 'bg-rose-500/20 text-rose-300'
                      "
                    >
                      {{ pingResults[src.id].ok ? `${pingResults[src.id].latencyMs}ms` : '不可用' }}
                    </span>
                  </div>
                  <div class="text-[11px] font-mono text-white/45 truncate">{{ src.apiUrl }}</div>
                </div>
              </div>
              <button
                type="button"
                class="size-7 rounded-full hover:bg-rose-500/20 hover:text-rose-300 text-white/45 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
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
