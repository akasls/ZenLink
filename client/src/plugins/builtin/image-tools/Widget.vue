<script setup lang="ts">
import { ref, computed, onUnmounted } from 'vue';
import { ImageDown, Palette, Shapes, Monitor, Shuffle, Check } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const CURATED_PALETTES = [
  { name: '雾蓝晨光', colors: ['#1E3A5F', '#3B82F6', '#93C5FD', '#E0F2FE'] },
  { name: '暖陶落日', colors: ['#7C2D12', '#EA580C', '#FDBA74', '#FEF3C7'] },
  { name: '森林抹茶', colors: ['#14532D', '#10B981', '#6EE7B7', '#ECFDF5'] },
  { name: '暮色紫罗兰', colors: ['#3B0764', '#7C3AED', '#C4B5FD', '#F5F3FF'] },
  { name: '樱花珊瑚', colors: ['#881337', '#F43F5E', '#FDA4AF', '#FFF1F2'] },
  { name: '极简石墨', colors: ['#18181B', '#52525B', '#A1A1AA', '#F4F4F5'] },
];

const STUDIOS = [
  { id: 'image', label: '图片处理', desc: '压缩 · 滤镜 · 裁剪', icon: ImageDown },
  { id: 'palette', label: '配色样式', desc: '色盘 · 渐变 · 玻璃', icon: Palette },
  { id: 'icon', label: '图标矢量', desc: '图标 · 矢量波浪', icon: Shapes },
  { id: 'screen', label: '屏幕检测', desc: '坏点 · PPI · 字号', icon: Monitor },
];

const paletteIdx = ref(0);
const copiedHex = ref('');
let copiedHexTimer: ReturnType<typeof setTimeout> | null = null;
let openToolTimer: ReturnType<typeof setTimeout> | null = null;
const activePalette = computed(() => CURATED_PALETTES[paletteIdx.value % CURATED_PALETTES.length]);

function nextPalette() {
  paletteIdx.value = (paletteIdx.value + 1) % CURATED_PALETTES.length;
}

async function copySwatch(hex: string) {
  try {
    await navigator.clipboard.writeText(hex);
    copiedHex.value = hex;
    if (copiedHexTimer) clearTimeout(copiedHexTimer);
    copiedHexTimer = setTimeout(() => {
      copiedHexTimer = null;
      if (copiedHex.value === hex) copiedHex.value = '';
    }, 1200);
    toast.success(`已复制色值 ${hex}`);
  } catch {
    toast.error('复制失败');
  }
}

function openStudioTool(toolId: string) {
  try {
    localStorage.setItem('zl_suite_tool_image-tools', toolId);
  } catch {}
  emit('openApp', 'image-tools');
  if (openToolTimer) clearTimeout(openToolTimer);
  openToolTimer = setTimeout(() => {
    openToolTimer = null;
    window.dispatchEvent(
      new CustomEvent('zenlink:suite-select', { detail: { suiteKey: 'image-tools', toolId } })
    );
  }, 50);
}

onUnmounted(() => {
  if (copiedHexTimer) {
    clearTimeout(copiedHexTimer);
    copiedHexTimer = null;
  }
  if (openToolTimer) {
    clearTimeout(openToolTimer);
    openToolTimer = null;
  }
});
</script>

<template>
  <!-- 2x1 精简实时色板横条 -->
  <div
    v-if="size === '2x1'"
    class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="min-w-0 flex-1">
      <div class="text-[11px] font-semibold text-foreground truncate">
        {{ config?.title || '设计与图片工坊' }}
      </div>
      <div class="flex items-center gap-1 mt-1.5" @click.stop>
        <button
          v-for="hex in activePalette.colors"
          :key="hex"
          type="button"
          class="h-3.5 flex-1 max-w-8 rounded-full ring-1 ring-black/10 dark:ring-white/10 transition-transform hover:scale-105 active:scale-95 cursor-pointer"
          :style="{ backgroundColor: hex }"
          :title="`点击复制 ${hex}`"
          @click="copySwatch(hex)"
        />
      </div>
    </div>
    <button
      type="button"
      class="size-8 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground/80 flex items-center justify-center shrink-0 active:scale-95 transition-all cursor-pointer"
      title="换一组色板"
      @click.stop="nextPalette"
    >
      <Shuffle class="size-3.5" />
    </button>
  </div>

  <!-- 2x2 活色板桌面卡片（点击色块直接取色，底部中性柔和直达按钮，零蓝色刺眼文字） -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-foreground/[0.07] text-foreground/80 flex items-center justify-center shrink-0">
          <Palette class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '设计与图片工坊' }}</span>
      </div>
      <button
        type="button"
        class="size-6 rounded-full hover:bg-foreground/[0.08] text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer shrink-0"
        title="换一组灵感色板"
        aria-label="换一组灵感色板"
        @click.stop="nextPalette"
      >
        <Shuffle class="size-3" />
      </button>
    </div>

    <div class="flex-1 min-h-0 p-3 flex flex-col justify-between gap-2.5">
      <!-- Live Interactive Palette Swatch Strip -->
      <div class="flex-1 min-h-0 flex flex-col justify-center gap-1.5" @click.stop>
        <div class="flex items-center justify-between text-[10.5px] text-muted-foreground px-0.5">
          <span class="truncate font-medium">{{ activePalette.name }}</span>
          <span class="font-mono text-[9.5px] opacity-80">{{ copiedHex || '点击复制' }}</span>
        </div>
        <div class="flex-1 min-h-12 rounded-xl overflow-hidden grid grid-cols-4 ring-1 ring-black/[0.07] dark:ring-white/10">
          <button
            v-for="(hex, idx) in activePalette.colors"
            :key="hex"
            type="button"
            class="h-full flex items-center justify-center transition-opacity hover:opacity-90 active:opacity-80 cursor-pointer"
            :style="{ backgroundColor: hex }"
            :title="`复制 ${hex}`"
            @click="copySwatch(hex)"
          >
            <Check
              v-if="copiedHex === hex"
              class="size-3.5"
              :class="idx >= 2 ? 'text-zinc-900' : 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]'"
            />
          </button>
        </div>
      </div>

      <!-- Calm Neutral Bottom Quick Row (Matches Lucky Decision Pill Rhythm, Zero Harsh Blue Hover) -->
      <div class="grid grid-cols-2 gap-1.5 shrink-0" @click.stop>
        <button
          type="button"
          class="h-7 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] active:scale-[0.97] text-[11px] font-medium text-foreground inline-flex items-center justify-center gap-1 transition-all cursor-pointer"
          @click="openStudioTool('image')"
        >
          <ImageDown class="size-3 text-muted-foreground" />
          <span>处理图片</span>
        </button>
        <button
          type="button"
          class="h-7 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] active:scale-[0.97] text-[11px] font-medium text-foreground inline-flex items-center justify-center gap-1 transition-all cursor-pointer"
          @click="openStudioTool('palette')"
        >
          <Shapes class="size-3 text-muted-foreground" />
          <span>设计工具</span>
        </button>
      </div>
    </div>
  </div>

  <!-- 4x2 左实时色板 + 右柔和四项直达 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-foreground/[0.07] text-foreground/80 flex items-center justify-center shrink-0">
          <Palette class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '设计与图片工坊' }}</span>
      </div>
      <button
        type="button"
        class="h-6 px-2 rounded-full hover:bg-foreground/[0.08] text-[10.5px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
        @click.stop="nextPalette"
      >
        <Shuffle class="size-2.5" />
        <span>{{ activePalette.name }}</span>
      </button>
    </div>

    <div class="flex-1 min-h-0 p-3 grid grid-cols-12 gap-3">
      <!-- Left: Curated Swatch Strip -->
      <div class="col-span-5 flex flex-col justify-between gap-2 min-w-0" @click.stop>
        <div class="flex-1 rounded-xl overflow-hidden grid grid-cols-2 grid-rows-2 ring-1 ring-black/[0.07] dark:ring-white/10">
          <button
            v-for="hex in activePalette.colors"
            :key="hex"
            type="button"
            class="flex items-end justify-start p-1.5 transition-opacity hover:opacity-90 cursor-pointer"
            :style="{ backgroundColor: hex }"
            :title="`复制 ${hex}`"
            @click="copySwatch(hex)"
          >
            <span class="px-1 py-0.5 rounded bg-black/40 font-mono text-[8.5px] text-white leading-none">
              {{ copiedHex === hex ? '已复制' : hex }}
            </span>
          </button>
        </div>
      </div>

      <!-- Right: Calm Neutral Studio List -->
      <div class="col-span-7 grid grid-cols-2 gap-1.5 min-w-0" @click.stop>
        <button
          v-for="t in STUDIOS"
          :key="t.id"
          type="button"
          class="rounded-xl bg-foreground/[0.045] hover:bg-foreground/[0.095] active:scale-[0.98] px-2.5 py-2 flex flex-col justify-between text-left transition-all cursor-pointer min-w-0"
          @click="openStudioTool(t.id)"
        >
          <component :is="t.icon" class="size-3.5 text-muted-foreground shrink-0" />
          <div class="min-w-0">
            <div class="text-[11.5px] font-semibold text-foreground truncate">{{ t.label }}</div>
            <div class="text-[9.5px] text-muted-foreground truncate">{{ t.desc }}</div>
          </div>
        </button>
      </div>
    </div>
  </div>
</template>
