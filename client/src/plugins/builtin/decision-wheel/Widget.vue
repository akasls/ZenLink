<script setup lang="ts">
import { Dices, Sparkles } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const emit = defineEmits<{ openApp: [viewId: string] }>();
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'decision-wheel')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '幸运决策' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">转盘 · 抛硬币 · 掷骰子</div>
    </div>
    <span class="size-8 rounded-full bg-pink-500/15 text-pink-600 dark:text-pink-400 flex items-center justify-center shrink-0">
      <Dices class="size-4" />
    </span>
  </div>

  <!-- 2x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'decision-wheel')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-pink-500 to-rose-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '幸运决策' }}</span>
      <Sparkles class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <span class="size-10 rounded-2xl bg-pink-500/15 text-pink-500 flex items-center justify-center">
        <Dices class="size-5" />
      </span>
      <div class="text-xs font-semibold">专治选择困难症</div>
      <div class="text-[10.5px] text-muted-foreground">点击开启幸运转盘</div>
    </div>
  </div>
</template>
