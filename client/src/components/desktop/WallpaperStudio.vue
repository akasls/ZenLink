<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';
import {
  Upload,
  Check,
  RotateCcw,
  Loader2,
  Link2,
  LayoutGrid,
  Grid3x3,
  List,
  Square,
  Shuffle,
  RefreshCw,
} from 'lucide-vue-next';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { settingsApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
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

const open = defineModel<boolean>('open', { default: false });

const authStore = useAuthStore();
const wallpaperStore = useWallpaperStore();

const activeTab = ref<'wallpaper' | 'clock_search' | 'appearance'>('wallpaper');
const urlInput = ref(wallpaperStore.config.customUrl || '');
const uploading = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

watch(
  () => wallpaperStore.config.customUrl,
  (v) => {
    urlInput.value = v || '';
  }
);

watch(open, (val) => {
  if (val) {
    wallpaperStore.fetchBingWallpapers();
  }
});

onMounted(() => {
  if (open.value) wallpaperStore.fetchBingWallpapers();
});

const SOLID_SWATCHES = [
  '#111318',
  '#18181b',
  '#1e293b',
  '#162421',
  '#27201c',
  '#f4f1ea',
  '#e7ecef',
  '#f5f5f4',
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

const ROTATION_INTERVALS: Array<{ value: number; label: string }> = [
  { value: 5, label: '5 分钟' },
  { value: 15, label: '15 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 60, label: '1 小时' },
  { value: 1440, label: '每天' },
];

const ROTATION_SOURCES: Array<{ id: RotationSource; label: string }> = [
  { id: 'all', label: '全部壁纸库' },
  { id: 'bing', label: '仅 Bing 每日' },
  { id: 'presets', label: '仅内置质感' },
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
  { id: 'rounded', label: '现代圆角' },
  { id: 'pill', label: '全圆胶囊' },
  { id: 'minimal', label: '极简底线' },
];

const SEARCH_WIDTHS: Array<{ id: SearchWidth; label: string }> = [
  { id: 'compact', label: '紧凑' },
  { id: 'normal', label: '标准' },
  { id: 'wide', label: '宽屏' },
];

function selectPreset(presetId: string) {
  wallpaperStore.updateConfig({ mode: 'preset', presetId });
}

function selectBing(index: number) {
  wallpaperStore.updateConfig({ mode: 'bing', bingIndex: index });
}

function selectSolid(color: string) {
  wallpaperStore.updateConfig({ mode: 'solid', solidColor: color });
}

function applyCustomUrl() {
  const raw = urlInput.value.trim();
  if (!raw) {
    toast.warning('请输入图片链接');
    return;
  }
  if (!/^https?:\/\//i.test(raw) && !raw.startsWith('/')) {
    toast.error('请输入有效的 http(s) 或站内图片地址');
    return;
  }
  wallpaperStore.updateConfig({ mode: 'custom_url', customUrl: raw });
  toast.success('已应用自定义壁纸');
}

function triggerFileUpload() {
  fileInputRef.value?.click();
}

async function handleFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
    toast.error('仅支持 PNG、JPEG、WebP 或 GIF 图片');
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
  toast.success('已切换壁纸');
}

function resetAll() {
  wallpaperStore.resetConfig();
  toast.success('已恢复默认外观设置');
}
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent side="right" class="w-full sm:max-w-[27rem] p-0 flex flex-col">
      <SheetHeader
        class="px-5 pt-5 pb-3 border-b shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
      >
        <SheetTitle class="text-base font-semibold">壁纸与个性化外观</SheetTitle>
        <SheetDescription class="text-xs">
          Bing 每日高清壁纸、轮换策略、壁纸自适应配色与时钟/搜索样式定制
        </SheetDescription>

        <!-- Studio Tabs -->
        <div class="grid grid-cols-3 gap-1 rounded-xl bg-foreground/[0.06] p-1 mt-2">
          <button
            v-for="t in [
              { id: 'wallpaper', label: '壁纸库' },
              { id: 'clock_search', label: '时钟与搜索' },
              { id: 'appearance', label: '界面外观' },
            ]"
            :key="t.id"
            type="button"
            class="h-7 rounded-lg text-xs font-medium transition-colors cursor-pointer"
            :class="
              activeTab === t.id
                ? 'bg-background/90 text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            "
            @click="activeTab = t.id as any"
          >
            {{ t.label }}
          </button>
        </div>
      </SheetHeader>

      <div class="flex-1 overflow-y-auto px-5 py-4 space-y-6">
        <!-- TAB 1: 壁纸库与轮换 -->
        <template v-if="activeTab === 'wallpaper'">
          <!-- 轮换策略与自适应配色 -->
          <section
            class="rounded-2xl border p-3.5 space-y-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center justify-between gap-2">
              <div>
                <div class="text-xs font-semibold text-foreground">壁纸轮换模式</div>
                <div class="text-[11px] text-muted-foreground">支持固定、每次随机或定时自动切换</div>
              </div>
              <Button variant="outline" size="xs" class="h-7 px-2.5 gap-1" @click="handleRotateNow">
                <Shuffle class="size-3" />
                <span>换一张</span>
              </Button>
            </div>

            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="m in ROTATION_MODES"
                :key="m.id"
                type="button"
                class="h-7 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer"
                :class="
                  wallpaperStore.config.rotationMode === m.id
                    ? 'bg-foreground text-background border-foreground'
                    : 'bg-card/70 border-border text-foreground/80 hover:bg-accent'
                "
                @click="wallpaperStore.updateConfig({ rotationMode: m.id })"
              >
                {{ m.label }}
              </button>
            </div>

            <div v-if="wallpaperStore.config.rotationMode === 'interval'" class="space-y-1.5">
              <div class="text-[11px] text-muted-foreground">轮换周期</div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="iv in ROTATION_INTERVALS"
                  :key="iv.value"
                  type="button"
                  class="h-6 px-2 rounded-md text-[11px] border transition-colors cursor-pointer"
                  :class="
                    wallpaperStore.config.rotationIntervalMinutes === iv.value
                      ? 'bg-foreground text-background border-foreground'
                      : 'bg-card/70 border-border text-muted-foreground hover:text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ rotationIntervalMinutes: iv.value })"
                >
                  {{ iv.label }}
                </button>
              </div>
            </div>

            <div v-if="wallpaperStore.config.rotationMode !== 'fixed'" class="space-y-1.5">
              <div class="text-[11px] text-muted-foreground">轮换来源</div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="src in ROTATION_SOURCES"
                  :key="src.id"
                  type="button"
                  class="h-6 rounded-md text-[11px] border transition-colors cursor-pointer"
                  :class="
                    wallpaperStore.config.rotationSource === src.id
                      ? 'bg-foreground text-background border-foreground'
                      : 'bg-card/70 border-border text-muted-foreground hover:text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ rotationSource: src.id })"
                >
                  {{ src.label }}
                </button>
              </div>
            </div>

            <div class="flex items-center justify-between pt-2 border-t border-border/60">
              <div>
                <div class="text-xs font-medium text-foreground">壁纸自适应配色</div>
                <div class="text-[11px] text-muted-foreground">自动提取壁纸主色调同步至组件与浮窗</div>
              </div>
              <Switch
                :checked="wallpaperStore.config.adaptiveColor"
                @update:checked="(v: boolean) => wallpaperStore.updateConfig({ adaptiveColor: v })"
              />
            </div>
          </section>

          <!-- Bing 每日高清壁纸 -->
          <section class="space-y-2.5">
            <div class="flex items-center justify-between">
              <h3 class="text-xs font-semibold text-foreground/90 m-0">Bing 每日高清壁纸</h3>
              <button
                type="button"
                class="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer bg-transparent border-0 p-0"
                :disabled="wallpaperStore.loadingBing"
                @click="wallpaperStore.fetchBingWallpapers(true)"
              >
                <RefreshCw class="size-3" :class="{ 'animate-spin': wallpaperStore.loadingBing }" />
                <span>刷新</span>
              </button>
            </div>

            <div v-if="wallpaperStore.loadingBing && wallpaperStore.bingItems.length === 0" class="py-6 flex items-center justify-center text-xs text-muted-foreground gap-2">
              <Loader2 class="size-4 animate-spin" />
              <span>正在拉取 Bing 每日壁纸...</span>
            </div>

            <div v-else-if="wallpaperStore.bingItems.length > 0" class="grid grid-cols-2 gap-2">
              <button
                v-for="item in wallpaperStore.bingItems"
                :key="item.index"
                type="button"
                class="group relative h-20 rounded-xl overflow-hidden border text-left transition-all cursor-pointer bg-muted"
                :class="
                  wallpaperStore.config.mode === 'bing' && wallpaperStore.config.bingIndex === item.index
                    ? 'border-foreground ring-2 ring-foreground/25'
                    : 'border-border hover:border-foreground/40'
                "
                :title="item.copyright || item.title"
                @click="selectBing(item.index)"
              >
                <img
                  :src="item.thumbUrl"
                  :alt="item.title"
                  class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  loading="lazy"
                />
                <div class="absolute inset-x-0 bottom-0 px-2 py-1 bg-gradient-to-t from-black/75 via-black/35 to-transparent">
                  <div class="text-[11px] font-medium text-white truncate">{{ item.title }}</div>
                </div>
                <span
                  v-if="wallpaperStore.config.mode === 'bing' && wallpaperStore.config.bingIndex === item.index"
                  class="absolute top-1.5 right-1.5 size-4 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow"
                >
                  <Check class="size-2.5 stroke-[3]" />
                </span>
              </button>
            </div>

            <div v-else class="rounded-xl border border-border/70 bg-muted/30 p-3 text-center text-[11px] text-muted-foreground">
              暂未获取到 Bing 壁纸（请检查服务器外网连通性或点击刷新）
            </div>
          </section>

          <!-- 内置精选质感壁纸 -->
          <section class="space-y-2.5">
            <div class="flex items-center justify-between">
              <h3 class="text-xs font-semibold text-foreground/90 m-0">内置质感壁纸</h3>
              <span class="text-[11px] text-muted-foreground">离线可用</span>
            </div>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="preset in WALLPAPER_PRESETS"
                :key="preset.id"
                type="button"
                class="group relative h-16 rounded-xl overflow-hidden border text-left p-2.5 flex flex-col justify-end transition-all cursor-pointer"
                :class="
                  wallpaperStore.config.mode === 'preset' && wallpaperStore.config.presetId === preset.id
                    ? 'border-foreground ring-2 ring-foreground/20'
                    : 'border-border hover:border-foreground/40'
                "
                :style="{ background: preset.previewBg }"
                @click="selectPreset(preset.id)"
              >
                <div
                  class="text-xs font-semibold leading-tight"
                  :class="preset.mood === 'light' ? 'text-zinc-900' : 'text-white'"
                >
                  {{ preset.name }}
                </div>
                <div
                  class="text-[10px] leading-tight mt-0.5 opacity-80 truncate"
                  :class="preset.mood === 'light' ? 'text-zinc-700' : 'text-white/80'"
                >
                  {{ preset.subtitle }}
                </div>
                <span
                  v-if="wallpaperStore.config.mode === 'preset' && wallpaperStore.config.presetId === preset.id"
                  class="absolute top-1.5 right-1.5 size-4 rounded-full bg-foreground text-background flex items-center justify-center"
                >
                  <Check class="size-2.5 stroke-[3]" />
                </span>
              </button>
            </div>
          </section>

          <!-- 自定义 URL & 上传 -->
          <section class="space-y-2.5">
            <h3 class="text-xs font-semibold text-foreground/90 m-0">自定义图片 / 本地上传</h3>
            <div class="flex items-center gap-2">
              <Input
                v-model="urlInput"
                placeholder="输入图片链接 (https://... 或 /api/...)"
                class="h-8 text-xs flex-1"
                @keyup.enter="applyCustomUrl"
              />
              <Button size="sm" variant="secondary" class="h-8 px-3 text-xs shrink-0" @click="applyCustomUrl">
                <Link2 class="size-3.5 mr-1" />
                应用
              </Button>
            </div>

            <div>
              <input
                ref="fileInputRef"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                class="hidden"
                @change="handleFileChange"
              />
              <Button
                variant="outline"
                size="sm"
                class="w-full h-9 text-xs border-dashed"
                :disabled="uploading"
                @click="triggerFileUpload"
              >
                <Loader2 v-if="uploading" class="size-3.5 mr-1.5 animate-spin" />
                <Upload v-else class="size-3.5 mr-1.5" />
                <span>{{ uploading ? '正在上传...' : (authStore.isLoggedIn ? '上传本地壁纸到服务器 (最大 10MB)' : '选择本地图片预览') }}</span>
              </Button>
            </div>
          </section>

          <!-- 纯色画布 -->
          <section class="space-y-2">
            <h3 class="text-xs font-semibold text-foreground/90 m-0">纯色画布</h3>
            <div class="flex items-center gap-2 flex-wrap">
              <button
                v-for="hex in SOLID_SWATCHES"
                :key="hex"
                type="button"
                class="size-7 rounded-lg border transition-transform hover:scale-105 cursor-pointer"
                :class="
                  wallpaperStore.config.mode === 'solid' && wallpaperStore.config.solidColor.toLowerCase() === hex
                    ? 'ring-2 ring-foreground ring-offset-2 ring-offset-background border-foreground'
                    : 'border-border'
                "
                :style="{ backgroundColor: hex }"
                :title="hex"
                @click="selectSolid(hex)"
              />
              <label class="h-7 px-2 rounded-lg border border-border bg-secondary/50 text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 cursor-pointer">
                <span>取色</span>
                <input
                  type="color"
                  :value="wallpaperStore.config.solidColor"
                  class="size-4 p-0 border-0 bg-transparent cursor-pointer"
                  @input="(e) => selectSolid((e.target as HTMLInputElement).value)"
                />
              </label>
            </div>
          </section>
        </template>

        <!-- TAB 2: 时钟与搜索自定义样式 -->
        <template v-else-if="activeTab === 'clock_search'">
          <section class="space-y-3.5">
            <div class="flex items-center justify-between">
              <div>
                <div class="text-xs font-semibold text-foreground">顶部时钟</div>
                <div class="text-[11px] text-muted-foreground">点击时钟可切换极简纯壁纸模式</div>
              </div>
              <Switch
                :checked="wallpaperStore.config.clockEnabled"
                @update:checked="(v: boolean) => wallpaperStore.updateConfig({ clockEnabled: v })"
              />
            </div>

            <template v-if="wallpaperStore.config.clockEnabled">
              <div class="space-y-2">
                <div class="text-xs font-medium text-foreground/90">时钟排版样式</div>
                <div class="grid grid-cols-2 gap-2">
                  <button
                    v-for="st in CLOCK_STYLES"
                    :key="st.id"
                    type="button"
                    class="p-2.5 rounded-xl border text-left transition-colors cursor-pointer"
                    :class="
                      wallpaperStore.config.clockStyle === st.id
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-card/70 text-foreground hover:bg-accent'
                    "
                    @click="wallpaperStore.updateConfig({ clockStyle: st.id })"
                  >
                    <div class="text-xs font-semibold">{{ st.label }}</div>
                    <div class="text-[10px] opacity-75 mt-0.5">{{ st.desc }}</div>
                  </button>
                </div>
              </div>

              <div class="space-y-2">
                <div class="text-xs font-medium text-foreground/90">时钟字号</div>
                <div class="grid grid-cols-3 gap-1.5">
                  <button
                    v-for="sz in CLOCK_SIZES"
                    :key="sz.id"
                    type="button"
                    class="h-8 rounded-xl border text-xs font-medium transition-colors cursor-pointer"
                    :class="
                      wallpaperStore.config.clockSize === sz.id
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-card/70 text-foreground hover:bg-accent'
                    "
                    @click="wallpaperStore.updateConfig({ clockSize: sz.id })"
                  >
                    {{ sz.label }}
                  </button>
                </div>
              </div>

              <div class="space-y-2.5 pt-1">
                <div class="flex items-center justify-between">
                  <span class="text-xs text-muted-foreground">显示日期与星期</span>
                  <Switch
                    :checked="wallpaperStore.config.clockShowDate"
                    @update:checked="(v: boolean) => wallpaperStore.updateConfig({ clockShowDate: v })"
                  />
                </div>
                <div class="flex items-center justify-between">
                  <span class="text-xs text-muted-foreground">24 小时制</span>
                  <Switch
                    :checked="wallpaperStore.config.clock24h"
                    @update:checked="(v: boolean) => wallpaperStore.updateConfig({ clock24h: v })"
                  />
                </div>
                <div class="flex items-center justify-between">
                  <span class="text-xs text-muted-foreground">显示秒数</span>
                  <Switch
                    :checked="wallpaperStore.config.clockShowSeconds"
                    @update:checked="(v: boolean) => wallpaperStore.updateConfig({ clockShowSeconds: v })"
                  />
                </div>
              </div>
            </template>
          </section>

          <section class="space-y-3.5 pt-4 border-t border-border">
            <div class="text-xs font-semibold text-foreground">搜索框外观</div>

            <div class="space-y-2">
              <div class="text-xs font-medium text-foreground/90">搜索框造型</div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="st in SEARCH_STYLES"
                  :key="st.id"
                  type="button"
                  class="h-8 rounded-xl border text-xs font-medium transition-colors cursor-pointer"
                  :class="
                    wallpaperStore.config.searchStyle === st.id
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card/70 text-foreground hover:bg-accent'
                  "
                  @click="wallpaperStore.updateConfig({ searchStyle: st.id })"
                >
                  {{ st.label }}
                </button>
              </div>
            </div>

            <div class="space-y-2">
              <div class="text-xs font-medium text-foreground/90">搜索框宽度</div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="wd in SEARCH_WIDTHS"
                  :key="wd.id"
                  type="button"
                  class="h-8 rounded-xl border text-xs font-medium transition-colors cursor-pointer"
                  :class="
                    wallpaperStore.config.searchWidth === wd.id
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card/70 text-foreground hover:bg-accent'
                  "
                  @click="wallpaperStore.updateConfig({ searchWidth: wd.id })"
                >
                  {{ wd.label }}
                </button>
              </div>
            </div>
          </section>
        </template>

        <!-- TAB 3: 界面外观与模糊参数 -->
        <template v-else>
          <section class="space-y-3.5">
            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-foreground/90">背景模糊度</span>
                <span class="font-mono text-muted-foreground">{{ wallpaperStore.config.blur }}px</span>
              </div>
              <input
                type="range"
                min="0"
                max="24"
                step="1"
                :value="wallpaperStore.config.blur"
                class="w-full accent-foreground cursor-pointer h-1.5"
                @input="(e) => wallpaperStore.updateConfig({ blur: Number((e.target as HTMLInputElement).value) })"
              />
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium text-foreground/90">遮罩暗度</span>
                <span class="font-mono text-muted-foreground">{{ wallpaperStore.config.overlayOpacity }}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="75"
                step="1"
                :value="wallpaperStore.config.overlayOpacity"
                class="w-full accent-foreground cursor-pointer h-1.5"
                @input="(e) => wallpaperStore.updateConfig({ overlayOpacity: Number((e.target as HTMLInputElement).value) })"
              />
            </div>
          </section>

          <section class="space-y-2.5 pt-4 border-t border-border">
            <h3 class="text-xs font-semibold text-foreground/90 m-0">导航页书签展现方式</h3>
            <div class="grid grid-cols-2 gap-2">
              <button
                v-for="item in BOOKMARK_STYLES"
                :key="item.id"
                type="button"
                class="flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer"
                :class="
                  wallpaperStore.config.homeBookmarkStyle === item.id
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border bg-card text-foreground/80 hover:bg-accent'
                "
                @click="wallpaperStore.updateConfig({ homeBookmarkStyle: item.id })"
              >
                <component :is="item.icon" class="size-3.5 shrink-0" />
                <span>{{ item.label }}</span>
              </button>
            </div>
          </section>

          <section class="space-y-3 pt-4 border-t border-border">
            <div class="flex items-center justify-between">
              <div>
                <div class="text-xs font-medium text-foreground">首页显示插件模块区</div>
                <div class="text-[11px] text-muted-foreground">关闭后首页仅展示时钟与搜索框</div>
              </div>
              <Switch
                :checked="wallpaperStore.config.showWidgets"
                @update:checked="(v: boolean) => wallpaperStore.updateConfig({ showWidgets: v })"
              />
            </div>
          </section>
        </template>
      </div>

      <div
        class="px-5 py-3 border-t flex items-center justify-between shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
      >
        <Button variant="ghost" size="sm" class="h-8 text-xs text-muted-foreground" @click="resetAll">
          <RotateCcw class="size-3.5 mr-1.5" />
          恢复默认
        </Button>
        <Button size="sm" class="h-8 text-xs px-4" @click="open = false">完成</Button>
      </div>
    </SheetContent>
  </Sheet>
</template>
