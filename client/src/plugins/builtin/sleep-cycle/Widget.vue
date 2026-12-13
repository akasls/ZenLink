<script setup lang="ts">
import { MoonStar } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">睡眠周期</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">90 分钟科学入睡/唤醒</div>
    </div>
    <span class="size-8 rounded-full bg-indigo-500/15 text-indigo-500 flex items-center justify-center shrink-0">
      <MoonStar class="size-4" />
    </span>
  </div>
</template>
