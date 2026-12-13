<script setup lang="ts">
import { computed } from 'vue';
import { Grid2x2 } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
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
  <div class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">极简 2048</div>
      <div class="text-[10.5px] text-muted-foreground tabular-nums truncate mt-0.5">
        {{ bestScore > 0 ? `最高分 ${bestScore}` : '摸鱼放松 · 离线益智' }}
      </div>
    </div>
    <span class="size-8 rounded-full bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
      <Grid2x2 class="size-4" />
    </span>
  </div>
</template>
