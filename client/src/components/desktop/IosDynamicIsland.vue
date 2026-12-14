<script setup lang="ts">
import { computed } from 'vue';
import { Headphones, Pause, Play, Eye, Timer, Flame, X } from 'lucide-vue-next';
import { useAmbienceStore } from '@/stores/ambience';
import { useEyeCareStore } from '@/stores/eyecare';
import { useStopwatchStore } from '@/stores/stopwatch';
import { usePomodoroStore } from '@/stores/pomodoro';

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const ambienceStore = useAmbienceStore();
const eyeCareStore = useEyeCareStore();
const stopwatchStore = useStopwatchStore();
const pomodoroStore = usePomodoroStore();

const runningTimer = computed(() => stopwatchStore.timers.find((t) => t.running) ?? null);

const swText = computed(() => {
  const totalSec = Math.floor(stopwatchStore.swElapsedMs / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

const runningTimerText = computed(() => {
  const t = runningTimer.value;
  if (!t) return '';
  const m = Math.floor(t.remainingSec / 60);
  const s = t.remainingSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
});

const hasActivity = computed(
  () =>
    pomodoroStore.running ||
    ambienceStore.playing ||
    eyeCareStore.reminderActive ||
    stopwatchStore.swRunning ||
    Boolean(runningTimer.value)
);
function openAmbienceView() {
  try {
    localStorage.setItem('zl_suite_tool_pomodoro', 'ambience');
  } catch {}
  emit('openApp', 'pomodoro');
  setTimeout(() => {
    window.dispatchEvent(
      new CustomEvent('zenlink:suite-select', {
        detail: { suiteKey: 'pomodoro', toolId: 'ambience' },
      })
    );
  }, 40);
}
</script>

<template>
  <Transition name="ios-island">
    <div
      v-if="hasActivity"
      class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#0b0b0d]/95 text-white ring-1 ring-white/15 shadow-[0_10px_28px_-6px_rgba(0,0,0,0.55)] backdrop-blur-xl select-none max-w-full overflow-hidden"
      role="status"
      aria-label="灵动岛实时活动"
    >
      <!-- 0. Pomodoro Live Activity -->
      <div v-if="pomodoroStore.running" class="inline-flex items-center gap-1.5">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-400 hover:text-rose-300 cursor-pointer transition-colors tabular-nums"
          title="打开番茄专注"
          @click="emit('openApp', 'pomodoro')"
        >
          <Flame class="size-3.5 shrink-0" />
          <span class="font-mono font-semibold">{{ pomodoroStore.formattedTime }}</span>
        </button>
        <button
          type="button"
          class="size-5 rounded-full bg-white/12 hover:bg-white/22 flex items-center justify-center text-white cursor-pointer transition-colors shrink-0"
          title="暂停番茄钟"
          aria-label="暂停番茄钟"
          @click="pomodoroStore.toggleRun()"
        >
          <Pause class="size-2.5 fill-current" />
        </button>
      </div>

      <span
        v-if="pomodoroStore.running && (ambienceStore.playing || eyeCareStore.reminderActive || stopwatchStore.swRunning || runningTimer)"
        class="w-px h-3 bg-white/15 shrink-0"
      />

      <!-- 1. Ambience Soundscape Live Activity -->
      <div v-if="ambienceStore.playing" class="inline-flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-300 hover:text-sky-200 cursor-pointer transition-colors"
          title="打开白噪音混音台"
          @click="openAmbienceView"
        >
          <Headphones class="size-3.5 shrink-0" />
          <span class="hidden md:inline truncate max-w-[72px]">白噪音</span>
          <span class="inline-flex items-end gap-[2px] h-3" aria-hidden="true">
            <span class="w-[2px] bg-sky-400 rounded-full island-bar-1" />
            <span class="w-[2px] bg-sky-300 rounded-full island-bar-2" />
            <span class="w-[2px] bg-sky-400 rounded-full island-bar-3" />
          </span>
        </button>
        <button
          type="button"
          class="size-5 rounded-full bg-white/12 hover:bg-white/22 flex items-center justify-center text-white cursor-pointer transition-colors shrink-0"
          title="暂停白噪音"
          aria-label="暂停白噪音"
          @click="ambienceStore.togglePlay()"
        >
          <Pause v-if="ambienceStore.playing" class="size-2.5 fill-current" />
          <Play v-else class="size-2.5 fill-current" />
        </button>
      </div>

      <!-- Divider -->
      <span
        v-if="ambienceStore.playing && (eyeCareStore.reminderActive || stopwatchStore.swRunning || runningTimer)"
        class="w-px h-3 bg-white/15 shrink-0"
      />

      <!-- 2. Eye-Care 20-20-20 Live Activity -->
      <div v-if="eyeCareStore.reminderActive" class="inline-flex items-center gap-1">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-[11px] font-medium hover:opacity-90 cursor-pointer transition-opacity tabular-nums"
          :class="eyeCareStore.resting ? 'text-amber-300' : 'text-emerald-300'"
          title="打开护眼夜览"
          @click="emit('openApp', 'eye-care')"
        >
          <Eye class="size-3.5 shrink-0" />
          <span class="font-mono font-semibold">{{ eyeCareStore.formattedRemaining }}</span>
        </button>
        <button
          type="button"
          class="size-4 rounded-full bg-white/10 hover:bg-white/22 flex items-center justify-center text-white/75 hover:text-white cursor-pointer transition-colors shrink-0"
          title="停止护眼提醒"
          aria-label="停止护眼提醒"
          @click="eyeCareStore.toggleReminder()"
        >
          <X class="size-2.5" />
        </button>
      </div>

      <!-- Divider -->
      <span
        v-if="eyeCareStore.reminderActive && (stopwatchStore.swRunning || runningTimer)"
        class="w-px h-3 bg-white/15 shrink-0"
      />

      <!-- 3. Stopwatch / Multi-Timer Live Activity -->
      <button
        v-if="stopwatchStore.swRunning || runningTimer"
        type="button"
        class="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer transition-colors tabular-nums"
        title="打开秒表与计时器"
        @click="emit('openApp', 'stopwatch-timer')"
      >
        <Timer class="size-3.5 shrink-0" />
        <span class="font-mono font-semibold">
          {{ runningTimer ? runningTimerText : swText }}
        </span>
      </button>
    </div>
  </Transition>
</template>

<style scoped>
.ios-island-enter-active,
.ios-island-leave-active {
  transition:
    opacity 0.28s cubic-bezier(0.32, 0.72, 0, 1),
    transform 0.32s cubic-bezier(0.32, 0.72, 0, 1);
}
.ios-island-enter-from,
.ios-island-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.88);
}

@keyframes islandWave {
  0%, 100% { height: 4px; }
  50% { height: 11px; }
}
.island-bar-1 { height: 6px; animation: islandWave 0.9s ease-in-out infinite; }
.island-bar-2 { height: 10px; animation: islandWave 0.75s ease-in-out 0.2s infinite; }
.island-bar-3 { height: 5px; animation: islandWave 1.05s ease-in-out 0.35s infinite; }

@media (prefers-reduced-motion: reduce) {
  .island-bar-1,
  .island-bar-2,
  .island-bar-3 {
    animation: none;
  }
}
</style>
