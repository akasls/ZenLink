<script setup lang="ts">
import { Volume2 } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
</script>

<template>
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">语音朗读</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">离线系统 TTS · 调速朗读</div>
    </div>
    <span class="size-8 rounded-full bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
      <Volume2 class="size-4" />
    </span>
  </div>
</template>
