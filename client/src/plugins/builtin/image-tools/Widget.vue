<script setup lang="ts">
import { ImageDown, Palette, Layers, Sparkles, Monitor, Blend } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const STUDIO_TOOLS = [
  { id: 'image-tools', label: '图片压缩', desc: '转码与裁剪', icon: ImageDown, bg: 'bg-sky-500/15 text-sky-500' },
  { id: 'color-studio', label: '调色工坊', desc: '配色与对比', icon: Palette, bg: 'bg-pink-500/15 text-pink-500' },
  { id: 'wave-studio', label: 'SVG 波浪', desc: '波浪图形', icon: Blend, bg: 'bg-violet-500/15 text-violet-500' },
  { id: 'css-lab', label: 'CSS 拟态', desc: '阴影与玻璃', icon: Layers, bg: 'bg-amber-500/15 text-amber-500' },
  { id: 'icon-maker', label: '图标工坊', desc: 'SVG / 图标', icon: Sparkles, bg: 'bg-emerald-500/15 text-emerald-500' },
  { id: 'display-test', label: '屏幕检测', desc: '坏点与色域', icon: Monitor, bg: 'bg-indigo-500/15 text-indigo-500' },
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
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '设计与图片工坊' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">压缩 · 调色 · 波浪 · 拟态</div>
    </div>
    <span class="size-8 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
      <ImageDown class="size-4" />
    </span>
  </div>

  <!-- 2x2 统一 iOS 彩顶四宫格设计快捷入口 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="zen-widget-header h-9 px-3 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
          <ImageDown class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '设计与图片工坊' }}</span>
      </div>
    </div>

    <div class="flex-1 min-h-0 p-2.5 grid grid-cols-2 gap-2">
      <button
        v-for="t in STUDIO_TOOLS.slice(0, 4)"
        :key="t.id"
        type="button"
        class="rounded-xl bg-foreground/[0.045] hover:bg-foreground/[0.09] active:scale-[0.97] p-2 flex flex-col items-start justify-between transition-all cursor-pointer text-left"
        @click.stop="openStudioTool(t.id)"
      >
        <span class="size-6 rounded-lg flex items-center justify-center shrink-0" :class="t.bg">
          <component :is="t.icon" class="size-3.5" />
        </span>
        <span class="text-[11px] font-medium truncate w-full">{{ t.label }}</span>
      </button>
    </div>
  </div>

  <!-- 4x2 统一 iOS 彩顶六宫格设计工坊 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
          <ImageDown class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '设计与图片工坊' }}</span>
      </div>
      <span class="text-[10px] text-muted-foreground shrink-0">离线创意套件</span>
    </div>

    <div class="flex-1 min-h-0 p-3 grid grid-cols-3 gap-2">
      <button
        v-for="t in STUDIO_TOOLS"
        :key="t.id"
        type="button"
        class="rounded-xl bg-foreground/[0.045] hover:bg-foreground/[0.09] active:scale-[0.98] px-2.5 py-2 flex items-center gap-2.5 transition-all cursor-pointer text-left min-w-0"
        @click.stop="openStudioTool(t.id)"
      >
        <span class="size-8 rounded-xl flex items-center justify-center shrink-0" :class="t.bg">
          <component :is="t.icon" class="size-4" />
        </span>
        <div class="min-w-0">
          <div class="text-xs font-semibold truncate">{{ t.label }}</div>
          <div class="text-[10px] text-muted-foreground truncate">{{ t.desc }}</div>
        </div>
      </button>
    </div>
  </div>
</template>
