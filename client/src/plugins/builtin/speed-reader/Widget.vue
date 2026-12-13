<script setup lang="ts">
import { BookOpen, Sparkles } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const emit = defineEmits<{ openApp: [viewId: string] }>();
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'speed-reader')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '阅读与学习' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">速读 · 提词器 · 朗读 · 闪卡</div>
    </div>
    <span class="size-8 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
      <BookOpen class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'speed-reader')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-amber-500 to-orange-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '阅读与学习' }}</span>
      <Sparkles class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <div class="text-lg font-bold tracking-wide">
        专<span class="text-rose-500">注</span>阅读
      </div>
      <div class="text-[10.5px] text-muted-foreground">速读训练 · 提词 · 闪卡记忆</div>
    </div>
  </div>
</template>
