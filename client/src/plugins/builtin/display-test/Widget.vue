<script setup lang="ts">
import { MonitorCheck } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">屏幕检测</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">坏点 · 漏光 · 灰阶色带</div>
    </div>
    <span class="size-8 rounded-full bg-teal-500/15 text-teal-500 flex items-center justify-center shrink-0">
      <MonitorCheck class="size-4" />
    </span>
  </div>
</template>
