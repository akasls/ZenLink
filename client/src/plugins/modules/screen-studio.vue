<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import { Maximize2, X, Copy, Check } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

export type ScreenToolId = 'deadpixel' | 'ppi' | 'clamp';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    tool?: ScreenToolId;
  }>(),
  {
    active: true,
    tool: 'deadpixel',
  }
);

defineEmits<{
  'update:tool': [val: ScreenToolId];
}>();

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

const isKeptActive = ref(true);
let copiedClampTimer: ReturnType<typeof setTimeout> | null = null;

function onKeydown(e: KeyboardEvent) {
  if (props.active === false || !isKeptActive.value || activeIndex.value === null) return;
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

// ==================== 2. Resolution & PPI ====================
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

const previewFrameStyle = computed(() => {
  const w = Math.max(1, Number(widthPx.value) || 16);
  const h = Math.max(1, Number(heightPx.value) || 9);
  const ratio = Math.min(2.6, Math.max(0.5, w / h));
  const maxW = 360;
  const maxH = 210;
  let boxW = maxW;
  let boxH = boxW / ratio;
  if (boxH > maxH) {
    boxH = maxH;
    boxW = boxH * ratio;
  }
  return {
    width: `${Math.round(boxW)}px`,
    maxWidth: '100%',
    aspectRatio: `${ratio.toFixed(3)} / 1`,
  };
});

const megapixels = computed(() => {
  const w = Math.max(0, Number(widthPx.value) || 0);
  const h = Math.max(0, Number(heightPx.value) || 0);
  return ((w * h) / 1000000).toFixed(1);
});

const DISPLAY_PRESETS = [
  { label: '1080p 24"', w: 1920, h: 1080, d: 24 },
  { label: '2K 27"', w: 2560, h: 1440, d: 27 },
  { label: '4K 27"', w: 3840, h: 2160, d: 27 },
  { label: '5K 27"', w: 5120, h: 2880, d: 27 },
  { label: '21:9 34"', w: 3440, h: 1440, d: 34 },
  { label: 'MBP 14"', w: 3024, h: 1964, d: 14.2 },
];

// ==================== 3. CSS Fluid clamp() ====================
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
    if (copiedClampTimer) clearTimeout(copiedClampTimer);
    copiedClampTimer = setTimeout(() => {
      copiedClamp.value = false;
      copiedClampTimer = null;
    }, 1400);
    toast.success('已复制 CSS clamp()');
  } catch {
    toast.error('复制失败');
  }
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive === false) closeOverlay();
  }
);

onActivated(() => {
  isKeptActive.value = true;
});
onDeactivated(() => {
  isKeptActive.value = false;
  closeOverlay();
});
onMounted(() => window.addEventListener('keydown', onKeydown, true));
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown, true);
  if (copiedClampTimer) {
    clearTimeout(copiedClampTimer);
    copiedClampTimer = null;
  }
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <!-- ==================== 1. DEAD PIXEL & COLOR GAMUT (Full-Width Adaptive Grid) ==================== -->
    <div v-if="props.tool === 'deadpixel'" class="min-h-full w-full flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div class="space-y-0.5">
          <div class="text-sm font-semibold text-foreground">点击任意色卡进入全屏坏点检测</div>
          <div class="text-xs text-muted-foreground font-mono tabular-nums">
            当前屏幕 {{ screenInfo.w }}×{{ screenInfo.h }} · {{ screenInfo.dpr }}× · {{ screenInfo.depth }}-bit（全屏后点击切页，ESC 退出）
          </div>
        </div>
        <button
          type="button"
          class="h-8 px-4 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-sm shrink-0"
          @click="startPattern(0)"
        >
          <Maximize2 class="size-3.5" />
          <span>全屏轮播检测</span>
        </button>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
        <button
          v-for="(p, idx) in PATTERNS"
          :key="p.id"
          type="button"
          class="group rounded-2xl border p-2.5 text-left cursor-pointer flex flex-col gap-2 overflow-hidden transition-transform hover:-translate-y-0.5 active:scale-[0.98]"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          @click="startPattern(idx)"
        >
          <div
            class="aspect-[16/9] w-full shrink-0 rounded-xl overflow-hidden ring-1 ring-black/10 dark:ring-white/10"
            :style="
              p.kind === 'solid'
                ? { backgroundColor: p.bg }
                : p.kind === 'gradient'
                  ? { background: 'linear-gradient(90deg, #ff0000, #00ff00, #0000ff)' }
                  : p.kind === 'steps'
                    ? { background: 'linear-gradient(90deg, #000 0% 12.5%, #242424 12.5% 25%, #494949 25% 37.5%, #6d6d6d 37.5% 50%, #929292 50% 62.5%, #b6b6b6 62.5% 75%, #dbdbdb 75% 87.5%, #fff 87.5% 100%)' }
                    : {
                        backgroundColor: '#111827',
                        backgroundImage: 'linear-gradient(rgba(255,255,255,0.22) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.22) 1px, transparent 1px)',
                        backgroundSize: '12px 12px',
                      }
            "
          />
          <div class="px-0.5 min-w-0 shrink-0">
            <div class="text-xs font-semibold text-foreground truncate">{{ p.label }}</div>
            <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">{{ p.hint }}</div>
          </div>
        </button>
      </div>
    </div>

    <!-- ==================== 2. VISUAL ASPECT RATIO & PPI (Full-Viewport 2-Col Balance) ==================== -->
    <div v-else-if="props.tool === 'ppi'" class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1.25fr_1fr] gap-5">
      <!-- Left: Full-Height Proportional Monitor Stage -->
      <div
        class="shrink-0 lg:shrink min-h-[320px] lg:min-h-0 rounded-3xl border p-8 flex flex-col items-center justify-center gap-8"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div
          class="rounded-2xl border-2 border-foreground/20 bg-foreground/[0.04] flex flex-col items-center justify-center px-6 text-center transition-all shadow-sm"
          :style="previewFrameStyle"
        >
          <div class="text-2xl sm:text-3xl font-bold font-mono tracking-tight text-foreground">{{ ratioLabel }}</div>
          <div class="text-xs sm:text-sm font-mono text-muted-foreground mt-1">{{ widthPx || 0 }} × {{ heightPx || 0 }} · {{ diagInch || 0 }}"</div>
        </div>

        <div class="grid grid-cols-3 gap-6 sm:gap-10 w-full max-w-md text-center">
          <div>
            <div class="text-xs text-muted-foreground">像素密度</div>
            <div class="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-foreground mt-1">
              {{ ppi }} <span class="text-xs font-normal text-muted-foreground">PPI</span>
            </div>
          </div>
          <div>
            <div class="text-xs text-muted-foreground">视网膜视距</div>
            <div class="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-foreground mt-1">
              {{ retinaDistanceCm }} <span class="text-xs font-normal text-muted-foreground">cm</span>
            </div>
          </div>
          <div>
            <div class="text-xs text-muted-foreground">总像素</div>
            <div class="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-foreground mt-1">
              {{ megapixels }} <span class="text-xs font-normal text-muted-foreground">MP</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Right: Full-Height Presets & Inputs -->
      <div
        class="shrink-0 lg:shrink lg:min-h-0 rounded-3xl border p-6 flex flex-col justify-between gap-6"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-5">
          <div class="space-y-2.5">
            <span class="text-xs font-semibold text-muted-foreground block">常见显示器预设</span>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button
                v-for="p in DISPLAY_PRESETS"
                :key="p.label"
                type="button"
                class="h-9 px-3 rounded-xl text-xs font-medium cursor-pointer transition-colors"
                :class="widthPx === p.w && heightPx === p.h && diagInch === p.d ? 'bg-foreground text-background font-semibold' : 'bg-foreground/[0.06] text-foreground/85 hover:bg-foreground/[0.11]'"
                @click="widthPx = p.w; heightPx = p.h; diagInch = p.d"
              >
                {{ p.label }}
              </button>
            </div>
          </div>

          <div class="space-y-3 pt-2 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <span class="text-xs font-semibold text-muted-foreground block">自定义参数</span>
            <div class="grid grid-cols-3 gap-3">
              <label class="space-y-1.5">
                <span class="text-[11px] text-muted-foreground">宽度 (px)</span>
                <input v-model.number="widthPx" type="number" min="1" class="w-full h-10 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
              </label>
              <label class="space-y-1.5">
                <span class="text-[11px] text-muted-foreground">高度 (px)</span>
                <input v-model.number="heightPx" type="number" min="1" class="w-full h-10 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
              </label>
              <label class="space-y-1.5">
                <span class="text-[11px] text-muted-foreground">对角线 (寸)</span>
                <input v-model.number="diagInch" type="number" step="0.1" min="1" class="w-full h-10 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
              </label>
            </div>
          </div>
        </div>

        <div class="rounded-2xl bg-foreground/[0.04] p-4 text-xs text-muted-foreground leading-relaxed">
          当观看距离大于等于 <span class="font-mono font-semibold text-foreground">{{ retinaDistanceCm }} cm</span> 时，人眼在常规视角下已难以分辨单个物理像素点（Retina 视网膜标准）。
        </div>
      </div>
    </div>

    <!-- ==================== 3. FLUID CSS clamp() TYPOGRAPHY (Full-Viewport 2-Col Balance) ==================== -->
    <div v-else class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1.25fr_1fr] gap-5">
      <!-- Left: Full-Height Typography Specimen -->
      <div
        class="shrink-0 lg:shrink min-h-[300px] lg:min-h-0 rounded-3xl border p-6 sm:p-8 flex flex-col justify-center gap-6"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div
          v-for="sample in clampSamples"
          :key="sample.label"
          class="flex items-baseline justify-between gap-4 border-b last:border-b-0 pb-4 last:pb-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <span
            class="font-bold tracking-tight text-foreground leading-tight truncate"
            :style="{ fontSize: `${Math.min(44, Math.max(12, sample.size))}px` }"
          >
            Aa 流畅自适应排版
          </span>
          <span class="text-xs font-mono tabular-nums text-muted-foreground shrink-0">
            {{ sample.label }} · {{ sample.size }}px
          </span>
        </div>
      </div>

      <!-- Right: Full-Height Parameters & Copy -->
      <div
        class="shrink-0 lg:shrink lg:min-h-0 rounded-3xl border p-6 flex flex-col justify-between gap-5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-4">
          <div class="text-xs font-semibold text-muted-foreground">视口与字号区间配置</div>
          <div class="grid grid-cols-2 gap-3.5">
            <label class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground">最小视口 (px)</span>
              <input v-model.number="minVw" type="number" class="w-full h-10 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground">最大视口 (px)</span>
              <input v-model.number="maxVw" type="number" class="w-full h-10 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground">最小字号 (px)</span>
              <input v-model.number="minPx" type="number" class="w-full h-10 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="space-y-1.5">
              <span class="text-[11px] text-muted-foreground">最大字号 (px)</span>
              <input v-model.number="maxPx" type="number" class="w-full h-10 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
          </div>
        </div>

        <div class="space-y-3 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <pre class="rounded-2xl bg-foreground/[0.05] p-3.5 font-mono text-xs text-foreground/85 overflow-x-auto m-0 select-all whitespace-pre-wrap break-all">{{ clampExpr }}</pre>
          <button
            type="button"
            class="w-full h-9 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all shadow-sm"
            @click="copyClamp"
          >
            <Check v-if="copiedClamp" class="size-3.5" />
            <Copy v-else class="size-3.5" />
            <span>{{ copiedClamp ? '已复制 CSS clamp()' : '复制 CSS clamp()' }}</span>
          </button>
        </div>
      </div>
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
