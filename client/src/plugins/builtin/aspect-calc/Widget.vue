<script setup lang="ts">
import { Maximize } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">比例与屏幕计算</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">宽高比 · PPI · clamp()</div>
    </div>
    <span class="size-8 rounded-full bg-violet-500/15 text-violet-500 flex items-center justify-center shrink-0">
      <Maximize class="size-4" />
    </span>
  </div>
</template>
