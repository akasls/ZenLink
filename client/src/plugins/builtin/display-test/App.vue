<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Maximize2, MonitorCheck, X } from 'lucide-vue-next';

defineProps<{ active?: boolean }>();

interface TestPattern {
  id: string;
  label: string;
  hint: string;
  kind: 'solid' | 'gradient' | 'steps' | 'grid';
  bg?: string;
}

const PATTERNS: TestPattern[] = [
  { id: 'red', label: '纯红 (R)', hint: '排查绿色/蓝色子像素坏点与亮点', kind: 'solid', bg: '#FF0000' },
  { id: 'green', label: '纯绿 (G)', hint: '排查红色/蓝色子像素坏点', kind: 'solid', bg: '#00FF00' },
  { id: 'blue', label: '纯蓝 (B)', hint: '排查红色/绿色子像素坏点', kind: 'solid', bg: '#0000FF' },
  { id: 'white', label: '纯白 (W)', hint: '检查暗点、色温偏黄/偏蓝与阴阳屏', kind: 'solid', bg: '#FFFFFF' },
  { id: 'black', label: '纯黑 (K)', hint: '检查屏幕四角漏光与常亮坏点', kind: 'solid', bg: '#000000' },
  { id: 'yellow', label: '纯黄 (Y)', hint: 'RG 混合色均匀度检查', kind: 'solid', bg: '#FFFF00' },
  { id: 'cyan', label: '纯青 (C)', hint: 'GB 混合色均匀度检查', kind: 'solid', bg: '#00FFFF' },
  { id: 'magenta', label: '品红 (M)', hint: 'RB 混合色均匀度检查', kind: 'solid', bg: '#FF00FF' },
  { id: 'gray-steps', label: '16 级灰阶', hint: '观察相邻灰阶过渡是否清晰可辨', kind: 'steps' },
  { id: 'rgb-gradient', label: 'RGB 平滑渐变', hint: '检查 8bit / 10bit 面板是否存在明显断层色带', kind: 'gradient' },
  { id: 'grid', label: '几何网格', hint: '检查屏幕缩放清晰度与边缘畸变', kind: 'grid' },
];

const activeIndex = ref<number | null>(null);
const showHud = ref(true);

const activePattern = computed(() => (activeIndex.value === null ? null : PATTERNS[activeIndex.value] ?? null));

const screenInfo = computed(() => {
  if (typeof window === 'undefined') return { w: 0, h: 0, dpr: 1, depth: 24 };
  return {
    w: window.screen?.width || window.innerWidth,
    h: window.screen?.height || window.innerHeight,
    dpr: Number((window.devicePixelRatio || 1).toFixed(2)),
    depth: window.screen?.colorDepth || 24,
  };
});

function startPattern(index: number) {
  activeIndex.value = index;
  showHud.value = true;
}

function nextPattern() {
  if (activeIndex.value === null) return;
  activeIndex.value = (activeIndex.value + 1) % PATTERNS.length;
}

function prevPattern() {
  if (activeIndex.value === null) return;
  activeIndex.value = (activeIndex.value - 1 + PATTERNS.length) % PATTERNS.length;
}

function closeOverlay() {
  activeIndex.value = null;
}

function onKeydown(e: KeyboardEvent) {
  if (activeIndex.value === null) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeOverlay();
  } else if (e.key === 'ArrowRight' || e.key === ' ') {
    e.preventDefault();
    nextPattern();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    prevPattern();
  } else if (e.key.toLowerCase() === 'h') {
    showHud.value = !showHud.value;
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-6 overflow-y-auto gap-5">
    <!-- Top Monitor Specs Strip -->
    <div class="rounded-2xl border bg-card/85 p-4 flex flex-wrap items-center justify-between gap-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="flex items-center gap-3">
        <span class="size-10 rounded-xl bg-teal-500/15 text-teal-500 flex items-center justify-center shrink-0">
          <MonitorCheck class="size-5" />
        </span>
        <div>
          <div class="text-sm font-semibold text-foreground">显示器与面板检测</div>
          <div class="text-xs text-muted-foreground tabular-nums mt-0.5">
            逻辑分辨率 {{ screenInfo.w }} × {{ screenInfo.h }} · 缩放 {{ screenInfo.dpr }}× · 色深 {{ screenInfo.depth }}-bit
          </div>
        </div>
      </div>

      <button
        type="button"
        class="h-9 px-4 rounded-full bg-teal-500 hover:bg-teal-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95 transition-all"
        @click="startPattern(0)"
      >
        <Maximize2 class="size-3.5" />
        <span>一键开始全屏轮播检测</span>
      </button>
    </div>

    <!-- Pattern Grid -->
    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
      <button
        v-for="(p, idx) in PATTERNS"
        :key="p.id"
        type="button"
        class="group rounded-2xl border bg-card/85 p-3 text-left transition-all hover:shadow-md hover:-translate-y-0.5 cursor-pointer flex flex-col gap-2.5"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
        @click="startPattern(idx)"
      >
        <div
          class="w-full h-20 rounded-xl border border-black/10 dark:border-white/10 overflow-hidden"
          :style="
            p.kind === 'solid'
              ? { backgroundColor: p.bg }
              : p.kind === 'gradient'
                ? { background: 'linear-gradient(90deg, #ff0000, #00ff00, #0000ff)' }
                : p.kind === 'steps'
                  ? { background: 'linear-gradient(90deg, #000000, #ffffff)' }
                  : {
                      backgroundColor: '#111827',
                      backgroundImage: 'linear-gradient(rgba(255,255,255,0.22) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.22) 1px, transparent 1px)',
                      backgroundSize: '14px 14px',
                    }
          "
        />
        <div>
          <div class="text-xs font-semibold text-foreground">{{ p.label }}</div>
          <div class="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">{{ p.hint }}</div>
        </div>
      </button>
    </div>

    <!-- Fullscreen Diagnostic Overlay -->
    <Teleport to="body">
      <div
        v-if="activePattern"
        class="fixed inset-0 z-[120] select-none cursor-pointer"
        :style="
          activePattern.kind === 'solid'
            ? { backgroundColor: activePattern.bg }
            : activePattern.kind === 'grid'
              ? {
                  backgroundColor: '#000000',
                  backgroundImage: 'linear-gradient(rgba(255,255,255,0.35) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.35) 1px, transparent 1px)',
                  backgroundSize: '32px 32px',
                }
              : { backgroundColor: '#000000' }
        "
        @click="nextPattern"
      >
        <!-- 16-Step Grayscale Bars -->
        <div v-if="activePattern.kind === 'steps'" class="w-full h-full grid grid-cols-16">
          <div
            v-for="i in 16"
            :key="i"
            class="h-full"
            :style="{ backgroundColor: `rgb(${Math.round(((i - 1) / 15) * 255)}, ${Math.round(((i - 1) / 15) * 255)}, ${Math.round(((i - 1) / 15) * 255)})` }"
          />
        </div>

        <!-- RGB Smooth Gradient -->
        <div v-else-if="activePattern.kind === 'gradient'" class="w-full h-full flex flex-col">
          <div class="flex-1" style="background: linear-gradient(90deg, #000000, #ff0000)" />
          <div class="flex-1" style="background: linear-gradient(90deg, #000000, #00ff00)" />
          <div class="flex-1" style="background: linear-gradient(90deg, #000000, #0000ff)" />
          <div class="flex-1" style="background: linear-gradient(90deg, #000000, #ffffff)" />
        </div>

        <!-- Floating Compact HUD -->
        <div
          v-if="showHud"
          class="fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/75 text-white border border-white/15 backdrop-blur-md flex items-center gap-3 text-xs shadow-2xl"
          @click.stop
        >
          <span class="font-semibold">{{ activePattern.label }}</span>
          <span class="opacity-65 hidden sm:inline">{{ activePattern.hint }}</span>
          <span class="opacity-55 font-mono">点击切换 · H 隐藏提示 · ESC 退出</span>
          <button
            type="button"
            class="size-6 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
            aria-label="退出检测"
            @click="closeOverlay"
          >
            <X class="size-3.5" />
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>
