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
  <div class="h-full flex flex-col justify-between bg-white text-zinc-900 px-3.5 py-2.5 select-none">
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
          class="px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          :class="
            mode === item.id
              ? 'bg-rose-500 text-white shadow-xs'
              : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100'
          "
          @click="switchMode(item.id as Mode)"
        >
          {{ item.label }}
        </button>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button
          type="button"
          class="size-6 rounded-full flex items-center justify-center transition-colors cursor-pointer"
          :class="
            running
              ? 'bg-rose-500 text-white shadow-xs hover:bg-rose-600'
              : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-800'
          "
          :title="running ? '暂停' : '开始'"
          @click="toggleTimer"
        >
          <Pause v-if="running" class="size-3" />
          <Play v-else class="size-3 translate-x-[0.5px]" />
        </button>
        <button
          type="button"
          class="size-6 rounded-full hover:bg-zinc-100 text-zinc-400 hover:text-zinc-800 flex items-center justify-center transition-colors cursor-pointer"
          title="重置"
          @click="resetTimer"
        >
          <RotateCcw class="size-3" />
        </button>
      </div>
    </div>

    <div class="flex items-baseline justify-between gap-2 my-auto">
      <span
        class="font-bold tracking-tight tabular-nums text-zinc-900 leading-none"
        :class="props.size === '2x2' ? 'text-4xl' : 'text-[1.5rem]'"
      >
        {{ formatted }}
      </span>
      <span class="inline-flex items-center gap-1 text-[10px] font-semibold" :class="running ? 'text-rose-500' : 'text-zinc-400'">
        <span
          class="size-1.5 rounded-full"
          :class="running ? 'bg-rose-500 animate-pulse' : 'bg-zinc-300'"
        />
        <span>{{ running ? (mode === 'focus' ? '专注中' : '休息中') : '就绪' }}</span>
      </span>
    </div>

    <div class="w-full h-1.5 rounded-full bg-zinc-100 overflow-hidden shrink-0">
      <div
        class="h-full rounded-full bg-rose-500 transition-all duration-500"
        :style="{ width: `${progress}%` }"
      />
    </div>
  </div>
</template>
