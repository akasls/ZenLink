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
import { normalizeSameOriginUrl } from '@/utils/safe-url';

export type WallpaperMode = 'preset' | 'bing' | 'custom_url' | 'uploaded' | 'solid';
export type HomeBookmarkStyle = 'icons' | 'cards' | 'compact' | 'list';
export type RotationMode = 'fixed' | 'random_on_load' | 'interval';
export type RotationSource = 'all' | 'bing' | 'presets';
export type ClockStyle = 'classic' | 'editorial' | 'mono' | 'split';
export type ClockSize = 'sm' | 'md' | 'lg';
export type SearchStyle = 'pill' | 'rounded' | 'minimal';
export type SearchWidth = 'compact' | 'normal' | 'wide';
export type AppearanceMode = 'auto' | 'light' | 'dark';
export type WidgetRadiusMode = 'compact' | 'standard' | 'soft';
export type FontScaleMode = 'sm' | 'md' | 'lg';
export type IconStyleMode = 'squircle' | 'rounded' | 'circle' | 'glass';
export type WidgetThemeMode = 'glass' | 'solid' | 'outline' | 'translucent';

export interface ThemePackPreset {
  id: string;
  name: string;
  swatch: [string, string];
  apply: {
    appearanceMode: AppearanceMode;
    accentColor: string;
    widgetRadius: WidgetRadiusMode;
    glassOpacity: number;
    iconStyle: IconStyleMode;
    widgetTheme: WidgetThemeMode;
  };
}

export const THEME_PACK_PRESETS: ThemePackPreset[] = [
  {
    id: 'apple-glass',
    name: '液态玻璃',
    swatch: ['#3b82f6', '#e0f2fe'],
    apply: {
      appearanceMode: 'auto',
      accentColor: '#3b82f6',
      widgetRadius: 'standard',
      glassOpacity: 92,
      iconStyle: 'squircle',
      widgetTheme: 'glass',
    },
  },
  {
    id: 'pure-minimal',
    name: '极简纯白',
    swatch: ['#18181b', '#f4f4f5'],
    apply: {
      appearanceMode: 'light',
      accentColor: '#18181b',
      widgetRadius: 'compact',
      glassOpacity: 98,
      iconStyle: 'rounded',
      widgetTheme: 'solid',
    },
  },
  {
    id: 'obsidian-dark',
    name: '暗夜黑曜',
    swatch: ['#60a5fa', '#0f172a'],
    apply: {
      appearanceMode: 'dark',
      accentColor: '#60a5fa',
      widgetRadius: 'standard',
      glassOpacity: 90,
      iconStyle: 'glass',
      widgetTheme: 'outline',
    },
  },
  {
    id: 'forest-mint',
    name: '森系薄荷',
    swatch: ['#10b981', '#064e3b'],
    apply: {
      appearanceMode: 'auto',
      accentColor: '#10b981',
      widgetRadius: 'soft',
      glassOpacity: 88,
      iconStyle: 'circle',
      widgetTheme: 'translucent',
    },
  },
  {
    id: 'warm-sand',
    name: '暖沙纸感',
    swatch: ['#d97706', '#fef3c7'],
    apply: {
      appearanceMode: 'light',
      accentColor: '#d97706',
      widgetRadius: 'soft',
      glassOpacity: 96,
      iconStyle: 'rounded',
      widgetTheme: 'solid',
    },
  },
  {
    id: 'aurora-indigo',
    name: '极光深蓝',
    swatch: ['#8b5cf6', '#1e1b4b'],
    apply: {
      appearanceMode: 'dark',
      accentColor: '#8b5cf6',
      widgetRadius: 'soft',
      glassOpacity: 84,
      iconStyle: 'glass',
      widgetTheme: 'glass',
    },
  },
];

export interface WallpaperPreset {
  id: string;
  name: string;
  mood: 'dark' | 'light';
  subtitle: string;
  background: string;
  previewBg: string;
  /** Optional local HD wallpaper image path */
  imageUrl?: string;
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
  appearanceMode: AppearanceMode;
  accentColor: string;
  widgetRadius: WidgetRadiusMode;
  glassOpacity: number;
  fontScale: FontScaleMode;
  iconStyle: IconStyleMode;
  widgetTheme: WidgetThemeMode;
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
    id: 'alpine-dawn',
    name: '雪山晨曦',
    mood: 'dark',
    subtitle: '阿尔卑斯日照金山 · 冰川湖影',
    imageUrl: '/wallpapers/alpine-dawn.webp',
    background: 'linear-gradient(150deg, #1b2838 0%, #2a3d52 50%, #16222f 100%)',
    previewBg: 'linear-gradient(150deg, #2b425c 0%, #16222f 100%)',
    baseHex: '#23354a',
    accentHex: '#60a5fa',
  },
  {
    id: 'ghibli-forest',
    name: '翠林晴光',
    mood: 'dark',
    subtitle: '林间晨光 · 治愈系自然风',
    imageUrl: '/wallpapers/ghibli-forest.webp',
    background: 'linear-gradient(150deg, #132a1e 0%, #1e4230 50%, #0f1f17 100%)',
    previewBg: 'linear-gradient(150deg, #24523b 0%, #102419 100%)',
    baseHex: '#1c3b2a',
    accentHex: '#34d399',
  },
  {
    id: 'aurora-fjord',
    name: '极光峡湾',
    mood: 'dark',
    subtitle: '北欧星空 · 翡翠极光倒影',
    imageUrl: '/wallpapers/aurora-fjord.webp',
    background: 'linear-gradient(155deg, #0b1622 0%, #132c36 50%, #09111a 100%)',
    previewBg: 'linear-gradient(155deg, #163b47 0%, #09111a 100%)',
    baseHex: '#122938',
    accentHex: '#2dd4bf',
  },
  {
    id: 'twilight-bay',
    name: '暮色海湾',
    mood: 'dark',
    subtitle: '霞光柔紫 · 镜面海平线',
    imageUrl: '/wallpapers/twilight-bay.webp',
    background: 'linear-gradient(150deg, #27223a 0%, #44314a 52%, #1a1829 100%)',
    previewBg: 'linear-gradient(150deg, #543b5c 0%, #1d1a2e 100%)',
    baseHex: '#352742',
    accentHex: '#c084fc',
  },
  {
    id: 'golden-dunes',
    name: '鎏金沙丘',
    mood: 'dark',
    subtitle: '大漠落日 · 暖金与深蓝光影',
    imageUrl: '/wallpapers/golden-dunes.webp',
    background: 'linear-gradient(155deg, #2a1d17 0%, #5c3926 48%, #181722 100%)',
    previewBg: 'linear-gradient(155deg, #73462d 0%, #1c1a26 100%)',
    baseHex: '#4a2e20',
    accentHex: '#f59e0b',
  },
  {
    id: 'morning-mist',
    name: '晨雾晴空',
    mood: 'light',
    subtitle: '浅青远山 · 清透浅色桌面',
    imageUrl: '/wallpapers/morning-mist.webp',
    background: 'linear-gradient(145deg, #e5eef4 0%, #d4e2ea 52%, #c8d7e0 100%)',
    previewBg: 'linear-gradient(145deg, #edf3f7 0%, #c8d7e0 100%)',
    baseHex: '#d7e3eb',
    accentHex: '#3b82f6',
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
];

export interface MyWallpaperItem {
  id: string;
  label: string;
  mode: WallpaperMode;
  presetId?: string;
  bingIndex?: number;
  customUrl?: string;
  solidColor?: string;
  previewUrl?: string;
}

export const DEFAULT_WALLPAPER_CONFIG: WallpaperConfig = {
  mode: 'preset',
  presetId: 'alpine-dawn',
  bingIndex: 0,
  customUrl: '',
  solidColor: '#111318',
  blur: 0,
  overlayOpacity: 16,
  rotationMode: 'fixed',
  rotationIntervalMinutes: 30,
  rotationSource: 'all',
  adaptiveColor: false,
  appearanceMode: 'auto',
  accentColor: '#3b82f6',
  widgetRadius: 'standard',
  glassOpacity: 94,
  fontScale: 'md',
  iconStyle: 'squircle',
  widgetTheme: 'glass',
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

const AUTH_STORAGE_KEY = 'zl_wallpaper_config_v1';
const GUEST_STORAGE_KEY = 'zl_wallpaper_config_guest_v1';
const AUTH_MY_WALLPAPERS_KEY = 'zl_my_wallpapers_v1';
const GUEST_MY_WALLPAPERS_KEY = 'zl_my_wallpapers_guest_v1';
const LEGACY_AUTH_FAVS_KEY = 'zl_wp_favs_v1';
const LEGACY_GUEST_FAVS_KEY = 'zl_wp_favs_guest_v1';

function loadLocalMyWallpapers(forAuth = hasAuthToken()): MyWallpaperItem[] {
  try {
    const primaryKey = forAuth ? AUTH_MY_WALLPAPERS_KEY : GUEST_MY_WALLPAPERS_KEY;
    const legacyKey = forAuth ? LEGACY_AUTH_FAVS_KEY : LEGACY_GUEST_FAVS_KEY;
    const raw = localStorage.getItem(primaryKey) ?? localStorage.getItem(legacyKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 60) : [];
  } catch {
    return [];
  }
}

function hasAuthToken(): boolean {
  try {
    return Boolean(localStorage.getItem('zenlink_token'));
  } catch {
    return false;
  }
}

function hasGuestWallpaperOverride(): boolean {
  try {
    return localStorage.getItem(GUEST_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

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
  const appearanceMode: AppearanceMode = ['auto', 'light', 'dark'].includes(obj.appearanceMode)
    ? obj.appearanceMode
    : DEFAULT_WALLPAPER_CONFIG.appearanceMode;
  const accentColor = typeof obj.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(obj.accentColor)
    ? obj.accentColor
    : DEFAULT_WALLPAPER_CONFIG.accentColor;
  const widgetRadius: WidgetRadiusMode = ['compact', 'standard', 'soft'].includes(obj.widgetRadius)
    ? obj.widgetRadius
    : DEFAULT_WALLPAPER_CONFIG.widgetRadius;
  const glassOpacity = Number.isFinite(Number(obj.glassOpacity))
    ? Math.min(100, Math.max(60, Math.round(Number(obj.glassOpacity))))
    : DEFAULT_WALLPAPER_CONFIG.glassOpacity;
  const fontScale: FontScaleMode = ['sm', 'md', 'lg'].includes(obj.fontScale)
    ? obj.fontScale
    : DEFAULT_WALLPAPER_CONFIG.fontScale;
  const iconStyle: IconStyleMode = ['squircle', 'rounded', 'circle', 'glass'].includes(obj.iconStyle)
    ? obj.iconStyle
    : DEFAULT_WALLPAPER_CONFIG.iconStyle;
  const widgetTheme: WidgetThemeMode = ['glass', 'solid', 'outline', 'translucent'].includes(obj.widgetTheme)
    ? obj.widgetTheme
    : DEFAULT_WALLPAPER_CONFIG.widgetTheme;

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
    adaptiveColor: false,
    appearanceMode,
    accentColor,
    widgetRadius,
    glassOpacity,
    fontScale,
    iconStyle,
    widgetTheme,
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

function loadLocalConfig(forAuth = hasAuthToken()): WallpaperConfig {
  try {
    const key = forAuth ? AUTH_STORAGE_KEY : GUEST_STORAGE_KEY;
    return normalizeConfig(localStorage.getItem(key));
  } catch {
    return { ...DEFAULT_WALLPAPER_CONFIG };
  }
}

export const useWallpaperStore = defineStore('wallpaper', () => {
  const authStore = useAuthStore();
  const config = ref<WallpaperConfig>(loadLocalConfig(authStore.isLoggedIn));
  const myWallpapers = ref<MyWallpaperItem[]>(loadLocalMyWallpapers(authStore.isLoggedIn));
  let lastRemoteSnapshot: WallpaperConfig | null = null;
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
    if (config.value.mode === 'preset' && activePreset.value.imageUrl) {
      return activePreset.value.imageUrl;
    }
    if (config.value.mode === 'bing') {
      return `/api/settings/wallpapers/bing-image/${config.value.bingIndex}`;
    }
    if ((config.value.mode === 'custom_url' || config.value.mode === 'uploaded') && config.value.customUrl) {
      return isSafeWallpaperUrl(config.value.customUrl) ? config.value.customUrl : '';
    }
    return '';
  });

  const isLightCanvas = computed(() => {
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

  const isLightWallpaper = computed(() => {
    if (config.value.appearanceMode === 'light') return true;
    if (config.value.appearanceMode === 'dark') return false;
    return isLightCanvas.value;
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
    applyAdaptiveCssVars(activePalette.value, !isLightWallpaper.value, config.value.adaptiveColor, {
      accentColor: config.value.accentColor,
      glassOpacity: config.value.glassOpacity,
      widgetRadius: config.value.widgetRadius,
      fontScale: config.value.fontScale,
      iconStyle: config.value.iconStyle,
      widgetTheme: config.value.widgetTheme,
    });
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
    [
      activePalette,
      isLightWallpaper,
      () => config.value.adaptiveColor,
      () => config.value.appearanceMode,
      () => config.value.accentColor,
      () => config.value.widgetRadius,
      () => config.value.glassOpacity,
      () => config.value.fontScale,
    ],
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
      const key = authStore.isLoggedIn ? AUTH_STORAGE_KEY : GUEST_STORAGE_KEY;
      localStorage.setItem(key, JSON.stringify(config.value));
    } catch {}
  }

  function cancelPendingSync() {
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
  }

  function scheduleRemoteSync() {
    if (!authStore.isLoggedIn) return;
    cancelPendingSync();
    syncTimer = setTimeout(() => {
      syncTimer = null;
      if (!authStore.isLoggedIn) return;
      settingsApi.save({ wallpaper_config: config.value }).catch(() => {});
    }, 350);
  }

  function persistMyWallpapers() {
    try {
      const key = authStore.isLoggedIn ? AUTH_MY_WALLPAPERS_KEY : GUEST_MY_WALLPAPERS_KEY;
      localStorage.setItem(key, JSON.stringify(myWallpapers.value.slice(0, 60)));
    } catch {}
  }

  function isInMyLibrary(id: string): boolean {
    return myWallpapers.value.some((w) => w.id === id);
  }

  const preloadedUrls = new Set<string>();
  const MAX_PRELOADED_URLS = 64;

  function preloadImageUrl(url?: string) {
    if (!url || typeof Image === 'undefined' || preloadedUrls.has(url)) return;
    if (url.startsWith('data:')) return;
    if (preloadedUrls.size >= MAX_PRELOADED_URLS) {
      const oldest = preloadedUrls.values().next().value;
      if (oldest) preloadedUrls.delete(oldest);
    }
    preloadedUrls.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  }

  function preloadMyWallpapers(maxCount = 2) {
    for (const item of myWallpapers.value.slice(0, maxCount)) {
      if (item.mode === 'uploaded' && item.customUrl) {
        preloadImageUrl(item.customUrl);
      } else if (item.mode === 'custom_url' && item.customUrl) {
        preloadImageUrl(item.customUrl);
      } else if (item.mode === 'preset' && item.presetId) {
        const p = WALLPAPER_PRESETS.find((x) => x.id === item.presetId);
        if (p?.imageUrl) preloadImageUrl(p.imageUrl);
      } else if (item.previewUrl) {
        preloadImageUrl(item.previewUrl);
      }
    }
  }

  async function cacheLibraryItemToLocal(item: MyWallpaperItem): Promise<MyWallpaperItem> {
    if (!authStore.isLoggedIn) return item;
    // 已经是本地缓存或上传的壁纸无需重复下载
    if (item.mode === 'uploaded' && item.customUrl?.startsWith('/api/settings/wallpaper/')) {
      preloadImageUrl(item.customUrl);
      return item;
    }
    if (item.mode === 'custom_url' && item.customUrl) {
      const normalized = normalizeSameOriginUrl(item.customUrl);
      if (normalized.isSameOrigin) {
        preloadImageUrl(normalized.url);
        return item;
      }
    }
    const payload =
      item.mode === 'bing' && typeof item.bingIndex === 'number'
        ? { bingIndex: item.bingIndex }
        : item.mode === 'custom_url' && item.customUrl && /^https?:\/\//i.test(item.customUrl)
          ? { url: item.customUrl }
          : null;
    if (!payload) return item;

    const requestedAuth = authStore.isLoggedIn;
    try {
      const { data } = await settingsApi.cacheWallpaper(payload);
      if (authStore.isLoggedIn !== requestedAuth) return item;
      if (data?.url) {
        preloadImageUrl(data.url);
        const updated: MyWallpaperItem = {
          ...item,
          mode: 'uploaded',
          customUrl: data.url,
          previewUrl: data.url,
        };
        const idx = myWallpapers.value.findIndex((w) => w.id === item.id);
        if (idx !== -1) {
          const next = [...myWallpapers.value];
          next[idx] = updated;
          myWallpapers.value = next;
          persistMyWallpapers();
        }
        return updated;
      }
    } catch {
      // 缓存失败时回退使用原远程地址，不阻塞用户操作
    }
    return item;
  }

  function addToMyLibrary(item: MyWallpaperItem): boolean {
    if (myWallpapers.value.some((w) => w.id === item.id)) return false;
    myWallpapers.value = [item, ...myWallpapers.value].slice(0, 60);
    persistMyWallpapers();
    void cacheLibraryItemToLocal(item);
    return true;
  }

  function removeFromMyLibrary(id: string) {
    myWallpapers.value = myWallpapers.value.filter((w) => w.id !== id);
    persistMyWallpapers();
  }

  function toggleInMyLibrary(item: MyWallpaperItem): boolean {
    if (isInMyLibrary(item.id)) {
      removeFromMyLibrary(item.id);
      return false;
    }
    addToMyLibrary(item);
    return true;
  }

  function applyMyWallpaper(item: MyWallpaperItem, syncRemote = true) {
    extractedPalette.value = null;
    updateConfig(
      {
        mode: item.mode,
        presetId: item.presetId ?? config.value.presetId,
        bingIndex: item.bingIndex ?? config.value.bingIndex,
        customUrl: item.customUrl ?? config.value.customUrl,
        solidColor: item.solidColor ?? config.value.solidColor,
      },
      syncRemote
    );
  }

  watch(
    () => authStore.isLoggedIn,
    (logged) => {
      // 登录/退出切换时立即取消未发出的同步请求，并切换至对应作用域的本地缓存，防止访客与管理员数据互相覆盖
      cancelPendingSync();
      extractedPalette.value = null;
      myWallpapers.value = loadLocalMyWallpapers(logged);
      if (logged) {
        config.value = loadLocalConfig(true);
      } else if (hasGuestWallpaperOverride()) {
        config.value = loadLocalConfig(false);
      } else if (lastRemoteSnapshot) {
        config.value = { ...lastRemoteSnapshot };
      } else {
        config.value = { ...DEFAULT_WALLPAPER_CONFIG };
      }
      setupRotationTimer();
    }
  );

  async function fetchBingWallpapers(force = false) {
    if (loadingBing.value || (!force && bingItems.value.length > 0)) return;
    loadingBing.value = true;
    try {
      const { data } = await settingsApi.getBingWallpapers(force);
      bingItems.value = Array.isArray(data?.items) ? data.items : [];
    } catch {
      // keep existing items on transient failure
    } finally {
      loadingBing.value = false;
    }
  }

  function prefetchNextBingWallpaper(currentIndex: number) {
    const count = bingItems.value.length > 0 ? bingItems.value.length : 8;
    const nextIdx = (currentIndex + 1) % count;
    preloadImageUrl(`/api/settings/wallpapers/bing-image/${nextIdx}`);
  }

  function rotateWallpaper(syncRemote = false): boolean {
    const library = myWallpapers.value;
    if (library.length === 0) return false;

    const currentSig = `${config.value.mode}:${config.value.presetId}:${config.value.bingIndex}:${config.value.customUrl}:${config.value.solidColor}`;
    const filtered = library.filter((item) => {
      const itemSig = `${item.mode}:${item.presetId ?? config.value.presetId}:${item.bingIndex ?? config.value.bingIndex}:${item.customUrl ?? config.value.customUrl}:${item.solidColor ?? config.value.solidColor}`;
      return itemSig !== currentSig;
    });
    const pool = filtered.length > 0 ? filtered : library;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    applyMyWallpaper(picked, syncRemote);
    if (picked.mode === 'bing' && typeof picked.bingIndex === 'number') {
      prefetchNextBingWallpaper(picked.bingIndex);
    }
    return true;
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
    if (config.value.rotationMode !== 'fixed') {
      const scheduleIdle =
        typeof window !== 'undefined' && 'requestIdleCallback' in window
          ? (window as any).requestIdleCallback
          : (cb: () => void) => setTimeout(cb, 1500);
      scheduleIdle(() => preloadMyWallpapers(2));
    }
    if (
      config.value.mode === 'bing' ||
      (config.value.rotationMode !== 'fixed' && config.value.rotationSource !== 'presets')
    ) {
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
    const normalized = normalizeConfig(raw);
    lastRemoteSnapshot = normalized;
    if (authStore.isLoggedIn) {
      // 登录用户：云端配置为权威来源，取消可能存在的旧定时器并同步至管理员缓存
      cancelPendingSync();
      config.value = normalized;
      persistLocal();
      setupRotationTimer();
      return;
    }
    // 未登录访客：若访客已在浏览器本地自定义过壁纸/主题，绝不覆盖；仅首次访问时借用站点默认视觉
    if (!hasGuestWallpaperOverride()) {
      config.value = normalized;
      setupRotationTimer();
    }
  }

  function toggleCleanMode() {
    cleanMode.value = !cleanMode.value;
  }

  function applyThemePack(packId: string) {
    const pack = THEME_PACK_PRESETS.find((p) => p.id === packId);
    if (!pack) return;
    updateConfig({ ...pack.apply });
  }

  function resetConfig() {
    extractedPalette.value = null;
    updateConfig({ ...DEFAULT_WALLPAPER_CONFIG });
  }

  return {
    config,
    myWallpapers,
    cleanMode,
    bingItems,
    loadingBing,
    activePreset,
    activeImageUrl,
    activePalette,
    isLightCanvas,
    isLightWallpaper,
    syncAdaptiveCss,
    applyImageAdaptivePalette,
    clearExtractedPalette,
    fetchBingWallpapers,
    isInMyLibrary,
    addToMyLibrary,
    removeFromMyLibrary,
    toggleInMyLibrary,
    applyMyWallpaper,
    cacheLibraryItemToLocal,
    preloadMyWallpapers,
    rotateWallpaper,
    initRotation,
    updateConfig,
    applyThemePack,
    applyRemotePayload,
    toggleCleanMode,
    resetConfig,
  };
});
