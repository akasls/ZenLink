<script setup lang="ts">
import { GitCompareArrows } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">JSON 结构对比</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">字段级新增 · 删除 · 变更</div>
    </div>
    <span class="size-8 rounded-full bg-teal-500/15 text-teal-500 flex items-center justify-center shrink-0">
      <GitCompareArrows class="size-4" />
    </span>
  </div>
</template>
