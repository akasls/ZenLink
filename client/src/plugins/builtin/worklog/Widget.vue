<script setup lang="ts">
import { ClipboardList } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">日报助手</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">一键生成 Markdown 日报</div>
    </div>
    <span class="size-8 rounded-full bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
      <ClipboardList class="size-4" />
    </span>
  </div>
</template>
