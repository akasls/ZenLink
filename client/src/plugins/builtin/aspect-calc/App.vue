<script setup lang="ts">
import { ref, computed } from 'vue';
import { Copy, Check, Monitor, Type, Ratio } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

// 1. Aspect Ratio & PPI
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

const PRESETS = [
  { label: '1080p 16:9', w: 1920, h: 1080, d: 24 },
  { label: '2K 16:9', w: 2560, h: 1440, d: 27 },
  { label: '4K UHD', w: 3840, h: 2160, d: 27 },
  { label: '5K Studio', w: 5120, h: 2880, d: 27 },
  { label: '21:9 带鱼屏', w: 3440, h: 1440, d: 34 },
  { label: 'MacBook 14"', w: 3024, h: 1964, d: 14.2 },
];

// 2. CSS Fluid clamp() Generator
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
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6">
    <div class="max-w-3xl mx-auto space-y-5">
      <!-- Card 1: Aspect Ratio & PPI -->
      <div class="rounded-2xl border bg-card/85 p-5 space-y-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div class="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Monitor class="size-4 text-violet-500" />
            <span>分辨率宽高比 & 像素密度 (PPI)</span>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <button
              v-for="p in PRESETS"
              :key="p.label"
              type="button"
              class="px-2.5 py-1 rounded-full bg-foreground/[0.06] hover:bg-primary hover:text-primary-foreground text-[11px] font-medium cursor-pointer transition-colors"
              @click="widthPx = p.w; heightPx = p.h; diagInch = p.d"
            >
              {{ p.label }}
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label class="space-y-1">
            <span class="text-[11px] text-muted-foreground">宽度 (px)</span>
            <input v-model.number="widthPx" type="number" min="1" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
          </label>
          <label class="space-y-1">
            <span class="text-[11px] text-muted-foreground">高度 (px)</span>
            <input v-model.number="heightPx" type="number" min="1" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
          </label>
          <label class="space-y-1">
            <span class="text-[11px] text-muted-foreground">对角线尺寸 (英寸)</span>
            <input v-model.number="diagInch" type="number" step="0.1" min="1" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
          </label>
        </div>

        <div class="grid grid-cols-3 gap-3 pt-1">
          <div class="rounded-xl bg-foreground/[0.04] p-3 text-center">
            <div class="text-[11px] text-muted-foreground flex items-center justify-center gap-1"><Ratio class="size-3" /> 精确比例</div>
            <div class="text-xl font-bold font-mono text-violet-500 mt-1">{{ ratioLabel }}</div>
          </div>
          <div class="rounded-xl bg-foreground/[0.04] p-3 text-center">
            <div class="text-[11px] text-muted-foreground">像素密度</div>
            <div class="text-xl font-bold font-mono tabular-nums text-foreground mt-1">{{ ppi }} <span class="text-xs font-normal text-muted-foreground">PPI</span></div>
          </div>
          <div class="rounded-xl bg-foreground/[0.04] p-3 text-center">
            <div class="text-[11px] text-muted-foreground">视网膜视距</div>
            <div class="text-xl font-bold font-mono tabular-nums text-foreground mt-1">{{ retinaDistanceCm }} <span class="text-xs font-normal text-muted-foreground">cm</span></div>
          </div>
        </div>
      </div>

      <!-- Card 2: CSS Fluid clamp() Generator -->
      <div class="rounded-2xl border bg-card/85 p-5 space-y-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Type class="size-4 text-violet-500" />
            <span>CSS Fluid clamp() 流体字号生成器</span>
          </div>
          <button
            type="button"
            class="h-7 px-3 rounded-full bg-violet-500 hover:bg-violet-400 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="copyClamp"
          >
            <Check v-if="copiedClamp" class="size-3" />
            <Copy v-else class="size-3" />
            <span>{{ copiedClamp ? '已复制' : '复制 CSS' }}</span>
          </button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label class="space-y-1">
            <span class="text-[11px] text-muted-foreground">最小视口 (px)</span>
            <input v-model.number="minVw" type="number" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none" />
          </label>
          <label class="space-y-1">
            <span class="text-[11px] text-muted-foreground">最大视口 (px)</span>
            <input v-model.number="maxVw" type="number" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none" />
          </label>
          <label class="space-y-1">
            <span class="text-[11px] text-muted-foreground">最小字号 (px)</span>
            <input v-model.number="minPx" type="number" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none" />
          </label>
          <label class="space-y-1">
            <span class="text-[11px] text-muted-foreground">最大字号 (px)</span>
            <input v-model.number="maxPx" type="number" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs text-foreground outline-none" />
          </label>
        </div>

        <pre class="rounded-xl bg-foreground/[0.05] px-4 py-3 font-mono text-xs text-foreground overflow-x-auto m-0">{{ clampExpr }}</pre>
      </div>
    </div>
  </div>
</template>
