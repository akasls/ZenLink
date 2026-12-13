<script setup lang="ts">
import { computed } from 'vue';
import { Grid2x2, Sparkles } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const emit = defineEmits<{ openApp: [viewId: string] }>();
const authStore = useAuthStore();

const bestScore = computed(() => {
  try {
    const key = authStore.isLoggedIn ? 'zl_2048_best_v1' : 'zl_2048_best_guest_v1';
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
});
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'zen-2048')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '休闲娱乐' }}</div>
      <div class="text-[10.5px] text-muted-foreground tabular-nums truncate mt-0.5">
        {{ bestScore > 0 ? `2048 最高分 ${bestScore}` : '2048 · 决策转盘 · 键速 · 钢琴' }}
      </div>
    </div>
    <span class="size-8 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
      <Grid2x2 class="size-4" />
    </span>
  </div>

  <!-- 2x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'zen-2048')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-amber-500 to-yellow-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '休闲娱乐' }}</span>
      <Sparkles class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <span class="size-10 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
        <Grid2x2 class="size-5" />
      </span>
      <div class="text-xs font-semibold">{{ bestScore > 0 ? `2048 最高分 ${bestScore}` : '摸鱼放松套件' }}</div>
      <div class="text-[10.5px] text-muted-foreground">2048 · 决策 · 打字 · 节拍器</div>
    </div>
  </div>
</template>
