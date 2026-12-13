<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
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
const mobileSidebarOpen = ref(false);

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
      stopSession();
    }
  },
  { immediate: true }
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

function addMindfulSecond() {
  sessionSeconds.value += 1;
  todayTotalSeconds.value += 1;
  try {
    const key = getStorageKey();
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[getTodayKey()] = todayTotalSeconds.value;
    localStorage.setItem(key, JSON.stringify(parsed));
  } catch {}
}

let audioCtx: AudioContext | null = null;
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

let timer: ReturnType<typeof setInterval> | null = null;

function stopSession() {
  running.value = false;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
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

onUnmounted(() => {
  stopSession();
  mobileSidebarHost?.register(null);
});
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[240px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1.5">
        <button
          v-for="p in PATTERNS"
          :key="p.id"
          type="button"
          class="w-full px-3 py-3 rounded-xl text-left transition-colors cursor-pointer"
          :class="
            selectedPatternId === p.id
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-muted/60 text-foreground'
          "
          @click="selectedPatternId = p.id; mobileSidebarOpen = false"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold">{{ p.name }}</span>
            <span class="text-[10px] font-mono opacity-80">{{ p.rhythm }}</span>
          </div>
          <div class="text-[10.5px] opacity-70 mt-1">{{ p.desc }}</div>
        </button>
      </div>

      <div class="p-3.5 border-t border-border/60 space-y-1 text-xs">
        <div class="flex items-center justify-between text-muted-foreground">
          <span>今日正念累计</span>
          <span class="font-semibold text-foreground tabular-nums">
            {{ Math.floor(todayTotalSeconds / 60) }} 分 {{ todayTotalSeconds % 60 }} 秒
          </span>
        </div>
        <div class="flex items-center justify-between text-muted-foreground">
          <span>本次完成轮次</span>
          <span class="font-semibold text-foreground tabular-nums">{{ completedCycles }} 轮</span>
        </div>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Immersive Breathing Stage -->
    <main
      class="flex-1 min-w-0 flex flex-col items-center justify-between p-6 sm:p-8 select-none text-white"
      style="background: radial-gradient(circle at 50% 45%, #115e59 0%, #0b1320 100%)"
    >
      <div class="w-full max-w-md flex items-center justify-between text-xs text-white/75">
        <span>{{ activePattern.name }} · {{ activePattern.rhythm }}</span>
        <button
          type="button"
          class="size-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer"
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

      <!-- Controls -->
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
    </main>
  </div>
</template>
