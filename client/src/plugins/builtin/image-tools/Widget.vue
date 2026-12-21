<script setup lang="ts">
import { ImageDown, Palette, Shapes, Monitor, ArrowUpRight } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const STUDIOS = [
  { id: 'image', label: '图片处理', desc: '压缩 · 调色 · 对比', icon: ImageDown },
  { id: 'palette', label: '配色样式', desc: '色板 · 渐变 · 玻璃', icon: Palette },
  { id: 'icon', label: '图标矢量', desc: '应用图标 · SVG 波浪', icon: Shapes },
  { id: 'screen', label: '屏幕检测', desc: '坏点 · PPI · clamp', icon: Monitor },
];

function openStudioTool(toolId: string) {
  try {
    localStorage.setItem('zl_suite_tool_image-tools', toolId);
  } catch {}
  emit('openApp', 'image-tools');
  setTimeout(() => {
    window.dispatchEvent(
      new CustomEvent('zenlink:suite-select', { detail: { suiteKey: 'image-tools', toolId } })
    );
  }, 50);
}
</script>

<template>
  <!-- 2x1 跟随系统浅/深色主题的清透工坊横条 -->
  <div
    v-if="size === '2x1'"
    class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer relative overflow-hidden"
    style="background-image: radial-gradient(ellipse 90% 90% at 10% 0%, rgba(14, 165, 233, 0.12) 0%, transparent 68%)"
    @click="emit('openApp', 'image-tools')"
  >
    <div
      class="absolute inset-0 pointer-events-none"
      style="background-image: radial-gradient(rgba(120, 130, 150, 0.14) 1px, transparent 1px); background-size: 14px 14px;"
    />
    <div class="relative z-10 min-w-0">
      <div class="flex items-center gap-1.5">
        <span class="size-1.5 rounded-full bg-sky-500 shrink-0" />
        <span class="text-xs font-semibold text-foreground truncate">{{ config?.title || '设计与图片工坊' }}</span>
      </div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">压缩 · 配色 · 矢量 · 屏幕</div>
    </div>
    <span class="relative z-10 size-8 rounded-full bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
      <ImageDown class="size-4" />
    </span>
  </div>

  <!-- 2x2 与主界面同源的清透一体化四宫格（自适应浅/深色主题，无割裂灰顶栏） -->
  <div
    v-else-if="size === '2x2'"
    class="h-full w-full bg-card text-foreground flex flex-col justify-between p-3 select-none cursor-pointer relative overflow-hidden"
    style="background-image: radial-gradient(ellipse 95% 70% at 15% 0%, rgba(14, 165, 233, 0.11) 0%, transparent 72%)"
    @click="emit('openApp', 'image-tools')"
  >
    <div
      class="absolute inset-0 pointer-events-none"
      style="background-image: radial-gradient(rgba(120, 130, 150, 0.14) 1px, transparent 1px); background-size: 16px 16px;"
    />

    <!-- 极简一体顶行 -->
    <div class="relative z-10 flex items-center justify-between gap-2 px-0.5 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-1.5 rounded-full bg-sky-500 shrink-0" />
        <span class="text-[12px] font-semibold tracking-tight text-foreground truncate">
          {{ config?.title || '设计与图片工坊' }}
        </span>
      </div>
      <ArrowUpRight class="size-3.5 text-muted-foreground/70 shrink-0" />
    </div>

    <!-- 一体化细线四宫格（1:1 对齐 4 大工作台） -->
    <div class="relative z-10 flex-1 min-h-0 mt-2.5 rounded-xl overflow-hidden bg-background/70 dark:bg-white/[0.03] border border-border/60 grid grid-cols-2 grid-rows-2">
      <button
        v-for="(t, idx) in STUDIOS"
        :key="t.id"
        type="button"
        class="group px-2.5 py-2 flex flex-col items-start justify-between text-left transition-colors hover:bg-sky-500/10 active:bg-sky-500/15 cursor-pointer"
        :class="[
          idx % 2 === 0 ? 'border-r border-border/50' : '',
          idx < 2 ? 'border-b border-border/50' : '',
        ]"
        @click.stop="openStudioTool(t.id)"
      >
        <component
          :is="t.icon"
          class="size-3.5 text-sky-600 dark:text-sky-400 group-hover:text-sky-500 transition-colors shrink-0"
        />
        <span class="text-[11px] font-medium text-foreground/85 group-hover:text-foreground truncate w-full">
          {{ t.label }}
        </span>
      </button>
    </div>
  </div>

  <!-- 4x2 左主视觉 + 右齐平四项直达 -->
  <div
    v-else
    class="h-full w-full grid grid-cols-12 bg-card text-foreground select-none cursor-pointer relative overflow-hidden"
    style="background-image: radial-gradient(ellipse 80% 85% at 12% 0%, rgba(14, 165, 233, 0.11) 0%, transparent 68%)"
    @click="emit('openApp', 'image-tools')"
  >
    <div
      class="absolute inset-0 pointer-events-none"
      style="background-image: radial-gradient(rgba(120, 130, 150, 0.14) 1px, transparent 1px); background-size: 16px 16px;"
    />

    <!-- 左侧主视觉 -->
    <div class="relative z-10 col-span-6 p-3.5 flex flex-col justify-between min-w-0">
      <div class="flex items-center gap-1.5">
        <span class="size-2 rounded-full bg-sky-500 shrink-0" />
        <span class="text-[10.5px] font-medium tracking-wider uppercase text-sky-600 dark:text-sky-400">Studio</span>
      </div>
      <div class="space-y-1">
        <div class="text-sm font-bold tracking-tight text-foreground truncate">
          {{ config?.title || '设计与图片工坊' }}
        </div>
        <div class="text-[10.5px] text-muted-foreground leading-relaxed line-clamp-2">
          纯本地 Canvas 处理 · 配色与矢量 · 屏幕检测
        </div>
      </div>
      <button
        type="button"
        class="self-start h-6 px-2.5 rounded-full bg-sky-500 hover:bg-sky-600 text-white text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
        @click.stop="openStudioTool('image')"
      >
        <span>进入画布</span>
        <ArrowUpRight class="size-3" />
      </button>
    </div>

    <!-- 右侧齐平四项直达 -->
    <div class="relative z-10 col-span-6 border-l border-border/60 bg-background/60 dark:bg-white/[0.02] flex flex-col divide-y divide-border/50 min-w-0">
      <button
        v-for="t in STUDIOS"
        :key="t.id"
        type="button"
        class="flex-1 px-3 flex items-center gap-2.5 text-left hover:bg-sky-500/10 active:bg-sky-500/15 transition-colors cursor-pointer min-w-0"
        @click.stop="openStudioTool(t.id)"
      >
        <component :is="t.icon" class="size-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="text-[11.5px] font-medium text-foreground truncate">{{ t.label }}</div>
          <div class="text-[9.5px] text-muted-foreground truncate">{{ t.desc }}</div>
        </div>
      </button>
    </div>
  </div>
</template>
