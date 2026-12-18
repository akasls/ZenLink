<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import type HlsType from 'hls.js';
import {
  Search,
  Film,
  Tv,
  Play,
  Pause,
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
  Globe,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  ChevronDown,
  FastForward,
  RotateCcw,
  RotateCw,
  Layers,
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
const SKIP_ADMIN_KEY = 'zl_cinema_skip_v1';
const SKIP_GUEST_KEY = 'zl_cinema_skip_guest_v1';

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

function getSkipKey(): string {
  return authStore.isLoggedIn ? SKIP_ADMIN_KEY : SKIP_GUEST_KEY;
}

function loadSkipPrefs(key: string): { introSec: number; outroSec: number } {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const p = JSON.parse(raw);
      return {
        introSec: Math.max(0, Math.min(600, Math.round(Number(p?.introSec) || 0))),
        outroSec: Math.max(0, Math.min(600, Math.round(Number(p?.outroSec) || 0))),
      };
    }
  } catch {}
  return { introSec: 0, outroSec: 0 };
}

const sources = ref<CmsSource[]>(loadSources());
const historyList = ref<CinemaHistoryEntry[]>(loadHistory(getHistoryKey()));
const initSkip = loadSkipPrefs(getSkipKey());
const skipIntroSec = ref<number>(initSkip.introSec);
const skipOutroSec = ref<number>(initSkip.outroSec);

function persistSkipPrefs() {
  try {
    localStorage.setItem(
      getSkipKey(),
      JSON.stringify({ introSec: skipIntroSec.value, outroSec: skipOutroSec.value })
    );
  } catch {}
}

function setSkipIntro(sec: number) {
  skipIntroSec.value = Math.max(0, Math.min(600, Math.round(sec)));
  persistSkipPrefs();
}

function setSkipOutro(sec: number) {
  skipOutroSec.value = Math.max(0, Math.min(600, Math.round(sec)));
  persistSkipPrefs();
}

watch(
  () => authStore.isLoggedIn,
  () => {
    historyList.value = loadHistory(getHistoryKey());
    const nextSkip = loadSkipPrefs(getSkipKey());
    skipIntroSec.value = nextSkip.introSec;
    skipOutroSec.value = nextSkip.outroSec;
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
const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SKIP_PRESETS = [0, 60, 90, 120, 150];
const videoRef = ref<HTMLVideoElement | null>(null);
const playerWrapRef = ref<HTMLDivElement | null>(null);

// Custom in-player UI state
const isPlaying = ref(false);
const isBuffering = ref(false);
const isMuted = ref(false);
const isFullscreen = ref(false);
const volume = ref(1);
const currentTime = ref(0);
const duration = ref(0);
const bufferedEnd = ref(0);
const controlsVisible = ref(true);
const activePlayerMenu = ref<'none' | 'speed' | 'skip'>('none');
const sourcePopoverOpen = ref(false);
const loadingAltSources = ref(false);
let controlsHideTimer: ReturnType<typeof setTimeout> | null = null;
let outroSkippedForEpisode = false;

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
  activePlayerMenu.value = 'none';
}

function revealControls(autoHide = true) {
  controlsVisible.value = true;
  if (controlsHideTimer) {
    clearTimeout(controlsHideTimer);
    controlsHideTimer = null;
  }
  if (autoHide && isPlaying.value && activePlayerMenu.value === 'none') {
    controlsHideTimer = setTimeout(() => {
      if (isPlaying.value && activePlayerMenu.value === 'none') {
        controlsVisible.value = false;
      }
    }, 2800);
  }
}

function togglePlayPause() {
  const video = videoRef.value;
  if (!video) return;
  if (video.paused) {
    video.play().catch(() => {});
  } else {
    video.pause();
  }
  revealControls();
}

function seekBy(deltaSec: number) {
  const video = videoRef.value;
  if (!video) return;
  const max = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : video.currentTime + Math.max(0, deltaSec);
  video.currentTime = Math.max(0, Math.min(max, video.currentTime + deltaSec));
  currentTime.value = video.currentTime;
  revealControls();
}

function seekToRatio(e: MouseEvent) {
  const video = videoRef.value;
  const bar = e.currentTarget as HTMLElement | null;
  if (!video || !bar || !Number.isFinite(video.duration) || video.duration <= 0) return;
  const rect = bar.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  video.currentTime = ratio * video.duration;
  currentTime.value = video.currentTime;
  revealControls();
}

function toggleMute() {
  const video = videoRef.value;
  if (!video) return;
  video.muted = !video.muted;
  isMuted.value = video.muted;
}

function onVolumeInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value);
  if (!Number.isFinite(val)) return;
  volume.value = Math.max(0, Math.min(1, val));
  if (videoRef.value) {
    videoRef.value.volume = volume.value;
    videoRef.value.muted = volume.value === 0;
    isMuted.value = videoRef.value.muted;
  }
}

function setIntroToCurrent() {
  const sec = Math.floor(currentTime.value);
  if (sec <= 0) {
    toast.info('请先播放到片头结束位置再点击');
    return;
  }
  setSkipIntro(sec);
  toast.success(`已设置跳过片头 ${formatSec(skipIntroSec.value)}`);
}

function setOutroFromCurrent() {
  if (!duration.value || duration.value <= currentTime.value + 5) {
    toast.info('请在片尾开始位置点击设置');
    return;
  }
  const remain = Math.floor(duration.value - currentTime.value);
  setSkipOutro(remain);
  toast.success(`已设置跳过片尾 ${formatSec(skipOutroSec.value)}`);
}

function onVideoTimeUpdate() {
  const video = videoRef.value;
  if (!video) return;
  currentTime.value = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  if (Number.isFinite(video.duration) && video.duration > 0) {
    duration.value = video.duration;
  }
  if (video.buffered && video.buffered.length > 0) {
    bufferedEnd.value = video.buffered.end(video.buffered.length - 1);
  }
  saveWatchProgress(false);

  // 自动跳过片尾进入下一集
  if (
    skipOutroSec.value > 0 &&
    hasNextEpisode.value &&
    !outroSkippedForEpisode &&
    Number.isFinite(video.duration) &&
    video.duration > skipIntroSec.value + skipOutroSec.value + 30 &&
    video.currentTime > skipIntroSec.value + 10 &&
    video.duration - video.currentTime <= skipOutroSec.value
  ) {
    outroSkippedForEpisode = true;
    toast.info(`已跳过片尾 ${formatSec(skipOutroSec.value)}，即将播放下一集`);
    playNextEpisode();
  }
}

function onVideoLoadedMetadata() {
  const video = videoRef.value;
  if (!video) return;
  duration.value = Number.isFinite(video.duration) ? video.duration : 0;
  video.playbackRate = playbackRate.value;
  video.volume = volume.value;
  video.muted = isMuted.value;
}

function onFullscreenChange() {
  isFullscreen.value = Boolean(document.fullscreenElement);
}

const progressPercent = computed(() =>
  duration.value > 0 ? Math.max(0, Math.min(100, (currentTime.value / duration.value) * 100)) : 0
);
const bufferedPercent = computed(() =>
  duration.value > 0 ? Math.max(0, Math.min(100, (bufferedEnd.value / duration.value) * 100)) : 0
);
const introMarkerPercent = computed(() =>
  duration.value > 0 && skipIntroSec.value > 0 && skipIntroSec.value < duration.value
    ? (skipIntroSec.value / duration.value) * 100
    : 0
);
const outroMarkerPercent = computed(() =>
  duration.value > 0 && skipOutroSec.value > 0 && skipOutroSec.value < duration.value
    ? ((duration.value - skipOutroSec.value) / duration.value) * 100
    : 0
);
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

  if (activeTab.value === 'movie' || activeTab.value === 'tv' || activeTab.value === 'history') {
    lastBrowseTab.value = activeTab.value;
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
  const seekOnce = () => {
    clearPendingSeek();
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    if (targetSec > 3 && dur > 0 && targetSec < dur - 2) {
      video.currentTime = targetSec;
      currentTime.value = targetSec;
      toast.info(`已自动续播至 ${formatSec(targetSec)}`);
    } else if (targetSec <= 3 && skipIntroSec.value > 0 && dur > skipIntroSec.value + 30) {
      video.currentTime = skipIntroSec.value;
      currentTime.value = skipIntroSec.value;
      toast.info(`已跳过片头 ${formatSec(skipIntroSec.value)}`);
    }
  };
  video.addEventListener('loadedmetadata', seekOnce);
  pendingSeekCleanup = () => video.removeEventListener('loadedmetadata', seekOnce);
}

async function playCurrentEpisode() {
  destroyHls();
  playerError.value = '';
  outroSkippedForEpisode = false;
  isBuffering.value = true;
  currentTime.value = 0;
  duration.value = 0;
  bufferedEnd.value = 0;
  const ep = activeEpisode.value;
  const video = videoRef.value;
  if (!video) return;
  if (!ep) {
    isBuffering.value = false;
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
          isBuffering.value = false;
          playerError.value = '当前线路播放失败，请切换其他线路或资源站';
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      attachPendingResume(video, resumeTarget);
      video.src = proxiedUrl;
      video.play().catch(() => {});
    } else {
      isBuffering.value = false;
      playerError.value = '当前浏览器不支持 HLS 播放';
    }
  } else {
    attachPendingResume(video, resumeTarget);
    video.src = ep.url;
    video.play().catch(() => {});
  }
}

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

async function loadSwitchableSourcesForActiveVod() {
  const cur = activeVod.value;
  if (!cur || loadingAltSources.value) return;
  const enabledSources = sources.value.filter((s) => s.enabled);
  if (enabledSources.length === 0) return;
  loadingAltSources.value = true;
  try {
    const { data } = await api.post<{ results: CinemaVodItem[] }>(
      '/cinema/search',
      {
        keyword: cur.title,
        sources: enabledSources.map((s) => ({ name: s.name, apiUrl: s.apiUrl })),
      },
      { timeout: 20000 }
    );
    if (Array.isArray(data?.results) && data.results.length > 0) {
      vodResults.value = data.results;
      lastSearchKeyword.value = cur.title;
    }
  } catch {
    toast.error('获取其他播放源失败');
  } finally {
    loadingAltSources.value = false;
  }
}

function handleSourcePopoverOpen(open: boolean) {
  sourcePopoverOpen.value = open;
  if (open && switchableSources.value.length <= 1) {
    void loadSwitchableSourcesForActiveVod();
  }
}

function switchToSourceVod(next: CinemaVodItem) {
  sourcePopoverOpen.value = false;
  if (
    activeVod.value &&
    activeVod.value.sourceName === next.sourceName &&
    activeVod.value.vodId === next.vodId
  ) {
    return;
  }
  const keepEpIdx = activeEpisodeIdx.value;
  const keepTime = Math.floor(videoRef.value?.currentTime || 0);
  saveWatchProgress(true);
  activeVod.value = next;
  activeGroupIdx.value = 0;
  const grp = next.groups[0];
  activeEpisodeIdx.value = grp ? Math.min(keepEpIdx, Math.max(0, grp.episodes.length - 1)) : 0;
  pendingResumeSec = keepTime > 3 ? keepTime : 0;
  toast.info(`已切换至「${next.sourceName}」源`);
  nextTick(playCurrentEpisode);
}

const alternativeVod = computed<CinemaVodItem | null>(() => {
  if (!activeVod.value) return null;
  const cur = activeVod.value;
  return (
    switchableSources.value.find(
      (v) => v.sourceName !== cur.sourceName || v.vodId !== cur.vodId
    ) || null
  );
});

function switchToAlternativeVod() {
  if (!alternativeVod.value) return;
  switchToSourceVod(alternativeVod.value);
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
  const wrap = playerWrapRef.value || videoRef.value;
  if (!wrap) return;
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    wrap.requestFullscreen?.().catch(() => {
      videoRef.value?.requestFullscreen?.().catch(() => {});
    });
  }
}

function onPlayerKeydown(e: KeyboardEvent) {
  if (!activeVod.value || !videoRef.value) return;
  const target = e.target as HTMLElement | null;
  const tag = target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlayPause();
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    seekBy(10);
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    seekBy(-10);
  } else if (e.key === 'f' || e.key === 'F') {
    e.preventDefault();
    toggleVideoFullscreen();
  } else if (e.key === 'm' || e.key === 'M') {
    e.preventDefault();
    toggleMute();
  } else if (e.key === 'Escape' && (sourcePopoverOpen.value || activePlayerMenu.value !== 'none')) {
    e.stopPropagation();
    sourcePopoverOpen.value = false;
    activePlayerMenu.value = 'none';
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
const lastBrowseTab = ref<'movie' | 'tv' | 'history'>('movie');

function returnToBrowse() {
  saveWatchProgress(true);
  activeVod.value = null;
  destroyHls();
  activeTab.value = lastBrowseTab.value;
}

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
  document.addEventListener('fullscreenchange', onFullscreenChange);
});

onUnmounted(() => {
  saveWatchProgress(true);
  if (controlsHideTimer) clearTimeout(controlsHideTimer);
  window.removeEventListener('keydown', onPlayerKeydown);
  window.removeEventListener('zenlink:cinema-search', onExternalCinemaSearch);
  window.removeEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  destroyHls();
});
</script>

<template>
  <div
    class="relative flex-1 min-h-0 h-full flex flex-col overflow-hidden text-white select-none"
    style="background: linear-gradient(180deg, #17181d 0%, #101115 100%)"
  >
    <!-- Clean Frameless Top Bar (No redundant logo/title, aligned with floating top-right controls) -->
    <header
      class="shrink-0 px-4 sm:px-5 pt-3 pb-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5 border-b border-white/[0.07]"
    >
      <!-- Segmented 3-Tab Switcher: 电影 / 剧集 / 记录 -->
      <div class="flex items-center gap-2 min-w-0 pr-[4.8rem] md:pr-0">
        <nav class="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/[0.07] min-w-0 overflow-x-auto scrollbar-none">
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
      <!-- 1. Compact Minimal Poster Wall -->
      <template v-if="activeTab === 'movie' || activeTab === 'tv'">
        <div class="flex items-center justify-between gap-2 flex-nowrap">
          <div class="flex-1 min-w-0 flex items-center gap-1 flex-nowrap overflow-x-auto scrollbar-none py-0.5">
            <button
              v-for="t in currentTags"
              :key="t"
              type="button"
              class="shrink-0 whitespace-nowrap h-7 px-3 rounded-full text-xs transition-colors cursor-pointer"
              :class="
                activeTag === t
                  ? 'bg-white/18 text-white font-medium'
                  : 'text-white/55 hover:text-white hover:bg-white/[0.06]'
              "
              @click="activeTag = t"
            >
              {{ t }}
            </button>
          </div>
          <button
            type="button"
            class="size-7 rounded-full text-white/60 hover:text-white hover:bg-white/[0.08] flex items-center justify-center shrink-0 cursor-pointer transition-colors disabled:opacity-45"
            :disabled="loadingDouban"
            title="刷新片单"
            aria-label="刷新片单"
            @click="fetchDouban(true)"
          >
            <RefreshCw class="size-3.5" :class="{ 'animate-spin': loadingDouban }" />
          </button>
        </div>

        <div v-if="loadingDouban && doubanItems.length === 0" class="py-24 flex flex-col items-center justify-center gap-2 text-xs text-white/50">
          <Loader2 class="size-6 animate-spin text-white/70" />
          <span>正在加载{{ activeTab === 'tv' ? '热门剧集' : '热门电影' }}...</span>
        </div>

        <div v-else-if="doubanItems.length === 0" class="py-24 text-center text-xs text-white/50 space-y-2">
          <Film class="size-8 mx-auto opacity-30" />
          <div>暂未获取到片单，可直接在顶部输入片名搜索观影</div>
        </div>

        <div v-else class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7 gap-2.5 sm:gap-3 pb-2">
          <button
            v-for="item in doubanItems"
            :key="item.id || item.title"
            type="button"
            class="group text-left flex flex-col gap-1.5 cursor-pointer"
            :title="`点击搜索「${item.title}」在线观影`"
            @click="searchCmsVod(item.title)"
          >
            <div class="relative aspect-[2/3] w-full rounded-xl overflow-hidden bg-white/[0.06] ring-1 ring-white/[0.08] group-hover:ring-white/30 transition-all">
              <img
                v-if="isImageOk(item.cover)"
                :src="item.cover"
                :alt="item.title"
                referrerpolicy="no-referrer"
                loading="lazy"
                class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                @error="markImageFailed(item.cover)"
              />
              <div v-else class="w-full h-full flex flex-col items-center justify-center gap-1.5 px-2 text-center text-white/45">
                <Film class="size-6 opacity-50" />
                <span class="text-[11px] line-clamp-2">{{ item.title }}</span>
              </div>

              <span
                v-if="item.rate"
                class="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/70 backdrop-blur-sm text-[10px] font-semibold text-amber-300 inline-flex items-center gap-0.5 tabular-nums"
              >
                <Star class="size-2.5 fill-current" />
                {{ item.rate }}
              </span>

              <div class="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                <span class="size-9 rounded-full bg-white/90 text-zinc-950 flex items-center justify-center shadow">
                  <Play class="size-4 fill-current ml-0.5" />
                </span>
              </div>
            </div>
            <div class="text-xs text-white/85 group-hover:text-white truncate px-0.5">
              {{ item.title }}
            </div>
          </button>
        </div>
      </template>

      <!-- 2. Search Results & Minimal Dark Player -->
      <template v-else-if="activeTab === 'search'">
        <!-- Active Video Player -->
        <div v-if="activeVod" class="flex-1 min-h-0 flex flex-col gap-3">
          <!-- Player Header: Left = Back + Movie Title; Right = Quick Source Switcher + Next Episode -->
          <div class="flex items-center justify-between gap-2 flex-nowrap shrink-0">
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <button
                type="button"
                class="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="activeVod = null; destroyHls()"
              >
                <ArrowLeft class="size-3.5" />
                <span>返回</span>
              </button>
              <div class="text-xs sm:text-sm font-medium text-white truncate min-w-0">
                {{ activeVod.title }}
                <span v-if="activeEpisode" class="text-white/55 font-normal ml-1">· {{ activeEpisode.name }}</span>
              </div>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <!-- Quick Source Switcher Dropdown (Self-contained dark menu, no external theme leak) -->
              <div class="relative">
                <button
                  type="button"
                  class="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white/85 hover:text-white inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                  :aria-expanded="sourcePopoverOpen"
                  title="快捷切换播放源"
                  @click.stop="handleSourcePopoverOpen(!sourcePopoverOpen)"
                >
                  <Layers class="size-3 text-white/65 shrink-0" />
                  <span class="max-w-[92px] sm:max-w-[120px] truncate">{{ activeVod.sourceName }}</span>
                  <span v-if="switchableSources.length > 1" class="text-[10px] text-white/50 tabular-nums">({{ switchableSources.length }})</span>
                  <ChevronDown
                    class="size-3 text-white/55 shrink-0 transition-transform duration-150"
                    :class="{ 'rotate-180': sourcePopoverOpen }"
                  />
                </button>

                <div
                  v-if="sourcePopoverOpen"
                  class="fixed inset-0 z-30"
                  @click="sourcePopoverOpen = false"
                />

                <div
                  v-if="sourcePopoverOpen"
                  class="absolute right-0 top-9 z-40 w-64 p-2 rounded-xl bg-[#18191e] border border-white/15 text-white shadow-2xl shadow-black/60 space-y-1.5"
                  @click.stop
                >
                  <div class="flex items-center justify-between px-2 py-1">
                    <span class="text-[11px] font-medium text-white/65">切换播放源</span>
                    <button
                      type="button"
                      class="size-5 rounded-full hover:bg-white/10 text-white/55 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                      title="重新检索可用播放源"
                      :disabled="loadingAltSources"
                      @click="loadSwitchableSourcesForActiveVod"
                    >
                      <RefreshCw class="size-3" :class="{ 'animate-spin': loadingAltSources }" />
                    </button>
                  </div>

                  <div v-if="loadingAltSources" class="py-5 flex items-center justify-center gap-1.5 text-xs text-white/55">
                    <Loader2 class="size-3.5 animate-spin" />
                    <span>正在查找其他播放源...</span>
                  </div>

                  <div v-else class="max-h-60 overflow-y-auto space-y-1">
                    <button
                      v-for="item in switchableSources"
                      :key="`${item.sourceName}-${item.vodId}`"
                      type="button"
                      class="w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                      :class="
                        activeVod.sourceName === item.sourceName && activeVod.vodId === item.vodId
                          ? 'bg-white text-zinc-950 font-medium'
                          : 'hover:bg-white/[0.08] text-white/85'
                      "
                      @click="switchToSourceVod(item)"
                    >
                      <div class="min-w-0 flex-1">
                        <div class="text-xs truncate">{{ item.sourceName }}</div>
                        <div
                          class="text-[10px] truncate mt-0.5"
                          :class="
                            activeVod.sourceName === item.sourceName && activeVod.vodId === item.vodId
                              ? 'text-zinc-600'
                              : 'text-white/45'
                          "
                        >
                          {{ item.remarks || `${item.groups[0]?.episodes.length || 0} 集` }}
                        </div>
                      </div>
                      <Check
                        v-if="activeVod.sourceName === item.sourceName && activeVod.vodId === item.vodId"
                        class="size-3.5 shrink-0"
                      />
                    </button>
                  </div>
                </div>
              </div>

              <button
                v-if="hasNextEpisode"
                type="button"
                class="h-7 px-3 rounded-full bg-white text-zinc-950 text-xs font-medium inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer hover:bg-white/90 transition-colors"
                @click="playNextEpisode"
              >
                <SkipForward class="size-3" />
                <span>下一集</span>
              </button>
            </div>
          </div>

          <div class="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
            <!-- Left: Integrated Custom-Chrome Video Player (Speed & Skip Intro/Outro Inside Player) -->
            <div
              ref="playerWrapRef"
              class="flex-1 min-w-0 min-h-[230px] lg:min-h-0 aspect-video lg:aspect-auto rounded-xl overflow-hidden bg-black relative ring-1 ring-white/[0.1] group/player select-none"
              @mousemove="revealControls(true)"
              @mouseleave="isPlaying && activePlayerMenu === 'none' && (controlsVisible = false)"
            >
              <video
                ref="videoRef"
                playsinline
                class="w-full h-full object-contain bg-black cursor-pointer"
                @click="activePlayerMenu !== 'none' ? (activePlayerMenu = 'none') : togglePlayPause()"
                @dblclick="toggleVideoFullscreen"
                @play="isPlaying = true; isBuffering = false; revealControls(true)"
                @pause="isPlaying = false; saveWatchProgress(true); revealControls(false)"
                @waiting="isBuffering = true"
                @playing="isBuffering = false"
                @canplay="isBuffering = false"
                @loadedmetadata="onVideoLoadedMetadata"
                @timeupdate="onVideoTimeUpdate"
                @ended="onVideoEnded"
              />

              <!-- Center Buffering / Paused Indicator -->
              <div
                v-if="isBuffering && !playerError"
                class="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <span class="size-11 rounded-full bg-black/55 backdrop-blur-md flex items-center justify-center text-white">
                  <Loader2 class="size-5 animate-spin" />
                </span>
              </div>
              <button
                v-else-if="!isPlaying && !playerError"
                type="button"
                aria-label="播放"
                class="absolute inset-0 m-auto size-13 rounded-full bg-black/50 hover:bg-black/65 backdrop-blur-md text-white flex items-center justify-center cursor-pointer transition-all"
                @click="togglePlayPause"
              >
                <Play class="size-6 fill-current ml-0.5" />
              </button>

              <!-- Error Overlay -->
              <div
                v-if="playerError"
                class="absolute inset-0 z-20 bg-black/85 flex flex-col items-center justify-center gap-3 p-4 text-center text-xs text-white/90"
              >
                <div>{{ playerError }}</div>
                <div class="flex items-center gap-2 flex-wrap justify-center">
                  <button
                    v-if="alternativeVod"
                    type="button"
                    class="px-3.5 py-1.5 rounded-full bg-white text-zinc-950 font-medium text-xs cursor-pointer hover:bg-white/90 transition-colors"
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

              <!-- Integrated Bottom Controls Overlay (Inside Player Frame) -->
              <div
                v-if="!playerError"
                class="absolute inset-x-0 bottom-0 z-10 px-3 pt-8 pb-2.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-200"
                :class="controlsVisible || !isPlaying || activePlayerMenu !== 'none' ? 'opacity-100' : 'opacity-0 pointer-events-none'"
                @click.stop
              >
                <!-- Interactive Progress Bar with Skip Intro/Outro Markers -->
                <div
                  class="relative h-4 flex items-center cursor-pointer group/bar"
                  @click="seekToRatio"
                >
                  <div class="relative w-full h-1 group-hover/bar:h-1.5 rounded-full bg-white/20 overflow-hidden transition-all">
                    <div
                      class="absolute inset-y-0 left-0 bg-white/30"
                      :style="{ width: `${bufferedPercent}%` }"
                    />
                    <div
                      class="absolute inset-y-0 left-0 bg-white"
                      :style="{ width: `${progressPercent}%` }"
                    />
                    <div
                      v-if="introMarkerPercent > 0"
                      class="absolute inset-y-0 w-0.5 bg-emerald-400"
                      :style="{ left: `${introMarkerPercent}%` }"
                      title="片头跳过点"
                    />
                    <div
                      v-if="outroMarkerPercent > 0"
                      class="absolute inset-y-0 w-0.5 bg-amber-400"
                      :style="{ left: `${outroMarkerPercent}%` }"
                      title="片尾跳过点"
                    />
                  </div>
                </div>

                <!-- Control Buttons Row -->
                <div class="flex items-center justify-between gap-2 mt-1 text-white">
                  <!-- Left: Play, -10s, +10s, Next, Volume, Time -->
                  <div class="flex items-center gap-1 sm:gap-1.5 min-w-0">
                    <button
                      type="button"
                      class="size-7 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors shrink-0"
                      :title="isPlaying ? '暂停 (Space)' : '播放 (Space)'"
                      @click="togglePlayPause"
                    >
                      <Pause v-if="isPlaying" class="size-3.5 fill-current" />
                      <Play v-else class="size-3.5 fill-current ml-0.5" />
                    </button>

                    <button
                      type="button"
                      class="hidden sm:flex size-7 rounded-full hover:bg-white/15 items-center justify-center cursor-pointer transition-colors shrink-0"
                      title="快退 10 秒 (←)"
                      @click="seekBy(-10)"
                    >
                      <RotateCcw class="size-3.5" />
                    </button>

                    <button
                      type="button"
                      class="hidden sm:flex size-7 rounded-full hover:bg-white/15 items-center justify-center cursor-pointer transition-colors shrink-0"
                      title="快进 10 秒 (→)"
                      @click="seekBy(10)"
                    >
                      <RotateCw class="size-3.5" />
                    </button>

                    <button
                      v-if="hasNextEpisode"
                      type="button"
                      class="size-7 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors shrink-0"
                      title="下一集"
                      @click="playNextEpisode"
                    >
                      <SkipForward class="size-3.5" />
                    </button>

                    <!-- Volume -->
                    <div class="hidden sm:flex items-center gap-1 group/vol">
                      <button
                        type="button"
                        class="size-7 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors shrink-0"
                        title="静音 (M)"
                        @click="toggleMute"
                      >
                        <VolumeX v-if="isMuted || volume === 0" class="size-3.5 text-white/65" />
                        <Volume2 v-else class="size-3.5" />
                      </button>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        :value="isMuted ? 0 : volume"
                        aria-label="音量"
                        class="w-14 h-1 accent-white cursor-pointer opacity-80 hover:opacity-100"
                        @input="onVolumeInput"
                      />
                    </div>

                    <span class="text-[11px] font-mono tabular-nums text-white/75 ml-1 whitespace-nowrap">
                      {{ formatSec(currentTime) }} / {{ formatSec(duration) }}
                    </span>
                  </div>

                  <!-- Right: In-Player Skip Intro/Outro, In-Player Playback Speed, Fullscreen -->
                  <div class="flex items-center gap-1 shrink-0 relative">
                    <!-- Skip Intro / Outro Control -->
                    <div class="relative">
                      <button
                        type="button"
                        class="h-7 px-2 rounded-full text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                        :class="
                          skipIntroSec > 0 || skipOutroSec > 0
                            ? 'bg-white/20 text-white font-medium'
                            : 'hover:bg-white/15 text-white/75 hover:text-white'
                        "
                        title="跳过片头片尾设置"
                        @click="activePlayerMenu = activePlayerMenu === 'skip' ? 'none' : 'skip'"
                      >
                        <FastForward class="size-3 shrink-0" />
                        <span class="hidden sm:inline">
                          {{ skipIntroSec > 0 || skipOutroSec > 0 ? '已设跳过' : '片头尾' }}
                        </span>
                      </button>

                      <!-- Floating Skip Intro/Outro Panel (Inside Player, works in Fullscreen too) -->
                      <div
                        v-if="activePlayerMenu === 'skip'"
                        class="absolute bottom-9 right-0 w-64 rounded-xl bg-[#18191e]/95 border border-white/12 p-3 shadow-2xl backdrop-blur-xl space-y-3 text-xs z-30"
                      >
                        <div class="space-y-1.5">
                          <div class="flex items-center justify-between">
                            <span class="text-[11px] text-white/70">跳过片头</span>
                            <button
                              type="button"
                              class="text-[10.5px] text-white/75 hover:text-white underline cursor-pointer"
                              @click="setIntroToCurrent"
                            >
                              设为当前 ({{ formatSec(currentTime) }})
                            </button>
                          </div>
                          <div class="grid grid-cols-5 gap-1">
                            <button
                              v-for="s in SKIP_PRESETS"
                              :key="`in-${s}`"
                              type="button"
                              class="h-6 rounded-md text-[10.5px] font-mono cursor-pointer transition-colors"
                              :class="
                                skipIntroSec === s
                                  ? 'bg-white text-zinc-950 font-semibold'
                                  : 'bg-white/[0.08] text-white/75 hover:bg-white/[0.15]'
                              "
                              @click="setSkipIntro(s)"
                            >
                              {{ s === 0 ? '关' : `${s}s` }}
                            </button>
                          </div>
                        </div>

                        <div class="space-y-1.5 pt-2 border-t border-white/[0.08]">
                          <div class="flex items-center justify-between">
                            <span class="text-[11px] text-white/70">跳过片尾</span>
                            <button
                              type="button"
                              class="text-[10.5px] text-white/75 hover:text-white underline cursor-pointer"
                              @click="setOutroFromCurrent"
                            >
                              从当前到结尾
                            </button>
                          </div>
                          <div class="grid grid-cols-5 gap-1">
                            <button
                              v-for="s in SKIP_PRESETS"
                              :key="`out-${s}`"
                              type="button"
                              class="h-6 rounded-md text-[10.5px] font-mono cursor-pointer transition-colors"
                              :class="
                                skipOutroSec === s
                                  ? 'bg-white text-zinc-950 font-semibold'
                                  : 'bg-white/[0.08] text-white/75 hover:bg-white/[0.15]'
                              "
                              @click="setSkipOutro(s)"
                            >
                              {{ s === 0 ? '关' : `${s}s` }}
                            </button>
                          </div>
                        </div>

                        <div v-if="skipIntroSec > 0 || skipOutroSec > 0" class="text-[10px] text-white/50 flex justify-between pt-1">
                          <span>片头: {{ skipIntroSec > 0 ? formatSec(skipIntroSec) : '关' }}</span>
                          <span>片尾: {{ skipOutroSec > 0 ? formatSec(skipOutroSec) : '关' }}</span>
                        </div>
                      </div>
                    </div>

                    <!-- In-Player Playback Speed Control -->
                    <div class="relative">
                      <button
                        type="button"
                        class="h-7 px-2 rounded-full text-[11px] font-mono tabular-nums cursor-pointer transition-colors"
                        :class="
                          playbackRate !== 1
                            ? 'bg-white/20 text-white font-semibold'
                            : 'hover:bg-white/15 text-white/80 hover:text-white'
                        "
                        title="倍速播放"
                        @click="activePlayerMenu = activePlayerMenu === 'speed' ? 'none' : 'speed'"
                      >
                        {{ playbackRate === 1 ? '倍速' : `${playbackRate}x` }}
                      </button>

                      <div
                        v-if="activePlayerMenu === 'speed'"
                        class="absolute bottom-9 right-0 w-24 rounded-xl bg-[#18191e]/95 border border-white/12 p-1 shadow-2xl backdrop-blur-xl space-y-0.5 z-30"
                      >
                        <button
                          v-for="r in PLAYBACK_RATES"
                          :key="r"
                          type="button"
                          class="w-full h-7 px-2.5 rounded-lg text-xs font-mono tabular-nums flex items-center justify-between cursor-pointer transition-colors"
                          :class="
                            playbackRate === r
                              ? 'bg-white text-zinc-950 font-semibold'
                              : 'text-white/80 hover:bg-white/10 hover:text-white'
                          "
                          @click="setPlaybackRate(r)"
                        >
                          <span>{{ r }}x</span>
                          <Check v-if="playbackRate === r" class="size-3" />
                        </button>
                      </div>
                    </div>

                    <!-- Fullscreen Toggle -->
                    <button
                      type="button"
                      class="size-7 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors shrink-0"
                      :title="isFullscreen ? '退出全屏 (F)' : '全屏 (F)'"
                      @click="toggleVideoFullscreen"
                    >
                      <Minimize v-if="isFullscreen" class="size-3.5" />
                      <Maximize v-else class="size-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- Right: Clean Episode Panel (No movie synopsis) -->
            <div class="w-full lg:w-72 xl:w-80 shrink-0 min-h-0 max-h-[320px] lg:max-h-none rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-3 flex flex-col gap-2.5 overflow-hidden">
              <div class="flex items-center justify-between gap-2 shrink-0">
                <span class="text-xs font-medium text-white/90">选集与线路</span>
                <div class="flex items-center gap-1.5">
                  <span v-if="activeGroup" class="text-[11px] font-mono text-white/45">
                    {{ activeEpisodeIdx + 1 }} / {{ activeGroup.episodes.length }}
                  </span>
                  <button
                    v-if="activeGroup && activeGroup.episodes.length > 1"
                    type="button"
                    class="h-6 px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-[10px] text-white/75 inline-flex items-center gap-1 cursor-pointer transition-colors"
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
                      ? 'bg-white text-zinc-950 font-semibold'
                      : 'bg-white/[0.06] text-white/65 hover:bg-white/[0.12] hover:text-white'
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
                  class="h-8 px-2 rounded-lg text-xs font-medium truncate transition-colors cursor-pointer"
                  :class="
                    activeEpisodeIdx === row.idx
                      ? 'bg-white text-zinc-950 font-semibold'
                      : 'bg-white/[0.06] text-white/75 hover:bg-white/[0.13] hover:text-white'
                  "
                  @click="selectEpisode(row.idx)"
                >
                  {{ row.ep.name }}
                </button>
              </div>
            </div>
          </div>
        </div>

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

          <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pb-2">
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

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pb-2">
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
      <template v-else>
        <div class="max-w-3xl mx-auto space-y-4 pb-2">
          <div
            v-if="authStore.isLoggedIn"
            class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-3.5 flex items-center justify-between gap-3"
          >
            <div class="flex items-center gap-2.5 min-w-0">
              <Globe class="size-4 text-white/70 shrink-0" />
              <div class="min-w-0">
                <div class="text-xs font-medium text-white">开放给游客使用</div>
                <div class="text-[11px] text-white/50 mt-0.5">
                  关闭后未登录访客将无法打开在线观影或调用片单/搜索/流媒体接口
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
              <h3 class="text-sm font-medium text-white m-0 truncate">苹果 CMS 资源站</h3>
              <p class="text-xs text-white/45 m-0 mt-0.5 truncate">支持标准苹果 CMS v10 JSON 采集接口（/api.php/provide/vod/）</p>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white/85 inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
                :disabled="pingingSources"
                @click="pingAllSources"
              >
                <Loader2 v-if="pingingSources" class="size-3 animate-spin" />
                <Activity v-else class="size-3" />
                <span>测速</span>
              </button>
              <button
                type="button"
                class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white/85 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
                @click="resetDefaultSources"
              >
                恢复默认
              </button>
            </div>
          </div>

          <div class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-3 flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              v-model="newSourceName"
              type="text"
              placeholder="资源站名称"
              class="w-full sm:w-36 h-8 px-3 rounded-lg bg-white/[0.07] text-xs text-white placeholder:text-white/40 outline-none focus:bg-white/[0.11]"
            />
            <input
              v-model="newSourceUrl"
              type="text"
              placeholder="https://.../api.php/provide/vod/"
              class="w-full sm:flex-1 h-8 px-3 rounded-lg bg-white/[0.07] text-xs text-white placeholder:text-white/40 outline-none focus:bg-white/[0.11]"
              @keyup.enter="addSource"
            />
            <button
              type="button"
              class="h-8 px-3.5 rounded-lg bg-white text-zinc-950 text-xs font-medium inline-flex items-center justify-center gap-1 shrink-0 whitespace-nowrap cursor-pointer hover:bg-white/90 transition-colors"
              @click="addSource"
            >
              <Plus class="size-3.5" />
              <span>添加</span>
            </button>
          </div>

          <div class="space-y-1.5">
            <div
              v-for="src in sources"
              :key="src.id"
              class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  class="size-5 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  :class="src.enabled ? 'bg-white text-zinc-950' : 'ring-1 ring-white/25 bg-transparent'"
                  @click="toggleSource(src.id)"
                >
                  <Check v-if="src.enabled" class="size-3 stroke-[2.5]" />
                </button>
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-medium text-white truncate">{{ src.name }}</span>
                    <span
                      v-if="pingResults[src.id]"
                      class="px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums shrink-0"
                      :class="
                        pingResults[src.id].ok
                          ? pingResults[src.id].latencyMs < 1200
                            ? 'bg-emerald-400/15 text-emerald-300'
                            : 'bg-amber-400/15 text-amber-300'
                          : 'bg-rose-500/20 text-rose-300'
                      "
                    >
                      {{ pingResults[src.id].ok ? `${pingResults[src.id].latencyMs}ms` : '不可用' }}
                    </span>
                  </div>
                  <div class="text-[11px] font-mono text-white/40 truncate">{{ src.apiUrl }}</div>
                </div>
              </div>
              <button
                type="button"
                class="size-7 rounded-full hover:bg-white/10 hover:text-rose-300 text-white/40 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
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
