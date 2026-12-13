<script setup lang="ts">
import { Landmark } from 'lucide-vue-next';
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
    @click="emit('openApp', 'finance-calc')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '理财与房贷' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">月供对比 · 复利增长测算</div>
    </div>
    <span class="size-8 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
      <Landmark class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'finance-calc')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-amber-500 to-yellow-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '理财与房贷' }}</span>
      <Landmark class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <div class="text-xs font-semibold">房贷与复利可视化计算</div>
      <div class="text-[10.5px] text-muted-foreground">等额本息/本金对比 · 定投复利曲线</div>
    </div>
  </div>
</template>
