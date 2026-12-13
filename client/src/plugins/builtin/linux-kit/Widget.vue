<script setup lang="ts">
import { Terminal } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">Linux 工具箱</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">chmod 755 · Docker · Git</div>
    </div>
    <span class="size-8 rounded-full bg-slate-500/15 text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0">
      <Terminal class="size-4" />
    </span>
  </div>
</template>
