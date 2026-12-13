<script setup lang="ts">
import { ImageDown, Sparkles } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();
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
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">图片 · 调色 · 阴影 · 图标 · 屏检</div>
    </div>
    <span class="size-8 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
      <ImageDown class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'image-tools')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-sky-500 to-blue-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '设计与图片工坊' }}</span>
      <Sparkles class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-2 text-center">
      <span class="size-10 rounded-2xl bg-sky-500/12 text-sky-500 flex items-center justify-center">
        <ImageDown class="size-5" />
      </span>
      <div class="text-xs font-semibold">离线设计与图片套件</div>
      <div class="text-[10.5px] text-muted-foreground">压缩转码 · 调色 · CSS · 图标</div>
    </div>
  </div>
</template>
