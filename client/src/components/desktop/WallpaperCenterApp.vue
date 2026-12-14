<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import {
  Image as ImageIcon,
  Sparkles,
  Palette,
  SlidersHorizontal,
  Upload,
  Download,
  Check,
  RotateCcw,
  Loader2,
  Link2,
  Shuffle,
  RefreshCw,
  X,
  Heart,
  Trash2,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';
import { settingsApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { usePluginStore } from '@/stores/plugins';
import { useSiteStore } from '@/stores/site';
import {
  useWallpaperStore,
  WALLPAPER_PRESETS,
  type MyWallpaperItem,
  type RotationMode,
  type AppearanceMode,
  type WidgetRadiusMode,
  type FontScaleMode,
} from '@/stores/wallpaper';

const authStore = useAuthStore();
const wallpaperStore = useWallpaperStore();
const pluginStore = usePluginStore();
const siteStore = useSiteStore();
const backupImportRef = ref<HTMLInputElement | null>(null);

const BOOKMARK_VIEW_MODES: Array<{ value: 'comfortable' | 'compact' | 'list'; label: string; desc: string }> = [
  { value: 'comfortable', label: '舒适卡片', desc: '展示图标、标题与简介' },
  { value: 'compact', label: '紧凑网格', desc: '双行浓缩，一屏查看更多' },
  { value: 'list', label: '极简列表', desc: '单行高密度，适合海量书签' },
];

async function handleSelectBookmarkViewMode(mode: 'comfortable' | 'compact' | 'list') {
  try {
    await siteStore.saveBookmarkViewMode(mode, authStore.isLoggedIn);
    toast.success('书签展示视图已更新');
  } catch {
    toast.error('保存书签展示视图失败');
  }
}

function exportDesktopThemeBundle() {
  try {
    const bundle = {
      schema: 'zenlink-desktop-bundle-v1',
      exportedAt: new Date().toISOString(),
      wallpaper: wallpaperStore.config,
      widgets: pluginStore.widgets,
      enabledPluginIds: pluginStore.allPlugins
        .filter((p) => pluginStore.isPluginEnabled(p.id))
        .map((p) => p.id),
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zenlink-desktop-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('已导出桌面布局与主题配置');
  } catch {
    toast.error('导出配置失败');
  }
}

async function handleImportDesktopBundle(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed || parsed.schema !== 'zenlink-desktop-bundle-v1') {
      toast.error('无效的桌面配置文件格式');
      return;
    }
    if (parsed.wallpaper && typeof parsed.wallpaper === 'object') {
      wallpaperStore.updateConfig(parsed.wallpaper);
    }
    if (Array.isArray(parsed.widgets) && parsed.widgets.length > 0) {
      pluginStore.reorderWidgets(parsed.widgets);
    }
    toast.success('已成功导入桌面布局与主题配置');
  } catch {
    toast.error('解析配置文件失败');
  }
}

const activeTab = ref<'favorites' | 'presets' | 'thirdparty' | 'custom' | 'effects'>('favorites');

const myWallpapers = computed(() => wallpaperStore.myWallpapers);

function buildPresetLibraryItem(preset: (typeof WALLPAPER_PRESETS)[number]): MyWallpaperItem {
  return {
    id: `preset:${preset.id}`,
    label: preset.name,
    mode: 'preset',
    presetId: preset.id,
    previewUrl: preset.imageUrl || undefined,
  };
}

function buildBingLibraryItem(item: { index: number; title?: string; thumbUrl?: string }): MyWallpaperItem {
  return {
    id: `bing:${item.index}`,
    label: item.title || `Bing 每日壁纸 #${item.index + 1}`,
    mode: 'bing',
    bingIndex: item.index,
    previewUrl: item.thumbUrl || `/api/settings/wallpapers/bing-image/${item.index}`,
  };
}

function buildUrlLibraryItem(url: string, label: string, mode: 'custom_url' | 'uploaded' = 'custom_url', previewUrl?: string): MyWallpaperItem {
  return {
    id: `${mode}:${url}`,
    label,
    mode,
    customUrl: url,
    previewUrl: previewUrl || url,
  };
}

function toggleLibraryItem(item: MyWallpaperItem) {
  const added = wallpaperStore.toggleInMyLibrary(item);
  toast.success(added ? `已加入我的壁纸库「${item.label}」` : `已从我的壁纸库移除「${item.label}」`);
}

function saveCurrentToFavorites() {
  const c = wallpaperStore.config;
  let item: MyWallpaperItem;
  if (c.mode === 'preset') {
    item = buildPresetLibraryItem(wallpaperStore.activePreset);
  } else if (c.mode === 'bing') {
    const bing = wallpaperStore.bingItems.find((b) => b.index === c.bingIndex);
    item = buildBingLibraryItem({ index: c.bingIndex, title: bing?.title, thumbUrl: bing?.thumbUrl });
  } else if (c.mode === 'solid') {
    item = {
      id: `solid:${c.solidColor}`,
      label: `纯色 ${c.solidColor}`,
      mode: 'solid',
      solidColor: c.solidColor,
    };
  } else {
    item = buildUrlLibraryItem(c.customUrl, '自定义高清壁纸', c.mode, wallpaperStore.activeImageUrl || c.customUrl);
  }
  const added = wallpaperStore.addToMyLibrary(item);
  if (added) {
    toast.success(`已加入我的壁纸库「${item.label}」`);
  } else {
    toast.info('当前壁纸已在我的壁纸库中');
  }
}

function applyFavorite(fav: MyWallpaperItem) {
  wallpaperStore.applyMyWallpaper(fav);
  toast.success(`已切换壁纸「${fav.label}」`);
}

function removeFavorite(id: string) {
  wallpaperStore.removeFromMyLibrary(id);
  toast.success('已从我的壁纸库移除');
}
const presetMoodFilter = ref<'all' | 'light' | 'dark'>('all');
const urlInput = ref(wallpaperStore.config.customUrl || '');
const uploading = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

// Curated public HD landscape gallery (Lorem Picsum public CDN — zero API key, 100% free)
const PICSUM_POOLS: ReadonlyArray<ReadonlyArray<{ id: number; title: string }>> = [
  [
    { id: 10, title: '松林河谷' },
    { id: 11, title: '山间碧湖' },
    { id: 13, title: '海岸礁石' },
    { id: 15, title: '林间瀑布' },
    { id: 16, title: '远洋迷雾' },
    { id: 28, title: '秋林山径' },
  ],
  [
    { id: 29, title: '雪峰云海' },
    { id: 37, title: '晨光海岸' },
    { id: 49, title: '地中海白城' },
    { id: 54, title: '高山草甸' },
    { id: 58, title: '灯塔黄昏' },
    { id: 76, title: '湖畔暮色' },
  ],
  [
    { id: 83, title: '枫叶山谷' },
    { id: 103, title: '林荫小道' },
    { id: 110, title: '草原日落' },
    { id: 116, title: '田野金光' },
    { id: 120, title: '夜空星轨' },
    { id: 128, title: '静谧湖光' },
  ],
];
const picsumBatchIdx = ref(0);
const currentPicsumList = computed(() =>
  PICSUM_POOLS[picsumBatchIdx.value % PICSUM_POOLS.length].map((item) => ({
    ...item,
    thumb: `https://picsum.photos/id/${item.id}/640/360`,
    full: `https://picsum.photos/id/${item.id}/1920/1080`,
  }))
);

function nextPicsumBatch() {
  picsumBatchIdx.value = (picsumBatchIdx.value + 1) % PICSUM_POOLS.length;
}

function selectPublicWallpaper(fullUrl: string, title: string) {
  wallpaperStore.updateConfig({ mode: 'custom_url', customUrl: fullUrl });
  toast.success(`已应用公开壁纸「${title}」`);
}

const filteredPresets = computed(() => {
  if (presetMoodFilter.value === 'all') return WALLPAPER_PRESETS;
  return WALLPAPER_PRESETS.filter((p) => p.mood === presetMoodFilter.value);
});

watch(
  () => wallpaperStore.config.customUrl,
  (v) => {
    urlInput.value = v || '';
  }
);

onMounted(() => {
  wallpaperStore.fetchBingWallpapers();
});

const NAV_ITEMS = [
  { id: 'favorites', label: '我的壁纸库', icon: Heart },
  { id: 'presets', label: '默认壁纸', icon: Sparkles },
  { id: 'thirdparty', label: '第三方壁纸', icon: ImageIcon },
  { id: 'custom', label: '上传与纯色', icon: Palette },
  { id: 'effects', label: '外观与轮换', icon: SlidersHorizontal },
] as const;

const SOLID_SWATCHES = [
  '#111318',
  '#18181b',
  '#1e293b',
  '#162421',
  '#27201c',
  '#f4f1ea',
  '#e7ecef',
  '#f0f4f8',
];

const ROTATION_MODES: Array<{ id: RotationMode; label: string }> = [
  { id: 'fixed', label: '固定当前' },
  { id: 'random_on_load', label: '每次随机' },
  { id: 'interval', label: '定时轮换' },
];

const ROTATION_INTERVALS = [
  { value: 5, label: '5 分钟' },
  { value: 15, label: '15 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 60, label: '1 小时' },
  { value: 1440, label: '每天' },
];

const APPEARANCE_MODES: Array<{ id: AppearanceMode; label: string }> = [
  { id: 'auto', label: '跟随壁纸' },
  { id: 'light', label: '浅色模式' },
  { id: 'dark', label: '深色模式' },
];

const WIDGET_RADIUS_OPTIONS: Array<{ id: WidgetRadiusMode; label: string }> = [
  { id: 'compact', label: '紧凑 (12px)' },
  { id: 'standard', label: '标准 (17px)' },
  { id: 'soft', label: '柔和 (22px)' },
];

const FONT_SCALE_OPTIONS: Array<{ id: FontScaleMode; label: string }> = [
  { id: 'sm', label: '紧凑' },
  { id: 'md', label: '标准' },
  { id: 'lg', label: '舒展' },
];

const ACCENT_PRESETS = [
  { hex: '#3b82f6', label: '海蓝' },
  { hex: '#6366f1', label: '靛蓝' },
  { hex: '#8b5cf6', label: '紫罗兰' },
  { hex: '#f43f5e', label: '珊瑚红' },
  { hex: '#f97316', label: '活力橙' },
  { hex: '#f59e0b', label: '琥珀' },
  { hex: '#10b981', label: '翠绿' },
  { hex: '#06b6d4', label: '青黛' },
];

function selectPreset(id: string) {
  wallpaperStore.updateConfig({ mode: 'preset', presetId: id });
}

function selectBing(index: number) {
  wallpaperStore.updateConfig({ mode: 'bing', bingIndex: index });
}

function formatBingDate(raw?: string): string {
  const s = (raw || '').trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s;
}

function selectSolid(color: string) {
  wallpaperStore.updateConfig({ mode: 'solid', solidColor: color });
}

function applyCustomUrl() {
  const val = urlInput.value.trim();
  if (!val) {
    toast.warning('请输入图片 URL');
    return;
  }
  if (!/^https?:\/\//i.test(val) && !(val.startsWith('/') && !val.startsWith('//'))) {
    toast.error('仅支持 http(s):// 图片链接或站内图片路径');
    return;
  }
  wallpaperStore.updateConfig({ mode: 'custom_url', customUrl: val });
  wallpaperStore.addToMyLibrary(buildUrlLibraryItem(val, '自定义外链壁纸', 'custom_url', val));
  toast.success('已应用并加入「我的壁纸库」');
}

async function handleFileUpload(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    toast.error('请选择图片文件 (PNG / JPG / WebP / GIF)');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    toast.error('壁纸大小不能超过 10MB');
    return;
  }
  const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 20) || '本地上传壁纸';
  uploading.value = true;
  try {
    if (authStore.isLoggedIn) {
      const { data } = await settingsApi.uploadWallpaper(file);
      if (data?.url) {
        urlInput.value = data.url;
        wallpaperStore.updateConfig({ mode: 'uploaded', customUrl: data.url });
        wallpaperStore.addToMyLibrary(buildUrlLibraryItem(data.url, cleanName, 'uploaded', data.url));
        toast.success('壁纸已上传并加入「我的壁纸库」');
        return;
      }
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.warning('未登录状态下本地壁纸请小于 2MB，或登录后上传高清壁纸');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result) {
        urlInput.value = result;
        wallpaperStore.updateConfig({ mode: 'uploaded', customUrl: result }, false);
        wallpaperStore.addToMyLibrary(buildUrlLibraryItem(result, cleanName, 'uploaded', result));
        toast.success('已应用并加入「我的壁纸库」');
      }
    };
    reader.readAsDataURL(file);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '上传壁纸失败');
  } finally {
    uploading.value = false;
  }
}

function handleRotateNow() {
  const ok = wallpaperStore.rotateWallpaper(true);
  if (ok) {
    toast.success('已从「我的壁纸库」随机切换壁纸');
  } else {
    toast.info('我的壁纸库为空，请先收藏或上传壁纸到壁纸库');
  }
}

function resetAll() {
  wallpaperStore.resetConfig();
  toast.success('已恢复默认壁纸与外观');
}

let sliderRafId = 0;
let pendingSliderPatch: Partial<{ blur: number; overlayOpacity: number; glassOpacity: number }> = {};

function onSliderPreview(key: 'blur' | 'overlayOpacity' | 'glassOpacity', raw: string) {
  pendingSliderPatch[key] = Number(raw);
  if (!sliderRafId) {
    sliderRafId = requestAnimationFrame(() => {
      sliderRafId = 0;
      const patch = pendingSliderPatch;
      pendingSliderPatch = {};
      wallpaperStore.updateConfig(patch, false);
    });
  }
}

function onSliderCommit(key: 'blur' | 'overlayOpacity' | 'glassOpacity', raw: string) {
  if (sliderRafId) {
    cancelAnimationFrame(sliderRafId);
    sliderRafId = 0;
    pendingSliderPatch = {};
  }
  wallpaperStore.updateConfig({ [key]: Number(raw) }, true);
}

onUnmounted(() => {
  if (sliderRafId) {
    cancelAnimationFrame(sliderRafId);
    sliderRafId = 0;
  }
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col md:flex-row overflow-hidden">
    <!-- Left Navigation Sidebar (Desktop) / Compact Top Strip (Mobile) -->
    <aside
      class="w-full md:w-52 lg:w-56 border-b md:border-b-0 md:border-r flex flex-col shrink-0 overflow-hidden"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <!-- Navigation Strip -->
      <div class="flex md:hidden items-center justify-end gap-1.5 px-2.5 pt-2 shrink-0">
        <button
          type="button"
          class="size-8 rounded-xl bg-primary text-primary-foreground inline-flex items-center justify-center hover:opacity-90 transition-opacity cursor-pointer"
          title="随机换一张"
          @click="handleRotateNow"
        >
          <Shuffle class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-8 rounded-xl border text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] inline-flex items-center justify-center transition-colors cursor-pointer"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          title="恢复默认"
          @click="resetAll"
        >
          <RotateCcw class="size-3.5" />
        </button>
      </div>

      <nav class="flex md:flex-col items-center md:items-stretch gap-1 md:gap-0.5 overflow-x-auto md:overflow-y-auto px-2.5 md:px-2 py-2 md:py-3 scrollbar-none md:flex-1">
        <button
          v-for="item in NAV_ITEMS"
          :key="item.id"
          type="button"
          class="shrink-0 md:shrink md:w-full flex items-center gap-2 md:gap-2.5 px-3 py-1.5 md:py-2 rounded-full md:rounded-xl text-xs transition-colors cursor-pointer text-left whitespace-nowrap"
          :class="
            activeTab === item.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:bg-foreground/[0.06]'
          "
          @click="activeTab = item.id"
        >
          <component :is="item.icon" class="size-3.5 shrink-0 opacity-85" />
          <span class="truncate">{{ item.label }}</span>
        </button>
      </nav>

      <div
        class="hidden md:block p-3 border-t space-y-1.5 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <button
          type="button"
          class="w-full h-8 px-3 rounded-xl bg-primary text-primary-foreground text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer"
          @click="handleRotateNow"
        >
          <Shuffle class="size-3.5" />
          <span>随机换一张</span>
        </button>
        <button
          type="button"
          class="w-full h-8 px-3 rounded-xl border text-xs text-foreground/85 hover:bg-foreground/[0.06] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          @click="saveCurrentToFavorites"
        >
          <Heart class="size-3.5 text-rose-500" />
          <span>收藏当前壁纸</span>
        </button>
        <button
          type="button"
          class="w-full h-8 px-3 rounded-xl border text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          @click="resetAll"
        >
          <RotateCcw class="size-3.5" />
          <span>恢复默认</span>
        </button>
      </div>
    </aside>

    <!-- Right Gallery & Controls Workspace -->
    <section class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-6 space-y-5">
      <!-- TAB 2: 第三方壁纸库（Bing 每日 + Picsum 公开高清风景图库） -->
      <template v-if="activeTab === 'thirdparty'">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-semibold text-foreground m-0">Bing 每日高清壁纸</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5">来自必应官方每日精选，切换后自动适配界面色彩</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            class="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
            :disabled="wallpaperStore.loadingBing"
            @click="wallpaperStore.fetchBingWallpapers(true)"
          >
            <RefreshCw class="size-3" :class="{ 'animate-spin': wallpaperStore.loadingBing }" />
            <span>刷新</span>
          </Button>
        </div>

        <div
          v-if="wallpaperStore.loadingBing && wallpaperStore.bingItems.length === 0"
          class="py-16 flex items-center justify-center gap-2 text-xs text-muted-foreground"
        >
          <Loader2 class="size-4 animate-spin" />
          <span>正在加载 Bing 每日壁纸...</span>
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div
              v-for="item in wallpaperStore.bingItems"
              :key="item.index"
              role="button"
              tabindex="0"
              class="group relative h-32 rounded-2xl overflow-hidden border text-left transition-all active:scale-[0.985] cursor-pointer"
              :aria-label="`选择 Bing 壁纸 ${item.title || item.index + 1}`"
              :class="
                wallpaperStore.config.mode === 'bing' && wallpaperStore.config.bingIndex === item.index
                  ? 'border-primary ring-2 ring-primary/35'
                  : 'border-border/70 hover:border-foreground/40'
              "
              @click="selectBing(item.index)"
            >
              <img
                :src="item.thumbUrl"
                :alt="item.title"
                class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                loading="lazy"
              />
              <button
                type="button"
                class="absolute top-2 left-2 z-20 size-7 rounded-full backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
                :class="
                  wallpaperStore.isInMyLibrary(`bing:${item.index}`)
                    ? 'bg-rose-500 text-white shadow'
                    : 'bg-black/45 text-white/85 hover:bg-black/65 opacity-85 sm:opacity-0 sm:group-hover:opacity-100'
                "
                :title="wallpaperStore.isInMyLibrary(`bing:${item.index}`) ? '移出我的壁纸库' : '加入我的壁纸库'"
                @click.stop="toggleLibraryItem(buildBingLibraryItem(item))"
              >
                <Heart class="size-3.5" :class="wallpaperStore.isInMyLibrary(`bing:${item.index}`) ? 'fill-current' : ''" />
              </button>
              <div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-2.5 pt-6">
                <div class="text-xs font-medium text-white truncate">{{ item.title || `Bing #${item.index + 1}` }}</div>
                <div v-if="item.date" class="text-[10px] text-white/70 font-mono tabular-nums">{{ formatBingDate(item.date) }}</div>
              </div>
              <span
                v-if="wallpaperStore.config.mode === 'bing' && wallpaperStore.config.bingIndex === item.index"
                class="absolute top-2 right-2 size-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow"
              >
                <Check class="size-3" />
              </span>
            </div>
        </div>
        <!-- Picsum 公开高清图库 -->
        <div class="pt-3 border-t space-y-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-semibold text-foreground m-0">Picsum 公开高清图库</h3>
              <p class="text-xs text-muted-foreground m-0 mt-0.5">免登录直连公开摄影壁纸库，点击即可设为桌面背景</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
              @click="nextPicsumBatch"
            >
              <Shuffle class="size-3" />
              <span>换一批</span>
            </Button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <div
              v-for="item in currentPicsumList"
              :key="item.id"
              role="button"
              tabindex="0"
              class="group relative aspect-video rounded-2xl overflow-hidden border text-left transition-all cursor-pointer bg-muted/40"
              :class="
                wallpaperStore.config.mode === 'custom_url' && wallpaperStore.config.customUrl === item.full
                  ? 'border-primary ring-2 ring-primary/35'
                  : 'border-border/70 hover:border-foreground/40'
              "
              @click="selectPublicWallpaper(item.full, item.title)"
            >
              <img
                :src="item.thumb"
                :alt="item.title"
                loading="lazy"
                decoding="async"
                class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
              />
              <button
                type="button"
                class="absolute top-2 left-2 z-20 size-7 rounded-full backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
                :class="
                  wallpaperStore.isInMyLibrary(`custom_url:${item.full}`)
                    ? 'bg-rose-500 text-white shadow'
                    : 'bg-black/45 text-white/85 hover:bg-black/65 opacity-85 sm:opacity-0 sm:group-hover:opacity-100'
                "
                :title="wallpaperStore.isInMyLibrary(`custom_url:${item.full}`) ? '移出我的壁纸库' : '加入我的壁纸库'"
                @click.stop="toggleLibraryItem(buildUrlLibraryItem(item.full, item.title, 'custom_url', item.thumb))"
              >
                <Heart class="size-3.5" :class="wallpaperStore.isInMyLibrary(`custom_url:${item.full}`) ? 'fill-current' : ''" />
              </button>
              <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
              <div class="absolute inset-x-0 bottom-0 p-3 flex items-end justify-between gap-2">
                <div class="text-xs font-semibold text-white truncate">{{ item.title }}</div>
                <span
                  v-if="wallpaperStore.config.mode === 'custom_url' && wallpaperStore.config.customUrl === item.full"
                  class="size-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 shadow"
                >
                  <Check class="size-3" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- TAB 1: 默认壁纸 -->
      <template v-else-if="activeTab === 'presets'">
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h3 class="text-sm font-semibold text-foreground m-0">默认高清壁纸库</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5">内置 {{ WALLPAPER_PRESETS.length }} 张 16:9 高清自然风光与极简质感壁纸，零外链即点即用</p>
          </div>
          <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] shrink-0">
            <button
              v-for="m in [
                { id: 'all', label: '全部' },
                { id: 'light', label: '浅色' },
                { id: 'dark', label: '深色' },
              ]"
              :key="m.id"
              type="button"
              class="h-6 px-2.5 rounded-full text-[11px] font-medium transition-all cursor-pointer"
              :class="
                presetMoodFilter === m.id
                  ? 'bg-card text-foreground shadow-xs font-semibold'
                  : 'text-muted-foreground hover:text-foreground'
              "
              @click="presetMoodFilter = m.id as 'all' | 'light' | 'dark'"
            >
              {{ m.label }}
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div
            v-for="preset in filteredPresets"
            :key="preset.id"
            role="button"
            tabindex="0"
            class="group relative h-28 rounded-2xl overflow-hidden border text-left p-3.5 flex flex-col justify-between transition-all cursor-pointer"
            :class="
              wallpaperStore.config.mode === 'preset' && wallpaperStore.config.presetId === preset.id
                ? 'border-primary ring-2 ring-primary/35'
                : 'border-border/70 hover:border-foreground/40'
            "
            :style="{ background: preset.previewBg }"
            @click="selectPreset(preset.id)"
          >
            <img
              v-if="preset.imageUrl"
              :src="preset.imageUrl"
              alt=""
              loading="lazy"
              decoding="async"
              class="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
            <div
              v-if="preset.imageUrl"
              class="absolute inset-0"
              :class="
                preset.mood === 'light'
                  ? 'bg-gradient-to-t from-white/75 via-white/20 to-transparent'
                  : 'bg-gradient-to-t from-black/70 via-black/15 to-transparent'
              "
            />
            <div class="relative z-10 flex items-center justify-between gap-2">
              <button
                type="button"
                class="size-6 rounded-full backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
                :class="
                  wallpaperStore.isInMyLibrary(`preset:${preset.id}`)
                    ? 'bg-rose-500 text-white shadow'
                    : preset.mood === 'light'
                      ? 'bg-white/75 text-zinc-700 hover:bg-white opacity-85 sm:opacity-0 sm:group-hover:opacity-100'
                      : 'bg-black/40 text-white/90 hover:bg-black/60 opacity-85 sm:opacity-0 sm:group-hover:opacity-100'
                "
                :title="wallpaperStore.isInMyLibrary(`preset:${preset.id}`) ? '移出我的壁纸库' : '加入我的壁纸库'"
                @click.stop="toggleLibraryItem(buildPresetLibraryItem(preset))"
              >
                <Heart class="size-3" :class="wallpaperStore.isInMyLibrary(`preset:${preset.id}`) ? 'fill-current' : ''" />
              </button>
              <span
                v-if="wallpaperStore.config.mode === 'preset' && wallpaperStore.config.presetId === preset.id"
                class="size-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow"
              >
                <Check class="size-3" />
              </span>
            </div>
            <div class="relative z-10">
              <div class="text-sm font-semibold" :class="preset.mood === 'light' ? 'text-zinc-900' : 'text-white'">
                {{ preset.name }}
              </div>
              <div class="text-[11px] opacity-85" :class="preset.mood === 'light' ? 'text-zinc-700' : 'text-white/85'">
                {{ preset.subtitle }}
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- TAB: 我的壁纸库（收藏与上传的壁纸均在此管理，轮换仅在此库内进行） -->
      <template v-else-if="activeTab === 'favorites'">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 class="text-sm font-semibold text-foreground m-0">
              我的壁纸库
              <span class="text-xs font-mono text-muted-foreground ml-1">({{ myWallpapers.length }})</span>
            </h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5">
              开启随机或定时轮换时，仅在「我的壁纸库」内的壁纸之间切换
            </p>
          </div>
          <div class="flex items-center gap-1.5">
            <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs gap-1.5 cursor-pointer" @click="saveCurrentToFavorites">
              <Heart class="size-3.5 text-rose-500" />
              <span>收藏当前</span>
            </Button>
            <Button size="sm" class="h-7 px-2.5 text-xs gap-1.5 cursor-pointer" @click="activeTab = 'custom'">
              <Upload class="size-3.5" />
              <span>上传壁纸</span>
            </Button>
          </div>
        </div>

        <div
          v-if="myWallpapers.length === 0"
          class="py-16 px-4 text-center text-xs text-muted-foreground rounded-2xl border border-dashed space-y-3"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div>我的壁纸库还是空的</div>
          <div class="text-[11px] opacity-80">可在「默认壁纸 / 第三方壁纸」点击卡片左上角红心加入，或直接上传本地壁纸</div>
          <div class="flex items-center justify-center gap-2 pt-1">
            <Button size="sm" variant="outline" class="h-7 text-xs cursor-pointer" @click="activeTab = 'presets'">去挑选默认壁纸</Button>
            <Button size="sm" variant="outline" class="h-7 text-xs cursor-pointer" @click="activeTab = 'thirdparty'">逛逛第三方图库</Button>
          </div>
        </div>

        <div v-else class="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div
            v-for="fav in myWallpapers"
            :key="fav.id"
            class="group relative h-32 rounded-2xl overflow-hidden border cursor-pointer flex flex-col justify-end p-3 transition-transform hover:-translate-y-0.5"
            :style="{
              borderColor: 'var(--zen-glass-border)',
              backgroundColor: fav.mode === 'solid' ? fav.solidColor : '#18181b',
            }"
            @click="applyFavorite(fav)"
          >
            <img
              v-if="fav.previewUrl"
              :src="fav.previewUrl"
              :alt="fav.label"
              class="absolute inset-0 w-full h-full object-cover"
              loading="lazy"
            />
            <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
            <button
              type="button"
              class="absolute top-2 right-2 z-20 size-6 rounded-full bg-black/50 hover:bg-rose-500 text-white flex items-center justify-center opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
              title="移出我的壁纸库"
              @click.stop="removeFavorite(fav.id)"
            >
              <Trash2 class="size-3" />
            </button>
            <div class="relative z-10 text-xs font-semibold text-white truncate">{{ fav.label }}</div>
          </div>
        </div>
      </template>

      <!-- TAB 3: 纯色与上传 -->
      <template v-else-if="activeTab === 'custom'">
        <div
          class="rounded-2xl border p-4 space-y-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="text-xs font-semibold text-foreground">上传本地图片或输入直链</div>
          <div class="flex items-center gap-2">
            <div class="relative flex-1">
              <Input
                v-model="urlInput"
                placeholder="输入壁纸图片链接 (https://...)"
                class="h-8 text-xs pr-7"
                @keyup.enter="applyCustomUrl"
              />
              <button
                v-if="urlInput"
                type="button"
                aria-label="清空链接"
                class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                @click="urlInput = ''"
              >
                <X class="size-2.5" />
              </button>
            </div>
            <Button size="sm" variant="outline" class="h-8 px-3 text-xs shrink-0" @click="applyCustomUrl">
              <Link2 class="size-3.5 mr-1" />
              应用
            </Button>
          </div>
          <div>
            <input ref="fileInputRef" type="file" accept="image/*" class="hidden" @change="handleFileUpload" />
            <Button
              size="sm"
              variant="secondary"
              class="h-8 text-xs"
              :disabled="uploading"
              @click="fileInputRef?.click()"
            >
              <Loader2 v-if="uploading" class="size-3.5 mr-1.5 animate-spin" />
              <Upload v-else class="size-3.5 mr-1.5" />
              {{ uploading ? '正在上传...' : '上传本地高清壁纸' }}
            </Button>
          </div>
        </div>

        <div
          class="rounded-2xl border p-4 space-y-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="text-xs font-semibold text-foreground">纯色极简画布</div>
          <div class="flex items-center gap-2.5 flex-wrap p-1">
            <button
              v-for="sw in SOLID_SWATCHES"
              :key="sw"
              type="button"
              class="size-9 rounded-xl border transition-transform hover:scale-105 cursor-pointer flex items-center justify-center shadow-xs"
              :class="
                wallpaperStore.config.mode === 'solid' && wallpaperStore.config.solidColor.toLowerCase() === sw
                  ? 'border-primary ring-2 ring-primary/40'
                  : 'border-black/15 dark:border-white/20'
              "
              :style="{ backgroundColor: sw }"
              @click="selectSolid(sw)"
            >
              <Check
                v-if="wallpaperStore.config.mode === 'solid' && wallpaperStore.config.solidColor.toLowerCase() === sw"
                class="size-4"
                :class="sw.startsWith('#f') || sw.startsWith('#e') ? 'text-zinc-900' : 'text-white'"
              />
            </button>
            <label class="h-9 px-3 rounded-xl border border-border bg-background/60 inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="color"
                :value="wallpaperStore.config.solidColor"
                class="size-4 border-0 bg-transparent p-0 cursor-pointer"
                @input="(e) => selectSolid((e.target as HTMLInputElement).value)"
              />
              <span>自定义色</span>
            </label>
          </div>
        </div>
      </template>

      <!-- TAB 4: 外观与效果 -->
      <template v-else>
        <!-- 外观明暗、强调色、圆角与字号 -->
        <div
          class="rounded-2xl border p-4 space-y-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="space-y-2">
            <div class="text-xs font-semibold text-foreground">外观明暗模式</div>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="am in APPEARANCE_MODES"
                :key="am.id"
                type="button"
                class="h-8 rounded-xl text-xs font-medium border transition-colors cursor-pointer"
                :class="
                  wallpaperStore.config.appearanceMode === am.id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                "
                @click="wallpaperStore.updateConfig({ appearanceMode: am.id })"
              >
                {{ am.label }}
              </button>
            </div>
          </div>

          <div class="space-y-2 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-foreground">主题强调色</span>
              <span class="text-[11px] font-mono text-muted-foreground">
                {{ wallpaperStore.config.accentColor || '#3b82f6' }}
              </span>
            </div>
            <div class="flex items-center flex-wrap gap-2 p-1">
              <button
                v-for="ap in ACCENT_PRESETS"
                :key="ap.label"
                type="button"
                class="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border transition-all cursor-pointer"
                :class="
                  wallpaperStore.config.accentColor === ap.hex
                    ? 'border-primary bg-primary/15 text-primary'
                    : 'border-border/70 bg-foreground/[0.04] text-foreground/85 hover:bg-foreground/[0.08]'
                "
                @click="wallpaperStore.updateConfig({ accentColor: ap.hex })"
              >
                <span
                  v-if="ap.hex"
                  class="size-3 rounded-full shrink-0 border border-white/25"
                  :style="{ backgroundColor: ap.hex }"
                />
                <span>{{ ap.label }}</span>
              </button>
              <label class="h-7 px-2.5 rounded-full border border-border/70 bg-foreground/[0.04] hover:bg-foreground/[0.08] inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer transition-colors">
                <input
                  type="color"
                  :value="wallpaperStore.config.accentColor || '#3b82f6'"
                  class="size-3.5 border-0 bg-transparent p-0 cursor-pointer"
                  @input="(e) => wallpaperStore.updateConfig({ accentColor: (e.target as HTMLInputElement).value })"
                />
                <span>自定义</span>
              </label>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="space-y-2">
              <div class="text-xs font-semibold text-foreground">组件圆角风格</div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="rd in WIDGET_RADIUS_OPTIONS"
                  :key="rd.id"
                  type="button"
                  class="h-8 px-1.5 rounded-xl text-[11px] font-medium border transition-colors cursor-pointer truncate"
                  :class="
                    wallpaperStore.config.widgetRadius === rd.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ widgetRadius: rd.id })"
                >
                  {{ rd.label.split(' ')[0] }}
                </button>
              </div>
            </div>

            <div class="space-y-2">
              <div class="text-xs font-semibold text-foreground">全局字体缩放</div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="fs in FONT_SCALE_OPTIONS"
                  :key="fs.id"
                  type="button"
                  class="h-8 px-1.5 rounded-xl text-[11px] font-medium border transition-colors cursor-pointer"
                  :class="
                    wallpaperStore.config.fontScale === fs.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ fontScale: fs.id })"
                >
                  {{ fs.label }}
                </button>
              </div>
            </div>
          </div>

          <div class="space-y-2 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="flex items-center justify-between gap-2">
              <div class="text-xs font-semibold text-foreground">壁纸轮换模式</div>
              <button
                type="button"
                class="text-[11px] text-primary hover:underline cursor-pointer"
                @click="activeTab = 'favorites'"
              >
                仅在「我的壁纸库」轮换（{{ myWallpapers.length }} 张）
              </button>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="rm in ROTATION_MODES"
                :key="rm.id"
                type="button"
                class="h-8 rounded-xl text-xs font-medium border transition-colors cursor-pointer"
                :class="
                  wallpaperStore.config.rotationMode === rm.id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                "
                @click="wallpaperStore.updateConfig({ rotationMode: rm.id })"
              >
                {{ rm.label }}
              </button>
            </div>
          </div>

          <div v-if="wallpaperStore.config.rotationMode === 'interval'" class="space-y-3 pt-1">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="text-xs text-muted-foreground">轮换间隔</span>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="iv in ROTATION_INTERVALS"
                  :key="iv.value"
                  type="button"
                  class="px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition-colors"
                  :class="
                    wallpaperStore.config.rotationIntervalMinutes === iv.value
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 text-muted-foreground hover:text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ rotationIntervalMinutes: iv.value })"
                >
                  {{ iv.label }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div
          class="rounded-2xl border p-4 space-y-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">壁纸柔和模糊</span>
              <div class="flex items-center gap-2">
                <button
                  v-if="wallpaperStore.config.blur > 0"
                  type="button"
                  class="text-[10px] text-primary hover:underline cursor-pointer"
                  @click="onSliderCommit('blur', '0')"
                >
                  归零
                </button>
                <span class="font-mono tabular-nums text-foreground">{{ wallpaperStore.config.blur }}px</span>
              </div>
            </div>
            <Slider
              :model-value="[wallpaperStore.config.blur]"
              :min="0"
              :max="24"
              :step="1"
              class="py-1 cursor-pointer"
              @update:model-value="(v) => v && onSliderPreview('blur', String(v[0]))"
              @value-commit="(v) => v && onSliderCommit('blur', String(v[0]))"
            />
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">暗色压暗遮罩（降低遮罩可增强浅色壁纸通透感）</span>
              <div class="flex items-center gap-2">
                <button
                  v-if="wallpaperStore.config.overlayOpacity > 0"
                  type="button"
                  class="text-[10px] text-primary hover:underline cursor-pointer"
                  @click="onSliderCommit('overlayOpacity', '0')"
                >
                  归零
                </button>
                <span class="font-mono tabular-nums text-foreground">{{ wallpaperStore.config.overlayOpacity }}%</span>
              </div>
            </div>
            <Slider
              :model-value="[wallpaperStore.config.overlayOpacity]"
              :min="0"
              :max="75"
              :step="1"
              class="py-1 cursor-pointer"
              @update:model-value="(v) => v && onSliderPreview('overlayOpacity', String(v[0]))"
              @value-commit="(v) => v && onSliderCommit('overlayOpacity', String(v[0]))"
            />
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">窗口与组件不透明度（调低可增强毛玻璃通透感）</span>
              <div class="flex items-center gap-2">
                <button
                  v-if="wallpaperStore.config.glassOpacity !== 94"
                  type="button"
                  class="text-[10px] text-primary hover:underline cursor-pointer"
                  @click="onSliderCommit('glassOpacity', '94')"
                >
                  默认
                </button>
                <span class="font-mono tabular-nums text-foreground">{{ wallpaperStore.config.glassOpacity }}%</span>
              </div>
            </div>
            <Slider
              :model-value="[wallpaperStore.config.glassOpacity]"
              :min="60"
              :max="100"
              :step="1"
              class="py-1 cursor-pointer"
              @update:model-value="(v) => v && onSliderPreview('glassOpacity', String(v[0]))"
              @value-commit="(v) => v && onSliderCommit('glassOpacity', String(v[0]))"
            />
          </div>
        </div>

        <!-- 书签展示视图（系统级界面样式） -->
        <div
          class="rounded-2xl border p-4 space-y-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div>
            <div class="text-xs font-semibold text-foreground">书签展示视图</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">
              控制网址导航页的书签排版密度，即时生效
            </div>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="bm in BOOKMARK_VIEW_MODES"
              :key="bm.value"
              type="button"
              class="p-2.5 rounded-xl border text-left transition-all cursor-pointer"
              :class="
                siteStore.bookmarkViewMode === bm.value
                  ? 'border-primary bg-primary/[0.08]'
                  : 'border-border/80 hover:bg-foreground/[0.04]'
              "
              @click="handleSelectBookmarkViewMode(bm.value)"
            >
              <div class="text-xs font-semibold text-foreground">{{ bm.label }}</div>
              <div class="text-[10px] text-muted-foreground mt-0.5 leading-snug">{{ bm.desc }}</div>
            </button>
          </div>
        </div>

        <!-- 桌面主题与排版配置导入/导出 -->
        <div
          class="rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="min-w-0">
            <div class="text-xs font-semibold text-foreground">桌面配置备份与迁移</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">
              导出或恢复当前壁纸主题、配色与桌面插件排版（访客与管理员均可用）
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <input
              ref="backupImportRef"
              type="file"
              accept="application/json,.json"
              class="hidden"
              @change="handleImportDesktopBundle"
            />
            <Button size="sm" variant="outline" class="h-8 px-3 text-xs" @click="exportDesktopThemeBundle">
              <Download class="size-3.5 mr-1" />
              导出 JSON
            </Button>
            <Button size="sm" variant="secondary" class="h-8 px-3 text-xs" @click="backupImportRef?.click()">
              <Upload class="size-3.5 mr-1" />
              导入恢复
            </Button>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>
