<script setup lang="ts">
import { ImageDown, Palette, Shapes, Monitor } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const STUDIOS = [
  { id: 'image', label: '图片处理', desc: '压缩与调色', icon: ImageDown },
  { id: 'palette', label: '配色样式', desc: '色板与 CSS', icon: Palette },
  { id: 'icon', label: '图标矢量', desc: '图标与波浪', icon: Shapes },
  { id: 'screen', label: '屏幕检测', desc: '坏点与 PPI', icon: Monitor },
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
  <!-- 2x1 与幸运决策一致的原生卡片横条 -->
  <div
    v-if="size === '2x1'"
    class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="min-w-0">
      <div class="text-[10.5px] text-muted-foreground font-medium truncate">
        {{ config?.title || '设计与图片工坊' }}
      </div>
      <div class="text-xs font-bold truncate mt-0.5 text-foreground">
        压缩 · 配色 · 矢量 · 屏幕
      </div>
    </div>
    <button
      type="button"
      class="h-7 px-2.5 rounded-full bg-primary hover:opacity-90 text-primary-foreground text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 shadow-xs active:scale-95 transition-all cursor-pointer"
      @click.stop="openStudioTool('image')"
    >
      <ImageDown class="size-3" />
      <span>打开</span>
    </button>
  </div>

  <!-- 2x2 与幸运决策一致的 zen-widget-header + 柔和统一主题四宫格 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-primary/15 text-primary flex items-center justify-center shrink-0">
          <ImageDown class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '设计与图片工坊' }}</span>
      </div>
      <span class="text-[10.5px] text-muted-foreground shrink-0">4 项</span>
    </div>

    <div class="flex-1 min-h-0 p-2.5 grid grid-cols-2 grid-rows-2 gap-2">
      <button
        v-for="t in STUDIOS"
        :key="t.id"
        type="button"
        class="rounded-xl bg-foreground/[0.045] hover:bg-primary/12 active:scale-[0.97] px-2.5 py-2 flex flex-col items-start justify-between transition-all cursor-pointer text-left group"
        @click.stop="openStudioTool(t.id)"
      >
        <component :is="t.icon" class="size-3.5 text-primary shrink-0" />
        <span class="text-[11px] font-medium text-foreground/90 group-hover:text-primary truncate w-full">
          {{ t.label }}
        </span>
      </button>
    </div>
  </div>

  <!-- 4x2 与原生卡片风格一致的四宫格详情 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-primary/15 text-primary flex items-center justify-center shrink-0">
          <ImageDown class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '设计与图片工坊' }}</span>
      </div>
      <span class="text-[10.5px] text-muted-foreground shrink-0">本地离线</span>
    </div>

    <div class="flex-1 min-h-0 p-3 grid grid-cols-2 gap-2">
      <button
        v-for="t in STUDIOS"
        :key="t.id"
        type="button"
        class="rounded-xl bg-foreground/[0.045] hover:bg-primary/12 active:scale-[0.98] px-3 py-2 flex items-center gap-2.5 transition-all cursor-pointer text-left min-w-0 group"
        @click.stop="openStudioTool(t.id)"
      >
        <span class="size-8 rounded-xl bg-primary/12 text-primary flex items-center justify-center shrink-0">
          <component :is="t.icon" class="size-4" />
        </span>
        <div class="min-w-0">
          <div class="text-xs font-semibold text-foreground group-hover:text-primary truncate">{{ t.label }}</div>
          <div class="text-[10px] text-muted-foreground truncate">{{ t.desc }}</div>
        </div>
      </button>
    </div>
  </div>
</template>
