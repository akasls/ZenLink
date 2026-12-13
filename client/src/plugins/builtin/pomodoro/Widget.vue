<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { Play, Pause, RotateCcw } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
  inModal?: boolean;
}>();

const emit = defineEmits<{
  updateConfig: [patch: Record<string, any>];
}>();

type Mode = 'focus' | 'short' | 'long';
const MODES: ReadonlyArray<{ id: Mode; label: string; maxMinutes: number }> = [
  { id: 'focus', label: '专注', maxMinutes: 180 },
  { id: 'short', label: '短休', maxMinutes: 60 },
  { id: 'long', label: '长休', maxMinutes: 90 },
];
const visibleModes = computed(() =>
  !props.inModal && (props.size === '2x1' || props.size === '2x2') ? MODES.slice(0, 2) : MODES
);
const mode = ref<Mode>('focus');
const running = ref(false);
const editingTime = ref(false);
const draftMinutes = ref('');
const timeInputRef = ref<HTMLInputElement | null>(null);
const rootRef = ref<HTMLElement | null>(null);
const authStore = useAuthStore();
function getPomoKey() {
  return authStore.isLoggedIn ? 'zl_pomo_today_v1' : 'zl_pomo_today_guest_v1';
}
function getPomoDateKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function loadTodayPomos(): number {
  try {
    const raw = localStorage.getItem(getPomoKey());
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    return parsed?.date === getPomoDateKey() ? Number(parsed?.count) || 0 : 0;
  } catch {
    return 0;
  }
}
function saveTodayPomos(count: number) {
  try {
    localStorage.setItem(getPomoKey(), JSON.stringify({ date: getPomoDateKey(), count }));
  } catch {}
}
function playFinishChime() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.2, 0.4].forEach((delay, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = idx === 2 ? 784 : 587;
      gain.gain.setValueAtTime(0.07, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + 0.38);
    });
  } catch {}
}

const completedSessions = ref(loadTodayPomos());
watch(() => authStore.isLoggedIn, () => {
  completedSessions.value = loadTodayPomos();
});

const QUICK_PRESETS = computed(() =>
  mode.value === 'focus' ? [15, 25, 45, 60] : mode.value === 'short' ? [3, 5, 10] : [15, 20, 30]
);

function applyQuickPreset(mins: number) {
  stopTimer();
  remaining.value = mins * 60;
  if (mode.value === 'focus') emit('updateConfig', { focusMinutes: mins });
  else if (mode.value === 'short') emit('updateConfig', { breakMinutes: mins });
  else emit('updateConfig', { longBreakMinutes: mins });
}

function handlePomoKeydown(e: KeyboardEvent) {
  if (!props.inModal || editingTime.value) return;
  if (e.code === 'Space') {
    e.preventDefault();
    toggleTimer();
  } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    resetTimer();
  }
}

const durationSeconds = computed(() => {
  const focus = Math.max(1, Math.min(180, Number(props.config?.focusMinutes) || 25));
  const brk = Math.max(1, Math.min(60, Number(props.config?.breakMinutes) || 5));
  const longBrk = Math.max(1, Math.min(90, Number(props.config?.longBreakMinutes) || 15));
  if (mode.value === 'focus') return focus * 60;
  if (mode.value === 'short') return brk * 60;
  return longBrk * 60;
});

function startEditTime() {
  stopTimer();
  draftMinutes.value = String(Math.max(1, Math.round(remaining.value / 60)));
  editingTime.value = true;
  nextTick(() => {
    timeInputRef.value?.focus();
    timeInputRef.value?.select();
  });
}

function commitEditTime() {
  if (!editingTime.value) return;
  editingTime.value = false;
  const maxMins = mode.value === 'focus' ? 180 : mode.value === 'short' ? 60 : 90;
  const raw = Math.round(Number(draftMinutes.value));
  if (!Number.isFinite(raw) || raw < 1) return;
  const mins = Math.min(maxMins, raw);
  remaining.value = mins * 60;
  if (mode.value === 'focus') emit('updateConfig', { focusMinutes: mins });
  else if (mode.value === 'short') emit('updateConfig', { breakMinutes: mins });
  else emit('updateConfig', { longBreakMinutes: mins });
}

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
    if (mode.value === 'focus') {
      completedSessions.value++;
      saveTodayPomos(completedSessions.value);
    }
    playFinishChime();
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
  if (props.inModal) {
    rootRef.value?.focus({ preventScroll: true });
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
  <div
    ref="rootRef"
    :tabindex="inModal ? 0 : undefined"
    class="h-full flex flex-col justify-between select-none outline-none text-foreground"
    :class="inModal ? 'bg-transparent px-1 py-1' : 'bg-card px-3.5 py-2.5'"
    @keydown="handlePomoKeydown"
  >
    <div class="flex items-center justify-between gap-1">
      <div class="flex items-center gap-0.5 min-w-0 overflow-hidden">
        <button
          v-for="item in visibleModes"
          :key="item.id"
          type="button"
          class="px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap shrink-0 transition-all active:scale-95 cursor-pointer"
          :class="
            mode === item.id
              ? 'bg-rose-500 text-white shadow-xs'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted'
          "
          @click="switchMode(item.id as Mode)"
        >
          {{ item.label }}
        </button>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button
          type="button"
          class="size-6 rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer"
          :class="
            running
              ? 'bg-rose-500 text-white shadow-xs hover:bg-rose-600'
              : 'bg-muted hover:bg-muted/80 text-foreground'
          "
          :title="running ? '暂停 (Space)' : '开始 (Space)'"
          :aria-label="running ? '暂停计时' : '开始计时'"
          @click="toggleTimer"
        >
          <Pause v-if="running" class="size-3" />
          <Play v-else class="size-3 translate-x-[0.5px]" />
        </button>
        <button
          type="button"
          class="size-6 rounded-full flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all active:scale-95 cursor-pointer"
          title="重置 (R)"
          aria-label="重置计时"
          @click="resetTimer"
        >
          <RotateCcw class="size-3" />
        </button>
      </div>
    </div>

    <div class="flex items-baseline justify-between gap-2 my-auto">
      <form v-if="editingTime" class="inline-flex items-baseline gap-1" @submit.prevent="commitEditTime">
        <input
          ref="timeInputRef"
          v-model="draftMinutes"
          type="number"
          min="1"
          max="180"
          class="w-16 px-1.5 py-0.5 rounded-lg border border-rose-400 bg-muted text-foreground font-bold tabular-nums outline-none"
          :class="props.size === '2x2' ? 'text-2xl' : 'text-lg'"
          @blur="commitEditTime"
          @keydown.esc.stop="editingTime = false"
        />
        <span class="text-xs font-medium text-muted-foreground">分钟</span>
      </form>
      <button
        v-else
        type="button"
        class="font-bold tracking-tight tabular-nums text-foreground hover:text-rose-500 leading-none bg-transparent border-0 p-0 cursor-pointer transition-colors"
        :class="props.size === '2x2' ? 'text-4xl' : 'text-[1.5rem]'"
        title="点击修改计时分钟数"
        @click="startEditTime"
      >
        {{ formatted }}
      </button>
      <span class="inline-flex items-center gap-1 text-[10px] font-semibold whitespace-nowrap shrink-0" :class="running ? 'text-rose-500' : 'text-muted-foreground'">
        <span
          class="size-1.5 rounded-full"
          :class="running ? 'bg-rose-500 animate-pulse' : 'bg-foreground/25'"
        />
        <span>{{ running ? (mode === 'focus' ? '专注中' : '休息中') : '就绪' }}</span>
      </span>
    </div>

    <div v-if="inModal" class="flex items-center justify-between gap-2 pb-1">
      <div class="flex items-center gap-1">
        <button
          v-for="mins in QUICK_PRESETS"
          :key="mins"
          type="button"
          class="h-6 px-2 rounded-full text-[11px] font-medium tabular-nums transition-all active:scale-95 cursor-pointer"
          :class="
            Math.round(durationSeconds / 60) === mins
              ? 'bg-rose-500/15 text-rose-500 font-semibold'
              : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.12]'
          "
          @click="applyQuickPreset(mins)"
        >
          {{ mins }}分
        </button>
      </div>
      <span v-if="completedSessions > 0" class="text-[11px] text-muted-foreground tabular-nums">
        已完成 {{ completedSessions }} 轮
      </span>
      <span v-else class="text-[10px] text-muted-foreground/70">
        Space 开始/暂停
      </span>
    </div>

    <div class="w-full h-1.5 rounded-full overflow-hidden shrink-0 bg-muted">
      <div
        class="h-full rounded-full bg-rose-500 transition-all duration-500"
        :style="{ width: `${progress}%` }"
      />
    </div>
  </div>
</template>
