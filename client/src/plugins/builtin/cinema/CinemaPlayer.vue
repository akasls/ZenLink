<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import type HlsType from 'hls.js';
import {
  Play,
  Pause,
  Loader2,
  RefreshCw,
  ArrowLeft,
  ExternalLink,
  Check,
  SkipForward,
  ArrowUpDown,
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
import { toSafeExternalUrl } from '@/utils/safe-url';
import {
  formatSec,
  type CinemaVodItem,
  type CinemaPlayGroup,
  type CinemaEpisode,
  type SkipRule,
} from './types';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    vod: CinemaVodItem;
    initialGroupIdx: number;
    initialEpisodeIdx: number;
    initialResumeSec: number;
    switchableSources: CinemaVodItem[];
    loadingAltSources: boolean;
    isLoggedIn: boolean;
  }>(),
  { active: true }
);

const emit = defineEmits<{
  back: [];
  switchSource: [payload: { next: CinemaVodItem; keepEpIdx: number; keepTime: number }];
  refreshSources: [];
  saveHistory: [payload: {
    vod: CinemaVodItem;
    groupIdx: number;
    episodeIdx: number;
    episodeName: string;
    currentTime: number;
    duration: number;
    force: boolean;
  }];
}>();

const PLAYER_PREFS_KEY = 'zl_cinema_player_prefs_v1';
const SKIP_MAP_ADMIN_KEY = 'zl_cinema_skip_map_v1';
const SKIP_MAP_GUEST_KEY = 'zl_cinema_skip_map_guest_v1';
const LEGACY_SKIP_ADMIN_KEY = 'zl_cinema_skip_v1';
const LEGACY_SKIP_GUEST_KEY = 'zl_cinema_skip_guest_v1';

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SKIP_PRESETS = [0, 60, 90, 120, 150];

interface PlayerPrefs {
  volume: number;
  muted: boolean;
  playbackRate: number;
}

function loadPlayerPrefs(): PlayerPrefs {
  try {
    const raw = localStorage.getItem(PLAYER_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      const vol = typeof p?.volume === 'number' && Number.isFinite(p.volume) ? Math.max(0, Math.min(1, p.volume)) : 1;
      const rate = PLAYBACK_RATES.includes(Number(p?.playbackRate)) ? Number(p.playbackRate) : 1;
      return { volume: vol, muted: Boolean(p?.muted), playbackRate: rate };
    }
  } catch {}
  return { volume: 1, muted: false, playbackRate: 1 };
}

function getSkipMapKey(): string {
  return props.isLoggedIn ? SKIP_MAP_ADMIN_KEY : SKIP_MAP_GUEST_KEY;
}

function normalizeTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function loadSkipMap(): Record<string, SkipRule> {
  try {
    const raw = localStorage.getItem(getSkipMapKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {}
  return {};
}

function loadLegacySkip(): SkipRule {
  try {
    const raw = localStorage.getItem(props.isLoggedIn ? LEGACY_SKIP_ADMIN_KEY : LEGACY_SKIP_GUEST_KEY);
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

function loadTitleSkipRule(title: string): SkipRule {
  const key = normalizeTitleKey(title);
  if (!key) return { introSec: 0, outroSec: 0 };
  const map = loadSkipMap();
  const hit = map[key];
  if (hit) {
    return {
      introSec: Math.max(0, Math.min(600, Math.round(Number(hit.introSec) || 0))),
      outroSec: Math.max(0, Math.min(600, Math.round(Number(hit.outroSec) || 0))),
    };
  }
  return { introSec: 0, outroSec: 0 };
}

function saveTitleSkipRule(title: string, rule: SkipRule) {
  const key = normalizeTitleKey(title);
  if (!key) return;
  try {
    const map = loadSkipMap();
    if (rule.introSec === 0 && rule.outroSec === 0) {
      delete map[key];
    } else {
      map[key] = { introSec: rule.introSec, outroSec: rule.outroSec };
    }
    const keys = Object.keys(map);
    if (keys.length > 100) {
      for (const oldKey of keys.slice(0, keys.length - 100)) {
        delete map[oldKey];
      }
    }
    localStorage.setItem(getSkipMapKey(), JSON.stringify(map));
  } catch {}
}

const initPrefs = loadPlayerPrefs();
const activeGroupIdx = ref(props.initialGroupIdx);
const activeEpisodeIdx = ref(props.initialEpisodeIdx);
const episodeDescOrder = ref(false);

const playbackRate = ref<number>(initPrefs.playbackRate);
const volume = ref<number>(initPrefs.volume);
const isMuted = ref<boolean>(initPrefs.muted);
let lastNonZeroVolume = initPrefs.volume > 0 ? initPrefs.volume : 0.85;

const initSkip = loadTitleSkipRule(props.vod.title);
const legacySkip = initSkip.introSec === 0 && initSkip.outroSec === 0 ? loadLegacySkip() : null;
const skipIntroSec = ref<number>(initSkip.introSec || (props.vod.groups[0]?.episodes.length > 1 ? legacySkip?.introSec || 0 : 0));
const skipOutroSec = ref<number>(initSkip.outroSec || (props.vod.groups[0]?.episodes.length > 1 ? legacySkip?.outroSec || 0 : 0));

const videoRef = ref<HTMLVideoElement | null>(null);
const playerWrapRef = ref<HTMLDivElement | null>(null);
const progressBarRef = ref<HTMLDivElement | null>(null);

const isPlaying = ref(false);
const isBuffering = ref(false);
const isFullscreen = ref(false);
const currentTime = ref(0);
const duration = ref(0);
const bufferedEnd = ref(0);
const controlsVisible = ref(true);
const activePlayerMenu = ref<'none' | 'speed' | 'skip'>('none');
const sourcePopoverOpen = ref(false);
const playerError = ref('');

// Scrubbing & Hover preview state
const isScrubbing = ref(false);
const scrubTime = ref(0);
const hoverTime = ref<number | null>(null);
const hoverPercent = ref(0);

// In-player OSD (works in fullscreen where body toasts are hidden)
const osdText = ref('');
let osdTimer: ReturnType<typeof setTimeout> | null = null;

function showOsd(msg: string, ms = 1600) {
  osdText.value = msg;
  if (osdTimer) clearTimeout(osdTimer);
  osdTimer = setTimeout(() => {
    osdText.value = '';
    osdTimer = null;
  }, ms);
}

let controlsHideTimer: ReturnType<typeof setTimeout> | null = null;
let hlsInstance: HlsType | null = null;
let pendingResumeSec = props.initialResumeSec;
let outroSkippedForEpisode = false;
let lastHistorySaveAt = 0;
let pendingSeekCleanup: (() => void) | null = null;
let lastPointerType: string = 'mouse';

function persistPlayerPrefs() {
  try {
    localStorage.setItem(
      PLAYER_PREFS_KEY,
      JSON.stringify({
        volume: volume.value,
        muted: isMuted.value,
        playbackRate: playbackRate.value,
      })
    );
  } catch {}
}

function setSkipIntro(sec: number) {
  skipIntroSec.value = Math.max(0, Math.min(600, Math.round(sec)));
  saveTitleSkipRule(props.vod.title, { introSec: skipIntroSec.value, outroSec: skipOutroSec.value });
}

function setSkipOutro(sec: number) {
  skipOutroSec.value = Math.max(0, Math.min(600, Math.round(sec)));
  saveTitleSkipRule(props.vod.title, { introSec: skipIntroSec.value, outroSec: skipOutroSec.value });
}

const activeGroup = computed<CinemaPlayGroup | null>(() => {
  return props.vod.groups[activeGroupIdx.value] || props.vod.groups[0] || null;
});

const activeEpisode = computed<CinemaEpisode | null>(() => {
  if (!activeGroup.value) return null;
  return activeGroup.value.episodes[activeEpisodeIdx.value] || activeGroup.value.episodes[0] || null;
});

const displayedEpisodes = computed(() => {
  const eps = activeGroup.value?.episodes || [];
  const indexed = eps.map((ep, idx) => ({ ep, idx }));
  return episodeDescOrder.value ? indexed.reverse() : indexed;
});

const hasNextEpisode = computed(() => {
  const g = activeGroup.value;
  return Boolean(g && activeEpisodeIdx.value + 1 < g.episodes.length);
});

const alternativeVod = computed<CinemaVodItem | null>(() => {
  return (
    props.switchableSources.find(
      (v) => v.sourceName !== props.vod.sourceName || v.vodId !== props.vod.vodId
    ) || null
  );
});

const displayCurrentTime = computed(() => (isScrubbing.value ? scrubTime.value : currentTime.value));

const progressPercent = computed(() =>
  duration.value > 0 ? Math.max(0, Math.min(100, (displayCurrentTime.value / duration.value) * 100)) : 0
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

function emitWatchProgress(force = false) {
  const ep = activeEpisode.value;
  const video = videoRef.value;
  if (!ep || !video) return;
  const now = Date.now();
  if (!force && now - lastHistorySaveAt < 5000) return;
  lastHistorySaveAt = now;
  const cur = Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0;
  const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.floor(video.duration) : 0;
  emit('saveHistory', {
    vod: props.vod,
    groupIdx: activeGroupIdx.value,
    episodeIdx: activeEpisodeIdx.value,
    episodeName: ep.name,
    currentTime: cur,
    duration: dur,
    force,
  });
}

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

function revealControls(autoHide = true) {
  controlsVisible.value = true;
  if (controlsHideTimer) {
    clearTimeout(controlsHideTimer);
    controlsHideTimer = null;
  }
  if (autoHide && isPlaying.value && activePlayerMenu.value === 'none' && !isScrubbing.value) {
    controlsHideTimer = setTimeout(() => {
      if (isPlaying.value && activePlayerMenu.value === 'none' && !isScrubbing.value) {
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

function onVideoPointerDown(e: PointerEvent) {
  lastPointerType = e.pointerType || 'mouse';
}

function onVideoSurfaceClick() {
  if (activePlayerMenu.value !== 'none') {
    activePlayerMenu.value = 'none';
    return;
  }
  if (sourcePopoverOpen.value) {
    sourcePopoverOpen.value = false;
    return;
  }
  // 移动端触屏单击画面优先切换控制栏显隐，避免想调进度/倍速时误暂停
  if (lastPointerType === 'touch') {
    if (controlsVisible.value && isPlaying.value) {
      controlsVisible.value = false;
    } else {
      revealControls(true);
    }
    return;
  }
  togglePlayPause();
}

function seekBy(deltaSec: number) {
  const video = videoRef.value;
  if (!video) return;
  const max =
    Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : video.currentTime + Math.max(0, deltaSec);
  video.currentTime = Math.max(0, Math.min(max, video.currentTime + deltaSec));
  currentTime.value = video.currentTime;
  showOsd(deltaSec > 0 ? `快进 ${deltaSec}s` : `快退 ${Math.abs(deltaSec)}s`, 1100);
  revealControls();
}

function calcRatioFromClientX(clientX: number): number {
  const bar = progressBarRef.value;
  if (!bar) return 0;
  const rect = bar.getBoundingClientRect();
  return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
}

function onProgressPointerDown(e: PointerEvent) {
  if (!duration.value || duration.value <= 0) return;
  const bar = progressBarRef.value;
  if (bar && typeof bar.setPointerCapture === 'function') {
    try {
      bar.setPointerCapture(e.pointerId);
    } catch {}
  }
  isScrubbing.value = true;
  const ratio = calcRatioFromClientX(e.clientX);
  scrubTime.value = ratio * duration.value;
  hoverPercent.value = ratio * 100;
  hoverTime.value = scrubTime.value;
  revealControls(false);
}

function onProgressPointerMove(e: PointerEvent) {
  if (!duration.value || duration.value <= 0) return;
  const ratio = calcRatioFromClientX(e.clientX);
  hoverPercent.value = ratio * 100;
  hoverTime.value = ratio * duration.value;
  if (isScrubbing.value) {
    scrubTime.value = ratio * duration.value;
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
  const video = videoRef.value;
  const ratio = calcRatioFromClientX(e.clientX);
  const target = duration.value > 0 ? ratio * duration.value : 0;
  isScrubbing.value = false;
  if (video && duration.value > 0) {
    video.currentTime = target;
    currentTime.value = target;
  }
  revealControls(true);
}

function onProgressPointerLeave() {
  if (!isScrubbing.value) {
    hoverTime.value = null;
  }
}

function applyVolume(nextVol: number, showFeedback = false) {
  const clamped = Math.max(0, Math.min(1, Math.round(nextVol * 100) / 100));
  volume.value = clamped;
  if (clamped > 0) {
    lastNonZeroVolume = clamped;
    isMuted.value = false;
  } else {
    isMuted.value = true;
  }
  if (videoRef.value) {
    videoRef.value.volume = clamped;
    videoRef.value.muted = isMuted.value;
  }
  persistPlayerPrefs();
  if (showFeedback) {
    showOsd(isMuted.value ? '已静音' : `音量 ${Math.round(clamped * 100)}%`, 1100);
  }
}

function toggleMute() {
  if (isMuted.value || volume.value === 0) {
    applyVolume(lastNonZeroVolume > 0 ? lastNonZeroVolume : 0.85, true);
  } else {
    if (volume.value > 0) lastNonZeroVolume = volume.value;
    isMuted.value = true;
    if (videoRef.value) videoRef.value.muted = true;
    persistPlayerPrefs();
    showOsd('已静音', 1100);
  }
}

function onVolumeInput(e: Event) {
  const val = Number((e.target as HTMLInputElement).value);
  if (!Number.isFinite(val)) return;
  applyVolume(val, false);
}

function setPlaybackRate(rate: number) {
  playbackRate.value = rate;
  if (videoRef.value) {
    videoRef.value.playbackRate = rate;
  }
  persistPlayerPrefs();
  activePlayerMenu.value = 'none';
  showOsd(`倍速 ${rate}x`, 1200);
}

function setIntroToCurrent() {
  const sec = Math.floor(currentTime.value);
  if (sec <= 0) {
    showOsd('请先播放到片头结束位置再点击');
    return;
  }
  setSkipIntro(sec);
  showOsd(`本片跳过片头 ${formatSec(skipIntroSec.value)}`);
}

function setOutroFromCurrent() {
  if (!duration.value || duration.value <= currentTime.value + 5) {
    showOsd('请在片尾开始位置点击设置');
    return;
  }
  const remain = Math.floor(duration.value - currentTime.value);
  setSkipOutro(remain);
  showOsd(`本片跳过片尾 ${formatSec(skipOutroSec.value)}`);
}

function attachPendingResume(video: HTMLVideoElement, targetSec: number) {
  clearPendingSeek();
  const seekOnce = () => {
    clearPendingSeek();
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    if (targetSec > 3 && dur > 0 && targetSec < dur - 2) {
      video.currentTime = targetSec;
      currentTime.value = targetSec;
      showOsd(`已自动续播至 ${formatSec(targetSec)}`, 1800);
    } else if (targetSec <= 3 && skipIntroSec.value > 0 && dur > skipIntroSec.value + 30) {
      video.currentTime = skipIntroSec.value;
      currentTime.value = skipIntroSec.value;
      showOsd(`已跳过片头 ${formatSec(skipIntroSec.value)}`, 1800);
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
    const { default: Hls } = await import('hls.js/light');
    if (activeEpisode.value?.url !== ep.url || !videoRef.value) return;
    if (Hls.isSupported()) {
      const hls = new Hls({ maxBufferLength: 30, enableWorker: true });
      hlsInstance = hls;
      let networkRetries = 0;
      let mediaRetries = 0;
      attachPendingResume(video, resumeTarget);
      hls.loadSource(proxiedUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.playbackRate = playbackRate.value;
        video.volume = volume.value;
        video.muted = isMuted.value;
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_evt: any, data: { fatal?: boolean; type?: string }) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
          networkRetries += 1;
          showOsd(`网络波动，正在自动重连 (${networkRetries}/2)...`, 1600);
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          showOsd(`解码异常，正在自动恢复 (${mediaRetries}/2)...`, 1600);
          hls.recoverMediaError();
          return;
        }
        clearPendingSeek();
        isBuffering.value = false;
        playerError.value = '当前线路播放失败，请切换其他线路或资源站';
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

function onVideoLoadedMetadata() {
  const video = videoRef.value;
  if (!video) return;
  duration.value = Number.isFinite(video.duration) ? video.duration : 0;
  video.playbackRate = playbackRate.value;
  video.volume = volume.value;
  video.muted = isMuted.value;
}

function onVideoTimeUpdate() {
  const video = videoRef.value;
  if (!video) return;
  if (!isScrubbing.value) {
    currentTime.value = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  }
  if (Number.isFinite(video.duration) && video.duration > 0) {
    duration.value = video.duration;
  }
  if (video.buffered && video.buffered.length > 0) {
    bufferedEnd.value = video.buffered.end(video.buffered.length - 1);
  }
  emitWatchProgress(false);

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
    showOsd(`已跳过片尾 ${formatSec(skipOutroSec.value)}，即将播放下一集`, 2000);
    playNextEpisode();
  }
}

function playNextEpisode() {
  if (!hasNextEpisode.value) return;
  pendingResumeSec = 0;
  activeEpisodeIdx.value += 1;
  const epName = activeEpisode.value?.name || '';
  if (epName) showOsd(`即将播放 ${epName}`, 1600);
  nextTick(playCurrentEpisode);
}

function onVideoEnded() {
  emitWatchProgress(true);
  if (hasNextEpisode.value) {
    playNextEpisode();
  }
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

function handleSourceDropdownToggle() {
  sourcePopoverOpen.value = !sourcePopoverOpen.value;
  if (sourcePopoverOpen.value && props.switchableSources.length <= 1) {
    emit('refreshSources');
  }
}

function requestSwitchSource(next: CinemaVodItem) {
  sourcePopoverOpen.value = false;
  if (props.vod.sourceName === next.sourceName && props.vod.vodId === next.vodId) return;
  emitWatchProgress(true);
  emit('switchSource', {
    next,
    keepEpIdx: activeEpisodeIdx.value,
    keepTime: Math.floor(videoRef.value?.currentTime || 0),
  });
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

function onFullscreenChange() {
  isFullscreen.value = Boolean(document.fullscreenElement);
}

function onPlayerKeydown(e: KeyboardEvent) {
  if (!props.active || !videoRef.value || playerWrapRef.value?.offsetParent === null) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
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
  } else if (e.code === 'ArrowUp') {
    e.preventDefault();
    applyVolume(volume.value + 0.05, true);
  } else if (e.code === 'ArrowDown') {
    e.preventDefault();
    applyVolume(volume.value - 0.05, true);
  } else if (e.key === 'f' || e.key === 'F') {
    e.preventDefault();
    toggleVideoFullscreen();
  } else if (e.key === 'm' || e.key === 'M') {
    e.preventDefault();
    toggleMute();
  } else if (e.key === 'Escape' && (sourcePopoverOpen.value || activePlayerMenu.value !== 'none')) {
    e.preventDefault();
    e.stopImmediatePropagation();
    sourcePopoverOpen.value = false;
    activePlayerMenu.value = 'none';
  }
}

watch(
  () => props.active,
  (isActive) => {
    if (!isActive) {
      if (videoRef.value && !videoRef.value.paused) {
        videoRef.value.pause();
      }
      emitWatchProgress(true);
      sourcePopoverOpen.value = false;
      activePlayerMenu.value = 'none';
    }
  }
);

watch(
  () => `${props.vod.sourceName}::${props.vod.vodId}::${props.initialGroupIdx}::${props.initialEpisodeIdx}::${props.initialResumeSec}`,
  () => {
    activeGroupIdx.value = props.initialGroupIdx;
    activeEpisodeIdx.value = props.initialEpisodeIdx;
    pendingResumeSec = props.initialResumeSec;
    const rule = loadTitleSkipRule(props.vod.title);
    skipIntroSec.value = rule.introSec;
    skipOutroSec.value = rule.outroSec;
    nextTick(playCurrentEpisode);
  }
);

watch(
  () => props.isLoggedIn,
  () => {
    const rule = loadTitleSkipRule(props.vod.title);
    skipIntroSec.value = rule.introSec;
    skipOutroSec.value = rule.outroSec;
  }
);

onMounted(() => {
  window.addEventListener('keydown', onPlayerKeydown, true);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  nextTick(playCurrentEpisode);
});

onUnmounted(() => {
  emitWatchProgress(true);
  if (controlsHideTimer) clearTimeout(controlsHideTimer);
  if (osdTimer) clearTimeout(osdTimer);
  window.removeEventListener('keydown', onPlayerKeydown, true);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  destroyHls();
});

defineExpose({
  saveProgress: () => emitWatchProgress(true),
  cleanup: () => destroyHls(),
});
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col gap-3">
    <!-- Player Header: Back + Title on Left, Quick Source Switcher + Next Ep on Right -->
    <div class="flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-2 min-w-0 flex-1">
        <button
          type="button"
          class="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] inline-flex items-center gap-1 text-xs text-white/80 hover:text-white shrink-0 whitespace-nowrap cursor-pointer transition-colors"
          @click="emitWatchProgress(true); destroyHls(); emit('back')"
        >
          <ArrowLeft class="size-3.5" />
          <span>返回</span>
        </button>
        <div class="text-xs sm:text-sm font-medium text-white truncate min-w-0">
          {{ vod.title }}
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
            @click.stop="handleSourceDropdownToggle"
          >
            <Layers class="size-3 text-white/65 shrink-0" />
            <span class="max-w-[92px] sm:max-w-[120px] truncate">{{ vod.sourceName }}</span>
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
                @click="emit('refreshSources')"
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
                  vod.sourceName === item.sourceName && vod.vodId === item.vodId
                    ? 'bg-white text-zinc-950 font-medium'
                    : 'hover:bg-white/[0.08] text-white/85'
                "
                @click="requestSwitchSource(item)"
              >
                <div class="min-w-0 flex-1">
                  <div class="text-xs truncate">{{ item.sourceName }}</div>
                  <div
                    class="text-[10px] truncate mt-0.5"
                    :class="
                      vod.sourceName === item.sourceName && vod.vodId === item.vodId
                        ? 'text-zinc-600'
                        : 'text-white/45'
                    "
                  >
                    {{ item.remarks || `${item.groups[0]?.episodes.length || 0} 集` }}
                  </div>
                </div>
                <Check
                  v-if="vod.sourceName === item.sourceName && vod.vodId === item.vodId"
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
      <!-- Left: Integrated Custom-Chrome Video Player -->
      <div
        ref="playerWrapRef"
        class="flex-1 min-w-0 min-h-[230px] lg:min-h-0 aspect-video lg:aspect-auto rounded-xl overflow-hidden bg-black relative ring-1 ring-white/[0.1] group/player select-none"
        @mousemove="revealControls(true)"
        @mouseleave="isPlaying && activePlayerMenu === 'none' && !isScrubbing && (controlsVisible = false)"
      >
        <video
          ref="videoRef"
          playsinline
          class="w-full h-full object-contain bg-black cursor-pointer"
          @pointerdown="onVideoPointerDown"
          @click="onVideoSurfaceClick"
          @dblclick="toggleVideoFullscreen"
          @play="isPlaying = true; isBuffering = false; revealControls(true)"
          @pause="isPlaying = false; emitWatchProgress(true); revealControls(false)"
          @waiting="isBuffering = true"
          @playing="isBuffering = false"
          @canplay="isBuffering = false"
          @loadedmetadata="onVideoLoadedMetadata"
          @timeupdate="onVideoTimeUpdate"
          @ended="onVideoEnded"
        />

        <!-- Fullscreen-only Top Title Bar (Inside playerWrapRef so visible in fullscreen) -->
        <div
          v-if="isFullscreen && !playerError"
          class="absolute inset-x-0 top-0 z-10 px-4 pt-3 pb-8 bg-gradient-to-b from-black/80 via-black/35 to-transparent flex items-center justify-between gap-3 transition-opacity duration-200 pointer-events-none"
          :class="controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0'"
        >
          <div class="text-sm font-medium text-white truncate min-w-0">
            {{ vod.title }}
            <span v-if="activeEpisode" class="text-white/65 font-normal ml-1.5">· {{ activeEpisode.name }}</span>
          </div>
          <span class="px-2 py-0.5 rounded-full bg-white/15 text-[11px] text-white/85 shrink-0">
            {{ vod.sourceName }}
          </span>
        </div>

        <!-- In-Player OSD Feedback Pill (Visible in both Windowed & Fullscreen modes) -->
        <Transition
          enter-active-class="transition duration-150 ease-out"
          enter-from-class="opacity-0 -translate-y-1"
          enter-to-class="opacity-100 translate-y-0"
          leave-active-class="transition duration-150 ease-in"
          leave-from-class="opacity-100 translate-y-0"
          leave-to-class="opacity-0 -translate-y-1"
        >
          <div
            v-if="osdText"
            class="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-black/75 border border-white/12 text-xs text-white/95 backdrop-blur-md shadow-lg whitespace-nowrap"
          >
            {{ osdText }}
          </div>
        </Transition>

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
              @click="requestSwitchSource(alternativeVod)"
            >
              切换「{{ alternativeVod.sourceName }}」试播
            </button>
            <button
              type="button"
              class="px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center gap-1 text-white cursor-pointer"
              @click="playCurrentEpisode"
            >
              <RefreshCw class="size-3" />
              <span>重试播放</span>
            </button>
            <a
              v-if="activeEpisode && toSafeExternalUrl(activeEpisode.url)"
              :href="toSafeExternalUrl(activeEpisode.url)"
              target="_blank"
              rel="noopener noreferrer"
              class="px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center gap-1 text-white"
            >
              <ExternalLink class="size-3" />
              <span>外部打开</span>
            </a>
          </div>
        </div>

        <!-- Integrated Bottom Controls Overlay (Inside Player Frame) -->
        <div
          v-if="!playerError"
          class="absolute inset-x-0 bottom-0 z-10 px-3 pt-8 pb-2.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-200"
          :class="controlsVisible || !isPlaying || activePlayerMenu !== 'none' || isScrubbing ? 'opacity-100' : 'opacity-0 pointer-events-none'"
          @click.stop
        >
          <!-- Interactive Scrubbable Progress Bar with Hover Time Tooltip & Skip Markers -->
          <div
            ref="progressBarRef"
            class="relative h-5 flex items-center cursor-pointer group/bar touch-none"
            @pointerdown="onProgressPointerDown"
            @pointermove="onProgressPointerMove"
            @pointerup="onProgressPointerUp"
            @pointercancel="onProgressPointerUp"
            @pointerleave="onProgressPointerLeave"
          >
            <!-- Hover / Drag Time Bubble -->
            <div
              v-if="hoverTime !== null && duration > 0"
              class="pointer-events-none absolute -top-6 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/85 border border-white/12 text-[10px] font-mono tabular-nums text-white whitespace-nowrap shadow"
              :style="{ left: `${Math.max(4, Math.min(96, hoverPercent))}%` }"
            >
              {{ formatSec(hoverTime) }}
            </div>

            <div class="relative w-full h-1 group-hover/bar:h-1.5 rounded-full bg-white/20 transition-all">
              <div
                class="absolute inset-y-0 left-0 rounded-full bg-white/30"
                :style="{ width: `${bufferedPercent}%` }"
              />
              <div
                class="absolute inset-y-0 left-0 rounded-full bg-white"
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
              <!-- Scrubbing Handle Dot -->
              <div
                v-if="duration > 0"
                class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-3 rounded-full bg-white shadow transition-opacity"
                :class="isScrubbing ? 'opacity-100 scale-110' : 'opacity-0 group-hover/bar:opacity-100'"
                :style="{ left: `${progressPercent}%` }"
              />
            </div>
          </div>

          <!-- Control Buttons Row -->
          <div class="flex items-center justify-between gap-2 mt-0.5 text-white">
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

              <!-- Volume (Mute visible on mobile too, slider on sm+) -->
              <div class="flex items-center gap-1 group/vol">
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
                  class="hidden sm:block w-14 h-1 accent-white cursor-pointer opacity-80 hover:opacity-100"
                  @input="onVolumeInput"
                />
              </div>

              <span class="text-[11px] font-mono tabular-nums text-white/75 ml-0.5 whitespace-nowrap">
                {{ formatSec(displayCurrentTime) }} / {{ formatSec(duration) }}
              </span>
            </div>

            <!-- Right: In-Player Skip Intro/Outro, In-Player Playback Speed, Fullscreen -->
            <div class="flex items-center gap-1 shrink-0 relative">
              <!-- Skip Intro / Outro Control (Per-Title) -->
              <div class="relative">
                <button
                  type="button"
                  class="h-7 px-2 rounded-full text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                  :class="
                    skipIntroSec > 0 || skipOutroSec > 0
                      ? 'bg-white/20 text-white font-medium'
                      : 'hover:bg-white/15 text-white/75 hover:text-white'
                  "
                  title="本片跳过片头片尾设置"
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
                  class="absolute bottom-9 right-0 w-64 rounded-xl bg-[#18191e]/95 border border-white/15 p-3 shadow-2xl backdrop-blur-xl space-y-3 text-xs z-30"
                >
                  <div class="text-[10.5px] text-white/45 truncate">
                    仅对「{{ vod.title }}」生效
                  </div>
                  <div class="space-y-1.5">
                    <div class="flex items-center justify-between">
                      <span class="text-[11px] text-white/75">跳过片头</span>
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
                      <span class="text-[11px] text-white/75">跳过片尾</span>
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
                  class="absolute bottom-9 right-0 w-24 rounded-xl bg-[#18191e]/95 border border-white/15 p-1 shadow-2xl backdrop-blur-xl space-y-0.5 z-30"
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
                :title="isFullscreen ? '退出全屏 (F)' : '全屏播放 (F)'"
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
            v-for="(g, gi) in vod.groups"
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
</template>
