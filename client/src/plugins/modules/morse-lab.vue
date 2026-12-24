<script setup lang="ts">
import { ref, computed, watch, onDeactivated, onUnmounted } from 'vue';
import { Volume2, Square, Copy, Check } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const CHAR_TO_MORSE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....',
  I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.',
  Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..',
  '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-',
  '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.',
  '.': '.-.-.-', ',': '--..--', '?': '..--..', '/': '-..-.', '-': '-....-', '@': '.--.-.',
};

const MORSE_TO_CHAR: Record<string, string> = Object.fromEntries(
  Object.entries(CHAR_TO_MORSE).map(([k, v]) => [v, k])
);

const mode = ref<'encode' | 'decode'>('encode');
const input = ref('SOS ZENLINK OS');
const playing = ref(false);
const lampLit = ref(false);
const copied = ref(false);

let playSessionId = 0;
let audioCtx: AudioContext | null = null;
const pendingSleepTimers = new Set<ReturnType<typeof setTimeout>>();
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

const output = computed(() => {
  const raw = input.value.trim();
  if (!raw) return '';
  if (mode.value === 'encode') {
    return raw
      .toUpperCase()
      .split(/\s+/)
      .map((word) => word.split('').map((ch) => CHAR_TO_MORSE[ch] || '').filter(Boolean).join(' '))
      .filter(Boolean)
      .join(' / ');
  }
  return raw
    .split(/\s*\/\s*/)
    .map((word) => word.trim().split(/\s+/).map((code) => MORSE_TO_CHAR[code] || '?').join(''))
    .join(' ');
});

const morseToPlay = computed(() => (mode.value === 'encode' ? output.value : input.value.trim()));

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    const id = setTimeout(() => {
      pendingSleepTimers.delete(id);
      resolve();
    }, ms);
    pendingSleepTimers.add(id);
  });
}

function stopPlayback() {
  playSessionId++;
  playing.value = false;
  lampLit.value = false;
  for (const id of pendingSleepTimers) {
    clearTimeout(id);
  }
  pendingSleepTimers.clear();
  if (audioCtx && audioCtx.state === 'running') {
    audioCtx.suspend().catch(() => {});
  }
}

async function playMorse() {
  if (playing.value) {
    stopPlayback();
    return;
  }
  const seq = morseToPlay.value;
  if (!seq) return;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!audioCtx && Ctx) audioCtx = new Ctx();
  if (audioCtx && audioCtx.state === 'suspended') {
    await audioCtx.resume().catch(() => {});
  }

  const mySession = ++playSessionId;
  playing.value = true;
  const unit = 85; // ms

  for (const ch of seq) {
    if (playSessionId !== mySession) break;
    if (ch === '.' || ch === '-') {
      const dur = ch === '.' ? unit : unit * 3;
      lampLit.value = true;
      if (audioCtx) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 650;
        gain.gain.setValueAtTime(0.14, audioCtx.currentTime);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + dur / 1000);
      }
      await sleep(dur);
      if (playSessionId !== mySession) break;
      lampLit.value = false;
      await sleep(unit);
    } else if (ch === ' ') {
      await sleep(unit * 2);
    } else if (ch === '/') {
      await sleep(unit * 4);
    }
  }
  if (playSessionId === mySession) {
    playing.value = false;
    lampLit.value = false;
  }
}

function switchMode(next: 'encode' | 'decode') {
  if (mode.value === next) return;
  const prevOut = output.value.trim();
  mode.value = next;
  if (prevOut) {
    input.value = prevOut;
  } else {
    input.value = next === 'encode' ? 'SOS ZENLINK OS' : '... --- ... / --.. . -. .-.. .. -. -.-';
  }
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive === false) stopPlayback();
  }
);

onDeactivated(() => {
  stopPlayback();
});

async function copyOutput() {
  if (!output.value) return;
  try {
    await navigator.clipboard.writeText(output.value);
    copied.value = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copied.value = false;
      copiedTimer = null;
    }, 1400);
    toast.success('已复制转换结果');
  } catch {
    toast.error('复制失败');
  }
}

onUnmounted(() => {
  stopPlayback();
  if (copiedTimer) {
    clearTimeout(copiedTimer);
    copiedTimer = null;
  }
  audioCtx?.close().catch(() => {});
  audioCtx = null;
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-5 sm:p-6 gap-4 overflow-y-auto">
    <div class="max-w-2xl w-full mx-auto space-y-4">
      <!-- Top Mode + Lamp + Play Bar -->
      <div class="rounded-2xl border bg-card/85 p-4 flex flex-wrap items-center justify-between gap-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="inline-flex p-0.5 rounded-full bg-foreground/[0.06]">
          <button
            type="button"
            class="px-3.5 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="mode === 'encode' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="switchMode('encode')"
          >
            文本 → 摩斯电码
          </button>
          <button
            type="button"
            class="px-3.5 py-1 rounded-full text-xs font-medium cursor-pointer transition-all"
            :class="mode === 'decode' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="switchMode('decode')"
          >
            摩斯电码 → 文本
          </button>
        </div>

        <div class="flex items-center gap-2.5">
          <span
            class="size-3.5 rounded-full transition-all duration-75"
            :class="lampLit ? 'bg-amber-400 shadow-[0_0_16px_rgba(251,191,36,0.95)] scale-110' : 'bg-foreground/15'"
            title="信号灯"
          />
          <button
            type="button"
            class="h-8 px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all active:scale-95"
            :class="playing ? 'bg-rose-500 text-white' : 'bg-amber-500 hover:bg-amber-400 text-zinc-950'"
            @click="playMorse"
          >
            <Square v-if="playing" class="size-3 fill-current" />
            <Volume2 v-else class="size-3.5" />
            <span>{{ playing ? '停止发报' : '嘀嗒发报播放' }}</span>
          </button>
        </div>
      </div>

      <!-- Input -->
      <div class="rounded-2xl border bg-card/85 p-4 space-y-2" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <span class="text-xs font-semibold text-muted-foreground">{{ mode === 'encode' ? '英文 / 数字输入' : '摩斯电码输入（空格分隔字符，/ 分隔单词）' }}</span>
        <textarea
          v-model="input"
          rows="3"
          class="w-full bg-foreground/[0.05] rounded-xl p-3 font-mono text-sm text-foreground outline-none resize-none"
        />
      </div>

      <!-- Output -->
      <div class="rounded-2xl border bg-card/85 p-4 space-y-2" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold text-muted-foreground">转换结果</span>
          <button
            type="button"
            class="h-7 px-2.5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.14] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            @click="copyOutput"
          >
            <Check v-if="copied" class="size-3 text-emerald-500" />
            <Copy v-else class="size-3" />
            <span>{{ copied ? '已复制' : '复制' }}</span>
          </button>
        </div>
        <div class="min-h-[72px] rounded-xl bg-foreground/[0.04] p-3.5 font-mono text-lg tracking-widest text-foreground break-all">
          {{ output || '—' }}
        </div>
      </div>
    </div>
  </div>
</template>
