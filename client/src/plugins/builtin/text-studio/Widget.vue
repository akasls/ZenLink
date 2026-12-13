<script setup lang="ts">
import { FileDiff, Hash, Sparkles } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const ITEMS = [
  { label: '文本对比', sub: '逐行高亮 Diff', icon: FileDiff, color: 'text-sky-500' },
  { label: '字数统计', sub: '中英与阅读时长', icon: Hash, color: 'text-emerald-500' },
  { label: '批量清洗', sub: '去重排序提取', icon: Sparkles, color: 'text-amber-500' },
];
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'text-studio')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '文本工坊' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">Diff 对比 · 字数 · 清洗</div>
    </div>
    <span class="size-8 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
      <FileDiff class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'text-studio')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-sky-500 to-blue-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '文本工坊' }}</span>
      <span class="text-[10px] text-white/80">离线处理</span>
    </div>

    <div
      class="flex-1 p-2.5 grid gap-2"
      :class="size === '4x2' ? 'grid-cols-3' : 'grid-cols-1'"
    >
      <div
        v-for="item in ITEMS"
        :key="item.label"
        class="rounded-xl bg-muted/45 px-3 py-2 flex items-center gap-2.5"
      >
        <component :is="item.icon" class="size-4 shrink-0" :class="item.color" />
        <div class="min-w-0">
          <div class="text-xs font-semibold truncate">{{ item.label }}</div>
          <div class="text-[10px] text-muted-foreground truncate">{{ item.sub }}</div>
        </div>
      </div>
    </div>
  </div>
</template>
