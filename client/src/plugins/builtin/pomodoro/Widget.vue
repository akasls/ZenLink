<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue';
import { Play, Pause, RotateCcw } from 'lucide-vue-next';
import { usePomodoroStore, type PomoPhase } from '@/stores/pomodoro';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
  inModal?: boolean;
}>();

const emit = defineEmits<{
  updateConfig: [patch: Record<string, any>];
}>();

const pomoStore = usePomodoroStore();

const MODES: ReadonlyArray<{ id: PomoPhase; label: string; maxMinutes: number }> = [
  { id: 'focus', label: '专注', maxMinutes: 180 },
  { id: 'short', label: '短休', maxMinutes: 60 },
  { id: 'long', label: '长休', maxMinutes: 90 },
];
const visibleModes = computed(() =>
  !props.inModal && (props.size === '2x1' || props.size === '2x2') ? MODES.slice(0, 2) : MODES
);

const editingTime = ref(false);
const draftMinutes = ref('');
const timeInputRef = ref<HTMLInputElement | null>(null);
const rootRef = ref<HTMLElement | null>(null);

const mode = computed(() => pomoStore.phase);
const running = computed(() => pomoStore.running);
const formatted = computed(() => pomoStore.formattedTime);
const progress = computed(() => Math.round(pomoStore.progress * 100));
const durationSeconds = computed(() => pomoStore.totalSec);
const completedSessions = computed(() => pomoStore.todaySessions.length);

const QUICK_PRESETS = computed(() =>
  mode.value === 'focus' ? [15, 25, 45, 60] : mode.value === 'short' ? [3, 5, 10] : [15, 20, 30]
);

function setMinutesForPhase(mins: number) {
  pomoStore.stopTimer();
  if (mode.value === 'focus') {
    pomoStore.focusMin = mins;
    emit('updateConfig', { focusMinutes: mins });
  } else if (mode.value === 'short') {
    pomoStore.shortMin = mins;
    emit('updateConfig', { breakMinutes: mins });
  } else {
    pomoStore.longMin = mins;
    emit('updateConfig', { longBreakMinutes: mins });
  }
  pomoStore.remainingSec = mins * 60;
}

function applyQuickPreset(mins: number) {
  setMinutesForPhase(mins);
}

function startEditTime() {
  pomoStore.stopTimer();
  draftMinutes.value = String(Math.max(1, Math.round(pomoStore.remainingSec / 60)));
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
  setMinutesForPhase(Math.min(maxMins, raw));
}

function handlePomoKeydown(e: KeyboardEvent) {
  if (!props.inModal || editingTime.value) return;
  if (e.code === 'Space') {
    e.preventDefault();
    pomoStore.toggleRun();
  } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    pomoStore.resetCurrent();
  }
}

onMounted(() => {
  if (props.inModal) {
    rootRef.value?.focus({ preventScroll: true });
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
          @click.stop="pomoStore.selectPhase(item.id)"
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
          @click.stop="pomoStore.toggleRun()"
        >
          <Pause v-if="running" class="size-3" />
          <Play v-else class="size-3 translate-x-[0.5px]" />
        </button>
        <button
          type="button"
          class="size-6 rounded-full flex items-center justify-center hover:bg-muted text-muted-foreground hover:text-foreground transition-all active:scale-95 cursor-pointer"
          title="重置 (R)"
          aria-label="重置计时"
          @click.stop="pomoStore.resetCurrent()"
        >
          <RotateCcw class="size-3" />
        </button>
      </div>
    </div>

    <div class="flex items-baseline justify-between gap-2 my-auto">
      <form v-if="editingTime" class="inline-flex items-baseline gap-1" @click.stop @submit.prevent="commitEditTime">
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
        @click.stop="startEditTime"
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
          @click.stop="applyQuickPreset(mins)"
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
