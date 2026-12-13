<script setup lang="ts">
import { ref, computed } from 'vue';
import { RefreshCw, Copy, Check, Download } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const PALETTES = [
  { name: '海洋极光', bg: '#0f172a', c1: '#38bdf8', c2: '#6366f1' },
  { name: '落日熔金', bg: '#1c1917', c1: '#fb923c', c2: '#e11d48' },
  { name: '翡翠森林', bg: '#052e16', c1: '#4ade80', c2: '#0d9488' },
  { name: '紫罗兰夜', bg: '#1e1b4b', c1: '#c084fc', c2: '#ec4899' },
  { name: '晴空云白', bg: '#f8fafc', c1: '#60a5fa', c2: '#3b82f6' },
];

const bgColor = ref('#0f172a');
const c1 = ref('#38bdf8');
const c2 = ref('#6366f1');
const layers = ref(3);
const amplitude = ref(65);
const seed = ref(7);
const copied = ref(false);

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

const svgCode = computed(() => {
  const paths = wavePaths.value
    .map((p) => `  <path d="${p.d}" fill="url(#waveGrad)" fill-opacity="${p.opacity}" />`)
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" preserveAspectRatio="none">
  <defs>
    <linearGradient id="waveGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${c1.value}" />
      <stop offset="100%" stop-color="${c2.value}" />
    </linearGradient>
  </defs>
  <rect width="1200" height="420" fill="${bgColor.value}" />
${paths}
</svg>`;
});

async function copySvg() {
  try {
    await navigator.clipboard.writeText(svgCode.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1400);
    toast.success('已复制 SVG 波浪代码');
  } catch {
    toast.error('复制失败');
  }
}

function downloadSvg() {
  const blob = new Blob([svgCode.value], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zenlink-waves-${seed.value}.svg`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success('已下载 SVG 文件');
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-5 gap-4 overflow-y-auto">
    <!-- Live SVG Preview -->
    <div class="w-full h-56 sm:h-64 rounded-2xl overflow-hidden border shadow-md shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <svg viewBox="0 0 1200 420" preserveAspectRatio="none" class="w-full h-full block">
        <defs>
          <linearGradient id="wave-studio-live-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" :stop-color="c1" />
            <stop offset="100%" :stop-color="c2" />
          </linearGradient>
        </defs>
        <rect width="1200" height="420" :fill="bgColor" />
        <path
          v-for="(p, idx) in wavePaths"
          :key="idx"
          :d="p.d"
          fill="url(#wave-studio-live-grad)"
          :fill-opacity="p.opacity"
        />
      </svg>
    </div>

    <!-- Controls Bar -->
    <div class="rounded-2xl border bg-card/85 p-4 space-y-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex items-center gap-1.5 flex-wrap">
          <button
            v-for="p in PALETTES"
            :key="p.name"
            type="button"
            class="px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="
              bgColor === p.bg && c1 === p.c1 && c2 === p.c2
                ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.12]'
            "
            @click="bgColor = p.bg; c1 = p.c1; c2 = p.c2"
          >
            {{ p.name }}
          </button>
        </div>

        <div class="flex items-center gap-2">
          <button type="button" class="h-8 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="seed++">
            <RefreshCw class="size-3.5" />
            <span>随机形态</span>
          </button>
          <button type="button" class="h-8 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="downloadSvg">
            <Download class="size-3.5" />
            <span>下载 SVG</span>
          </button>
          <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-90" @click="copySvg">
            <Check v-if="copied" class="size-3.5" />
            <Copy v-else class="size-3.5" />
            <span>{{ copied ? '已复制' : '复制 SVG' }}</span>
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
        <label class="space-y-1">
          <div class="flex justify-between text-muted-foreground"><span>波浪层数</span><span class="font-mono">{{ layers }} 层</span></div>
          <input v-model.number="layers" type="range" min="1" max="5" step="1" class="w-full accent-primary cursor-pointer" />
        </label>
        <label class="space-y-1">
          <div class="flex justify-between text-muted-foreground"><span>波幅起伏</span><span class="font-mono">{{ amplitude }}</span></div>
          <input v-model.number="amplitude" type="range" min="20" max="130" step="5" class="w-full accent-primary cursor-pointer" />
        </label>
        <div class="grid grid-cols-3 gap-2">
          <label class="space-y-1"><span class="text-[10px] text-muted-foreground block">背景</span><input v-model="bgColor" type="color" class="w-full h-7 rounded cursor-pointer bg-transparent border-0" /></label>
          <label class="space-y-1"><span class="text-[10px] text-muted-foreground block">色1</span><input v-model="c1" type="color" class="w-full h-7 rounded cursor-pointer bg-transparent border-0" /></label>
          <label class="space-y-1"><span class="text-[10px] text-muted-foreground block">色2</span><input v-model="c2" type="color" class="w-full h-7 rounded cursor-pointer bg-transparent border-0" /></label>
        </div>
      </div>
    </div>
  </div>
</template>
