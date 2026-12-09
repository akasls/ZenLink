<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { Play, Pause, RotateCcw } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
}>();

type Mode = 'focus' | 'short' | 'long';
const mode = ref<Mode>('focus');
const running = ref(false);

const durationSeconds = computed(() => {
  const focus = Math.max(5, Math.min(90, Number(props.config?.focusMinutes) || 25));
  const brk = Math.max(1, Math.min(30, Number(props.config?.breakMinutes) || 5));
  if (mode.value === 'focus') return focus * 60;
  if (mode.value === 'short') return brk * 60;
  return 15 * 60;
});

const remaining = ref(durationSeconds.value);
let timer: ReturnType<typeof setInterval> | null = null;
let endAtMs = 0;

watch(durationSeconds, (next) => {
  if (!running.value) remaining.value = next;
});

const formatted = computed(() => {
  const mins = Math.floor(remaining.value / 60);
  const secs = remaining.value % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
});

const progress = computed(() => {
  const total = durationSeconds.value || 1;
  return Math.min(100, Math.max(0, ((total - remaining.value) / total) * 100));
});

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  endAtMs = 0;
  running.value = false;
}

function syncRemainingFromClock() {
  if (!running.value || !endAtMs) return;
  const left = Math.max(0, Math.ceil((endAtMs - Date.now()) / 1000));
  if (left > 0) {
    remaining.value = left;
  } else {
    remaining.value = 0;
    stopTimer();
    toast.success(mode.value === 'focus' ? '专注时段已完成，休息一下吧' : '休息结束，准备下一轮专注');
  }
}

function toggleTimer() {
  if (running.value) {
    syncRemainingFromClock();
    stopTimer();
    return;
  }
  if (remaining.value <= 0) remaining.value = durationSeconds.value;
  endAtMs = Date.now() + remaining.value * 1000;
  running.value = true;
  timer = setInterval(syncRemainingFromClock, 500);
}

function resetTimer() {
  stopTimer();
  remaining.value = durationSeconds.value;
}

function switchMode(next: Mode) {
  stopTimer();
  mode.value = next;
  remaining.value = durationSeconds.value;
}

function onVisibilityChange() {
  if (typeof document !== 'undefined' && !document.hidden && running.value) {
    syncRemainingFromClock();
  }
}

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
});

onUnmounted(() => {
  stopTimer();
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }
});
</script>

<template>
  <div class="h-full flex flex-col justify-between select-none">
    <div class="flex items-center justify-between gap-1">
      <div class="flex items-center gap-0.5 min-w-0">
        <button
          v-for="item in [
            { id: 'focus', label: '专注' },
            { id: 'short', label: '短休' },
            { id: 'long', label: '长休' },
          ]"
          :key="item.id"
          type="button"
          class="px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          :class="
            mode === item.id
              ? 'bg-foreground text-background'
              : 'text-muted-foreground hover:text-foreground hover:bg-foreground/10'
          "
          @click="switchMode(item.id as Mode)"
        >
          {{ item.label }}
        </button>
      </div>
      <div class="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          class="size-6 rounded-full bg-foreground/10 hover:bg-foreground/15 text-foreground flex items-center justify-center transition-colors cursor-pointer"
          :title="running ? '暂停' : '开始'"
          @click="toggleTimer"
        >
          <Pause v-if="running" class="size-3" />
          <Play v-else class="size-3 translate-x-[0.5px]" />
        </button>
        <button
          type="button"
          class="size-6 rounded-full hover:bg-foreground/10 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
          title="重置"
          @click="resetTimer"
        >
          <RotateCcw class="size-3" />
        </button>
      </div>
    </div>

    <div class="flex items-end justify-between gap-2 mt-1">
      <span
        class="font-semibold tracking-tight tabular-nums text-foreground leading-none"
        :class="props.size === '2x2' ? 'text-4xl my-auto' : 'text-2xl'"
      >
        {{ formatted }}
      </span>
      <span class="text-[10px] text-muted-foreground pb-0.5">
        {{ running ? '计时中' : '就绪' }}
      </span>
    </div>

    <div class="w-full h-1 rounded-full bg-foreground/10 overflow-hidden mt-1.5">
      <div
        class="h-full rounded-full bg-foreground/100 transition-all duration-500"
        :style="{ width: `${progress}%` }"
      />
    </div>
  </div>
</template>
