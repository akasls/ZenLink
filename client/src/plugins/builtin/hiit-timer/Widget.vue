<script setup lang="ts">
import { Activity } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">HIIT 间歇训练</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">Tabata · 燃脂 · 拉伸</div>
    </div>
    <span class="size-8 rounded-full bg-lime-500/15 text-lime-600 dark:text-lime-400 flex items-center justify-center shrink-0">
      <Activity class="size-4" />
    </span>
  </div>
</template>
