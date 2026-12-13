<script setup lang="ts">
import { Sparkles } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">图标工坊</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">iOS 渐变图标 · PNG/SVG</div>
    </div>
    <span class="size-8 rounded-full bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
      <Sparkles class="size-4" />
    </span>
  </div>
</template>
