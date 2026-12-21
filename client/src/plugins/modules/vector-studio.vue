<script setup lang="ts">
import { ref, computed } from 'vue';
import {
  Download,
  Copy,
  Check,
  RefreshCw,
  Sparkles,
  Zap,
  Compass,
  Code,
  Layers,
  Music,
  Camera,
  Flame,
  Heart,
  Globe,
  Shield,
  Rocket,
} from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

export type VectorToolId = 'icon' | 'wave';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    tool?: VectorToolId;
  }>(),
  {
    active: true,
    tool: 'icon',
  }
);

defineEmits<{
  'update:tool': [val: VectorToolId];
}>();

// ==================== 1. App Icon Studio (Text + 12 Crisp Vector Symbols) ====================
interface IconSymbol {
  id: string;
  label: string;
  icon: any;
  paths: string; // viewBox 0 0 24 24 for exported SVG
}

const VECTOR_SYMBOLS: IconSymbol[] = [
  { id: 'sparkles', label: '星芒', icon: Sparkles, paths: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/>' },
  { id: 'zap', label: '闪电', icon: Zap, paths: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>' },
  { id: 'compass', label: '指南', icon: Compass, paths: '<circle cx="12" cy="12" r="9"/><polygon points="16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9 16.2 7.8"/>' },
  { id: 'code', label: '代码', icon: Code, paths: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>' },
  { id: 'layers', label: '图层', icon: Layers, paths: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>' },
  { id: 'music', label: '音乐', icon: Music, paths: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>' },
  { id: 'camera', label: '相机', icon: Camera, paths: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>' },
  { id: 'flame', label: '火焰', icon: Flame, paths: '<path d="M12 2c.5 4-3 6.5-3 10a5 5 0 0 0 10 0c0-3-2-5.5-4-8-.5 2-1.5 3-3 3 0-2 0-3.5 0-5z"/>' },
  { id: 'heart', label: '爱心', icon: Heart, paths: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21.2l7.8-7.8 1-1a5.5 5.5 0 0 0 0-7.8z"/>' },
  { id: 'globe', label: '地球', icon: Globe, paths: '<circle cx="12" cy="12" r="9"/><line x1="3" y1="12" x2="21" y2="12"/><path d="M12 3a13 13 0 0 1 3.5 9 13 13 0 0 1-3.5 9 13 13 0 0 1-3.5-9A13 13 0 0 1 12 3z"/>' },
  { id: 'shield', label: '安全', icon: Shield, paths: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>' },
  { id: 'rocket', label: '火箭', icon: Rocket, paths: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>' },
];

const ICON_GRADIENTS = [
  { name: '海洋蓝', c1: '#38bdf8', c2: '#2563eb' },
  { name: '极光紫', c1: '#c084fc', c2: '#6d28d9' },
  { name: '落日橙', c1: '#fb923c', c2: '#e11d48' },
  { name: '翠绿', c1: '#4ade80', c2: '#059669' },
  { name: '玫瑰粉', c1: '#f472b6', c2: '#db2777' },
  { name: '暗夜曜石', c1: '#3f3f46', c2: '#09090b' },
  { name: '暖金', c1: '#fde047', c2: '#ea580c' },
  { name: '青碧', c1: '#2dd4bf', c2: '#0284c7' },
];

const iconKind = ref<'symbol' | 'text'>('symbol');
const activeSymbolId = ref('sparkles');
const glyph = ref('ZL');
const iconC1 = ref('#38bdf8');
const iconC2 = ref('#2563eb');
const textColor = ref('#ffffff');
const radiusPct = ref([24]);
const symbolScale = ref([56]);
const angle = ref([135]);
const iconGloss = ref(true);
const copiedKey = ref('');

const activeSymbol = computed(
  () => VECTOR_SYMBOLS.find((s) => s.id === activeSymbolId.value) || VECTOR_SYMBOLS[0]
);

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const iconSvgMarkup = computed(() => {
  const rx = Math.round((radiusPct.value[0] / 100) * 512);
  const rad = ((angle.value[0] - 90) * Math.PI) / 180;
  const x1 = Math.round(50 - Math.cos(rad) * 50);
  const y1 = Math.round(50 - Math.sin(rad) * 50);
  const x2 = Math.round(50 + Math.cos(rad) * 50);
  const y2 = Math.round(50 + Math.sin(rad) * 50);
  const glossDef = iconGloss.value
    ? `\n    <linearGradient id="gloss" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.28" /><stop offset="55%" stop-color="#ffffff" stop-opacity="0" /></linearGradient>`
    : '';
  const glossRect = iconGloss.value ? `\n  <rect width="512" height="512" rx="${rx}" fill="url(#gloss)" />` : '';

  let foreground = '';
  if (iconKind.value === 'symbol') {
    const px = Math.round((symbolScale.value[0] / 100) * 512);
    const offset = Math.round((512 - px) / 2);
    const s = (px / 24).toFixed(3);
    foreground = `\n  <g transform="translate(${offset}, ${offset}) scale(${s})" fill="none" stroke="${textColor.value}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${activeSymbol.value.paths}</g>`;
  } else {
    const fontPx = Math.round((symbolScale.value[0] / 100) * 380);
    foreground = `\n  <text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" fill="${textColor.value}" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif" font-weight="700" font-size="${fontPx}">${escXml(glyph.value || 'Z')}</text>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">
      <stop offset="0%" stop-color="${iconC1.value}" />
      <stop offset="100%" stop-color="${iconC2.value}" />
    </linearGradient>${glossDef}
  </defs>
  <rect width="512" height="512" rx="${rx}" fill="url(#bg)" />${glossRect}${foreground}
</svg>`;
});

const iconDataUri = computed(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvgMarkup.value)}`);

function exportSvgToPng(svgMarkup: string, width: number, height: number, filename: string) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);
    canvas.toBlob((pngBlob) => {
      if (!pngBlob) return;
      const pngUrl = URL.createObjectURL(pngBlob);
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(pngUrl);
      toast.success(`已导出 ${filename}`);
    }, 'image/png');
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    toast.error('PNG 渲染失败');
  };
  img.src = url;
}

// ==================== 2. SVG Wave Studio (Smooth Curve + Geometric Poly) ====================
const WAVE_PALETTES = [
  { name: '海洋极光', bg: '#0f172a', c1: '#38bdf8', c2: '#6366f1' },
  { name: '落日熔金', bg: '#1c1917', c1: '#fb923c', c2: '#e11d48' },
  { name: '翡翠森林', bg: '#052e16', c1: '#4ade80', c2: '#0d9488' },
  { name: '紫罗兰夜', bg: '#1e1b4b', c1: '#c084fc', c2: '#ec4899' },
  { name: '晴空云白', bg: '#f8fafc', c1: '#60a5fa', c2: '#3b82f6' },
];

const waveStyle = ref<'smooth' | 'poly'>('smooth');
const waveBg = ref('#0f172a');
const waveC1 = ref('#38bdf8');
const waveC2 = ref('#6366f1');
const layers = ref([3]);
const amplitude = ref([65]);
const seed = ref(7);

function makeWavePath(layerIdx: number, total: number, amp: number, s: number, style: 'smooth' | 'poly'): string {
  const w = 1200;
  const h = 420;
  const baseY = 170 + (layerIdx / Math.max(1, total)) * 130;
  const segs = style === 'poly' ? 6 : 4;
  const step = w / segs;
  let d = `M 0 ${Math.round(baseY)}`;
  for (let i = 0; i < segs; i++) {
    const x1 = i * step + step * 0.5;
    const x2 = (i + 1) * step;
    const wave = Math.sin((i + 1) * 1.7 + layerIdx * 1.3 + s * 0.9) * amp;
    const y1 = Math.round(baseY + wave);
    const y2 = Math.round(baseY + Math.cos((i + 1) * 1.4 + layerIdx + s) * (amp * 0.45));
    if (style === 'poly') {
      d += ` L ${Math.round(x1)} ${y1} L ${Math.round(x2)} ${y2}`;
    } else {
      d += ` Q ${Math.round(x1)} ${y1}, ${Math.round(x2)} ${y2}`;
    }
  }
  d += ` L ${w} ${h} L 0 ${h} Z`;
  return d;
}

const wavePaths = computed(() => {
  const count = Math.max(1, Math.min(5, layers.value[0]));
  return Array.from({ length: count }, (_, idx) => ({
    d: makeWavePath(idx, count, amplitude.value[0], seed.value, waveStyle.value),
    opacity: Number((0.28 + ((idx + 1) / count) * 0.62).toFixed(2)),
  }));
});

const waveSvgCode = computed(() => {
  const paths = wavePaths.value
    .map((p) => `  <path d="${p.d}" fill="url(#waveGrad)" fill-opacity="${p.opacity}" />`)
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" preserveAspectRatio="none">
  <defs>
    <linearGradient id="waveGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${waveC1.value}" />
      <stop offset="100%" stop-color="${waveC2.value}" />
    </linearGradient>
  </defs>
  <rect width="1200" height="420" fill="${waveBg.value}" />
${paths}
</svg>`;
});

function downloadCurrentPng() {
  if (props.tool === 'icon') {
    exportSvgToPng(iconSvgMarkup.value, 512, 512, 'app-icon-512.png');
  } else {
    exportSvgToPng(waveSvgCode.value, 1800, 630, `zenlink-waves-${seed.value}.png`);
  }
}

function downloadCurrentSvg() {
  const isIcon = props.tool === 'icon';
  const markup = isIcon ? iconSvgMarkup.value : waveSvgCode.value;
  const filename = isIcon ? 'app-icon.svg' : `zenlink-waves-${seed.value}.svg`;
  const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  toast.success(`已导出 ${filename}`);
}

async function copyCurrentSvg() {
  const markup = props.tool === 'icon' ? iconSvgMarkup.value : waveSvgCode.value;
  try {
    await navigator.clipboard.writeText(markup);
    copiedKey.value = 'svg';
    setTimeout(() => { copiedKey.value = ''; }, 1400);
    toast.success('已复制 SVG 代码');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <!-- ==================== 1. APP ICON STUDIO (Full-Viewport Balanced Stage) ==================== -->
    <div v-if="props.tool === 'icon'" class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1fr_348px] xl:grid-cols-[1fr_384px] gap-5">
      <!-- Left: Full-Height Real-World Context Showcase -->
      <div
        class="shrink-0 lg:shrink min-h-[340px] lg:min-h-0 rounded-3xl border p-8 flex flex-col items-center justify-center gap-8"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-end justify-center gap-8 sm:gap-12 flex-wrap">
          <div class="flex flex-col items-center gap-3">
            <img
              :src="iconDataUri"
              alt="512px 应用图标预览"
              class="size-48 sm:size-56 overflow-hidden shadow-2xl transition-all"
              :style="{ borderRadius: `${radiusPct[0]}%` }"
            />
            <span class="text-xs text-muted-foreground font-mono">512 × 512 px</span>
          </div>

          <div class="flex flex-col items-center gap-2.5">
            <img
              :src="iconDataUri"
              alt="Dock 64px 预览"
              class="size-16 overflow-hidden shadow-lg transition-all"
              :style="{ borderRadius: `${radiusPct[0]}%` }"
            />
            <span class="text-[11px] text-muted-foreground font-mono">64px</span>
          </div>

          <div class="flex flex-col items-center gap-2.5">
            <img
              :src="iconDataUri"
              alt="桌面 32px 预览"
              class="size-9 overflow-hidden shadow-md transition-all"
              :style="{ borderRadius: `${radiusPct[0]}%` }"
            />
            <span class="text-[11px] text-muted-foreground font-mono">32px</span>
          </div>
        </div>

        <!-- Real-World Context Strip: Browser Tab + Dock Bar -->
        <div class="flex items-center justify-center gap-3 flex-wrap">
          <div class="h-9 px-3.5 rounded-full bg-foreground/[0.05] inline-flex items-center gap-2 text-xs text-foreground/85">
            <img
              :src="iconDataUri"
              alt="标签页图标"
              class="size-4 overflow-hidden shrink-0"
              :style="{ borderRadius: `${radiusPct[0]}%` }"
            />
            <span>ZenLink · 浏览器标签预览</span>
          </div>
          <div class="h-9 px-3.5 rounded-full bg-foreground/[0.05] inline-flex items-center gap-2 text-xs text-muted-foreground font-mono">
            <span>圆角 {{ radiusPct[0] }}% · {{ iconKind === 'symbol' ? activeSymbol.label : glyph || 'Z' }}</span>
          </div>
        </div>
      </div>

      <!-- Right: Full-Height Controls Card -->
      <div
        class="shrink-0 lg:shrink lg:min-h-0 rounded-3xl border p-5 flex flex-col justify-between gap-4 lg:overflow-y-auto scrollbar-none"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-4">
          <!-- Symbol vs Text -->
          <div class="grid grid-cols-2 gap-1 p-0.5 rounded-full bg-foreground/[0.06]">
            <button
              type="button"
              class="h-7 rounded-full text-xs cursor-pointer transition-all"
              :class="iconKind === 'symbol' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="iconKind = 'symbol'"
            >
              矢量图标
            </button>
            <button
              type="button"
              class="h-7 rounded-full text-xs cursor-pointer transition-all"
              :class="iconKind === 'text' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="iconKind = 'text'"
            >
              文字 / Emoji
            </button>
          </div>

          <div v-if="iconKind === 'symbol'" class="grid grid-cols-6 gap-1.5">
            <button
              v-for="sym in VECTOR_SYMBOLS"
              :key="sym.id"
              type="button"
              class="h-9 rounded-xl flex items-center justify-center cursor-pointer transition-all"
              :class="activeSymbolId === sym.id ? 'bg-foreground text-background shadow-xs' : 'bg-foreground/[0.05] text-foreground/80 hover:bg-foreground/[0.11]'"
              :title="sym.label"
              @click="activeSymbolId = sym.id"
            >
              <component :is="sym.icon" class="size-4" />
            </button>
          </div>

          <div v-else class="space-y-1.5">
            <input
              v-model="glyph"
              type="text"
              maxlength="4"
              placeholder="输入 1–4 个字符或 Emoji"
              class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-sm font-semibold text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
            />
          </div>

          <!-- Gradients + Custom Swatch Wells (Zero Chromium Square Padding) -->
          <div class="space-y-2">
            <span class="text-[11px] text-muted-foreground block">背景配色</span>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="g in ICON_GRADIENTS"
                :key="g.name"
                type="button"
                class="h-8 rounded-xl cursor-pointer transition-transform hover:scale-105 active:scale-95 ring-1 ring-black/10 dark:ring-white/10"
                :style="{ background: `linear-gradient(135deg, ${g.c1}, ${g.c2})` }"
                :title="g.name"
                @click="iconC1 = g.c1; iconC2 = g.c2"
              />
            </div>
            <div class="grid grid-cols-3 gap-2 pt-0.5">
              <label class="flex items-center gap-1.5 cursor-pointer text-[11px] text-muted-foreground">
                <span class="relative size-6 rounded-lg ring-1 ring-black/15 dark:ring-white/20 overflow-hidden shrink-0" :style="{ backgroundColor: iconC1 }">
                  <input v-model="iconC1" type="color" aria-label="图标起始色" class="absolute inset-0 opacity-0 w-full h-full cursor-pointer" />
                </span>
                <span>起始色</span>
              </label>
              <label class="flex items-center gap-1.5 cursor-pointer text-[11px] text-muted-foreground">
                <span class="relative size-6 rounded-lg ring-1 ring-black/15 dark:ring-white/20 overflow-hidden shrink-0" :style="{ backgroundColor: iconC2 }">
                  <input v-model="iconC2" type="color" aria-label="图标结束色" class="absolute inset-0 opacity-0 w-full h-full cursor-pointer" />
                </span>
                <span>结束色</span>
              </label>
              <label class="flex items-center gap-1.5 cursor-pointer text-[11px] text-muted-foreground">
                <span class="relative size-6 rounded-lg ring-1 ring-black/15 dark:ring-white/20 overflow-hidden shrink-0" :style="{ backgroundColor: textColor }">
                  <input v-model="textColor" type="color" aria-label="图标图形色" class="absolute inset-0 opacity-0 w-full h-full cursor-pointer" />
                </span>
                <span>图形色</span>
              </label>
            </div>
          </div>

          <!-- Sliders -->
          <div class="space-y-3 pt-1">
            <div class="space-y-1.5">
              <div class="flex justify-between text-xs"><span class="text-muted-foreground">圆角比例</span><span class="font-mono text-foreground">{{ radiusPct[0] }}%</span></div>
              <Slider v-model="radiusPct" :min="0" :max="50" :step="1" />
            </div>
            <div class="space-y-1.5">
              <div class="flex justify-between text-xs"><span class="text-muted-foreground">图形大小</span><span class="font-mono text-foreground">{{ symbolScale[0] }}%</span></div>
              <Slider v-model="symbolScale" :min="32" :max="76" :step="2" />
            </div>
            <label class="flex items-center justify-between pt-1 cursor-pointer">
              <span class="text-xs text-foreground/85">顶部玻璃高光</span>
              <input v-model="iconGloss" type="checkbox" class="accent-primary cursor-pointer" />
            </label>
          </div>
        </div>

        <!-- Export Buttons -->
        <div class="space-y-2 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <button
            type="button"
            class="w-full h-9 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-sm transition-all"
            @click="downloadCurrentPng"
          >
            <Download class="size-3.5" />
            <span>导出 512px PNG</span>
          </button>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              class="h-8 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs font-medium text-foreground inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              @click="downloadCurrentSvg"
            >
              <Download class="size-3" />
              <span>下载 SVG</span>
            </button>
            <button
              type="button"
              class="h-8 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs font-medium text-foreground inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              @click="copyCurrentSvg"
            >
              <Check v-if="copiedKey === 'svg'" class="size-3 text-emerald-500" />
              <Copy v-else class="size-3" />
              <span>{{ copiedKey === 'svg' ? '已复制' : '复制 SVG' }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== 2. SVG WAVE STUDIO (Full-Viewport Expandable Canvas) ==================== -->
    <div v-else class="min-h-full w-full flex flex-col gap-5">
      <div class="flex-1 min-h-[260px] w-full rounded-3xl overflow-hidden shadow-xl ring-1 ring-black/[0.08] dark:ring-white/10 relative">
        <button
          type="button"
          class="absolute top-4 right-4 z-10 h-8 px-3.5 rounded-full bg-black/40 hover:bg-black/60 backdrop-blur-md text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          @click="seed++"
        >
          <RefreshCw class="size-3.5" />
          <span>随机形态</span>
        </button>
        <svg viewBox="0 0 1200 420" preserveAspectRatio="none" class="w-full h-full block">
          <defs>
            <linearGradient id="vector-wave-live-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" :stop-color="waveC1" />
              <stop offset="100%" :stop-color="waveC2" />
            </linearGradient>
          </defs>
          <rect width="1200" height="420" :fill="waveBg" />
          <path
            v-for="(p, idx) in wavePaths"
            :key="idx"
            :d="p.d"
            fill="url(#vector-wave-live-grad)"
            :fill-opacity="p.opacity"
          />
        </svg>
      </div>

      <div
        class="rounded-3xl border p-5 space-y-4 shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-1.5 flex-wrap">
            <button
              v-for="p in WAVE_PALETTES"
              :key="p.name"
              type="button"
              class="h-7 px-3 rounded-full text-xs cursor-pointer transition-all"
              :class="waveBg === p.bg && waveC1 === p.c1 && waveC2 === p.c2 ? 'bg-foreground text-background font-semibold' : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.11]'"
              @click="waveBg = p.bg; waveC1 = p.c1; waveC2 = p.c2"
            >
              {{ p.name }}
            </button>
          </div>

          <div class="inline-flex p-0.5 rounded-full bg-foreground/[0.06]">
            <button
              type="button"
              class="h-7 px-3 rounded-full text-xs cursor-pointer transition-all"
              :class="waveStyle === 'smooth' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="waveStyle = 'smooth'"
            >
              柔和曲线
            </button>
            <button
              type="button"
              class="h-7 px-3 rounded-full text-xs cursor-pointer transition-all"
              :class="waveStyle === 'poly' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="waveStyle = 'poly'"
            >
              几何折线
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-5 items-center pt-1">
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">波浪层数</span><span class="font-mono font-semibold text-foreground">{{ layers[0] }} 层</span></div>
            <Slider v-model="layers" :min="1" :max="5" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span class="text-muted-foreground">起伏振幅</span><span class="font-mono font-semibold text-foreground">{{ amplitude[0] }}</span></div>
            <Slider v-model="amplitude" :min="20" :max="130" :step="5" />
          </div>
          <div class="flex items-center justify-end gap-2">
            <button
              type="button"
              class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="copyCurrentSvg"
            >
              <Check v-if="copiedKey === 'svg'" class="size-3 text-emerald-500" />
              <Copy v-else class="size-3" />
              <span>{{ copiedKey === 'svg' ? '已复制' : '复制 SVG' }}</span>
            </button>
            <button
              type="button"
              class="h-8 px-4 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
              @click="downloadCurrentPng"
            >
              <Download class="size-3.5" />
              <span>导出高清 PNG</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
