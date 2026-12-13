<script setup lang="ts">
import { ArrowLeftRight } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">格式互转桥</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">JSON · YAML · ENV · Query</div>
    </div>
    <span class="size-8 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
      <ArrowLeftRight class="size-4" />
    </span>
  </div>
</template>
