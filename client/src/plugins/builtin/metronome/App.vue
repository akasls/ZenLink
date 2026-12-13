<script setup lang="ts">
import { ref, watch, inject, onMounted, onUnmounted } from 'vue';
import { Music, Play, Pause, Piano, Hand } from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'metronome' | 'piano'>('metronome');
const mobileSidebarOpen = ref(false);

let audioCtx: AudioContext | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;

function ensureAudio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') void audioCtx.resume();
  return audioCtx;
}

// 1. Metronome
const bpm = ref([100]);
const beatsPerBar = ref(4);
const playing = ref(false);
const currentBeat = ref(0);
const tapTimes: number[] = [];

function playClick(accent: boolean) {
  const ctx = ensureAudio();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = accent ? 1100 : 760;
  gain.gain.setValueAtTime(accent ? 0.22 : 0.12, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.06);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.07);
}

function stopMetronome() {
  playing.value = false;
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  currentBeat.value = 0;
}

function startMetronome() {
  stopMetronome();
  playing.value = true;
  currentBeat.value = 1;
  playClick(true);
  const ms = Math.max(180, Math.round(60000 / (bpm.value[0] || 100)));
  tickTimer = setInterval(() => {
    currentBeat.value = (currentBeat.value % beatsPerBar.value) + 1;
    playClick(currentBeat.value === 1);
  }, ms);
}

function toggleMetronome() {
  if (playing.value) stopMetronome();
  else startMetronome();
}

watch(bpm, () => {
  if (playing.value) startMetronome();
});

function handleTapTempo() {
  const now = performance.now();
  if (tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 2000) {
    tapTimes.length = 0;
  }
  tapTimes.push(now);
  if (tapTimes.length > 5) tapTimes.shift();
  if (tapTimes.length >= 2) {
    let sum = 0;
    for (let i = 1; i < tapTimes.length; i++) sum += tapTimes[i] - tapTimes[i - 1];
    const avg = sum / (tapTimes.length - 1);
    const est = Math.max(40, Math.min(220, Math.round(60000 / avg)));
    bpm.value = [est];
  }
}

// 2. Mini Piano (C4..C5)
const PIANO_KEYS = [
  { note: 'C4', label: 'Do', key: 'a', freq: 261.63, black: false },
  { note: 'C#4', label: '', key: 'w', freq: 277.18, black: true },
  { note: 'D4', label: 'Re', key: 's', freq: 293.66, black: false },
  { note: 'D#4', label: '', key: 'e', freq: 311.13, black: true },
  { note: 'E4', label: 'Mi', key: 'd', freq: 329.63, black: false },
  { note: 'F4', label: 'Fa', key: 'f', freq: 349.23, black: false },
  { note: 'F#4', label: '', key: 't', freq: 369.99, black: true },
  { note: 'G4', label: 'Sol', key: 'g', freq: 392.0, black: false },
  { note: 'G#4', label: '', key: 'y', freq: 415.3, black: true },
  { note: 'A4', label: 'La', key: 'h', freq: 440.0, black: false },
  { note: 'A#4', label: '', key: 'u', freq: 466.16, black: true },
  { note: 'B4', label: 'Si', key: 'j', freq: 493.88, black: false },
  { note: 'C5', label: 'Do+', key: 'k', freq: 523.25, black: false },
];

const pressedNote = ref('');

function playNote(note: string, freq: number) {
  const ctx = ensureAudio();
  if (!ctx) return;
  pressedNote.value = note;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.24, ctx.currentTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.85);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.88);
  setTimeout(() => {
    if (pressedNote.value === note) pressedNote.value = '';
  }, 180);
}

function onPianoKeydown(e: KeyboardEvent) {
  if (props.active === false || activeTab.value !== 'piano' || e.repeat) return;
  const match = PIANO_KEYS.find((k) => k.key === e.key.toLowerCase());
  if (match) playNote(match.note, match.freq);
}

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
      stopMetronome();
    }
  },
  { immediate: true }
);

onMounted(() => window.addEventListener('keydown', onPianoKeydown));
onUnmounted(() => {
  stopMetronome();
  window.removeEventListener('keydown', onPianoKeydown);
  mobileSidebarHost?.register(null);
});
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'metronome' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'metronome'; mobileSidebarOpen = false"
        >
          <Music class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">专业节拍器</div>
            <div class="text-[10.5px] opacity-70 truncate">BPM 调节与 Tap 测速</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'piano' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'piano'; mobileSidebarOpen = false"
        >
          <Piano class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">迷你电钢琴</div>
            <div class="text-[10.5px] opacity-70 truncate">支持键盘 A–K 弹奏</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-8 flex flex-col items-center justify-center">
      <!-- Metronome -->
      <div v-if="activeTab === 'metronome'" class="w-full max-w-md space-y-6 text-center">
        <div>
          <div class="text-6xl font-bold tabular-nums tracking-tight text-pink-500">{{ bpm[0] }}</div>
          <div class="text-xs text-muted-foreground mt-1">BPM（每分钟节拍数）</div>
        </div>

        <!-- Beat Indicators -->
        <div class="flex items-center justify-center gap-3">
          <span
            v-for="b in beatsPerBar"
            :key="b"
            class="size-5 rounded-full transition-all duration-100"
            :class="
              playing && currentBeat === b
                ? b === 1
                  ? 'bg-pink-500 scale-125 shadow-md'
                  : 'bg-sky-500 scale-110'
                : 'bg-muted-foreground/25'
            "
          />
        </div>

        <Slider v-model="bpm" :min="40" :max="220" :step="1" />

        <div class="flex items-center justify-center gap-2">
          <button
            v-for="sig in [2, 3, 4, 6]"
            :key="sig"
            type="button"
            class="h-8 px-3.5 rounded-full text-xs font-mono font-semibold cursor-pointer"
            :class="beatsPerBar === sig ? 'bg-primary text-primary-foreground' : 'bg-muted/70'"
            @click="beatsPerBar = sig"
          >
            {{ sig }}/4
          </button>
        </div>

        <div class="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            class="h-11 px-7 rounded-full bg-pink-500 hover:bg-pink-600 text-white text-sm font-semibold inline-flex items-center gap-2 shadow-md cursor-pointer"
            @click="toggleMetronome"
          >
            <Pause v-if="playing" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current" />
            <span>{{ playing ? '停止' : '开始节拍' }}</span>
          </button>
          <button
            type="button"
            class="h-11 px-4 rounded-full bg-muted hover:bg-muted/80 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            @click="handleTapTempo"
          >
            <Hand class="size-4" />Tap 测速
          </button>
        </div>
      </div>

      <!-- Mini Piano -->
      <div v-else class="w-full max-w-2xl space-y-5">
        <div class="text-center">
          <h2 class="text-lg font-semibold">迷你电钢琴 (C4 – C5)</h2>
          <p class="text-xs text-muted-foreground mt-0.5">
            点击琴键或直接敲击电脑键盘 <kbd class="px-1.5 py-0.5 rounded bg-muted font-mono">A S D F G H J K</kbd> 弹奏
          </p>
        </div>

        <div class="grid grid-cols-8 gap-1.5 h-52 select-none">
          <button
            v-for="k in PIANO_KEYS.filter((x) => !x.black)"
            :key="k.note"
            type="button"
            class="rounded-2xl border border-border/70 flex flex-col items-center justify-end pb-4 gap-1 transition-all cursor-pointer shadow-sm"
            :class="
              pressedNote === k.note
                ? 'bg-pink-500 text-white scale-[0.97]'
                : 'bg-white dark:bg-zinc-800 text-foreground hover:bg-muted/50'
            "
            @pointerdown="playNote(k.note, k.freq)"
          >
            <span class="text-xs font-bold">{{ k.label }}</span>
            <span class="text-[10px] font-mono uppercase opacity-60">{{ k.key }}</span>
          </button>
        </div>

        <div class="flex items-center justify-center gap-2 flex-wrap">
          <button
            v-for="k in PIANO_KEYS.filter((x) => x.black)"
            :key="k.note"
            type="button"
            class="h-10 px-4 rounded-xl text-xs font-mono font-semibold transition-all cursor-pointer"
            :class="
              pressedNote === k.note
                ? 'bg-pink-500 text-white scale-95'
                : 'bg-zinc-900 text-white hover:bg-zinc-800'
            "
            @pointerdown="playNote(k.note, k.freq)"
          >
            {{ k.note }} ({{ k.key.toUpperCase() }})
          </button>
        </div>
      </div>
    </main>
  </div>
</template>
