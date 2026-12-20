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
      { label: '缓缓吸气', seconds: 4, scale: 1.38 },
      { label: '保持屏息', seconds: 4, scale: 1.38 },
      { label: '轻柔呼气', seconds: 4, scale: 0.72 },
      { label: '静息片刻', seconds: 4, scale: 0.72 },
    ],
  },
  {
    id: '478',
    name: '4-7-8 深度助眠',
    rhythm: '4 · 7 · 8',
    desc: '激活副交感神经，晚间放松助眠',
    steps: [
      { label: '鼻腔深吸', seconds: 4, scale: 1.42 },
      { label: '轻柔屏息', seconds: 7, scale: 1.42 },
      { label: '缓慢长呼', seconds: 8, scale: 0.68 },
    ],
  },
  {
    id: 'balance',
    name: '5-5 专注平衡',
    rhythm: '5 · 5',
    desc: '深度专注前 2 分钟重启大脑',
    steps: [
      { label: '平稳吸气', seconds: 5, scale: 1.36 },
      { label: '平稳呼气', seconds: 5, scale: 0.72 },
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
    if (isActive === false) {
      stopSession();
    }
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
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[getTodayKey()] = todayTotalSeconds.value;
    localStorage.setItem(key, JSON.stringify(parsed));
  } catch {}
}

function addMindfulSecond() {
  sessionSeconds.value += 1;
  todayTotalSeconds.value += 1;
  dirtySeconds = true;
  // 每 10 秒批量落盘一次，避免每秒同步写入 localStorage
  if (sessionSeconds.value % 10 === 0) {
    flushMindfulStats();
  }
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

watch(
  () => props.active,
  (isActive) => {
    if (isActive === false) stopSession();
  }
);

onDeactivated(() => {
  stopSession();
});

onUnmounted(() => {
  stopSession();
  audioCtx?.close().catch(() => {});
  audioCtx = null;
});
</script>

<template>
  <main
    class="h-full w-full flex flex-col items-center justify-between p-4 sm:p-7 select-none text-white overflow-y-auto"
    style="background: radial-gradient(circle at 50% 45%, #115e59 0%, #0b1320 100%)"
  >
    <!-- Minimal Header Info + Sound Toggle (Zero Stacked Top Pill Bar) -->
    <div class="w-full max-w-2xl flex items-center justify-between gap-2 shrink-0">
      <p class="text-xs text-teal-100/80 m-0 truncate">
        <strong class="text-white font-semibold">{{ activePattern.name }}</strong>
        <span class="mx-1.5 opacity-55">·</span>
        <span>{{ activePattern.rhythm }} · {{ activePattern.desc }}</span>
      </p>
      <button
        type="button"
        class="size-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer shrink-0"
        :title="soundEnabled ? '关闭轻柔提示音' : '开启轻柔提示音'"
        @click="soundEnabled = !soundEnabled"
      >
        <Volume2 v-if="soundEnabled" class="size-4" />
        <VolumeX v-else class="size-4 opacity-65" />
      </button>
    </div>

      <!-- Flower Animation -->
      <div class="flex flex-col items-center justify-center gap-6 my-auto">
        <div class="relative size-56 sm:size-64 flex items-center justify-center">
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
                  fill="#2dd4bf"
                  fill-opacity="0.28"
                  stroke="#99f6e4"
                  stroke-opacity="0.22"
                  stroke-width="0.8"
                  :transform="`rotate(${(i - 1) * 60})`"
                />
              </g>
            </svg>
          </div>

          <div class="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span class="text-xl sm:text-2xl font-semibold tracking-wide">
              {{ running ? currentStep.label : '准备就绪' }}
            </span>
            <span class="text-3xl sm:text-4xl font-light tabular-nums mt-1 text-teal-200">
              {{ running ? stepRemaining : activePattern.steps[0].seconds }}
            </span>
          </div>
        </div>
      </div>

      <!-- Controls, Pattern Selector & Stats -->
      <div class="w-full max-w-xl flex flex-col items-center gap-3.5 shrink-0">
        <div class="flex items-center gap-3">
          <button
            type="button"
            class="h-11 px-7 rounded-full bg-white text-slate-900 text-sm font-semibold inline-flex items-center gap-2 hover:bg-white/95 active:scale-95 transition-all cursor-pointer shadow-lg"
            @click="toggleRun"
          >
            <Pause v-if="running" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current" />
            <span>{{ running ? '暂停呼吸' : '开始练习' }}</span>
          </button>
          <button
            type="button"
            class="size-11 rounded-full bg-white/12 hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer"
            title="重置"
            @click="resetSession"
          >
            <RotateCcw class="size-4" />
          </button>
        </div>

        <div class="flex flex-wrap items-center justify-center gap-1.5">
          <button
            v-for="p in PATTERNS"
            :key="p.id"
            type="button"
            class="h-7 px-3 rounded-full text-[11px] sm:text-xs whitespace-nowrap transition-colors duration-100 cursor-pointer"
            :class="
              selectedPatternId === p.id
                ? 'bg-white text-slate-900 font-semibold shadow-sm'
                : 'bg-white/10 text-white/80 hover:text-white hover:bg-white/18'
            "
            @click="selectedPatternId = p.id"
          >
            {{ p.name }}
          </button>
        </div>

        <div class="flex items-center gap-4 text-[11px] text-white/65 tabular-nums">
          <span>今日正念 {{ Math.floor(todayTotalSeconds / 60) }} 分 {{ todayTotalSeconds % 60 }} 秒</span>
          <span>·</span>
          <span>已完成 {{ completedCycles }} 轮</span>
        </div>
      </div>
  </main>
</template>
