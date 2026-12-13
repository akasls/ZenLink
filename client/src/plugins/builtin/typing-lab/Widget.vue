<script setup lang="ts">
import { computed } from 'vue';
import { Keyboard } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const authStore = useAuthStore();
const bestWpm = computed(() => {
  const key = authStore.isLoggedIn ? 'zl_typing_best_wpm_v1' : 'zl_typing_best_wpm_guest_v1';
  try {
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
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'typing-lab')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '键速实验室' }}</div>
      <div class="text-[10.5px] text-muted-foreground tabular-nums mt-0.5 truncate">
        {{ bestWpm > 0 ? `最高纪录 ${bestWpm} WPM` : 'WPM 测速 · 按键检测' }}
      </div>
    </div>
    <span class="size-8 rounded-full bg-indigo-500/15 text-indigo-500 flex items-center justify-center shrink-0">
      <Keyboard class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'typing-lab')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-indigo-500 to-violet-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '键速实验室' }}</span>
      <Keyboard class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <div class="text-3xl font-bold tabular-nums text-indigo-500">{{ bestWpm || '--' }}</div>
      <div class="text-[11px] text-muted-foreground">最高打字速度 (WPM)</div>
      <div class="text-[10.5px] text-muted-foreground/75 mt-1">点击开始打字测速或检测键盘按键</div>
    </div>
  </div>
</template>
