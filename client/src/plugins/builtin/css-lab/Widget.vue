<script setup lang="ts">
import { Sparkles } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'css-lab')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || 'CSS 实验室' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">毛玻璃 · 阴影代码生成</div>
    </div>
    <span class="size-8 rounded-full bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
      <Sparkles class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full p-3.5 text-white flex flex-col justify-between select-none cursor-pointer"
    style="background: linear-gradient(135deg, #06b6d4 0%, #6366f1 100%)"
    @click="emit('openApp', 'css-lab')"
  >
    <div class="text-xs font-semibold">{{ config?.title || '毛玻璃与阴影' }}</div>
    <div class="rounded-2xl p-3 bg-white/20 backdrop-blur-md border border-white/30 text-[11px] font-medium">
      backdrop-filter: blur(20px)
    </div>
  </div>
</template>
