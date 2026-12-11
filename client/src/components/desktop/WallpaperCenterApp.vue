<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import {
  Image as ImageIcon,
  Sparkles,
  Palette,
  SlidersHorizontal,
  Clock3,
  LayoutGrid,
  Grid3x3,
  List,
  Square,
  Upload,
  Check,
  RotateCcw,
  Loader2,
  Link2,
  Shuffle,
  RefreshCw,
  X,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { settingsApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { usePluginStore } from '@/stores/plugins';
import {
  useWallpaperStore,
  WALLPAPER_PRESETS,
  type HomeBookmarkStyle,
  type RotationMode,
  type RotationSource,
  type ClockStyle,
  type ClockSize,
  type SearchStyle,
  type SearchWidth,
} from '@/stores/wallpaper';

const authStore = useAuthStore();
const wallpaperStore = useWallpaperStore();
const pluginStore = usePluginStore();

const activeTab = ref<'bing' | 'presets' | 'custom' | 'effects' | 'widgets'>('bing');
const presetMoodFilter = ref<'all' | 'light' | 'dark'>('all');
const urlInput = ref(wallpaperStore.config.customUrl || '');
const uploading = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

const filteredPresets = computed(() => {
  if (presetMoodFilter.value === 'all') return WALLPAPER_PRESETS;
  return WALLPAPER_PRESETS.filter((p) => p.mood === presetMoodFilter.value);
});

const activeModeBadge = computed(() => {
  const m = wallpaperStore.config.mode;
  if (m === 'bing') return 'Bing 每日';
  if (m === 'preset') return '质感库';
  if (m === 'solid') return '纯色画布';
  return '自定义壁纸';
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
  { id: 'bing', label: 'Bing 每日壁纸', icon: ImageIcon },
  { id: 'presets', label: '精选质感库', icon: Sparkles },
  { id: 'custom', label: '纯色与上传', icon: Palette },
  { id: 'effects', label: '轮换与自适应', icon: SlidersHorizontal },
  { id: 'widgets', label: '时钟与导航样式', icon: Clock3 },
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

const BOOKMARK_STYLES: Array<{ id: HomeBookmarkStyle; label: string; icon: any }> = [
  { id: 'icons', label: '图标瓷砖', icon: LayoutGrid },
  { id: 'cards', label: '毛玻璃卡', icon: Square },
  { id: 'compact', label: '紧凑网格', icon: Grid3x3 },
  { id: 'list', label: '极简列表', icon: List },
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

const ROTATION_SOURCES: Array<{ id: RotationSource; label: string }> = [
  { id: 'all', label: '全部壁纸库' },
  { id: 'bing', label: '仅 Bing 每日' },
  { id: 'presets', label: '仅质感预设' },
];

const CLOCK_STYLES: Array<{ id: ClockStyle; label: string; desc: string }> = [
  { id: 'classic', label: '极简细体', desc: '轻盈瑞士风' },
  { id: 'editorial', label: '现代粗体', desc: '紧凑视觉重心' },
  { id: 'mono', label: '极客等宽', desc: '机械数字感' },
  { id: 'split', label: '横向分栏', desc: '时间日期并排' },
];

const CLOCK_SIZES: Array<{ id: ClockSize; label: string }> = [
  { id: 'sm', label: '小' },
  { id: 'md', label: '中' },
  { id: 'lg', label: '大' },
];

const SEARCH_STYLES: Array<{ id: SearchStyle; label: string }> = [
  { id: 'pill', label: '胶囊流线' },
  { id: 'rounded', label: '现代圆角' },
  { id: 'minimal', label: '极简线条' },
];

const SEARCH_WIDTHS: Array<{ id: SearchWidth; label: string }> = [
  { id: 'compact', label: '紧凑' },
  { id: 'normal', label: '标准' },
  { id: 'wide', label: '宽屏' },
];

const clockWidget = computed(() => pluginStore.widgets.find((w) => w.pluginId === 'desktop-clock'));
const searchWidget = computed(() => pluginStore.widgets.find((w) => w.pluginId === 'desktop-search'));

function updateClockStyle(patch: Record<string, any>) {
  wallpaperStore.updateConfig(patch);
  if (clockWidget.value) {
    pluginStore.updateWidgetConfig(clockWidget.value.id, patch);
  }
}

function updateSearchStyle(patch: Record<string, any>) {
  wallpaperStore.updateConfig(patch);
  if (searchWidget.value) {
    pluginStore.updateWidgetConfig(searchWidget.value.id, patch);
  }
}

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
  toast.success('已应用自定义壁纸');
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
  uploading.value = true;
  try {
    if (authStore.isLoggedIn) {
      const { data } = await settingsApi.uploadWallpaper(file);
      if (data?.url) {
        urlInput.value = data.url;
        wallpaperStore.updateConfig({ mode: 'uploaded', customUrl: data.url });
        toast.success('壁纸已上传并同步保存');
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
        toast.success('已应用本地预览壁纸');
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
  wallpaperStore.rotateWallpaper(true);
  toast.success('已随机切换壁纸并重新自适应配色');
}

function resetAll() {
  wallpaperStore.resetConfig();
  toast.success('已恢复默认壁纸与外观');
}

let sliderRafId = 0;
let pendingSliderPatch: Partial<{ blur: number; overlayOpacity: number }> = {};

function onSliderPreview(key: 'blur' | 'overlayOpacity', raw: string) {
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

function onSliderCommit(key: 'blur' | 'overlayOpacity', raw: string) {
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
      <!-- Live Adaptive Palette Status Pill + Mobile Quick Actions -->
      <div class="p-2.5 md:p-3.5 md:pb-2 flex md:block items-center justify-between gap-2 shrink-0">
        <div
          class="rounded-xl border px-2.5 py-1.5 md:p-2.5 flex items-center gap-2 md:gap-2.5 min-w-0 flex-1"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <span
            class="size-6 md:size-7 rounded-lg shrink-0 border border-white/25 shadow-sm"
            :style="{ backgroundColor: wallpaperStore.activePalette.accentHex }"
          />
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="text-[11px] font-semibold text-foreground truncate">
                {{ wallpaperStore.isLightWallpaper ? '浅色自适应' : '深色自适应' }}
              </span>
              <span class="text-[9px] px-1.5 py-0.5 rounded-full bg-primary/12 text-primary font-medium shrink-0">
                {{ activeModeBadge }}
              </span>
            </div>
            <div class="text-[10px] text-muted-foreground font-mono tabular-nums truncate">
              色相 {{ wallpaperStore.activePalette.hue }}° · {{ wallpaperStore.activePalette.accentHex }}
            </div>
          </div>
        </div>
        <div class="flex md:hidden items-center gap-1.5 shrink-0">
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
      </div>

      <nav class="flex md:flex-col items-center md:items-stretch gap-1 md:gap-0.5 overflow-x-auto md:overflow-y-auto px-2.5 md:px-2 pb-2.5 md:py-1 scrollbar-none md:flex-1">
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
      <!-- TAB 1: Bing 每日壁纸 -->
      <template v-if="activeTab === 'bing'">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-semibold text-foreground m-0">Bing 每日高清壁纸</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5">切换壁纸后，全站主题色与组件玻璃会自动重新取色适配</p>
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
            <button
              v-for="item in wallpaperStore.bingItems"
              :key="item.index"
              type="button"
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
          </button>
        </div>
      </template>

      <!-- TAB 2: 精选质感壁纸库 -->
      <template v-else-if="activeTab === 'presets'">
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h3 class="text-sm font-semibold text-foreground m-0">精选低饱和质感壁纸</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5">包含浅色纸感与深色沉浸多套方案，组件自动匹配浅/深色系与强调色</p>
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
          <button
            v-for="preset in filteredPresets"
            :key="preset.id"
            type="button"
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
              <span
                class="text-[10px] px-2 py-0.5 rounded-full font-medium backdrop-blur-sm"
                :class="preset.mood === 'light' ? 'bg-white/70 text-zinc-900' : 'bg-black/35 text-white'"
              >
                {{ preset.mood === 'light' ? '浅色自适应' : '深色自适应' }}
              </span>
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
          </button>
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
          <div class="flex items-center gap-2.5 flex-wrap">
            <button
              v-for="sw in SOLID_SWATCHES"
              :key="sw"
              type="button"
              class="size-9 rounded-xl border transition-transform hover:scale-105 cursor-pointer flex items-center justify-center"
              :class="
                wallpaperStore.config.mode === 'solid' && wallpaperStore.config.solidColor.toLowerCase() === sw
                  ? 'border-primary ring-2 ring-primary/35'
                  : 'border-border'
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

      <!-- TAB 4: 轮换与画面自适应 -->
      <template v-else-if="activeTab === 'effects'">
        <div
          class="rounded-2xl border p-4 space-y-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center justify-between">
            <div>
              <div class="text-xs font-semibold text-foreground">组件与窗口跟随壁纸自适应配色</div>
              <div class="text-[11px] text-muted-foreground mt-0.5">实时提取壁纸主色相与明暗，全站自动协调换肤</div>
            </div>
            <Switch
              :checked="wallpaperStore.config.adaptiveColor"
              @update:checked="(v: boolean) => wallpaperStore.updateConfig({ adaptiveColor: v })"
            />
          </div>

          <div class="space-y-2 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="text-xs font-semibold text-foreground">壁纸轮换模式</div>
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

          <div v-if="wallpaperStore.config.rotationMode !== 'fixed'" class="space-y-3 pt-1">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="text-xs text-muted-foreground">轮换壁纸来源</span>
              <div class="flex items-center gap-1.5">
                <button
                  v-for="src in ROTATION_SOURCES"
                  :key="src.id"
                  type="button"
                  class="px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition-colors"
                  :class="
                    wallpaperStore.config.rotationSource === src.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 text-muted-foreground hover:text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ rotationSource: src.id })"
                >
                  {{ src.label }}
                </button>
              </div>
            </div>

            <div v-if="wallpaperStore.config.rotationMode === 'interval'" class="flex items-center justify-between gap-2 flex-wrap">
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
            <input
              type="range"
              min="0"
              max="24"
              step="1"
              :value="wallpaperStore.config.blur"
              class="w-full accent-primary cursor-pointer"
              @input="(e) => onSliderPreview('blur', (e.target as HTMLInputElement).value)"
              @change="(e) => onSliderCommit('blur', (e.target as HTMLInputElement).value)"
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
            <input
              type="range"
              min="0"
              max="75"
              step="1"
              :value="wallpaperStore.config.overlayOpacity"
              class="w-full accent-primary cursor-pointer"
              @input="(e) => onSliderPreview('overlayOpacity', (e.target as HTMLInputElement).value)"
              @change="(e) => onSliderCommit('overlayOpacity', (e.target as HTMLInputElement).value)"
            />
          </div>
        </div>
      </template>

      <!-- TAB 5: 时钟、搜索与导航样式 -->
      <template v-else>
        <div
          class="rounded-2xl border p-4 space-y-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="text-xs font-semibold text-foreground">时钟插件样式</div>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="cs in CLOCK_STYLES"
              :key="cs.id"
              type="button"
              class="p-2.5 rounded-xl border text-left transition-colors cursor-pointer"
              :class="
                wallpaperStore.config.clockStyle === cs.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
              "
              @click="updateClockStyle({ clockStyle: cs.id })"
            >
              <div class="text-xs font-semibold">{{ cs.label }}</div>
              <div class="text-[10px] opacity-75 mt-0.5">{{ cs.desc }}</div>
            </button>
          </div>

          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="sz in CLOCK_SIZES"
              :key="sz.id"
              type="button"
              class="h-8 rounded-xl text-xs font-medium border transition-colors cursor-pointer"
              :class="
                wallpaperStore.config.clockSize === sz.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
              "
              @click="updateClockStyle({ clockSize: sz.id })"
            >
              字号 · {{ sz.label }}
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">时钟无边框悬浮</span>
              <Switch
                :checked="clockWidget ? clockWidget.config?.borderless !== false : true"
                @update:checked="(v: boolean) => clockWidget && pluginStore.updateWidgetConfig(clockWidget.id, { borderless: v })"
              />
            </div>
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">显示秒数</span>
              <Switch
                :checked="wallpaperStore.config.clockShowSeconds"
                @update:checked="(v: boolean) => updateClockStyle({ clockShowSeconds: v })"
              />
            </div>
          </div>
        </div>

        <div
          class="rounded-2xl border p-4 space-y-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="text-xs font-semibold text-foreground">搜索插件与第 2 页书签样式</div>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="ss in SEARCH_STYLES"
              :key="ss.id"
              type="button"
              class="h-8 rounded-xl text-xs font-medium border transition-colors cursor-pointer"
              :class="
                wallpaperStore.config.searchStyle === ss.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
              "
              @click="updateSearchStyle({ searchStyle: ss.id })"
            >
              {{ ss.label }}
            </button>
          </div>

          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="sw in SEARCH_WIDTHS"
              :key="sw.id"
              type="button"
              class="h-8 rounded-xl text-xs font-medium border transition-colors cursor-pointer"
              :class="
                wallpaperStore.config.searchWidth === sw.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
              "
              @click="updateSearchStyle({ searchWidth: sw.id })"
            >
              宽度 · {{ sw.label }}
            </button>
          </div>

          <div class="flex items-center justify-between text-xs">
            <span class="text-muted-foreground">搜索框无边框悬浮</span>
            <Switch
              :checked="Boolean(searchWidget?.config?.borderless)"
              @update:checked="(v: boolean) => searchWidget && pluginStore.updateWidgetConfig(searchWidget.id, { borderless: v })"
            />
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <button
              v-for="item in BOOKMARK_STYLES"
              :key="item.id"
              type="button"
              class="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer"
              :class="
                wallpaperStore.config.homeBookmarkStyle === item.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
              "
              @click="wallpaperStore.updateConfig({ homeBookmarkStyle: item.id })"
            >
              <component :is="item.icon" class="size-3.5 shrink-0" />
              <span>{{ item.label }}</span>
            </button>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>
