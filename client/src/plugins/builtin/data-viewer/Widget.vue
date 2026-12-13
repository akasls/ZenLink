<script setup lang="ts">
import { Table2 } from 'lucide-vue-next';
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
    @click="emit('openApp', 'data-viewer')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '数据表格' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">CSV ↔ JSON ↔ Markdown</div>
    </div>
    <span class="size-8 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
      <Table2 class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'data-viewer')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-emerald-500 to-green-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '数据表格工坊' }}</span>
      <Table2 class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <div class="text-xs font-semibold">结构化数据即时透视</div>
      <div class="text-[10.5px] text-muted-foreground">粘贴 CSV 或 JSON，一键检索、排序与互转</div>
    </div>
  </div>
</template>
