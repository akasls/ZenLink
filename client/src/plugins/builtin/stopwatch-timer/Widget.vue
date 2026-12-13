<script setup lang="ts">
import { Play, Pause, RotateCcw } from 'lucide-vue-next';
import { useStopwatchStore, formatStopwatchMs, formatTimerSec } from '@/stores/stopwatch';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const store = useStopwatchStore();
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'stopwatch-timer')"
  >
    <div class="min-w-0">
      <div class="text-[10.5px] text-muted-foreground">精密秒表</div>
      <div class="text-lg font-bold font-mono tabular-nums leading-tight mt-0.5">
        {{ formatStopwatchMs(store.swElapsedMs) }}
      </div>
    </div>
    <div class="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        class="size-7 rounded-full flex items-center justify-center cursor-pointer transition-colors"
        :class="store.swRunning ? 'bg-rose-500 text-white' : 'bg-orange-500 text-white'"
        @click.stop="store.toggleStopwatch()"
      >
        <Pause v-if="store.swRunning" class="size-3.5" />
        <Play v-else class="size-3.5 ml-0.5" />
      </button>
      <button
        type="button"
        class="size-7 rounded-full bg-muted hover:bg-muted/80 flex items-center justify-center cursor-pointer"
        @click.stop="store.resetStopwatch()"
      >
        <RotateCcw class="size-3" />
      </button>
    </div>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'stopwatch-timer')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-orange-500 to-amber-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '秒表计时' }}</span>
      <span class="text-[10px] font-mono text-white/85 tabular-nums">{{ formatStopwatchMs(store.swElapsedMs) }}</span>
    </div>

    <div class="flex-1 p-2.5 flex flex-col justify-around gap-1.5 overflow-hidden">
      <div
        v-for="t in store.timers.slice(0, 2)"
        :key="t.id"
        class="rounded-xl bg-muted/45 px-2.5 py-2 flex items-center justify-between gap-2"
      >
        <div class="min-w-0">
          <div class="text-[11px] font-medium truncate">{{ t.label }}</div>
          <div class="text-sm font-bold font-mono tabular-nums text-orange-500">
            {{ formatTimerSec(t.remainingSec) }}
          </div>
        </div>
        <button
          type="button"
          class="size-7 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
          :class="t.running ? 'bg-rose-500 text-white' : 'bg-background border border-border/60'"
          @click.stop="store.toggleTimer(t.id)"
        >
          <Pause v-if="t.running" class="size-3" />
          <Play v-else class="size-3 ml-0.5" />
        </button>
      </div>
    </div>
  </div>
</template>
