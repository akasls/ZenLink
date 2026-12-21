<script setup lang="ts">
import { ref, computed } from 'vue';
import { Download, Copy, Check, RefreshCw, AppWindow, Waves } from 'lucide-vue-next';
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

const emit = defineEmits<{
  'update:tool': [val: VectorToolId];
}>();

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
const radiusPct = ref([24]);
const fontSize = ref([210]);
const angle = ref([135]);
const iconGloss = ref(true);
const copiedKey = ref('');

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
  const safeGlyph = escXml(glyph.value || 'Z');
  const glossDef = iconGloss.value
    ? `\n    <linearGradient id="gloss" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.28" /><stop offset="55%" stop-color="#ffffff" stop-opacity="0" /></linearGradient>`
    : '';
  const glossRect = iconGloss.value ? `\n  <rect width="512" height="512" rx="${rx}" fill="url(#gloss)" />` : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">
      <stop offset="0%" stop-color="${iconC1.value}" />
      <stop offset="100%" stop-color="${iconC2.value}" />
    </linearGradient>${glossDef}
  </defs>
  <rect width="512" height="512" rx="${rx}" fill="url(#bg)" />${glossRect}
  <text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" fill="${textColor.value}" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif" font-weight="700" font-size="${fontSize.value[0]}">${safeGlyph}</text>
</svg>`;
});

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
const layers = ref([3]);
const amplitude = ref([65]);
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
  const count = Math.max(1, Math.min(5, layers.value[0]));
  return Array.from({ length: count }, (_, idx) => ({
    d: makeWavePath(idx, count, amplitude.value[0], seed.value),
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
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden p-3.5 sm:p-5 select-none">
    <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_320px] xl:grid-cols-[1fr_344px] gap-4">
      <!-- Left: Dark Studio Vector Artboard -->
      <section class="min-h-[320px] lg:min-h-0 flex flex-col rounded-2xl bg-[#0a0c11]/85 ring-1 ring-white/[0.07] overflow-hidden">
        <div class="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0 bg-white/[0.02]">
          <span class="text-xs font-medium text-white/90">
            {{ props.tool === 'icon' ? '应用图标多尺寸画布' : 'SVG 波浪实时画布' }}
          </span>
          <button
            v-if="props.tool === 'wave'"
            type="button"
            class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-white/90 inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="seed++"
          >
            <RefreshCw class="size-3 text-sky-400" />
            <span>随机形态</span>
          </button>
        </div>

        <!-- Icon Multi-Size Showcase -->
        <div
          v-if="props.tool === 'icon'"
          class="flex-1 p-6 flex flex-col items-center justify-center gap-6"
          style="background-image: radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px); background-size: 20px 20px;"
        >
          <div class="flex items-end justify-center gap-6 sm:gap-9 flex-wrap">
            <div class="flex flex-col items-center gap-2.5">
              <div
                class="relative size-44 sm:size-48 shadow-[0_24px_60px_rgba(0,0,0,0.55)] flex items-center justify-center font-bold overflow-hidden transition-all"
                :style="{
                  background: `linear-gradient(${angle[0]}deg, ${iconC1}, ${iconC2})`,
                  borderRadius: `${radiusPct[0]}%`,
                  color: textColor,
                  fontSize: `${Math.round(fontSize[0] * 0.36)}px`,
                }"
              >
                <span
                  v-if="iconGloss"
                  class="absolute inset-0 pointer-events-none"
                  style="background: linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0) 55%)"
                />
                <span class="relative z-10">{{ glyph || 'Z' }}</span>
              </div>
              <span class="text-[11px] text-white/45 font-mono">512 × 512</span>
            </div>

            <div class="flex flex-col items-center gap-2.5">
              <div
                class="relative size-16 shadow-xl flex items-center justify-center font-bold overflow-hidden transition-all"
                :style="{
                  background: `linear-gradient(${angle[0]}deg, ${iconC1}, ${iconC2})`,
                  borderRadius: `${radiusPct[0]}%`,
                  color: textColor,
                  fontSize: `${Math.round(fontSize[0] * 0.125)}px`,
                }"
              >
                <span
                  v-if="iconGloss"
                  class="absolute inset-0 pointer-events-none"
                  style="background: linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0) 55%)"
                />
                <span class="relative z-10">{{ glyph || 'Z' }}</span>
              </div>
              <span class="text-[11px] text-white/45 font-mono">64px</span>
            </div>

            <div class="flex flex-col items-center gap-2.5">
              <div
                class="relative size-9 shadow-lg flex items-center justify-center font-bold overflow-hidden transition-all"
                :style="{
                  background: `linear-gradient(${angle[0]}deg, ${iconC1}, ${iconC2})`,
                  borderRadius: `${radiusPct[0]}%`,
                  color: textColor,
                  fontSize: `${Math.round(fontSize[0] * 0.07)}px`,
                }"
              >
                <span
                  v-if="iconGloss"
                  class="absolute inset-0 pointer-events-none"
                  style="background: linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0) 55%)"
                />
                <span class="relative z-10">{{ glyph || 'Z' }}</span>
              </div>
              <span class="text-[11px] text-white/45 font-mono">32px</span>
            </div>
          </div>
        </div>

        <!-- Wave Full Canvas -->
        <div v-else class="flex-1 p-5 flex items-center justify-center">
          <div class="w-full h-full min-h-[260px] rounded-2xl overflow-hidden ring-1 ring-white/12 shadow-2xl">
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

      <!-- Right: Dark Glass Vector Inspector -->
      <aside class="rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.07] p-4 flex flex-col justify-between gap-4 lg:overflow-y-auto scrollbar-none">
        <div class="space-y-4">
          <!-- Compact 2-Way Mode Toggle Inside Inspector -->
          <div class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.05]">
            <button
              type="button"
              class="h-7 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              :class="props.tool === 'icon' ? 'bg-white text-zinc-950 font-semibold shadow-xs' : 'text-white/55 hover:text-white'"
              @click="emit('update:tool', 'icon')"
            >
              <AppWindow class="size-3.5" />
              <span>应用图标</span>
            </button>
            <button
              type="button"
              class="h-7 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              :class="props.tool === 'wave' ? 'bg-white text-zinc-950 font-semibold shadow-xs' : 'text-white/55 hover:text-white'"
              @click="emit('update:tool', 'wave')"
            >
              <Waves class="size-3.5" />
              <span>SVG 波浪</span>
            </button>
          </div>

          <template v-if="props.tool === 'icon'">
            <div class="space-y-1.5">
              <span class="block text-[11px] text-white/45">文字 / Emoji（1–4 字符）</span>
              <input
                v-model="glyph"
                type="text"
                maxlength="4"
                class="w-full h-9 px-3 rounded-xl !bg-white/[0.06] ring-1 ring-white/[0.08] text-sm font-semibold !text-white outline-none focus:ring-sky-400/60 select-text"
              />
            </div>

            <div class="space-y-1.5">
              <span class="text-[11px] text-white/45 block">精选渐变</span>
              <div class="grid grid-cols-4 gap-2">
                <button
                  v-for="g in ICON_GRADIENTS"
                  :key="g.name"
                  type="button"
                  class="h-8 rounded-xl ring-1 ring-white/15 cursor-pointer transition-transform hover:scale-105 active:scale-95"
                  :style="{ background: `linear-gradient(135deg, ${g.c1}, ${g.c2})` }"
                  :title="g.name"
                  @click="iconC1 = g.c1; iconC2 = g.c2"
                />
              </div>
            </div>

            <div class="grid grid-cols-3 gap-2">
              <label class="space-y-1">
                <span class="text-[11px] text-white/45 block">起始色</span>
                <input v-model="iconC1" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
              <label class="space-y-1">
                <span class="text-[11px] text-white/45 block">结束色</span>
                <input v-model="iconC2" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
              <label class="space-y-1">
                <span class="text-[11px] text-white/45 block">文字色</span>
                <input v-model="textColor" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
            </div>

            <div class="space-y-3">
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">圆角半径</span><span class="font-mono text-sky-400">{{ radiusPct[0] }}%</span></div>
                <Slider v-model="radiusPct" :min="0" :max="50" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">字号大小</span><span class="font-mono text-sky-400">{{ fontSize[0] }}px</span></div>
                <Slider v-model="fontSize" :min="100" :max="320" :step="2" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">渐变角度</span><span class="font-mono text-sky-400">{{ angle[0] }}°</span></div>
                <Slider v-model="angle" :min="0" :max="360" :step="5" />
              </div>
              <label class="flex items-center justify-between pt-1 cursor-pointer">
                <span class="text-xs text-white/65">顶部玻璃高光质感</span>
                <input v-model="iconGloss" type="checkbox" class="accent-sky-400 cursor-pointer" />
              </label>
            </div>
          </template>

          <template v-else>
            <div class="space-y-1.5">
              <span class="text-[11px] text-white/45 block">主题配色</span>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="p in WAVE_PALETTES"
                  :key="p.name"
                  type="button"
                  class="h-7 px-2.5 rounded-full text-xs cursor-pointer transition-all"
                  :class="waveBg === p.bg && waveC1 === p.c1 && waveC2 === p.c2 ? 'bg-sky-400 text-zinc-950 font-semibold' : 'bg-white/[0.06] text-white/65 hover:text-white'"
                  @click="waveBg = p.bg; waveC1 = p.c1; waveC2 = p.c2"
                >
                  {{ p.name }}
                </button>
              </div>
            </div>

            <div class="grid grid-cols-3 gap-2">
              <label class="space-y-1"><span class="text-[11px] text-white/45 block">背景</span><input v-model="waveBg" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" /></label>
              <label class="space-y-1"><span class="text-[11px] text-white/45 block">色标 1</span><input v-model="waveC1" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" /></label>
              <label class="space-y-1"><span class="text-[11px] text-white/45 block">色标 2</span><input v-model="waveC2" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" /></label>
            </div>

            <div class="space-y-3">
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">波浪层数</span><span class="font-mono text-sky-400">{{ layers[0] }} 层</span></div>
                <Slider v-model="layers" :min="1" :max="5" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">波幅起伏</span><span class="font-mono text-sky-400">{{ amplitude[0] }}</span></div>
                <Slider v-model="amplitude" :min="20" :max="130" :step="5" />
              </div>
            </div>
          </template>
        </div>

        <!-- Export Actions -->
        <div class="space-y-2 pt-3 border-t border-white/[0.06]">
          <button
            type="button"
            class="w-full h-9 rounded-xl bg-sky-400 hover:bg-sky-300 text-zinc-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.99] transition-all"
            @click="downloadCurrentPng"
          >
            <Download class="size-3.5" />
            <span>{{ props.tool === 'icon' ? '导出 512px PNG' : '导出高清 PNG' }}</span>
          </button>

          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              class="h-8 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] text-white/90 text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              @click="downloadCurrentSvg"
            >
              <Download class="size-3.5" />
              <span>下载 SVG</span>
            </button>
            <button
              type="button"
              class="h-8 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] text-white/90 text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              @click="copyCurrentSvg"
            >
              <Check v-if="copiedKey === 'svg'" class="size-3.5 text-emerald-400" />
              <Copy v-else class="size-3.5" />
              <span>{{ copiedKey === 'svg' ? '已复制' : '复制 SVG' }}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>
