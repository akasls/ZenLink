<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Maximize2, X, Copy, Check } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

interface TestPattern {
  id: string;
  label: string;
  hint: string;
  kind: 'solid' | 'gradient' | 'steps' | 'grid';
  bg?: string;
}

const PATTERNS: TestPattern[] = [
  { id: 'red', label: '纯红 (R)', hint: '排查绿/蓝坏点', kind: 'solid', bg: '#FF0000' },
  { id: 'green', label: '纯绿 (G)', hint: '排查红/蓝坏点', kind: 'solid', bg: '#00FF00' },
  { id: 'blue', label: '纯蓝 (B)', hint: '排查红/绿坏点', kind: 'solid', bg: '#0000FF' },
  { id: 'white', label: '纯白 (W)', hint: '暗点与阴阳屏', kind: 'solid', bg: '#FFFFFF' },
  { id: 'black', label: '纯黑 (K)', hint: '四角漏光与亮点', kind: 'solid', bg: '#000000' },
  { id: 'yellow', label: '纯黄 (Y)', hint: 'RG 均匀度', kind: 'solid', bg: '#FFFF00' },
  { id: 'cyan', label: '纯青 (C)', hint: 'GB 均匀度', kind: 'solid', bg: '#00FFFF' },
  { id: 'magenta', label: '品红 (M)', hint: 'RB 均匀度', kind: 'solid', bg: '#FF00FF' },
  { id: 'gray-steps', label: '16 级灰阶', hint: '灰阶过渡层次', kind: 'steps' },
  { id: 'rgb-gradient', label: 'RGB 渐变', hint: '8/10bit 色带', kind: 'gradient' },
  { id: 'grid', label: '几何网格', hint: '锐度与畸变', kind: 'grid' },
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
    e.stopImmediatePropagation();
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

// ==================== 2. Aspect Ratio, PPI & Fluid clamp() ====================
const widthPx = ref(2560);
const heightPx = ref(1440);
const diagInch = ref(27);

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

const ratioLabel = computed(() => {
  const w = Math.max(1, Number(widthPx.value) || 1);
  const h = Math.max(1, Number(heightPx.value) || 1);
  const g = gcd(w, h);
  return `${Math.round(w / g)} : ${Math.round(h / g)}`;
});

const ppi = computed(() => {
  const w = Math.max(1, Number(widthPx.value) || 1);
  const h = Math.max(1, Number(heightPx.value) || 1);
  const d = Math.max(1, Number(diagInch.value) || 1);
  return Math.round(Math.hypot(w, h) / d);
});

const retinaDistanceCm = computed(() => Math.round(8738 / Math.max(1, ppi.value)));

const DISPLAY_PRESETS = [
  { label: '1080p', w: 1920, h: 1080, d: 24 },
  { label: '2K 27"', w: 2560, h: 1440, d: 27 },
  { label: '4K 27"', w: 3840, h: 2160, d: 27 },
  { label: '5K', w: 5120, h: 2880, d: 27 },
  { label: '21:9', w: 3440, h: 1440, d: 34 },
  { label: 'MBP 14"', w: 3024, h: 1964, d: 14.2 },
];

const minVw = ref(375);
const maxVw = ref(1440);
const minPx = ref(16);
const maxPx = ref(36);
const copiedClamp = ref(false);

const clampExpr = computed(() => {
  const v1 = Math.max(100, Number(minVw.value) || 375);
  const v2 = Math.max(v1 + 1, Number(maxVw.value) || 1440);
  const s1 = Number(minPx.value) || 16;
  const s2 = Number(maxPx.value) || 36;
  const slope = (s2 - s1) / (v2 - v1);
  const vwVal = (slope * 100).toFixed(3);
  const interceptRem = ((s1 - slope * v1) / 16).toFixed(3);
  const minRem = (s1 / 16).toFixed(3);
  const maxRem = (s2 / 16).toFixed(3);
  const sign = Number(interceptRem) >= 0 ? '+' : '-';
  return `font-size: clamp(${minRem}rem, ${vwVal}vw ${sign} ${Math.abs(Number(interceptRem)).toFixed(3)}rem, ${maxRem}rem);`;
});

const clampSamples = computed(() => {
  const v1 = Math.max(100, Number(minVw.value) || 375);
  const v2 = Math.max(v1 + 1, Number(maxVw.value) || 1440);
  const s1 = Number(minPx.value) || 16;
  const s2 = Number(maxPx.value) || 36;
  const midVw = Math.round((v1 + v2) / 2);
  const calc = (vw: number) => {
    const t = Math.max(0, Math.min(1, (vw - v1) / (v2 - v1)));
    return Math.round((s1 + (s2 - s1) * t) * 10) / 10;
  };
  return [
    { label: `移动端 ${v1}px`, size: calc(v1) },
    { label: `平板 ${midVw}px`, size: calc(midVw) },
    { label: `桌面 ${v2}px`, size: calc(v2) },
  ];
});

async function copyClamp() {
  try {
    await navigator.clipboard.writeText(clampExpr.value);
    copiedClamp.value = true;
    setTimeout(() => { copiedClamp.value = false; }, 1400);
    toast.success('已复制 CSS clamp()');
  } catch {
    toast.error('复制失败');
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown, true));
onUnmounted(() => window.removeEventListener('keydown', onKeydown, true));
</script>

<template>
  <!-- Edge-to-Edge Adaptive Screen Diagnostics & Typography Studio -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden grid grid-cols-1 lg:grid-cols-[1fr_360px] xl:grid-cols-[1fr_396px] select-none">
    <!-- Left: Frameless Monitor Diagnostics Grid -->
    <section class="min-h-0 p-5 sm:p-7 flex flex-col gap-5 lg:overflow-y-auto scrollbar-none bg-muted/20 dark:bg-black/15">
      <div class="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div class="min-w-0">
          <div class="text-sm font-semibold text-foreground">屏幕坏点与色域检测</div>
          <div class="text-xs text-muted-foreground font-mono tabular-nums mt-0.5">
            当前屏幕 {{ screenInfo.w }}×{{ screenInfo.h }} · {{ screenInfo.dpr }}× · {{ screenInfo.depth }}-bit
          </div>
        </div>
        <button
          type="button"
          class="h-8 px-4 rounded-full bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shrink-0 shadow-xs"
          @click="startPattern(0)"
        >
          <Maximize2 class="size-3.5" />
          <span>全屏轮播检测</span>
        </button>
      </div>

      <!-- Clean Frameless Swatch Tiles -->
      <div class="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5 content-start">
        <button
          v-for="(p, idx) in PATTERNS"
          :key="p.id"
          type="button"
          class="group text-left cursor-pointer space-y-2 transition-transform hover:-translate-y-0.5 active:scale-[0.98]"
          @click="startPattern(idx)"
        >
          <div
            class="w-full aspect-[16/10] rounded-xl overflow-hidden ring-1 ring-border/70 group-hover:ring-sky-500 transition-all shadow-xs"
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
                        backgroundSize: '12px 12px',
                      }
            "
          />
          <div class="px-0.5 min-w-0">
            <div class="text-xs font-medium text-foreground truncate">{{ p.label }}</div>
            <div class="text-[10.5px] text-muted-foreground truncate">{{ p.hint }}</div>
          </div>
        </button>
      </div>
    </section>

    <!-- Right: Single Flush Calculator Inspector -->
    <aside class="border-t lg:border-t-0 lg:border-l border-border/70 bg-background/80 dark:bg-white/[0.02] p-5 flex flex-col justify-between gap-6 lg:overflow-y-auto scrollbar-none">
      <!-- Section 1: Resolution & PPI -->
      <div class="space-y-4">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-foreground">分辨率比例 & PPI</span>
          <span class="text-xs font-mono font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
            {{ ratioLabel }} · {{ ppi }} PPI · {{ retinaDistanceCm }} cm
          </span>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap">
          <button
            v-for="p in DISPLAY_PRESETS"
            :key="p.label"
            type="button"
            class="h-6 px-2.5 rounded-full text-[10.5px] font-medium cursor-pointer transition-colors"
            :class="widthPx === p.w && heightPx === p.h && diagInch === p.d ? 'bg-sky-500 text-white font-semibold' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
            @click="widthPx = p.w; heightPx = p.h; diagInch = p.d"
          >
            {{ p.label }}
          </button>
        </div>

        <div class="grid grid-cols-3 gap-2">
          <label class="space-y-1">
            <span class="text-[10.5px] text-muted-foreground">宽 (px)</span>
            <input v-model.number="widthPx" type="number" min="1" class="w-full h-8 px-2.5 rounded-lg bg-foreground/[0.05] border border-border/60 font-mono text-xs text-foreground outline-none focus:ring-1 focus:ring-sky-500 select-text" />
          </label>
          <label class="space-y-1">
            <span class="text-[10.5px] text-muted-foreground">高 (px)</span>
            <input v-model.number="heightPx" type="number" min="1" class="w-full h-8 px-2.5 rounded-lg bg-foreground/[0.05] border border-border/60 font-mono text-xs text-foreground outline-none focus:ring-1 focus:ring-sky-500 select-text" />
          </label>
          <label class="space-y-1">
            <span class="text-[10.5px] text-muted-foreground">尺寸 (寸)</span>
            <input v-model.number="diagInch" type="number" step="0.1" min="1" class="w-full h-8 px-2.5 rounded-lg bg-foreground/[0.05] border border-border/60 font-mono text-xs text-foreground outline-none focus:ring-1 focus:ring-sky-500 select-text" />
          </label>
        </div>
      </div>

      <!-- Section 2: CSS Fluid clamp() -->
      <div class="space-y-4 pt-5 border-t border-border/60 flex-1 flex flex-col justify-between">
        <div class="space-y-4">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-foreground">CSS clamp() 流体字号</span>
            <button
              type="button"
              class="h-7 px-3 rounded-full bg-sky-500 hover:bg-sky-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-all"
              @click="copyClamp"
            >
              <Check v-if="copiedClamp" class="size-3" />
              <Copy v-else class="size-3" />
              <span>{{ copiedClamp ? '已复制' : '复制 CSS' }}</span>
            </button>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <label class="space-y-1">
              <span class="text-[10.5px] text-muted-foreground">最小视口</span>
              <input v-model.number="minVw" type="number" class="w-full h-8 px-2 rounded-lg bg-foreground/[0.05] border border-border/60 font-mono text-xs text-foreground outline-none focus:ring-1 focus:ring-sky-500 select-text" />
            </label>
            <label class="space-y-1">
              <span class="text-[10.5px] text-muted-foreground">最大视口</span>
              <input v-model.number="maxVw" type="number" class="w-full h-8 px-2 rounded-lg bg-foreground/[0.05] border border-border/60 font-mono text-xs text-foreground outline-none focus:ring-1 focus:ring-sky-500 select-text" />
            </label>
            <label class="space-y-1">
              <span class="text-[10.5px] text-muted-foreground">最小字号</span>
              <input v-model.number="minPx" type="number" class="w-full h-8 px-2 rounded-lg bg-foreground/[0.05] border border-border/60 font-mono text-xs text-foreground outline-none focus:ring-1 focus:ring-sky-500 select-text" />
            </label>
            <label class="space-y-1">
              <span class="text-[10.5px] text-muted-foreground">最大字号</span>
              <input v-model.number="maxPx" type="number" class="w-full h-8 px-2 rounded-lg bg-foreground/[0.05] border border-border/60 font-mono text-xs text-foreground outline-none focus:ring-1 focus:ring-sky-500 select-text" />
            </label>
          </div>

          <div class="space-y-2 pt-1">
            <div
              v-for="sample in clampSamples"
              :key="sample.label"
              class="flex items-baseline justify-between gap-3 border-b border-border/50 last:border-b-0 pb-1.5 last:pb-0"
            >
              <span
                class="font-semibold text-foreground leading-tight truncate"
                :style="{ fontSize: `${Math.min(30, Math.max(12, sample.size))}px` }"
              >
                Aa 流畅排版
              </span>
              <span class="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                {{ sample.label }} · {{ sample.size }}px
              </span>
            </div>
          </div>
        </div>

        <pre class="rounded-lg bg-foreground/[0.045] px-3 py-2.5 font-mono text-[11px] text-foreground/85 overflow-x-auto m-0 select-all whitespace-pre-wrap break-all">{{ clampExpr }}</pre>
      </div>
    </aside>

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
        <div v-if="activePattern.kind === 'steps'" class="w-full h-full grid grid-cols-[repeat(16,minmax(0,1fr))]">
          <div
            v-for="i in 16"
            :key="i"
            class="h-full"
            :style="{ backgroundColor: `rgb(${Math.round(((i - 1) / 15) * 255)}, ${Math.round(((i - 1) / 15) * 255)}, ${Math.round(((i - 1) / 15) * 255)})` }"
          />
        </div>

        <div v-else-if="activePattern.kind === 'gradient'" class="w-full h-full flex flex-col">
          <div class="flex-1" style="background: linear-gradient(90deg, #000000, #ff0000)" />
          <div class="flex-1" style="background: linear-gradient(90deg, #000000, #00ff00)" />
          <div class="flex-1" style="background: linear-gradient(90deg, #000000, #0000ff)" />
          <div class="flex-1" style="background: linear-gradient(90deg, #000000, #ffffff)" />
        </div>

        <div
          v-if="showHud"
          class="fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/75 text-white border border-white/15 backdrop-blur-md flex items-center gap-3 text-xs shadow-2xl"
          @click.stop
        >
          <span class="font-semibold">{{ activePattern.label }}</span>
          <span class="opacity-65 hidden sm:inline">{{ activePattern.hint }}</span>
          <span class="opacity-55 font-mono">点击切换 · H 隐藏 · ESC 退出</span>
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
