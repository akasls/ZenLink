<script setup lang="ts">
import { ref, computed } from 'vue';
import { Copy, Shuffle, Check, ArrowLeftRight, Sun, Moon, Download } from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

export type StyleToolId = 'palette' | 'gradient' | 'glass' | 'shadow';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    tool?: StyleToolId;
  }>(),
  {
    active: true,
    tool: 'palette',
  }
);

defineEmits<{
  'update:tool': [val: StyleToolId];
}>();

const copiedKey = ref('');
async function copyText(val: string, key = 'css') {
  try {
    await navigator.clipboard.writeText(val);
    copiedKey.value = key;
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = '';
    }, 1400);
    toast.success(key === 'css' ? '已复制 CSS 代码' : `已复制 ${val}`);
  } catch {
    toast.error('复制失败');
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [37, 99, 235];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = s / 100, ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0, g = 0, b = 0;
  const hh = ((h % 360) + 360) % 360;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const norm = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * norm[0] + 0.7152 * norm[1] + 0.0722 * norm[2];
}

// ==================== 1. Curated Palette & Real UI Scale ====================
const CURATED_THEMES = [
  { name: '雾蓝', hex: '#2563EB', fg: '#FFFFFF' },
  { name: '抹茶', hex: '#059669', fg: '#FFFFFF' },
  { name: '陶土', hex: '#C2410C', fg: '#FFFFFF' },
  { name: '珊瑚', hex: '#E11D48', fg: '#FFFFFF' },
  { name: '暮紫', hex: '#6D28D9', fg: '#FFFFFF' },
  { name: '石墨', hex: '#27272A', fg: '#FFFFFF' },
];

function normalizeHex(raw: string, fallback = '#2563EB'): string {
  const clean = String(raw || '').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return fallback;
  return `#${full.toUpperCase()}`;
}

const baseHex = ref('#2563EB');
const fgHex = ref('#FFFFFF');
const safeBaseHex = computed(() => normalizeHex(baseHex.value, '#2563EB'));
const safeFgHex = computed(() => normalizeHex(fgHex.value, '#FFFFFF'));
const baseRgb = computed(() => hexToRgb(safeBaseHex.value));
const baseHsl = computed(() => rgbToHsl(...baseRgb.value));
const isBaseLight = computed(() => relativeLuminance(baseRgb.value) > 0.55);

const contrastRatio = computed(() => {
  const l1 = relativeLuminance(hexToRgb(safeFgHex.value));
  const l2 = relativeLuminance(baseRgb.value);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
});

const tonalScale = computed(() => {
  const [h, s] = baseHsl.value;
  const steps = [
    { step: '100', l: 94, sMul: 0.8 },
    { step: '200', l: 86, sMul: 0.9 },
    { step: '300', l: 74, sMul: 0.95 },
    { step: '400', l: 61, sMul: 1 },
    { step: '500', l: 50, sMul: 1 },
    { step: '600', l: 42, sMul: 1 },
    { step: '700', l: 33, sMul: 0.95 },
    { step: '800', l: 24, sMul: 0.9 },
    { step: '900', l: 16, sMul: 0.85 },
  ];
  return steps.map((item) => ({
    step: item.step,
    hex: hslToHex(h, Math.min(95, Math.round(s * item.sMul)), item.l),
    darkText: item.l > 64,
  }));
});

const softSurfaceHex = computed(() => tonalScale.value[0]?.hex || '#EFF6FF');
const deepToneHex = computed(() => tonalScale.value[7]?.hex || '#1E3A8A');

const paletteCss = computed(() => {
  const lines = tonalScale.value.map((t) => `  --brand-${t.step}: ${t.hex};`).join('\n');
  return `:root {\n  --brand-primary: ${safeBaseHex.value};\n  --brand-on-primary: ${safeFgHex.value};\n${lines}\n}`;
});

function randomizeBase() {
  const h = Math.floor(Math.random() * 360);
  const s = 55 + Math.floor(Math.random() * 28);
  const l = 42 + Math.floor(Math.random() * 14);
  baseHex.value = hslToHex(h, s, l);
}

function swapPaletteColors() {
  const prev = baseHex.value;
  baseHex.value = fgHex.value;
  fgHex.value = prev;
}

// ==================== 2. Gradient + Wallpaper PNG Export ====================
const GRAD_PRESETS = [
  { name: '晨雾', c1: '#3B82F6', c2: '#6366F1', c3: '#A855F7', third: true, angle: 135 },
  { name: '海洋', c1: '#0EA5E9', c2: '#2563EB', c3: '#1E3A8A', third: true, angle: 135 },
  { name: '翡翠', c1: '#10B981', c2: '#14B8A6', c3: '#0284C7', third: false, angle: 120 },
  { name: '晚霞', c1: '#FB7185', c2: '#F97316', c3: '#F59E0B', third: true, angle: 135 },
  { name: '薄暮', c1: '#312E81', c2: '#6D28D9', c3: '#DB2777', third: true, angle: 135 },
  { name: '曜石', c1: '#334155', c2: '#1E293B', c3: '#09090B', third: true, angle: 160 },
];
const QUICK_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

const gradColor1 = ref('#3B82F6');
const gradColor2 = ref('#6366F1');
const gradColor3 = ref('#A855F7');
const useThirdStop = ref(true);
const gradAngle = ref([135]);

function randomizeGradient() {
  const h = Math.floor(Math.random() * 360);
  gradColor1.value = hslToHex(h, 74, 54);
  gradColor2.value = hslToHex(h + 38, 76, 52);
  gradColor3.value = hslToHex(h + 76, 72, 48);
  gradAngle.value = [QUICK_ANGLES[Math.floor(Math.random() * QUICK_ANGLES.length)]];
}

const gradientBgValue = computed(() => {
  const stops = useThirdStop.value
    ? `${gradColor1.value} 0%, ${gradColor2.value} 52%, ${gradColor3.value} 100%`
    : `${gradColor1.value} 0%, ${gradColor2.value} 100%`;
  return `linear-gradient(${gradAngle.value[0]}deg, ${stops})`;
});
const gradientCss = computed(() => `background: ${gradientBgValue.value};`);

function exportGradientWallpaper() {
  const w = 1920, h = 1080;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return;
  const rad = ((gradAngle.value[0] - 90) * Math.PI) / 180;
  const halfDiag = Math.hypot(w, h) / 2;
  const cx = w / 2, cy = h / 2;
  const g = ctx.createLinearGradient(
    cx - Math.cos(rad) * halfDiag,
    cy - Math.sin(rad) * halfDiag,
    cx + Math.cos(rad) * halfDiag,
    cy + Math.sin(rad) * halfDiag
  );
  g.addColorStop(0, gradColor1.value);
  if (useThirdStop.value) {
    g.addColorStop(0.52, gradColor2.value);
    g.addColorStop(1, gradColor3.value);
  } else {
    g.addColorStop(1, gradColor2.value);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  c.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zenlink-gradient-${gradAngle.value[0]}deg.png`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('已导出 1920×1080 渐变壁纸');
  }, 'image/png');
}

// ==================== 3. Glassmorphism ====================
const gBlur = ref([20]);
const gAlpha = ref([20]);
const gRadius = ref([24]);
const gBorder = ref([28]);

const glassCss = computed(
  () =>
    `background: rgba(255, 255, 255, ${(gAlpha.value[0] / 100).toFixed(2)});\nbackdrop-filter: blur(${gBlur.value[0]}px) saturate(180%);\n-webkit-backdrop-filter: blur(${gBlur.value[0]}px) saturate(180%);\nborder-radius: ${gRadius.value[0]}px;\nborder: 1px solid rgba(255, 255, 255, ${(gBorder.value[0] / 100).toFixed(2)});`
);

// ==================== 4. Soft Shadow ====================
const shadowLightStage = ref(true);
const sX = ref([0]);
const sY = ref([20]);
const sBlur = ref([44]);
const sSpread = ref([-8]);
const sAlpha = ref([22]);

const shadowValue = computed(
  () => `${sX.value[0]}px ${sY.value[0]}px ${sBlur.value[0]}px ${sSpread.value[0]}px rgba(15, 23, 42, ${(sAlpha.value[0] / 100).toFixed(2)})`
);
const shadowCss = computed(() => `box-shadow: ${shadowValue.value};`);
</script>

<template>
  <!-- Full-Viewport Fluid Layout (Fills Large Screens, Scrolls Cleanly on Compact/Mobile Without Overlap) -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <!-- ==================== 1. PALETTE: Full-Bleed UI Design Token Workspace ==================== -->
    <div v-if="props.tool === 'palette'" class="min-h-full w-full flex flex-col gap-5">
      <!-- Top Bar: Curated Swatches + Copy CSS -->
      <div class="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div class="flex items-center gap-2 flex-wrap">
          <button
            v-for="t in CURATED_THEMES"
            :key="t.name"
            type="button"
            class="h-8 pl-2 pr-3 rounded-full bg-foreground/[0.05] hover:bg-foreground/[0.1] text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            @click="baseHex = t.hex; fgHex = t.fg"
          >
            <span class="size-3.5 rounded-full ring-1 ring-black/10" :style="{ backgroundColor: t.hex }" />
            <span>{{ t.name }}</span>
          </button>
          <button
            type="button"
            class="h-8 px-3 rounded-full bg-foreground/[0.05] hover:bg-foreground/[0.1] text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="randomizeBase"
          >
            <Shuffle class="size-3.5" />
            <span>随机灵感</span>
          </button>
        </div>

        <button
          type="button"
          class="h-8 px-4 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all shadow-xs shrink-0"
          @click="copyText(paletteCss, 'css')"
        >
          <Check v-if="copiedKey === 'css'" class="size-3.5" />
          <Copy v-else class="size-3.5" />
          <span>{{ copiedKey === 'css' ? '已复制变量' : '复制 CSS 色阶' }}</span>
        </button>
      </div>

      <!-- Middle Flex-1 Full-Width Showcase (Expands on Large Screens, Never Shrinks Below Content) -->
      <div class="flex-1 grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-4">
        <!-- Left: Rich Live UI Specimen Card -->
        <div
          class="rounded-3xl border p-5 flex flex-col justify-between gap-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-muted-foreground">实景界面可读性预览</span>
            <div class="flex items-center gap-1.5 font-mono text-[11px]">
              <span class="px-2.5 py-0.5 rounded-full bg-foreground/[0.06] text-foreground font-semibold tabular-nums">
                {{ contrastRatio.toFixed(2) }}:1
              </span>
              <span
                class="px-2.5 py-0.5 rounded-full font-semibold"
                :class="contrastRatio >= 4.5 ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'"
              >
                {{ contrastRatio >= 7 ? 'WCAG AAA' : contrastRatio >= 4.5 ? 'WCAG AA' : '对比度偏低' }}
              </span>
            </div>
          </div>

          <!-- Hero Brand Surface -->
          <div
            class="flex-1 rounded-2xl p-6 flex flex-col justify-between gap-4 transition-colors shadow-sm"
            :class="isBaseLight ? 'ring-1 ring-black/10' : ''"
            :style="{ backgroundColor: safeBaseHex, color: safeFgHex }"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="space-y-1">
                <div class="text-xl font-bold tracking-tight">品牌主色实景卡片</div>
                <p class="text-xs sm:text-sm opacity-90 leading-relaxed m-0 max-w-lg">
                  实时检验主按钮、浅色提示条与深色强调文案在不同屏幕尺寸下的对比层次与可读性。
                </p>
              </div>
              <span
                class="px-2.5 py-1 rounded-full text-[11px] font-mono font-semibold shrink-0"
                :class="isBaseLight ? 'bg-black/10 text-zinc-900' : 'bg-black/25 text-white'"
              >
                {{ safeBaseHex }}
              </span>
            </div>

            <div class="flex items-center gap-2.5 flex-wrap">
              <span
                class="h-8 px-4 rounded-full text-xs font-semibold inline-flex items-center shadow-xs"
                :style="{ backgroundColor: safeFgHex, color: safeBaseHex }"
              >
                主要按钮
              </span>
              <span
                class="h-8 px-4 rounded-full text-xs font-medium inline-flex items-center"
                :class="isBaseLight ? 'bg-black/10' : 'bg-white/15'"
              >
                次要操作
              </span>
              <span class="h-8 px-3.5 rounded-full text-xs font-medium border border-current/30 inline-flex items-center">
                描边按钮
              </span>
            </div>
          </div>

          <!-- Secondary Soft Tinted Banner Preview -->
          <div
            class="rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs ring-1 ring-black/[0.05]"
            :style="{ backgroundColor: softSurfaceHex, color: deepToneHex }"
          >
            <span class="font-medium truncate">浅底徽章与提示条效果（Brand 100 / 800 组合）</span>
            <span
              class="px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold shrink-0"
              :class="isBaseLight ? 'ring-1 ring-black/10' : ''"
              :style="{ backgroundColor: safeBaseHex, color: safeFgHex }"
            >
              状态正常
            </span>
          </div>
        </div>

        <!-- Right: Pickers, Values & Live CSS Tokens -->
        <div
          class="rounded-3xl border p-5 flex flex-col justify-between gap-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="space-y-4">
            <div class="space-y-1.5">
              <span class="text-xs text-muted-foreground block">主色 / 背景色</span>
              <div class="flex items-center gap-2">
                <label
                  class="relative size-10 rounded-xl ring-1 ring-black/15 dark:ring-white/20 overflow-hidden cursor-pointer shrink-0 shadow-xs"
                  :style="{ backgroundColor: safeBaseHex }"
                >
                  <input
                    :value="safeBaseHex"
                    type="color"
                    aria-label="选择主色"
                    class="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                    @input="baseHex = ($event.target as HTMLInputElement).value.toUpperCase()"
                  />
                </label>
                <input
                  v-model="baseHex"
                  type="text"
                  aria-label="主色 HEX"
                  class="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-xs uppercase text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
                />
              </div>
            </div>

            <div class="space-y-1.5">
              <span class="text-xs text-muted-foreground block">文字前景色（WCAG）</span>
              <div class="flex items-center gap-2">
                <label
                  class="relative size-10 rounded-xl ring-1 ring-black/15 dark:ring-white/20 overflow-hidden cursor-pointer shrink-0 shadow-xs"
                  :style="{ backgroundColor: safeFgHex }"
                >
                  <input
                    :value="safeFgHex"
                    type="color"
                    aria-label="选择文字色"
                    class="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                    @input="fgHex = ($event.target as HTMLInputElement).value.toUpperCase()"
                  />
                </label>
                <input
                  v-model="fgHex"
                  type="text"
                  aria-label="文字色 HEX"
                  class="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-xs uppercase text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
                />
                <button
                  type="button"
                  class="size-10 rounded-xl bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                  title="互换主色与文字色"
                  aria-label="互换主色与文字色"
                  @click="swapPaletteColors"
                >
                  <ArrowLeftRight class="size-4" />
                </button>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3 pt-1">
              <button
                type="button"
                class="rounded-xl bg-foreground/[0.045] hover:bg-foreground/[0.09] px-3 py-2 text-left transition-colors cursor-pointer"
                @click="copyText(`rgb(${baseRgb.join(', ')})`, 'rgb')"
              >
                <div class="text-[10px] text-muted-foreground">RGB</div>
                <div class="font-mono text-xs font-semibold text-foreground mt-0.5">{{ baseRgb.join(', ') }}</div>
              </button>
              <button
                type="button"
                class="rounded-xl bg-foreground/[0.045] hover:bg-foreground/[0.09] px-3 py-2 text-left transition-colors cursor-pointer"
                @click="copyText(`hsl(${baseHsl[0]}, ${baseHsl[1]}%, ${baseHsl[2]}%)`, 'hsl')"
              >
                <div class="text-[10px] text-muted-foreground">HSL</div>
                <div class="font-mono text-xs font-semibold text-foreground mt-0.5">{{ baseHsl[0] }}°, {{ baseHsl[1] }}%, {{ baseHsl[2] }}%</div>
              </button>
            </div>
          </div>

          <pre class="h-32 lg:flex-1 lg:min-h-[96px] lg:max-h-48 rounded-2xl bg-foreground/[0.045] p-3.5 font-mono text-[11px] leading-relaxed text-foreground/80 overflow-auto m-0 select-all">{{ paletteCss }}</pre>
        </div>
      </div>

      <!-- Bottom Full-Width 9-Step Tonal Scale (100 - 900) -->
      <div class="space-y-2 shrink-0">
        <div class="flex items-center justify-between text-xs text-muted-foreground px-1">
          <span>UI 设计阶梯色（100 – 900）</span>
          <span class="text-[11px]">点击任意色阶复制 HEX</span>
        </div>
        <div class="grid grid-cols-3 sm:grid-cols-9 rounded-2xl overflow-hidden shadow-sm ring-1 ring-black/[0.06] dark:ring-white/10">
          <button
            v-for="t in tonalScale"
            :key="t.step"
            type="button"
            class="h-18 lg:h-20 p-2.5 flex flex-col justify-between text-left transition-opacity hover:opacity-90 cursor-pointer"
            :style="{ backgroundColor: t.hex, color: t.darkText ? '#18181B' : '#FFFFFF' }"
            @click="copyText(t.hex, t.hex)"
          >
            <span class="text-[10.5px] font-mono font-semibold opacity-75">{{ t.step }}</span>
            <span class="text-[10.5px] font-mono font-semibold truncate">
              {{ copiedKey === t.hex ? '已复制' : t.hex }}
            </span>
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== 2. GRADIENT: Full-Viewport Expandable Canvas ==================== -->
    <div v-else-if="props.tool === 'gradient'" class="min-h-full w-full flex flex-col gap-5">
      <div
        class="flex-1 min-h-[260px] w-full rounded-3xl shadow-xl relative overflow-hidden transition-all"
        :style="{ background: gradientBgValue }"
      >
        <div class="absolute top-4 right-4 flex items-center gap-2">
          <button
            type="button"
            class="h-8 px-3.5 rounded-full bg-black/35 hover:bg-black/50 backdrop-blur-md text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            @click="randomizeGradient"
          >
            <Shuffle class="size-3.5" />
            <span>随机渐变</span>
          </button>
          <button
            type="button"
            class="h-8 px-3.5 rounded-full bg-white/90 hover:bg-white text-zinc-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm"
            @click="exportGradientWallpaper"
          >
            <Download class="size-3.5" />
            <span>导出 1080p 壁纸</span>
          </button>
        </div>

        <div class="absolute bottom-4 inset-x-4 flex items-center justify-between gap-2 flex-wrap">
          <span class="px-3 py-1 rounded-full bg-black/35 backdrop-blur-md text-xs font-mono text-white">
            {{ gradAngle[0] }}° · {{ gradColor1.toUpperCase() }} → {{ gradColor2.toUpperCase() }}<template v-if="useThirdStop"> → {{ gradColor3.toUpperCase() }}</template>
          </span>
          <button
            type="button"
            class="h-8 px-3.5 rounded-full bg-black/35 hover:bg-black/55 backdrop-blur-md text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            @click="copyText(gradientCss, 'css')"
          >
            <Check v-if="copiedKey === 'css'" class="size-3.5 text-emerald-300" />
            <Copy v-else class="size-3.5" />
            <span>{{ copiedKey === 'css' ? '已复制 CSS' : '复制 CSS' }}</span>
          </button>
        </div>
      </div>

      <div
        class="rounded-3xl border p-5 grid grid-cols-1 md:grid-cols-3 gap-6 items-center shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-2">
          <span class="text-xs font-medium text-muted-foreground block">精选预设</span>
          <div class="grid grid-cols-3 gap-1.5">
            <button
              v-for="p in GRAD_PRESETS"
              :key="p.name"
              type="button"
              class="h-8 rounded-xl text-[11px] font-semibold text-white cursor-pointer hover:opacity-90 active:scale-95 transition-all"
              :style="{ background: `linear-gradient(${p.angle}deg, ${p.c1}, ${p.c2})` }"
              @click="gradColor1 = p.c1; gradColor2 = p.c2; gradColor3 = p.c3; useThirdStop = p.third; gradAngle = [p.angle]"
            >
              {{ p.name }}
            </button>
          </div>
        </div>

        <div class="space-y-2">
          <span class="text-xs font-medium text-muted-foreground block">颜色节点</span>
          <div class="grid grid-cols-3 gap-2">
            <label class="space-y-1 cursor-pointer">
              <span class="text-[10.5px] text-muted-foreground block">起点</span>
              <span class="relative block w-full h-8 rounded-xl ring-1 ring-black/15 dark:ring-white/20 overflow-hidden shadow-xs" :style="{ backgroundColor: gradColor1 }">
                <input v-model="gradColor1" type="color" aria-label="渐变起点色" class="absolute inset-0 opacity-0 w-full h-full cursor-pointer" />
              </span>
            </label>
            <label class="space-y-1 cursor-pointer">
              <span class="text-[10.5px] text-muted-foreground block">中间</span>
              <span class="relative block w-full h-8 rounded-xl ring-1 ring-black/15 dark:ring-white/20 overflow-hidden shadow-xs" :style="{ backgroundColor: gradColor2 }">
                <input v-model="gradColor2" type="color" aria-label="渐变中间色" class="absolute inset-0 opacity-0 w-full h-full cursor-pointer" />
              </span>
            </label>
            <div class="space-y-1">
              <span class="text-[10.5px] text-muted-foreground flex items-center justify-between">
                <span>终点</span>
                <input v-model="useThirdStop" type="checkbox" aria-label="启用第三色标" class="accent-primary cursor-pointer" />
              </span>
              <label
                class="relative block w-full h-8 rounded-xl ring-1 ring-black/15 dark:ring-white/20 overflow-hidden shadow-xs transition-opacity"
                :class="useThirdStop ? 'cursor-pointer' : 'opacity-30 pointer-events-none'"
                :style="{ backgroundColor: gradColor3 }"
              >
                <input v-model="gradColor3" :disabled="!useThirdStop" type="color" aria-label="渐变终点色" class="absolute inset-0 opacity-0 w-full h-full cursor-pointer" />
              </label>
            </div>
          </div>
        </div>

        <div class="space-y-2.5">
          <div class="flex items-center justify-between text-xs">
            <span class="font-medium text-muted-foreground">方向角度</span>
            <span class="font-mono font-semibold text-foreground">{{ gradAngle[0] }}°</span>
          </div>
          <Slider v-model="gradAngle" :min="0" :max="360" :step="1" />
          <div class="grid grid-cols-4 gap-1.5">
            <button
              v-for="ang in [0, 90, 135, 180]"
              :key="ang"
              type="button"
              class="h-6 rounded-full text-[10.5px] font-mono cursor-pointer transition-colors"
              :class="gradAngle[0] === ang ? 'bg-foreground text-background font-semibold' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
              @click="gradAngle = [ang]"
            >
              {{ ang }}°
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== 3. GLASSMORPHISM: Full-Viewport Expandable Stage ==================== -->
    <div v-else-if="props.tool === 'glass'" class="min-h-full w-full flex flex-col gap-5">
      <div
        class="flex-1 min-h-[280px] w-full rounded-3xl p-8 flex items-center justify-center relative overflow-hidden shadow-xl"
        style="background: radial-gradient(circle at 20% 20%, #38bdf8 0%, transparent 48%), radial-gradient(circle at 82% 80%, #f472b6 0%, transparent 50%), linear-gradient(135deg, #0f172a 0%, #312e81 55%, #581c87 100%)"
      >
        <div class="size-48 rounded-full bg-amber-300/70 absolute top-10 left-24 blur-3xl" />
        <div class="size-56 rounded-full bg-cyan-400/70 absolute bottom-8 right-24 blur-3xl" />
        <div
          class="relative z-10 w-96 max-w-full px-7 py-7 text-white shadow-2xl transition-all"
          :style="{
            backgroundColor: `rgba(255, 255, 255, ${gAlpha[0] / 100})`,
            backdropFilter: `blur(${gBlur[0]}px) saturate(180%)`,
            borderRadius: `${gRadius[0]}px`,
            border: `1px solid rgba(255, 255, 255, ${gBorder[0] / 100})`,
          }"
        >
          <div class="text-lg font-bold tracking-tight">毛玻璃质感卡片</div>
          <div class="text-xs sm:text-sm text-white/85 mt-2 leading-relaxed">
            实时调节模糊半径、通透度、圆角与边缘高光描边，所见即所得一键复制 CSS。
          </div>
          <div class="mt-5 flex items-center gap-2 font-mono text-[11px] text-white/85">
            <span class="px-2.5 py-0.5 rounded-full bg-black/25">blur {{ gBlur[0] }}px</span>
            <span class="px-2.5 py-0.5 rounded-full bg-black/25">alpha {{ gAlpha[0] }}%</span>
            <span class="px-2.5 py-0.5 rounded-full bg-black/25">radius {{ gRadius[0] }}px</span>
          </div>
        </div>
      </div>

      <div
        class="rounded-3xl border p-5 space-y-4 shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">模糊半径</span><span class="font-mono font-semibold text-foreground">{{ gBlur[0] }}px</span></div>
            <Slider v-model="gBlur" :min="0" :max="40" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">不透明度</span><span class="font-mono font-semibold text-foreground">{{ gAlpha[0] }}%</span></div>
            <Slider v-model="gAlpha" :min="5" :max="65" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">圆角大小</span><span class="font-mono font-semibold text-foreground">{{ gRadius[0] }}px</span></div>
            <Slider v-model="gRadius" :min="4" :max="40" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">高光边框</span><span class="font-mono font-semibold text-foreground">{{ gBorder[0] }}%</span></div>
            <Slider v-model="gBorder" :min="0" :max="70" :step="1" />
          </div>
        </div>

        <div class="flex items-center justify-between gap-3 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <code class="text-xs font-mono text-muted-foreground truncate flex-1">
            backdrop-filter: blur({{ gBlur[0] }}px) saturate(180%); border-radius: {{ gRadius[0] }}px;
          </code>
          <button
            type="button"
            class="h-8 px-4 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all shrink-0 shadow-xs"
            @click="copyText(glassCss, 'css')"
          >
            <Check v-if="copiedKey === 'css'" class="size-3.5" />
            <Copy v-else class="size-3.5" />
            <span>{{ copiedKey === 'css' ? '已复制 CSS' : '复制完整 CSS' }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== 4. SOFT SHADOW: Full-Viewport Expandable Stage ==================== -->
    <div v-else class="min-h-full w-full flex flex-col gap-5">
      <div
        class="flex-1 min-h-[280px] w-full rounded-3xl flex items-center justify-center p-8 relative transition-colors ring-1 ring-black/[0.06] dark:ring-white/10"
        :class="shadowLightStage ? 'bg-[#eef2f7]' : 'bg-[#12151d]'"
      >
        <button
          type="button"
          class="absolute top-4 right-4 h-8 px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          :class="shadowLightStage ? 'bg-black/10 hover:bg-black/15 text-zinc-800' : 'bg-white/10 hover:bg-white/15 text-white/90'"
          @click="shadowLightStage = !shadowLightStage"
        >
          <Sun v-if="!shadowLightStage" class="size-3.5 text-amber-300" />
          <Moon v-else class="size-3.5 text-zinc-700" />
          <span>{{ shadowLightStage ? '切暗色画布' : '切浅色画布' }}</span>
        </button>

        <div
          class="w-80 h-44 rounded-3xl flex flex-col items-center justify-center gap-1.5 transition-all"
          :class="shadowLightStage ? 'bg-white text-zinc-900' : 'bg-[#1c212e] text-white'"
          :style="{ boxShadow: shadowValue }"
        >
          <span class="text-base font-semibold">柔和悬浮阴影</span>
          <span class="text-xs font-mono opacity-60">{{ sX[0] }}px / {{ sY[0] }}px / {{ sBlur[0] }}px</span>
        </div>
      </div>

      <div
        class="rounded-3xl border p-5 space-y-4 shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">X 偏移</span><span class="font-mono font-semibold text-foreground">{{ sX[0] }}px</span></div>
            <Slider v-model="sX" :min="-40" :max="40" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">Y 偏移</span><span class="font-mono font-semibold text-foreground">{{ sY[0] }}px</span></div>
            <Slider v-model="sY" :min="-40" :max="60" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">模糊半径</span><span class="font-mono font-semibold text-foreground">{{ sBlur[0] }}px</span></div>
            <Slider v-model="sBlur" :min="0" :max="100" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">阴影浓度</span><span class="font-mono font-semibold text-foreground">{{ sAlpha[0] }}%</span></div>
            <Slider v-model="sAlpha" :min="2" :max="60" :step="1" />
          </div>
        </div>

        <div class="flex items-center justify-between gap-3 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <code class="text-xs font-mono text-muted-foreground truncate flex-1">{{ shadowCss }}</code>
          <button
            type="button"
            class="h-8 px-4 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all shrink-0 shadow-xs"
            @click="copyText(shadowCss, 'css')"
          >
            <Check v-if="copiedKey === 'css'" class="size-3.5" />
            <Copy v-else class="size-3.5" />
            <span>{{ copiedKey === 'css' ? '已复制 CSS' : '复制 box-shadow' }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
