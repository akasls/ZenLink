<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import { Play, Pause, RotateCcw, Flame, Coffee, Minus, Plus, SlidersHorizontal } from 'lucide-vue-next';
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

const isKeptActive = ref(true);

function onHiitKeydown(e: KeyboardEvent) {
  if (props.active === false || !isKeptActive.value) return;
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

const totalSeconds = computed(() => {
  const w = Number.isFinite(workSec.value) ? Math.max(5, workSec.value) : 20;
  const r = Number.isFinite(restSec.value) ? Math.max(5, restSec.value) : 10;
  const rounds = Number.isFinite(totalRounds.value) ? Math.max(1, totalRounds.value) : 8;
  return w * rounds + r * Math.max(0, rounds - 1);
});

const totalDurationLabel = computed(() => {
  const total = totalSeconds.value;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m} 分 ${s} 秒`;
});

const estKcal = computed(() => Math.max(5, Math.round((workSec.value * totalRounds.value) * 0.22)));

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

onActivated(() => {
  isKeptActive.value = true;
});

onDeactivated(() => {
  isKeptActive.value = false;
  stopLoop();
  if (audioCtx && audioCtx.state === 'running') {
    audioCtx.suspend().catch(() => {});
  }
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
  <!-- Full-Viewport Balanced 2-Column HIIT Interval Studio -->
  <div ref="rootEl" class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1.2fr_1fr] gap-5">
      <!-- Left Main Ring Stage -->
      <section
        class="shrink-0 lg:shrink rounded-3xl border p-6 sm:p-8 flex flex-col items-center justify-between gap-6 relative overflow-hidden"
        :style="{
          backgroundColor: 'var(--zen-window-card)',
          borderColor: 'var(--zen-glass-border)',
        }"
      >
        <div
          class="absolute inset-0 pointer-events-none"
          :style="{
            background:
              phase === 'work'
                ? 'radial-gradient(circle at 50% 45%, rgba(132,204,22,0.12) 0%, transparent 62%)'
                : 'radial-gradient(circle at 50% 45%, rgba(56,189,248,0.12) 0%, transparent 62%)',
          }"
        />

        <!-- Preset Pills -->
        <div class="relative z-10 flex flex-wrap items-center justify-center gap-2">
          <button
            v-for="p in PRESETS"
            :key="p.name"
            type="button"
            class="px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="
              workSec === p.work && restSec === p.rest && totalRounds === p.rounds
                ? 'bg-lime-500 text-zinc-950 font-semibold shadow-xs'
                : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'
            "
            @click="applyPreset(p)"
          >
            {{ p.name }} ({{ p.work }}s/{{ p.rest }}s × {{ p.rounds }})
          </button>
        </div>

        <!-- Apple Fitness Ring -->
        <div class="relative z-10 size-60 sm:size-64 flex items-center justify-center">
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
            <div class="text-5xl sm:text-6xl font-bold font-mono tabular-nums text-foreground mt-1.5">{{ remaining }}s</div>
            <div class="text-xs text-muted-foreground mt-1 tabular-nums">第 {{ currentRound }} / {{ totalRounds }} 轮</div>
          </div>
        </div>

        <!-- Controls -->
        <div class="relative z-10 flex items-center gap-3">
          <button
            type="button"
            class="size-11 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] flex items-center justify-center cursor-pointer active:scale-95 transition-all"
            title="重置 (R)"
            @click="resetWorkout"
          >
            <RotateCcw class="size-4" />
          </button>
          <button
            type="button"
            class="h-12 px-8 rounded-full bg-lime-500 hover:bg-lime-400 text-zinc-950 text-sm font-bold shadow-md inline-flex items-center gap-2 cursor-pointer active:scale-95 transition-all"
            title="开始 / 暂停 (Space)"
            @click="toggleRun"
          >
            <Pause v-if="running" class="size-4" />
            <Play v-else class="size-4" />
            <span>{{ running ? '暂停训练' : '开始训练' }}</span>
          </button>
        </div>
      </section>

      <!-- Right Column: Custom Parameters + Round Progress Strip -->
      <section
        class="rounded-3xl border p-6 flex flex-col gap-5"
        :style="{
          backgroundColor: 'var(--zen-window-card)',
          borderColor: 'var(--zen-glass-border)',
        }"
      >
        <div class="flex items-center gap-2">
          <SlidersHorizontal class="size-4 text-primary" />
          <h2 class="text-sm font-semibold text-foreground m-0">自定义间歇参数</h2>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
          <div class="rounded-2xl p-3.5 bg-foreground/[0.04] space-y-2">
            <span class="text-[11px] text-muted-foreground block">训练时长 (秒)</span>
            <div class="flex items-center justify-between gap-1 h-9 px-1.5 rounded-xl bg-background/80 dark:bg-foreground/[0.06]">
              <button
                type="button"
                :disabled="running"
                class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
                @click="workSec = Math.max(5, workSec - 5); resetWorkout()"
              >
                <Minus class="size-3" />
              </button>
              <input v-model.number="workSec" type="number" min="5" max="300" :disabled="running" class="w-10 text-center bg-transparent font-mono text-sm font-semibold text-foreground outline-none select-text" @change="sanitizeIntervalInputs" @blur="sanitizeIntervalInputs" />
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

          <div class="rounded-2xl p-3.5 bg-foreground/[0.04] space-y-2">
            <span class="text-[11px] text-muted-foreground block">间歇休息 (秒)</span>
            <div class="flex items-center justify-between gap-1 h-9 px-1.5 rounded-xl bg-background/80 dark:bg-foreground/[0.06]">
              <button
                type="button"
                :disabled="running"
                class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
                @click="restSec = Math.max(5, restSec - 5); resetWorkout()"
              >
                <Minus class="size-3" />
              </button>
              <input v-model.number="restSec" type="number" min="5" max="180" :disabled="running" class="w-10 text-center bg-transparent font-mono text-sm font-semibold text-foreground outline-none select-text" @change="sanitizeIntervalInputs" @blur="sanitizeIntervalInputs" />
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

          <div class="rounded-2xl p-3.5 bg-foreground/[0.04] space-y-2">
            <span class="text-[11px] text-muted-foreground block">训练轮数</span>
            <div class="flex items-center justify-between gap-1 h-9 px-1.5 rounded-xl bg-background/80 dark:bg-foreground/[0.06]">
              <button
                type="button"
                :disabled="running"
                class="size-6 rounded-lg hover:bg-foreground/[0.1] text-foreground disabled:opacity-40 flex items-center justify-center cursor-pointer"
                @click="totalRounds = Math.max(1, totalRounds - 1); resetWorkout()"
              >
                <Minus class="size-3" />
              </button>
              <input v-model.number="totalRounds" type="number" min="1" max="30" :disabled="running" class="w-10 text-center bg-transparent font-mono text-sm font-semibold text-foreground outline-none select-text" @change="sanitizeIntervalInputs" @blur="sanitizeIntervalInputs" />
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

        <!-- Round Progress Visualizer -->
        <div class="rounded-2xl p-4 bg-foreground/[0.035] border space-y-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center justify-between text-xs">
            <span class="font-medium text-foreground">轮次进度分布</span>
            <span class="font-mono text-[11px] text-muted-foreground">{{ currentRound }} / {{ totalRounds }} 轮</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="r in totalRounds"
              :key="r"
              class="h-2.5 flex-1 min-w-[14px] rounded-full transition-all"
              :class="
                r < currentRound || (r === currentRound && remaining === 0)
                  ? 'bg-lime-500'
                  : r === currentRound
                    ? phase === 'work'
                      ? 'bg-lime-500/60 ring-2 ring-lime-500/35'
                      : 'bg-sky-400 ring-2 ring-sky-400/35'
                    : 'bg-foreground/[0.1]'
              "
              :title="`第 ${r} 轮`"
            />
          </div>
        </div>

        <!-- Summary Cards -->
        <div class="mt-auto grid grid-cols-2 gap-3 pt-4 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="rounded-2xl p-4 bg-foreground/[0.04]">
            <div class="text-[11px] text-muted-foreground">预计总时长</div>
            <div class="text-xl font-bold font-mono tabular-nums text-foreground mt-1">{{ totalDurationLabel }}</div>
          </div>
          <div class="rounded-2xl p-4 bg-foreground/[0.04]">
            <div class="text-[11px] text-muted-foreground">参考燃脂消耗</div>
            <div class="text-xl font-bold font-mono tabular-nums text-lime-600 dark:text-lime-400 mt-1">
              ~{{ estKcal }} <span class="text-xs font-sans font-normal text-muted-foreground">kcal</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
