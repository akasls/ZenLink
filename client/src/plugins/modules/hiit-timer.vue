<script setup lang="ts">
import { ref, computed, watch, onMounted, onDeactivated, onUnmounted } from 'vue';
import { Play, Pause, RotateCcw, Flame, Coffee, Minus, Plus } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const rootEl = ref<HTMLElement | null>(null);

const PRESETS = [
  { name: 'Tabata 经典', work: 20, rest: 10, rounds: 8 },
  { name: '7 分钟燃脂', work: 30, rest: 10, rounds: 10 },
  { name: '办公肩颈拉伸', work: 40, rest: 15, rounds: 5 },
];

const workSec = ref(20);
const restSec = ref(10);
const totalRounds = ref(8);

const phase = ref<'work' | 'rest'>('work');
const currentRound = ref(1);
const remaining = ref(20);
const running = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;
let phaseEndsAt = 0;
let lastBeepSec = -1;
let audioCtx: AudioContext | null = null;

function beep(freq: number, dur = 0.14) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur + 0.02);
  } catch {}
}

function stopLoop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  running.value = false;
}

function resetWorkout() {
  stopLoop();
  phase.value = 'work';
  currentRound.value = 1;
  remaining.value = workSec.value;
  lastBeepSec = -1;
}

function applyPreset(p: { work: number; rest: number; rounds: number }) {
  workSec.value = p.work;
  restSec.value = p.rest;
  totalRounds.value = p.rounds;
  resetWorkout();
}

function tickWorkout() {
  const now = Date.now();
  const secsLeft = Math.ceil((phaseEndsAt - now) / 1000);
  if (secsLeft > 0) {
    if (secsLeft !== remaining.value) {
      remaining.value = secsLeft;
      if (secsLeft <= 3 && secsLeft !== lastBeepSec) {
        lastBeepSec = secsLeft;
        beep(520, 0.1);
      }
    }
    return;
  }
  lastBeepSec = -1;
  if (phase.value === 'work') {
    if (currentRound.value >= totalRounds.value) {
      stopLoop();
      remaining.value = 0;
      beep(1046, 0.35);
      toast.success(`太棒了！完成全部 ${totalRounds.value} 轮训练！`);
    } else {
      phase.value = 'rest';
      remaining.value = restSec.value;
      phaseEndsAt = now + restSec.value * 1000;
      beep(660, 0.18);
    }
  } else {
    phase.value = 'work';
    currentRound.value += 1;
    remaining.value = workSec.value;
    phaseEndsAt = now + workSec.value * 1000;
    beep(880, 0.22);
  }
}

function toggleRun() {
  if (running.value) {
    stopLoop();
    return;
  }
  if (remaining.value <= 0) {
    phase.value = 'work';
    currentRound.value = 1;
    remaining.value = workSec.value;
  }
  running.value = true;
  lastBeepSec = -1;
  phaseEndsAt = Date.now() + remaining.value * 1000;
  beep(880, 0.16);
  timer = setInterval(tickWorkout, 250);
}

function onHiitKeydown(e: KeyboardEvent) {
  if (props.active === false) return;
  if (!rootEl.value || rootEl.value.offsetParent === null) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  const target = e.target as HTMLElement | null;
  const tag = (target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
  if (e.code === 'Space') {
    if (tag === 'button' || tag === 'a') return;
    e.preventDefault();
    toggleRun();
  } else if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    resetWorkout();
  }
}

const totalDurationLabel = computed(() => {
  const w = Number.isFinite(workSec.value) ? Math.max(5, workSec.value) : 20;
  const r = Number.isFinite(restSec.value) ? Math.max(5, restSec.value) : 10;
  const rounds = Number.isFinite(totalRounds.value) ? Math.max(1, totalRounds.value) : 8;
  const total = w * rounds + r * Math.max(0, rounds - 1);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m} 分 ${s} 秒`;
});

function sanitizeIntervalInputs() {
  workSec.value = Math.max(5, Math.min(300, Math.round(Number(workSec.value) || 20)));
  restSec.value = Math.max(5, Math.min(180, Math.round(Number(restSec.value) || 10)));
  totalRounds.value = Math.max(1, Math.min(30, Math.round(Number(totalRounds.value) || 8)));
  resetWorkout();
}

const ringTotal = computed(() => (phase.value === 'work' ? Math.max(1, workSec.value) : Math.max(1, restSec.value)));
const ringCircumference = 2 * Math.PI * 98;
const ringOffset = computed(() => ringCircumference * (1 - remaining.value / ringTotal.value));

watch(
  () => props.active,
  (isActive) => {
    if (isActive === false) stopLoop();
  }
);

onDeactivated(() => {
  stopLoop();
});

onMounted(() => {
  window.addEventListener('keydown', onHiitKeydown);
});

onUnmounted(() => {
  stopLoop();
  window.removeEventListener('keydown', onHiitKeydown);
  audioCtx?.close().catch(() => {});
  audioCtx = null;
});
</script>

<template>
  <div ref="rootEl" class="flex-1 min-h-0 h-full flex flex-col items-center p-4 sm:p-6 overflow-y-auto">
    <div class="w-full max-w-lg my-auto flex flex-col items-center gap-5">
      <!-- Preset Pills -->
      <div class="flex flex-wrap items-center justify-center gap-2">
        <button
          v-for="p in PRESETS"
          :key="p.name"
          type="button"
          class="px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
          :class="workSec === p.work && restSec === p.rest && totalRounds === p.rounds ? 'bg-lime-500 text-zinc-950 font-semibold shadow-xs' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
          @click="applyPreset(p)"
        >
          {{ p.name }} ({{ p.work }}s/{{ p.rest }}s × {{ p.rounds }})
        </button>
      </div>

      <!-- Apple Fitness Ring -->
      <div class="relative size-56 flex items-center justify-center">
        <svg viewBox="0 0 220 220" class="size-full -rotate-90">
          <circle cx="110" cy="110" r="98" fill="none" stroke="currentColor" class="text-foreground/[0.08]" stroke-width="11" />
          <circle
            cx="110"
            cy="110"
            r="98"
            fill="none"
            :stroke="phase === 'work' ? '#84cc16' : '#38bdf8'"
            stroke-width="11"
            stroke-linecap="round"
            :stroke-dasharray="ringCircumference"
            :stroke-dashoffset="ringOffset"
            class="transition-[stroke-dashoffset] duration-300"
          />
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center">
          <span
            class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
            :class="phase === 'work' ? 'bg-lime-500/15 text-lime-600 dark:text-lime-400' : 'bg-sky-500/15 text-sky-500'"
          >
            <Flame v-if="phase === 'work'" class="size-3" />
            <Coffee v-else class="size-3" />
            <span>{{ phase === 'work' ? '全力训练' : '间歇休息' }}</span>
          </span>
          <div class="text-5xl font-bold font-mono tabular-nums text-foreground mt-1.5">{{ remaining }}s</div>
          <div class="text-xs text-muted-foreground mt-1 tabular-nums">第 {{ currentRound }} / {{ totalRounds }} 轮</div>
        </div>
      </div>

      <!-- Controls -->
      <div class="flex items-center gap-3">
        <button type="button" class="size-11 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] flex items-center justify-center cursor-pointer active:scale-95 transition-all" title="重置" @click="resetWorkout">
          <RotateCcw class="size-4" />
        </button>
        <button
          type="button"
          class="h-12 px-8 rounded-full bg-lime-500 hover:bg-lime-400 text-zinc-950 text-sm font-bold shadow-md inline-flex items-center gap-2 cursor-pointer active:scale-95 transition-all"
          @click="toggleRun"
        >
          <Pause v-if="running" class="size-4" />
          <Play v-else class="size-4" />
          <span>{{ running ? '暂停训练' : '开始训练' }}</span>
        </button>
      </div>

      <!-- Custom Interval Settings -->
      <div class="w-full rounded-2xl border bg-card/85 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-center" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="space-y-1.5">
          <span class="text-[11px] text-muted-foreground block">训练 (秒)</span>
          <div class="flex items-center justify-between gap-1 h-8 px-1 rounded-xl bg-foreground/[0.06]">
            <button
              type="button"
              :disabled="running"
              class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
              @click="workSec = Math.max(5, workSec - 5); resetWorkout()"
            >
              <Minus class="size-3" />
            </button>
            <input v-model.number="workSec" type="number" min="5" max="300" :disabled="running" class="w-10 text-center bg-transparent font-mono text-xs font-semibold text-foreground outline-none" @change="sanitizeIntervalInputs" @blur="sanitizeIntervalInputs" />
            <button
              type="button"
              :disabled="running"
              class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
              @click="workSec = Math.min(300, workSec + 5); resetWorkout()"
            >
              <Plus class="size-3" />
            </button>
          </div>
        </div>
        <div class="space-y-1.5">
          <span class="text-[11px] text-muted-foreground block">休息 (秒)</span>
          <div class="flex items-center justify-between gap-1 h-8 px-1 rounded-xl bg-foreground/[0.06]">
            <button
              type="button"
              :disabled="running"
              class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
              @click="restSec = Math.max(5, restSec - 5); resetWorkout()"
            >
              <Minus class="size-3" />
            </button>
            <input v-model.number="restSec" type="number" min="5" max="180" :disabled="running" class="w-10 text-center bg-transparent font-mono text-xs font-semibold text-foreground outline-none" @change="sanitizeIntervalInputs" @blur="sanitizeIntervalInputs" />
            <button
              type="button"
              :disabled="running"
              class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
              @click="restSec = Math.min(180, restSec + 5); resetWorkout()"
            >
              <Plus class="size-3" />
            </button>
          </div>
        </div>
        <div class="space-y-1.5">
          <span class="text-[11px] text-muted-foreground block">总轮数 ({{ totalDurationLabel }})</span>
          <div class="flex items-center justify-between gap-1 h-8 px-1 rounded-xl bg-foreground/[0.06]">
            <button
              type="button"
              :disabled="running"
              class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
              @click="totalRounds = Math.max(1, totalRounds - 1); resetWorkout()"
            >
              <Minus class="size-3" />
            </button>
            <input v-model.number="totalRounds" type="number" min="1" max="30" :disabled="running" class="w-10 text-center bg-transparent font-mono text-xs font-semibold text-foreground outline-none" @change="sanitizeIntervalInputs" @blur="sanitizeIntervalInputs" />
            <button
              type="button"
              :disabled="running"
              class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
              @click="totalRounds = Math.min(30, totalRounds + 1); resetWorkout()"
            >
              <Plus class="size-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
