import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { settingsApi, type BingWallpaperItem } from '@/api';
import { useAuthStore } from './auth';
import { useThemeStore } from './theme';
import {
  applyAdaptiveCssVars,
  extractPaletteFromImage,
  hexToRgb,
  paletteFromHex,
  type AdaptivePalette,
} from '@/utils/wallpaper-color';

export type WallpaperMode = 'preset' | 'bing' | 'custom_url' | 'uploaded' | 'solid';
export type HomeBookmarkStyle = 'icons' | 'cards' | 'compact' | 'list';
export type RotationMode = 'fixed' | 'random_on_load' | 'interval';
export type RotationSource = 'all' | 'bing' | 'presets';
export type ClockStyle = 'classic' | 'editorial' | 'mono' | 'split';
export type ClockSize = 'sm' | 'md' | 'lg';
export type SearchStyle = 'pill' | 'rounded' | 'minimal';
export type SearchWidth = 'compact' | 'normal' | 'wide';

export interface WallpaperPreset {
  id: string;
  name: string;
  mood: 'dark' | 'light';
  subtitle: string;
  background: string;
  previewBg: string;
  /** Ambient base RGB for adaptive color engine */
  baseHex: string;
  accentHex: string;
}

export interface WallpaperConfig {
  mode: WallpaperMode;
  presetId: string;
  bingIndex: number;
  customUrl: string;
  solidColor: string;
  blur: number;
  overlayOpacity: number;
  rotationMode: RotationMode;
  rotationIntervalMinutes: number;
  rotationSource: RotationSource;
  adaptiveColor: boolean;
  clockEnabled: boolean;
  clockShowSeconds: boolean;
  clock24h: boolean;
  clockShowDate: boolean;
  clockStyle: ClockStyle;
  clockSize: ClockSize;
  searchStyle: SearchStyle;
  searchWidth: SearchWidth;
  homeBookmarkStyle: HomeBookmarkStyle;
  showWidgets: boolean;
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: 'mist-ridge',
    name: '晨雾山脊',
    mood: 'dark',
    subtitle: '冷灰松影 · 静谧低对比',
    background:
      'radial-gradient(120% 90% at 18% 12%, rgba(148, 163, 184, 0.28) 0%, transparent 55%), radial-gradient(95% 85% at 85% 20%, rgba(100, 116, 139, 0.24) 0%, transparent 58%), radial-gradient(110% 80% at 50% 100%, rgba(30, 41, 59, 0.85) 0%, transparent 65%), linear-gradient(160deg, #1b222c 0%, #242e3b 42%, #171c24 100%)',
    previewBg: 'linear-gradient(145deg, #2b3545 0%, #1b222c 55%, #12161d 100%)',
    baseHex: '#253142',
    accentHex: '#7da2c8',
  },
  {
    id: 'warm-stone',
    name: '暖砂纸纹',
    mood: 'light',
    subtitle: '亚麻灰白 · 纸感编排',
    background:
      'radial-gradient(90% 80% at 15% 15%, rgba(255, 251, 245, 0.9) 0%, transparent 55%), radial-gradient(80% 70% at 88% 85%, rgba(214, 206, 194, 0.6) 0%, transparent 60%), linear-gradient(135deg, #eae6df 0%, #ded8ce 52%, #d4cdc2 100%)',
    previewBg: 'linear-gradient(135deg, #f0ece5 0%, #dad3c7 100%)',
    baseHex: '#dfd8cd',
    accentHex: '#8b6f4e',
  },
  {
    id: 'nordic-pine',
    name: '松林深岚',
    mood: 'dark',
    subtitle: '深苔绿灰 · 护眼专注',
    background:
      'radial-gradient(100% 85% at 22% 18%, rgba(94, 129, 118, 0.34) 0%, transparent 56%), radial-gradient(90% 75% at 82% 78%, rgba(45, 74, 67, 0.45) 0%, transparent 58%), linear-gradient(155deg, #131e1b 0%, #1a2a26 48%, #101715 100%)',
    previewBg: 'linear-gradient(145deg, #273d36 0%, #15221e 100%)',
    baseHex: '#1f352e',
    accentHex: '#6cb39a',
  },
  {
    id: 'terracotta-dusk',
    name: '暮色陶土',
    mood: 'dark',
    subtitle: '暖褐暮光 · 沉稳质感',
    background:
      'radial-gradient(95% 85% at 75% 18%, rgba(194, 134, 102, 0.32) 0%, transparent 55%), radial-gradient(100% 80% at 20% 85%, rgba(92, 67, 60, 0.45) 0%, transparent 60%), linear-gradient(160deg, #1f1917 0%, #2b211e 48%, #181311 100%)',
    previewBg: 'linear-gradient(145deg, #573d33 0%, #241b18 100%)',
    baseHex: '#432d26',
    accentHex: '#d18e6b',
  },
  {
    id: 'deep-fjord',
    name: '静谧峡湾',
    mood: 'dark',
    subtitle: '深海灰蓝 · 冷静克制',
    background:
      'radial-gradient(105% 85% at 80% 14%, rgba(86, 122, 152, 0.34) 0%, transparent 58%), radial-gradient(90% 80% at 15% 88%, rgba(30, 58, 82, 0.48) 0%, transparent 60%), linear-gradient(165deg, #0f1722 0%, #162435 46%, #0c131c 100%)',
    previewBg: 'linear-gradient(145deg, #274059 0%, #0f1722 100%)',
    baseHex: '#1c3248',
    accentHex: '#63a1d6',
  },
  {
    id: 'fog-porcelain',
    name: '青瓷薄雾',
    mood: 'light',
    subtitle: '淡灰冷青 · 清爽通透',
    background:
      'radial-gradient(95% 80% at 20% 10%, rgba(255, 255, 255, 0.82) 0%, transparent 52%), radial-gradient(95% 80% at 85% 90%, rgba(186, 204, 210, 0.55) 0%, transparent 58%), linear-gradient(145deg, #e5ecef 0%, #d4dfe3 50%, #c8d5da 100%)',
    previewBg: 'linear-gradient(145deg, #ebf0f2 0%, #c8d5da 100%)',
    baseHex: '#d2dee3',
    accentHex: '#3f768c',
  },
  {
    id: 'obsidian-ink',
    name: '曜石墨韵',
    mood: 'dark',
    subtitle: '纯黑炭灰 · 极致沉浸',
    background:
      'radial-gradient(85% 75% at 50% 0%, rgba(82, 82, 91, 0.25) 0%, transparent 60%), linear-gradient(180deg, #141417 0%, #0c0c0e 55%, #09090b 100%)',
    previewBg: 'linear-gradient(160deg, #27272a 0%, #09090b 100%)',
    baseHex: '#18181b',
    accentHex: '#a1a1aa',
  },
  {
    id: 'matcha-mist',
    name: '抹茶静岚',
    mood: 'light',
    subtitle: '浅灰豆绿 · 柔和自然',
    background:
      'radial-gradient(90% 80% at 22% 16%, rgba(250, 252, 248, 0.85) 0%, transparent 55%), radial-gradient(90% 80% at 80% 84%, rgba(189, 201, 184, 0.58) 0%, transparent 58%), linear-gradient(145deg, #e4e9e1 0%, #d5ddd1 55%, #cad3c5 100%)',
    previewBg: 'linear-gradient(145deg, #eaf0e7 0%, #c8d3c3 100%)',
    baseHex: '#d5ddd1',
    accentHex: '#517357',
  },
];

export const DEFAULT_WALLPAPER_CONFIG: WallpaperConfig = {
  mode: 'preset',
  presetId: 'mist-ridge',
  bingIndex: 0,
  customUrl: '',
  solidColor: '#111318',
  blur: 4,
  overlayOpacity: 24,
  rotationMode: 'fixed',
  rotationIntervalMinutes: 30,
  rotationSource: 'all',
  adaptiveColor: true,
  clockEnabled: true,
  clockShowSeconds: false,
  clock24h: true,
  clockShowDate: true,
  clockStyle: 'classic',
  clockSize: 'md',
  searchStyle: 'rounded',
  searchWidth: 'normal',
  homeBookmarkStyle: 'icons',
  showWidgets: true,
};

const STORAGE_KEY = 'zl_wallpaper_config_v1';

function isSafeWallpaperUrl(raw: string): boolean {
  const v = (raw || '').trim();
  if (!v || /[\r\n"')]/.test(v)) return false;
  if (v.startsWith('/') && !v.startsWith('//')) return true;
  if (/^https?:\/\//i.test(v)) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(v)) return true;
  return false;
}

function normalizeConfig(raw: unknown): WallpaperConfig {
  let obj: Record<string, any> | null = null;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) obj = parsed;
    } catch {}
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, any>;
  }
  if (!obj) return { ...DEFAULT_WALLPAPER_CONFIG };

  const mode: WallpaperMode = ['preset', 'bing', 'custom_url', 'uploaded', 'solid'].includes(obj.mode)
    ? obj.mode
    : DEFAULT_WALLPAPER_CONFIG.mode;
  const presetExists = WALLPAPER_PRESETS.some((p) => p.id === obj.presetId);
  const presetId = presetExists ? obj.presetId : DEFAULT_WALLPAPER_CONFIG.presetId;
  const bingIdxNum = Number(obj.bingIndex);
  const bingIndex = Number.isInteger(bingIdxNum) && bingIdxNum >= 0 && bingIdxNum <= 7 ? bingIdxNum : 0;
  const customUrl = typeof obj.customUrl === 'string' && isSafeWallpaperUrl(obj.customUrl) ? obj.customUrl.trim() : '';
  const solidColor = typeof obj.solidColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(obj.solidColor)
    ? obj.solidColor
    : DEFAULT_WALLPAPER_CONFIG.solidColor;
  const blur = Number.isFinite(Number(obj.blur)) ? Math.min(32, Math.max(0, Math.round(Number(obj.blur)))) : DEFAULT_WALLPAPER_CONFIG.blur;
  const overlayOpacity = Number.isFinite(Number(obj.overlayOpacity))
    ? Math.min(85, Math.max(0, Math.round(Number(obj.overlayOpacity))))
    : DEFAULT_WALLPAPER_CONFIG.overlayOpacity;
  const rotationMode: RotationMode = ['fixed', 'random_on_load', 'interval'].includes(obj.rotationMode)
    ? obj.rotationMode
    : DEFAULT_WALLPAPER_CONFIG.rotationMode;
  const rotIntervalNum = Number(obj.rotationIntervalMinutes);
  const rotationIntervalMinutes = [5, 15, 30, 60, 1440].includes(rotIntervalNum)
    ? rotIntervalNum
    : DEFAULT_WALLPAPER_CONFIG.rotationIntervalMinutes;
  const rotationSource: RotationSource = ['all', 'bing', 'presets'].includes(obj.rotationSource)
    ? obj.rotationSource
    : DEFAULT_WALLPAPER_CONFIG.rotationSource;
  const clockStyle: ClockStyle = ['classic', 'editorial', 'mono', 'split'].includes(obj.clockStyle)
    ? obj.clockStyle
    : DEFAULT_WALLPAPER_CONFIG.clockStyle;
  const clockSize: ClockSize = ['sm', 'md', 'lg'].includes(obj.clockSize)
    ? obj.clockSize
    : DEFAULT_WALLPAPER_CONFIG.clockSize;
  const searchStyle: SearchStyle = ['pill', 'rounded', 'minimal'].includes(obj.searchStyle)
    ? obj.searchStyle
    : DEFAULT_WALLPAPER_CONFIG.searchStyle;
  const searchWidth: SearchWidth = ['compact', 'normal', 'wide'].includes(obj.searchWidth)
    ? obj.searchWidth
    : DEFAULT_WALLPAPER_CONFIG.searchWidth;
  const homeBookmarkStyle: HomeBookmarkStyle = ['icons', 'cards', 'compact', 'list'].includes(obj.homeBookmarkStyle)
    ? obj.homeBookmarkStyle
    : DEFAULT_WALLPAPER_CONFIG.homeBookmarkStyle;

  return {
    mode,
    presetId,
    bingIndex,
    customUrl,
    solidColor,
    blur,
    overlayOpacity,
    rotationMode,
    rotationIntervalMinutes,
    rotationSource,
    adaptiveColor: obj.adaptiveColor !== false,
    clockEnabled: obj.clockEnabled !== false,
    clockShowSeconds: Boolean(obj.clockShowSeconds),
    clock24h: obj.clock24h !== false,
    clockShowDate: obj.clockShowDate !== false,
    clockStyle,
    clockSize,
    searchStyle,
    searchWidth,
    homeBookmarkStyle,
    showWidgets: obj.showWidgets !== false,
  };
}

function loadLocalConfig(): WallpaperConfig {
  try {
    return normalizeConfig(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { ...DEFAULT_WALLPAPER_CONFIG };
  }
}

export const useWallpaperStore = defineStore('wallpaper', () => {
  const config = ref<WallpaperConfig>(loadLocalConfig());
  const cleanMode = ref(false);
  const bingItems = ref<BingWallpaperItem[]>([]);
  const loadingBing = ref(false);
  const extractedPalette = ref<AdaptivePalette | null>(null);

  let syncTimer: ReturnType<typeof setTimeout> | null = null;
  let rotationTimer: ReturnType<typeof setInterval> | null = null;
  let rotationBootstrapped = false;

  const activePreset = computed<WallpaperPreset>(() => {
    return WALLPAPER_PRESETS.find((p) => p.id === config.value.presetId) || WALLPAPER_PRESETS[0];
  });

  const activeImageUrl = computed(() => {
    if (config.value.mode === 'bing') {
      return `/api/settings/wallpapers/bing-image/${config.value.bingIndex}`;
    }
    if ((config.value.mode === 'custom_url' || config.value.mode === 'uploaded') && config.value.customUrl) {
      return isSafeWallpaperUrl(config.value.customUrl) ? config.value.customUrl : '';
    }
    return '';
  });

  const isLightWallpaper = computed(() => {
    const dimFactor = 1 - config.value.overlayOpacity / 100;
    if (config.value.mode === 'preset') {
      return activePreset.value.mood === 'light' && config.value.overlayOpacity < 50;
    }
    if (config.value.mode === 'solid') {
      const [r, g, b] = hexToRgb(config.value.solidColor);
      const lum = ((0.299 * r + 0.587 * g + 0.114 * b) / 255) * dimFactor;
      return lum > 0.48;
    }
    if (extractedPalette.value) {
      return extractedPalette.value.luminance > 0.44 && config.value.overlayOpacity < 50;
    }
    return false;
  });

  const activePalette = computed<AdaptivePalette>(() => {
    if (activeImageUrl.value && extractedPalette.value) {
      return extractedPalette.value;
    }
    if (config.value.mode === 'solid') {
      return paletteFromHex(config.value.solidColor);
    }
    return paletteFromHex(activePreset.value.baseHex, activePreset.value.accentHex, activePreset.value.mood);
  });

  function syncAdaptiveCss() {
    applyAdaptiveCssVars(activePalette.value, !isLightWallpaper.value, config.value.adaptiveColor);
  }

  function applyImageAdaptivePalette(imgEl: HTMLImageElement) {
    const pal = extractPaletteFromImage(imgEl);
    if (pal) {
      extractedPalette.value = pal;
    }
  }

  function clearExtractedPalette() {
    extractedPalette.value = null;
  }

  watch(activeImageUrl, () => {
    extractedPalette.value = null;
  });

  watch(
    [activePalette, isLightWallpaper, () => config.value.adaptiveColor],
    () => {
      syncAdaptiveCss();
      try {
        useThemeStore().applyTheme();
      } catch {}
    },
    { immediate: true }
  );

  function persistLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config.value));
    } catch {}
  }

  function scheduleRemoteSync() {
    const authStore = useAuthStore();
    if (!authStore.isLoggedIn) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      settingsApi.save({ wallpaper_config: config.value }).catch(() => {});
    }, 350);
  }

  async function fetchBingWallpapers(force = false) {
    if (loadingBing.value || (!force && bingItems.value.length > 0)) return;
    loadingBing.value = true;
    try {
      const { data } = await settingsApi.getBingWallpapers();
      bingItems.value = Array.isArray(data?.items) ? data.items : [];
    } catch {
      // keep existing items on transient failure
    } finally {
      loadingBing.value = false;
    }
  }

  function prefetchNextBingWallpaper(currentIndex: number) {
    if (typeof Image === 'undefined') return;
    const count = bingItems.value.length > 0 ? bingItems.value.length : 8;
    const nextIdx = (currentIndex + 1) % count;
    const img = new Image();
    img.decoding = 'async';
    img.src = `/api/settings/wallpapers/bing-image/${nextIdx}`;
  }

  function rotateWallpaper(syncRemote = false) {
    const source = config.value.rotationSource;
    const candidates: Array<{ mode: WallpaperMode; presetId?: string; bingIndex?: number }> = [];

    if (source === 'presets' || source === 'all') {
      for (const p of WALLPAPER_PRESETS) {
        candidates.push({ mode: 'preset', presetId: p.id });
      }
    }
    if (source === 'bing' || source === 'all') {
      const bingCount = bingItems.value.length > 0 ? bingItems.value.length : 8;
      for (let i = 0; i < bingCount; i++) {
        candidates.push({ mode: 'bing', bingIndex: i });
      }
    }
    if (candidates.length === 0) return;

    const filtered = candidates.filter((c) => {
      if (c.mode !== config.value.mode) return true;
      if (c.mode === 'preset') return c.presetId !== config.value.presetId;
      if (c.mode === 'bing') return c.bingIndex !== config.value.bingIndex;
      return true;
    });
    const pool = filtered.length > 0 ? filtered : candidates;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    extractedPalette.value = null;
    updateConfig(picked, syncRemote);
    if (picked.mode === 'bing' && typeof picked.bingIndex === 'number') {
      prefetchNextBingWallpaper(picked.bingIndex);
    }
  }

  function setupRotationTimer() {
    if (rotationTimer) {
      clearInterval(rotationTimer);
      rotationTimer = null;
    }
    if (config.value.rotationMode === 'interval') {
      const minutes = Number.isFinite(config.value.rotationIntervalMinutes)
        ? Math.max(5, config.value.rotationIntervalMinutes)
        : 30;
      const ms = minutes * 60_000;
      rotationTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        rotateWallpaper(false);
      }, ms);
    }
  }

  function initRotation() {
    if (rotationBootstrapped) return;
    rotationBootstrapped = true;
    if (config.value.mode === 'bing' || config.value.rotationSource !== 'presets') {
      fetchBingWallpapers();
    }
    if (config.value.rotationMode === 'random_on_load') {
      rotateWallpaper(false);
    }
    setupRotationTimer();
  }

  function updateConfig(patch: Partial<WallpaperConfig>, syncRemote = true) {
    const rotationChanged =
      patch.rotationMode !== undefined || patch.rotationIntervalMinutes !== undefined;

    config.value = normalizeConfig({ ...config.value, ...patch });
    persistLocal();

    if (rotationChanged) {
      setupRotationTimer();
    }
    if (syncRemote) scheduleRemoteSync();
  }

  function applyRemotePayload(raw: unknown) {
    if (!raw || (typeof raw === 'string' && !raw.trim())) return;
    config.value = normalizeConfig(raw);
    persistLocal();
    setupRotationTimer();
  }

  function toggleCleanMode() {
    cleanMode.value = !cleanMode.value;
  }

  function resetConfig() {
    extractedPalette.value = null;
    updateConfig({ ...DEFAULT_WALLPAPER_CONFIG });
  }

  return {
    config,
    cleanMode,
    bingItems,
    loadingBing,
    activePreset,
    activeImageUrl,
    activePalette,
    isLightWallpaper,
    syncAdaptiveCss,
    applyImageAdaptivePalette,
    clearExtractedPalette,
    fetchBingWallpapers,
    rotateWallpaper,
    initRotation,
    updateConfig,
    applyRemotePayload,
    toggleCleanMode,
    resetConfig,
  };
});
