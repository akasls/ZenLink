<script setup lang="ts">
import { ref, computed, watch, onDeactivated, onUnmounted } from 'vue';
import { Play, Pause, RotateCcw, Volume2, VolumeX } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';

const props = defineProps<{ active?: boolean }>();

interface BreathePattern {
  id: string;
  name: string;
  rhythm: string;
  desc: string;
  steps: Array<{ label: string; seconds: number; scale: number }>;
}

const PATTERNS: BreathePattern[] = [
  {
    id: 'box',
    name: '箱式减压呼吸',
    rhythm: '4 · 4 · 4 · 4',
    desc: '快速平稳心率，缓解工作焦虑',
    steps: [
      { label: '缓缓吸气', seconds: 4, scale: 1.32 },
      { label: '保持屏息', seconds: 4, scale: 1.32 },
      { label: '轻柔呼气', seconds: 4, scale: 0.76 },
      { label: '静息片刻', seconds: 4, scale: 0.76 },
    ],
  },
  {
    id: '478',
    name: '4-7-8 深度助眠',
    rhythm: '4 · 7 · 8',
    desc: '激活副交感神经，晚间放松助眠',
    steps: [
      { label: '鼻腔深吸', seconds: 4, scale: 1.36 },
      { label: '轻柔屏息', seconds: 7, scale: 1.36 },
      { label: '缓慢长呼', seconds: 8, scale: 0.72 },
    ],
  },
  {
    id: 'balance',
    name: '5-5 专注平衡',
    rhythm: '5 · 5',
    desc: '深度专注前 2 分钟重启大脑',
    steps: [
      { label: '平稳吸气', seconds: 5, scale: 1.32 },
      { label: '平稳呼气', seconds: 5, scale: 0.76 },
    ],
  },
];

const authStore = useAuthStore();
const selectedPatternId = ref('box');
const running = ref(false);
const soundEnabled = ref(true);
const stepIndex = ref(0);
const stepRemaining = ref(4);
const completedCycles = ref(0);
const sessionSeconds = ref(0);
let audioCtx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function stopSession() {
  running.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  flushMindfulStats();
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive === false) stopSession();
  }
);

const activePattern = computed(
  () => PATTERNS.find((p) => p.id === selectedPatternId.value) || PATTERNS[0]
);
const currentStep = computed(() => activePattern.value.steps[stepIndex.value] || activePattern.value.steps[0]);

function getTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getStorageKey(): string {
  return authStore.isLoggedIn ? 'zl_breathe_stats_v1' : 'zl_breathe_stats_guest_v1';
}

const todayTotalSeconds = ref(0);
let dirtySeconds = false;

function loadTodayStats() {
  try {
    const raw = localStorage.getItem(getStorageKey());
    const parsed = raw ? JSON.parse(raw) : {};
    todayTotalSeconds.value = Number(parsed?.[getTodayKey()]) || 0;
  } catch {
    todayTotalSeconds.value = 0;
  }
}
loadTodayStats();

watch(
  () => authStore.isLoggedIn,
  () => {
    flushMindfulStats();
    loadTodayStats();
  }
);

function flushMindfulStats() {
  if (!dirtySeconds) return;
  dirtySeconds = false;
  try {
    const key = getStorageKey();
    const raw = localStorage.getItem(key);
    let parsed: Record<string, any> = {};
    if (raw) {
      try {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object' && !Array.isArray(p)) parsed = p;
      } catch {}
    }
    parsed[getTodayKey()] = todayTotalSeconds.value;
    localStorage.setItem(key, JSON.stringify(parsed));
  } catch {}
}

function addMindfulSecond() {
  sessionSeconds.value += 1;
  todayTotalSeconds.value += 1;
  dirtySeconds = true;
  if (sessionSeconds.value % 10 === 0) flushMindfulStats();
}

function playSoftChime(freq = 396) {
  if (!soundEnabled.value || typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, audioCtx.currentTime + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.75);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.8);
  } catch {}
}

function resetSession() {
  stopSession();
  stepIndex.value = 0;
  stepRemaining.value = activePattern.value.steps[0].seconds;
  completedCycles.value = 0;
  sessionSeconds.value = 0;
}

function toggleRun() {
  if (running.value) {
    stopSession();
    return;
  }
  running.value = true;
  if (stepRemaining.value <= 0) {
    stepRemaining.value = currentStep.value.seconds;
  }
  playSoftChime(432);
  timer = setInterval(() => {
    addMindfulSecond();
    stepRemaining.value -= 1;
    if (stepRemaining.value <= 0) {
      const nextIdx = (stepIndex.value + 1) % activePattern.value.steps.length;
      if (nextIdx === 0) completedCycles.value += 1;
      stepIndex.value = nextIdx;
      stepRemaining.value = activePattern.value.steps[nextIdx].seconds;
      playSoftChime(nextIdx === 0 ? 432 : 348);
    }
  }, 1000);
}

watch(selectedPatternId, () => {
  resetSession();
});

onDeactivated(() => {
  stopSession();
  if (audioCtx && audioCtx.state === 'running') {
    audioCtx.suspend().catch(() => {});
  }
});

onUnmounted(() => {
  stopSession();
  audioCtx?.close().catch(() => {});
  audioCtx = null;
});
</script>

<template>
  <!-- Adaptive Serene Frosted Sanctuary (Harmonizes with Both Light & Dark Themes) -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div
      class="min-h-full w-full rounded-3xl border p-6 sm:p-8 flex flex-col items-center justify-between gap-6 relative overflow-hidden"
      :style="{
        backgroundColor: 'var(--zen-window-card)',
        borderColor: 'var(--zen-glass-border)',
        backgroundImage: 'radial-gradient(circle at 50% 44%, rgba(20, 184, 166, 0.16) 0%, transparent 62%)',
      }"
    >
      <!-- Top Row: Pattern Summary + Sound Toggle -->
      <div class="w-full flex items-center justify-between gap-3 shrink-0">
        <div class="min-w-0">
          <div class="text-sm font-semibold text-foreground">{{ activePattern.name }}</div>
          <div class="text-xs text-muted-foreground mt-0.5 truncate">
            {{ activePattern.rhythm }} · {{ activePattern.desc }}
          </div>
        </div>
        <button
          type="button"
          class="size-9 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center transition-colors cursor-pointer shrink-0"
          :title="soundEnabled ? '关闭轻柔提示音' : '开启轻柔提示音'"
          :aria-label="soundEnabled ? '关闭轻柔提示音' : '开启轻柔提示音'"
          @click="soundEnabled = !soundEnabled"
        >
          <Volume2 v-if="soundEnabled" class="size-4" />
          <VolumeX v-else class="size-4 text-muted-foreground" />
        </button>
      </div>

      <!-- Centered Breathing Lotus -->
      <div class="flex flex-col items-center justify-center gap-6 my-auto py-4">
        <div class="relative size-60 sm:size-72 flex items-center justify-center">
          <div
            class="size-44 sm:size-52 flex items-center justify-center transition-transform ease-in-out"
            :style="{
              transform: `scale(${running ? currentStep.scale : 0.92}) rotate(${running ? stepIndex * 35 : 0}deg)`,
              transitionDuration: `${running ? currentStep.seconds : 0.8}s`,
            }"
          >
            <svg viewBox="0 0 120 120" class="size-full overflow-visible">
              <g transform="translate(60 60)">
                <circle
                  v-for="i in 6"
                  :key="i"
                  cx="0"
                  cy="-20"
                  r="24"
                  fill="#14b8a6"
                  fill-opacity="0.22"
                  stroke="#0d9488"
                  stroke-opacity="0.28"
                  stroke-width="0.9"
                  :transform="`rotate(${(i - 1) * 60})`"
                />
              </g>
            </svg>
          </div>

          <div class="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span class="text-lg sm:text-xl font-semibold tracking-wide text-foreground">
              {{ running ? currentStep.label : '准备就绪' }}
            </span>
            <span class="text-4xl sm:text-5xl font-light font-mono tabular-nums mt-1 text-teal-600 dark:text-teal-300">
              {{ running ? stepRemaining : activePattern.steps[0].seconds }}
            </span>
          </div>
        </div>

        <!-- Step Indicators -->
        <div class="flex items-center gap-2">
          <span
            v-for="(s, idx) in activePattern.steps"
            :key="`${s.label}-${idx}`"
            class="px-2.5 py-1 rounded-full text-[11px] transition-all"
            :class="
              running && stepIndex === idx
                ? 'bg-teal-500/20 text-teal-700 dark:text-teal-300 font-semibold'
                : 'bg-foreground/[0.045] text-muted-foreground'
            "
          >
            {{ s.label }} {{ s.seconds }}s
          </span>
        </div>
      </div>

      <!-- Bottom Controls, Pattern Selector & Stats -->
      <div class="w-full flex flex-col items-center gap-4 shrink-0">
        <div class="flex items-center gap-3">
          <button
            type="button"
            class="h-10 px-8 rounded-full bg-primary text-primary-foreground text-xs sm:text-sm font-semibold inline-flex items-center gap-2 hover:opacity-92 active:scale-95 transition-all cursor-pointer shadow-sm"
            @click="toggleRun"
          >
            <Pause v-if="running" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current" />
            <span>{{ running ? '暂停呼吸' : '开始练习' }}</span>
          </button>
          <button
            type="button"
            class="size-10 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center transition-colors cursor-pointer"
            title="重置"
            aria-label="重置呼吸练习"
            @click="resetSession"
          >
            <RotateCcw class="size-4" />
          </button>
        </div>

        <div class="flex flex-wrap items-center justify-center gap-2">
          <button
            v-for="p in PATTERNS"
            :key="p.id"
            type="button"
            class="h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
            :class="
              selectedPatternId === p.id
                ? 'bg-foreground text-background font-semibold'
                : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.11]'
            "
            @click="selectedPatternId = p.id"
          >
            {{ p.name }}
          </button>
        </div>

        <div class="flex items-center gap-4 text-[11px] text-muted-foreground font-mono tabular-nums">
          <span>今日正念 {{ Math.floor(todayTotalSeconds / 60) }} 分 {{ todayTotalSeconds % 60 }} 秒</span>
          <span>·</span>
          <span>本次已完成 {{ completedCycles }} 轮</span>
        </div>
      </div>
    </div>
  </div>
</template>
