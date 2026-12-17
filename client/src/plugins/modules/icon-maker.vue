<script setup lang="ts">
import { ref, computed } from 'vue';
import { Download, Copy, Check } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const GRADIENTS = [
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
const c1 = ref('#38bdf8');
const c2 = ref('#2563eb');
const textColor = ref('#ffffff');
const radiusPct = ref(24);
const fontSize = ref(210);
const angle = ref(135);
const copiedSvg = ref(false);

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const svgMarkup = computed(() => {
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
      <stop offset="0%" stop-color="${c1.value}" />
      <stop offset="100%" stop-color="${c2.value}" />
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${rx}" fill="url(#bg)" />
  <text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" fill="${textColor.value}" font-family="-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif" font-weight="700" font-size="${fontSize.value}">${safeGlyph}</text>
</svg>`;
});

function downloadSvg() {
  const blob = new Blob([svgMarkup.value], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ios-icon-${(glyph.value || 'icon').replace(/[^a-zA-Z0-9_-]/g, '') || 'icon'}.svg`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success('已导出 SVG 矢量图标');
}

function downloadPng() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const blob = new Blob([svgMarkup.value], { type: 'image/svg+xml;charset=utf-8' });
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
      a.download = `ios-icon-512.png`;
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

async function copySvg() {
  try {
    await navigator.clipboard.writeText(svgMarkup.value);
    copiedSvg.value = true;
    setTimeout(() => { copiedSvg.value = false; }, 1400);
    toast.success('已复制 SVG 代码');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col md:grid md:grid-cols-[1fr_320px] overflow-y-auto md:overflow-hidden">
    <!-- Left Preview Stage -->
    <section class="flex flex-col items-center justify-center p-5 sm:p-6 gap-5 shrink-0 md:overflow-y-auto">
      <div class="flex items-end gap-6">
        <!-- Large 160px preview -->
        <div
          class="size-40 shadow-2xl flex items-center justify-center font-bold select-none transition-all"
          :style="{
            background: `linear-gradient(${angle}deg, ${c1}, ${c2})`,
            borderRadius: `${radiusPct}%`,
            color: textColor,
            fontSize: `${Math.round(fontSize * 0.3125)}px`,
          }"
        >
          {{ glyph || 'Z' }}
        </div>
        <!-- Real desktop 60px preview -->
        <div class="flex flex-col items-center gap-1.5">
          <div
            class="size-[60px] shadow-lg flex items-center justify-center font-bold select-none transition-all"
            :style="{
              background: `linear-gradient(${angle}deg, ${c1}, ${c2})`,
              borderRadius: `${radiusPct}%`,
              color: textColor,
              fontSize: `${Math.round(fontSize * 0.117)}px`,
            }"
          >
            {{ glyph || 'Z' }}
          </div>
          <span class="text-[10px] text-muted-foreground">桌面实际大小</span>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          class="h-9 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 active:scale-95 transition-all shadow-sm"
          @click="downloadPng"
        >
          <Download class="size-3.5" />
          <span>导出 512px PNG</span>
        </button>
        <button
          type="button"
          class="h-9 px-4 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-foreground text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          @click="downloadSvg"
        >
          <Download class="size-3.5" />
          <span>导出 SVG</span>
        </button>
        <button
          type="button"
          class="h-9 px-3.5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-foreground text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          @click="copySvg"
        >
          <Check v-if="copiedSvg" class="size-3.5 text-emerald-500" />
          <Copy v-else class="size-3.5" />
          <span>{{ copiedSvg ? '已复制' : '复制 SVG' }}</span>
        </button>
      </div>
    </section>

    <!-- Right Inspector Controls -->
    <aside
      class="border-t md:border-t-0 md:border-l p-5 space-y-4 shrink-0 md:overflow-y-auto"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <label class="block space-y-1.5">
        <span class="text-xs font-semibold text-foreground">图标文字 / Emoji（1–4 字符）</span>
        <input
          v-model="glyph"
          type="text"
          maxlength="4"
          class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-sm font-semibold text-foreground outline-none focus:bg-foreground/[0.1]"
        />
      </label>

      <div class="space-y-2">
        <span class="text-xs font-semibold text-foreground">Apple 精选渐变</span>
        <div class="grid grid-cols-4 gap-2">
          <button
            v-for="g in GRADIENTS"
            :key="g.name"
            type="button"
            class="h-9 rounded-xl border border-white/15 cursor-pointer transition-transform hover:scale-105 active:scale-95"
            :style="{ background: `linear-gradient(135deg, ${g.c1}, ${g.c2})` }"
            :title="g.name"
            @click="c1 = g.c1; c2 = g.c2"
          />
        </div>
      </div>

      <div class="grid grid-cols-3 gap-2">
        <label class="space-y-1">
          <span class="text-[11px] text-muted-foreground">起始色</span>
          <input v-model="c1" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
        </label>
        <label class="space-y-1">
          <span class="text-[11px] text-muted-foreground">结束色</span>
          <input v-model="c2" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
        </label>
        <label class="space-y-1">
          <span class="text-[11px] text-muted-foreground">文字色</span>
          <input v-model="textColor" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
        </label>
      </div>

      <label class="block space-y-1">
        <div class="flex justify-between text-[11px] text-muted-foreground">
          <span>圆角半径</span>
          <span class="font-mono">{{ radiusPct }}%</span>
        </div>
        <input v-model.number="radiusPct" type="range" min="0" max="50" class="w-full accent-primary cursor-pointer" />
      </label>

      <label class="block space-y-1">
        <div class="flex justify-between text-[11px] text-muted-foreground">
          <span>字号大小</span>
          <span class="font-mono">{{ fontSize }}px</span>
        </div>
        <input v-model.number="fontSize" type="range" min="100" max="320" class="w-full accent-primary cursor-pointer" />
      </label>

      <label class="block space-y-1">
        <div class="flex justify-between text-[11px] text-muted-foreground">
          <span>渐变角度</span>
          <span class="font-mono">{{ angle }}°</span>
        </div>
        <input v-model.number="angle" type="range" min="0" max="360" class="w-full accent-primary cursor-pointer" />
      </label>
    </aside>
  </div>
</template>
