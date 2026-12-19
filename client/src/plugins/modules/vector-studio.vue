<script setup lang="ts">
import { ref, computed } from 'vue';
import { AppWindow, Waves, Download, Copy, Check, RefreshCw } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

export type VectorSubMode = 'icon' | 'wave';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    subMode?: VectorSubMode;
  }>(),
  {
    active: true,
    subMode: 'icon',
  }
);

const emit = defineEmits<{
  'update:subMode': [mode: VectorSubMode];
}>();

const activeMode = computed<VectorSubMode>({
  get: () => props.subMode,
  set: (v) => emit('update:subMode', v),
});

// ==================== 1. App Icon Studio ====================
const ICON_GRADIENTS = [
  { name: 'iOS 蓝', c1: '#38bdf8', c2: '#2563eb' },
  { name: '极光紫', c1: '#c084fc', c2: '#6d28d9' },
  { name: '落日橙', c1: '#fb923c', c2: '#e11d48' },
  { name: '翠绿', c1: '#4ade80', c2: '#059669' },
  { name: '玫瑰粉', c1: '#f472b6', c2: '#db2777' },
  { name: '暗夜曜石', c1: '#3f3f46', c2: '#09090b' },
  { name: '暖金', c1: '#fde047', c2: '#ea580c' },
  { name: '青碧', c1: '#2dd4bf', c2: '#0284c7' },
];

const glyph = ref('ZL');
const iconC1 = ref('#38bdf8');
const iconC2 = ref('#2563eb');
const textColor = ref('#ffffff');
const radiusPct = ref(24);
const fontSize = ref(210);
const angle = ref(135);
const copiedKey = ref('');

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const iconSvgMarkup = computed(() => {
  const rx = Math.round((radiusPct.value / 100) * 512);
  const rad = ((angle.value - 90) * Math.PI) / 180;
  const x1 = Math.round(50 - Math.cos(rad) * 50);
  const y1 = Math.round(50 - Math.sin(rad) * 50);
  const x2 = Math.round(50 + Math.cos(rad) * 50);
  const y2 = Math.round(50 + Math.sin(rad) * 50);
  const safeGlyph = escXml(glyph.value || 'Z');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">
      <stop offset="0%" stop-color="${iconC1.value}" />
      <stop offset="100%" stop-color="${iconC2.value}" />
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${rx}" fill="url(#bg)" />
  <text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" fill="${textColor.value}" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif" font-weight="700" font-size="${fontSize.value}">${safeGlyph}</text>
</svg>`;
});

function downloadIconPng() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const blob = new Blob([iconSvgMarkup.value], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    ctx.drawImage(img, 0, 0, 512, 512);
    URL.revokeObjectURL(url);
    canvas.toBlob((pngBlob) => {
      if (!pngBlob) return;
      const pngUrl = URL.createObjectURL(pngBlob);
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = `app-icon-512.png`;
      a.click();
      URL.revokeObjectURL(pngUrl);
      toast.success('已导出 512×512 PNG 图标');
    }, 'image/png');
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    toast.error('PNG 渲染失败');
  };
  img.src = url;
}

// ==================== 2. SVG Wave Studio ====================
const WAVE_PALETTES = [
  { name: '海洋极光', bg: '#0f172a', c1: '#38bdf8', c2: '#6366f1' },
  { name: '落日熔金', bg: '#1c1917', c1: '#fb923c', c2: '#e11d48' },
  { name: '翡翠森林', bg: '#052e16', c1: '#4ade80', c2: '#0d9488' },
  { name: '紫罗兰夜', bg: '#1e1b4b', c1: '#c084fc', c2: '#ec4899' },
  { name: '晴空云白', bg: '#f8fafc', c1: '#60a5fa', c2: '#3b82f6' },
];

const waveBg = ref('#0f172a');
const waveC1 = ref('#38bdf8');
const waveC2 = ref('#6366f1');
const layers = ref(3);
const amplitude = ref(65);
const seed = ref(7);

function makeWavePath(layerIdx: number, total: number, amp: number, s: number): string {
  const w = 1200;
  const h = 420;
  const baseY = 170 + (layerIdx / Math.max(1, total)) * 130;
  const segs = 4;
  const step = w / segs;
  let d = `M 0 ${Math.round(baseY)}`;
  for (let i = 0; i < segs; i++) {
    const x1 = i * step + step * 0.5;
    const x2 = (i + 1) * step;
    const wave = Math.sin((i + 1) * 1.7 + layerIdx * 1.3 + s * 0.9) * amp;
    const y1 = Math.round(baseY + wave);
    const y2 = Math.round(baseY + Math.cos((i + 1) * 1.4 + layerIdx + s) * (amp * 0.45));
    d += ` Q ${Math.round(x1)} ${y1}, ${Math.round(x2)} ${y2}`;
  }
  d += ` L ${w} ${h} L 0 ${h} Z`;
  return d;
}

const wavePaths = computed(() => {
  const count = Math.max(1, Math.min(5, layers.value));
  return Array.from({ length: count }, (_, idx) => ({
    d: makeWavePath(idx, count, amplitude.value, seed.value),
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

function downloadCurrentSvg() {
  const isIcon = activeMode.value === 'icon';
  const markup = isIcon ? iconSvgMarkup.value : waveSvgCode.value;
  const filename = isIcon
    ? `app-icon-${(glyph.value || 'icon').replace(/[^a-zA-Z0-9_-]/g, '') || 'icon'}.svg`
    : `zenlink-waves-${seed.value}.svg`;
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
  const markup = activeMode.value === 'icon' ? iconSvgMarkup.value : waveSvgCode.value;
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
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden p-4 sm:p-5 select-none">
    <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_340px] xl:grid-cols-[1fr_360px] gap-4 sm:gap-5">
      <!-- Left: Live Vector Canvas -->
      <section
        class="min-h-[300px] lg:min-h-0 flex flex-col rounded-2xl border overflow-hidden"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div
          class="px-4 py-2.5 border-b flex items-center justify-between gap-2 flex-wrap shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]" role="tablist" aria-label="矢量图形模式">
            <button
              type="button"
              role="tab"
              :aria-selected="activeMode === 'icon'"
              class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap transition-all cursor-pointer"
              :class="activeMode === 'icon' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="activeMode = 'icon'"
            >
              <AppWindow class="size-3.5" />
              <span>应用图标</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeMode === 'wave'"
              class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap transition-all cursor-pointer"
              :class="activeMode === 'wave' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="activeMode = 'wave'"
            >
              <Waves class="size-3.5" />
              <span>SVG 波浪</span>
            </button>
          </div>

          <button
            v-if="activeMode === 'wave'"
            type="button"
            class="h-7 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="seed++"
          >
            <RefreshCw class="size-3 text-primary" />
            <span>随机形态</span>
          </button>
        </div>

        <!-- Icon Multi-Size Showcase -->
        <div
          v-if="activeMode === 'icon'"
          class="flex-1 p-6 flex flex-col items-center justify-center gap-6"
          style="background-image: radial-gradient(rgba(128,128,128,0.16) 1px, transparent 1px); background-size: 18px 18px;"
        >
          <div class="flex items-end justify-center gap-6 sm:gap-8 flex-wrap">
            <div class="flex flex-col items-center gap-2">
              <div
                class="size-40 sm:size-44 shadow-2xl flex items-center justify-center font-bold transition-all"
                :style="{
                  background: `linear-gradient(${angle}deg, ${iconC1}, ${iconC2})`,
                  borderRadius: `${radiusPct}%`,
                  color: textColor,
                  fontSize: `${Math.round(fontSize * 0.34)}px`,
                }"
              >
                {{ glyph || 'Z' }}
              </div>
              <span class="text-[11px] text-muted-foreground font-mono">512px</span>
            </div>

            <div class="flex flex-col items-center gap-2">
              <div
                class="size-16 shadow-lg flex items-center justify-center font-bold transition-all"
                :style="{
                  background: `linear-gradient(${angle}deg, ${iconC1}, ${iconC2})`,
                  borderRadius: `${radiusPct}%`,
                  color: textColor,
                  fontSize: `${Math.round(fontSize * 0.125)}px`,
                }"
              >
                {{ glyph || 'Z' }}
              </div>
              <span class="text-[11px] text-muted-foreground font-mono">64px</span>
            </div>

            <div class="flex flex-col items-center gap-2">
              <div
                class="size-9 shadow-md flex items-center justify-center font-bold transition-all"
                :style="{
                  background: `linear-gradient(${angle}deg, ${iconC1}, ${iconC2})`,
                  borderRadius: `${radiusPct}%`,
                  color: textColor,
                  fontSize: `${Math.round(fontSize * 0.07)}px`,
                }"
              >
                {{ glyph || 'Z' }}
              </div>
              <span class="text-[11px] text-muted-foreground font-mono">32px</span>
            </div>
          </div>
        </div>

        <!-- Wave Full Canvas -->
        <div v-else class="flex-1 p-5 flex items-center justify-center">
          <div class="w-full h-full min-h-[260px] rounded-2xl overflow-hidden border shadow-md" :style="{ borderColor: 'var(--zen-glass-border)' }">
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
        </div>
      </section>

      <!-- Right: Inspector & Export -->
      <aside
        class="rounded-2xl border p-4 sm:p-5 flex flex-col justify-between gap-4 lg:overflow-y-auto"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-4">
          <div class="text-xs font-semibold text-foreground">
            {{ activeMode === 'icon' ? '图标外观' : '波浪参数' }}
          </div>

          <template v-if="activeMode === 'icon'">
            <label class="block space-y-1.5">
              <span class="text-xs text-muted-foreground">文字 / Emoji（1–4 字符）</span>
              <input
                v-model="glyph"
                type="text"
                maxlength="4"
                class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-sm font-semibold text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
              />
            </label>

            <div class="space-y-1.5">
              <span class="text-xs text-muted-foreground block">精选渐变</span>
              <div class="grid grid-cols-4 gap-2">
                <button
                  v-for="g in ICON_GRADIENTS"
                  :key="g.name"
                  type="button"
                  class="h-8 rounded-xl border border-white/15 cursor-pointer transition-transform hover:scale-105 active:scale-95"
                  :style="{ background: `linear-gradient(135deg, ${g.c1}, ${g.c2})` }"
                  :title="g.name"
                  @click="iconC1 = g.c1; iconC2 = g.c2"
                />
              </div>
            </div>

            <div class="grid grid-cols-3 gap-2">
              <label class="space-y-1">
                <span class="text-[11px] text-muted-foreground block">起始色</span>
                <input v-model="iconC1" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
              <label class="space-y-1">
                <span class="text-[11px] text-muted-foreground block">结束色</span>
                <input v-model="iconC2" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
              <label class="space-y-1">
                <span class="text-[11px] text-muted-foreground block">文字色</span>
                <input v-model="textColor" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
            </div>

            <label class="block space-y-1">
              <div class="flex justify-between text-xs text-muted-foreground"><span>圆角半径</span><span class="font-mono">{{ radiusPct }}%</span></div>
              <input v-model.number="radiusPct" type="range" min="0" max="50" class="w-full accent-primary cursor-pointer" />
            </label>

            <label class="block space-y-1">
              <div class="flex justify-between text-xs text-muted-foreground"><span>字号大小</span><span class="font-mono">{{ fontSize }}px</span></div>
              <input v-model.number="fontSize" type="range" min="100" max="320" class="w-full accent-primary cursor-pointer" />
            </label>

            <label class="block space-y-1">
              <div class="flex justify-between text-xs text-muted-foreground"><span>渐变角度</span><span class="font-mono">{{ angle }}°</span></div>
              <input v-model.number="angle" type="range" min="0" max="360" class="w-full accent-primary cursor-pointer" />
            </label>
          </template>

          <template v-else>
            <div class="space-y-1.5">
              <span class="text-xs text-muted-foreground block">主题配色</span>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="p in WAVE_PALETTES"
                  :key="p.name"
                  type="button"
                  class="h-7 px-2.5 rounded-full text-xs cursor-pointer transition-all"
                  :class="waveBg === p.bg && waveC1 === p.c1 && waveC2 === p.c2 ? 'bg-primary text-primary-foreground font-medium shadow-xs' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
                  @click="waveBg = p.bg; waveC1 = p.c1; waveC2 = p.c2"
                >
                  {{ p.name }}
                </button>
              </div>
            </div>

            <div class="grid grid-cols-3 gap-2">
              <label class="space-y-1"><span class="text-[11px] text-muted-foreground block">背景</span><input v-model="waveBg" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" /></label>
              <label class="space-y-1"><span class="text-[11px] text-muted-foreground block">色标 1</span><input v-model="waveC1" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" /></label>
              <label class="space-y-1"><span class="text-[11px] text-muted-foreground block">色标 2</span><input v-model="waveC2" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" /></label>
            </div>

            <label class="block space-y-1">
              <div class="flex justify-between text-xs text-muted-foreground"><span>波浪层数</span><span class="font-mono">{{ layers }} 层</span></div>
              <input v-model.number="layers" type="range" min="1" max="5" step="1" class="w-full accent-primary cursor-pointer" />
            </label>

            <label class="block space-y-1">
              <div class="flex justify-between text-xs text-muted-foreground"><span>波幅起伏</span><span class="font-mono">{{ amplitude }}</span></div>
              <input v-model.number="amplitude" type="range" min="20" max="130" step="5" class="w-full accent-primary cursor-pointer" />
            </label>
          </template>
        </div>

        <!-- Export Actions -->
        <div class="space-y-2 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <button
            v-if="activeMode === 'icon'"
            type="button"
            class="w-full h-9 rounded-xl bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs active:scale-[0.99] transition-all"
            @click="downloadIconPng"
          >
            <Download class="size-3.5" />
            <span>导出 512px PNG</span>
          </button>

          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              class="h-9 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              :class="activeMode === 'wave' ? 'bg-primary hover:opacity-92 text-primary-foreground shadow-xs' : 'bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground'"
              @click="downloadCurrentSvg"
            >
              <Download class="size-3.5" />
              <span>下载 SVG</span>
            </button>
            <button
              type="button"
              class="h-9 rounded-xl bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              @click="copyCurrentSvg"
            >
              <Check v-if="copiedKey === 'svg'" class="size-3.5 text-emerald-500" />
              <Copy v-else class="size-3.5" />
              <span>{{ copiedKey === 'svg' ? '已复制' : '复制 SVG' }}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>
