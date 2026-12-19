<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, onActivated, onDeactivated } from 'vue';
import {
  BookOpen,
  Volume2,
  MonitorPlay,
  Play,
  Pause,
  Square,
  RotateCcw,
  SkipBack,
  SkipForward,
  FlipHorizontal2,
  Sparkles,
  Trash2,
  Maximize2,
  Minimize2,
  FileText,
} from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

export type ReadSubMode = 'rsvp' | 'tts' | 'teleprompter';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    subMode?: ReadSubMode;
  }>(),
  {
    active: true,
    subMode: 'rsvp',
  }
);

const emit = defineEmits<{
  'update:subMode': [mode: ReadSubMode];
}>();

const SAMPLES = [
  {
    id: 'zh-focus',
    title: '深度工作与注意力',
    text: '在信息过载的时代，真正稀缺的不是知识，而是持续不被打断的深度注意力。\n\nRSVP 快速序列视觉呈现技术将文本逐段固定在视线正中央，消除眼球频繁扫视带来的回读损耗，帮助你用更少的精力完成高质量阅读。\n\n你可以将同一篇文稿一键切换为专注速读、离线语音朗读或演说提词模式，无需重复粘贴。试着放慢呼吸，跟随屏幕中央的锚点，让大脑直接吸收语义。',
  },
  {
    id: 'en-design',
    title: 'Simplicity in Design',
    text: 'Good software feels invisible. When every control has a clear purpose, typography guides the eye effortlessly, and transitions mirror physical motion, tools stop demanding attention and start amplifying human creativity.\n\nSimplicity is not the absence of capability; it is the discipline of removing friction.',
  },
];

const isActivated = ref(true);
const sampleIdx = ref(0);
const sourceText = ref(SAMPLES[0].text);
const mobileEditorOpen = ref(false);
const prompterExpanded = ref(false);

const currentSubMode = computed<ReadSubMode>({
  get: () => props.subMode,
  set: (val) => emit('update:subMode', val),
});

// ==================== 1. RSVP Speed Reader State ====================
const wpm = ref(300);
const rsvpPlaying = ref(false);
const currentIdx = ref(0);
let rsvpTimer: ReturnType<typeof setTimeout> | null = null;

const tokens = computed<string[]>(() => {
  const raw = sourceText.value.trim();
  if (!raw) return [];
  const out: string[] = [];
  const parts = raw.split(/\s+/);
  for (const part of parts) {
    if (!part) continue;
    if (/[\u4e00-\u9fff]/.test(part)) {
      const segs = part.split(/([，。！？；：、,.!?;:])/).filter(Boolean);
      for (const seg of segs) {
        if (/^[，。！？；：、,.!?;:]$/.test(seg) && out.length > 0) {
          out[out.length - 1] += seg;
        } else {
          for (let i = 0; i < seg.length; i += 3) {
            out.push(seg.slice(i, i + 3));
          }
        }
      }
    } else {
      out.push(part);
    }
  }
  return out;
});

const currentToken = computed(() => tokens.value[currentIdx.value] || '准备就绪');

const orpParts = computed(() => {
  const word = currentToken.value;
  const len = word.length;
  const pivot = len <= 1 ? 0 : len <= 4 ? 1 : len <= 8 ? 2 : Math.floor(len * 0.35);
  return {
    left: word.slice(0, pivot),
    mid: word[pivot] || '',
    right: word.slice(pivot + 1),
  };
});

const rsvpProgressPct = computed(() => {
  if (tokens.value.length <= 1) return 0;
  return Math.round((currentIdx.value / (tokens.value.length - 1)) * 100);
});

const rsvpEtaSec = computed(() => {
  const remain = Math.max(0, tokens.value.length - currentIdx.value);
  return Math.ceil((remain / Math.max(60, wpm.value)) * 60);
});

function clearRsvpTimer() {
  if (rsvpTimer) {
    clearTimeout(rsvpTimer);
    rsvpTimer = null;
  }
}

function scheduleRsvpNext() {
  clearRsvpTimer();
  if (!rsvpPlaying.value) return;
  if (currentIdx.value >= tokens.value.length - 1) {
    rsvpPlaying.value = false;
    return;
  }
  const token = tokens.value[currentIdx.value] || '';
  const baseMs = Math.round(60000 / Math.max(80, wpm.value));
  const factor = /[。！？.!?]$/.test(token) ? 1.85 : /[，；：,;]$/.test(token) ? 1.35 : 1;
  rsvpTimer = setTimeout(() => {
    currentIdx.value += 1;
    scheduleRsvpNext();
  }, Math.round(baseMs * factor));
}

function toggleRsvpPlay() {
  if (tokens.value.length === 0) {
    toast.warning('请先在左侧输入文稿内容');
    return;
  }
  if (rsvpPlaying.value) {
    rsvpPlaying.value = false;
    clearRsvpTimer();
  } else {
    if (currentIdx.value >= tokens.value.length - 1) currentIdx.value = 0;
    rsvpPlaying.value = true;
    scheduleRsvpNext();
  }
}

function resetRsvp() {
  rsvpPlaying.value = false;
  clearRsvpTimer();
  currentIdx.value = 0;
}

function stepRsvp(delta: number) {
  rsvpPlaying.value = false;
  clearRsvpTimer();
  currentIdx.value = Math.max(0, Math.min(Math.max(0, tokens.value.length - 1), currentIdx.value + delta));
}

// ==================== 2. Offline TTS State ====================
const voices = ref<SpeechSynthesisVoice[]>([]);
const selectedVoiceUri = ref('');
const ttsRate = ref(1.0);
const ttsPitch = ref(1.0);
const ttsSpeaking = ref(false);
const ttsPaused = ref(false);
const spokenCharIdx = ref(0);
const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

const ttsProgressPct = computed(() => {
  const len = sourceText.value.trim().length;
  if (!ttsSpeaking.value || len === 0) return 0;
  return Math.max(0, Math.min(100, Math.round((spokenCharIdx.value / len) * 100)));
});

const ttsEtaSec = computed(() => {
  const len = sourceText.value.trim().length;
  if (!len) return 0;
  return Math.max(1, Math.ceil(len / (4.5 * Math.max(0.5, ttsRate.value))));
});

function formatVoiceName(v: SpeechSynthesisVoice): string {
  const clean = v.name
    .replace(/^Microsoft\s+/i, '')
    .replace(/\s+Online\s*\(Natural\)/i, '')
    .replace(/\s*-\s*Chinese.*$/i, '')
    .trim();
  return `${clean.slice(0, 20)} (${v.lang})`;
}

function loadVoices() {
  if (!ttsSupported) return;
  const list = window.speechSynthesis.getVoices();
  const sorted = [...list].sort((a, b) => {
    const score = (v: SpeechSynthesisVoice) => (v.lang.startsWith('zh') ? 0 : v.lang.startsWith('en') ? 1 : 2);
    return score(a) - score(b);
  });
  voices.value = sorted;
  if (!selectedVoiceUri.value && sorted.length > 0) {
    selectedVoiceUri.value = sorted[0].voiceURI;
  }
}

function stopTts() {
  if (!ttsSupported) return;
  window.speechSynthesis.cancel();
  ttsSpeaking.value = false;
  ttsPaused.value = false;
  spokenCharIdx.value = 0;
}

function toggleTts() {
  if (!ttsSupported) {
    toast.warning('当前浏览器不支持系统语音合成 API');
    return;
  }
  const content = sourceText.value.trim();
  if (!content) {
    toast.warning('请先在左侧输入要朗读的文稿');
    return;
  }
  if (ttsSpeaking.value && !ttsPaused.value) {
    window.speechSynthesis.pause();
    ttsPaused.value = true;
    return;
  }
  if (ttsSpeaking.value && ttsPaused.value) {
    window.speechSynthesis.resume();
    ttsPaused.value = false;
    return;
  }
  window.speechSynthesis.cancel();
  spokenCharIdx.value = 0;
  const utter = new SpeechSynthesisUtterance(content);
  utter.rate = ttsRate.value;
  utter.pitch = ttsPitch.value;
  const chosen = voices.value.find((v) => v.voiceURI === selectedVoiceUri.value);
  if (chosen) {
    utter.voice = chosen;
    utter.lang = chosen.lang;
  }
  utter.onstart = () => {
    ttsSpeaking.value = true;
    ttsPaused.value = false;
  };
  utter.onboundary = (e) => {
    if (typeof e.charIndex === 'number') spokenCharIdx.value = e.charIndex;
  };
  utter.onend = () => {
    ttsSpeaking.value = false;
    ttsPaused.value = false;
    spokenCharIdx.value = 0;
  };
  utter.onerror = () => {
    ttsSpeaking.value = false;
    ttsPaused.value = false;
    spokenCharIdx.value = 0;
  };
  window.speechSynthesis.speak(utter);
}

// ==================== 3. Teleprompter State ====================
const prompterPlaying = ref(false);
const prompterSpeed = ref(42);
const prompterFontSize = ref(32);
const prompterMirrored = ref(false);
const scrollerRef = ref<HTMLElement | null>(null);
let rafId = 0;
let lastTs = 0;

function stopPrompter() {
  prompterPlaying.value = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  lastTs = 0;
}

function tickPrompter(ts: number) {
  if (!prompterPlaying.value) return;
  if (!lastTs) lastTs = ts;
  const dt = (ts - lastTs) / 1000;
  lastTs = ts;
  const el = scrollerRef.value;
  if (el) {
    el.scrollTop += prompterSpeed.value * dt;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
      stopPrompter();
      return;
    }
  }
  rafId = requestAnimationFrame(tickPrompter);
}

function togglePrompter() {
  if (!sourceText.value.trim()) {
    toast.warning('请先输入提词稿件');
    return;
  }
  if (prompterPlaying.value) {
    stopPrompter();
  } else {
    const el = scrollerRef.value;
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) {
      el.scrollTop = 0;
    }
    prompterPlaying.value = true;
    lastTs = 0;
    rafId = requestAnimationFrame(tickPrompter);
  }
}

function resetPrompter() {
  stopPrompter();
  if (scrollerRef.value) scrollerRef.value.scrollTop = 0;
}

// ==================== Shared Helpers & Lifecycle ====================
function stopAllPlayback() {
  if (rsvpPlaying.value) {
    rsvpPlaying.value = false;
    clearRsvpTimer();
  }
  if (ttsSpeaking.value) stopTts();
  if (prompterPlaying.value) stopPrompter();
}

function selectSubMode(next: ReadSubMode) {
  if (next === currentSubMode.value) return;
  stopAllPlayback();
  if (next !== 'teleprompter') prompterExpanded.value = false;
  currentSubMode.value = next;
}

function cycleSample() {
  stopAllPlayback();
  sampleIdx.value = (sampleIdx.value + 1) % SAMPLES.length;
  sourceText.value = SAMPLES[sampleIdx.value].text;
  currentIdx.value = 0;
  if (scrollerRef.value) scrollerRef.value.scrollTop = 0;
}

function clearSourceText() {
  stopAllPlayback();
  sourceText.value = '';
  currentIdx.value = 0;
}

function onSourceEdit() {
  currentIdx.value = Math.min(currentIdx.value, Math.max(0, tokens.value.length - 1));
}

function onKeydown(e: KeyboardEvent) {
  if (!isActivated.value || props.active === false) return;
  const target = e.target as HTMLElement | null;
  const tag = (target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (currentSubMode.value === 'rsvp') toggleRsvpPlay();
    else if (currentSubMode.value === 'tts') toggleTts();
    else togglePrompter();
  } else if (currentSubMode.value === 'rsvp') {
    if (e.key === 'ArrowLeft') { e.preventDefault(); stepRsvp(-5); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepRsvp(5); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); wpm.value = Math.min(750, wpm.value + 20); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); wpm.value = Math.max(120, wpm.value - 20); }
  } else if (currentSubMode.value === 'teleprompter') {
    if (e.key === 'ArrowUp') { e.preventDefault(); prompterSpeed.value = Math.min(140, prompterSpeed.value + 4); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); prompterSpeed.value = Math.max(12, prompterSpeed.value - 4); }
  }
}

watch(() => props.subMode, () => stopAllPlayback());
watch(() => props.active, (val) => {
  if (val === false) stopAllPlayback();
});

onActivated(() => {
  isActivated.value = true;
});
onDeactivated(() => {
  isActivated.value = false;
  stopAllPlayback();
});

onMounted(() => {
  loadVoices();
  if (ttsSupported) window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
  window.addEventListener('keydown', onKeydown);
});
onUnmounted(() => {
  stopAllPlayback();
  if (ttsSupported) window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden p-4 sm:p-5 select-none">
    <div
      class="lg:h-full min-h-0 grid gap-4 sm:gap-5"
      :class="
        prompterExpanded && currentSubMode === 'teleprompter'
          ? 'grid-cols-1'
          : 'grid-cols-1 lg:grid-cols-[minmax(320px,42%)_1fr]'
      "
    >
      <!-- Left Column: Shared Article / Script Editor (Always visible on lg+, toggleable on mobile) -->
      <section
        v-show="!(prompterExpanded && currentSubMode === 'teleprompter')"
        class="min-h-0 flex flex-col rounded-2xl border overflow-hidden"
        :class="mobileEditorOpen ? 'h-64 lg:h-full' : 'hidden lg:flex lg:h-full'"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div
          class="px-4 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-xs font-semibold text-foreground">文稿内容</span>
            <span class="text-[11px] font-mono tabular-nums text-muted-foreground truncate">
              {{ sourceText.trim().length }} 字
            </span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[11px] font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="cycleSample"
            >
              <Sparkles class="size-3 text-amber-500" />
              <span>换示例</span>
            </button>
            <button
              v-if="sourceText.trim()"
              type="button"
              class="size-7 rounded-full bg-foreground/[0.05] hover:bg-destructive/12 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer transition-colors"
              title="清空文稿"
              aria-label="清空文稿"
              @click="clearSourceText"
            >
              <Trash2 class="size-3.5" />
            </button>
          </div>
        </div>

        <textarea
          v-model="sourceText"
          placeholder="粘贴任意中文或英文文章、学习笔记或演讲稿；右侧可一键切换速读、语音朗读或演说提词..."
          class="flex-1 w-full p-4 bg-transparent text-sm leading-7 text-foreground outline-none resize-none select-text"
          @input="onSourceEdit"
        />
      </section>

      <!-- Right Column: Unified Reading Studio (RSVP / TTS / Teleprompter) -->
      <section
        class="min-h-0 flex flex-col rounded-2xl border overflow-hidden"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <!-- Stage Sub-Mode Bar -->
        <div
          class="px-4 py-2.5 border-b flex items-center justify-between gap-2 flex-wrap shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]" role="tablist" aria-label="阅读模式">
            <button
              type="button"
              role="tab"
              :aria-selected="currentSubMode === 'rsvp'"
              class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
              :class="currentSubMode === 'rsvp' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="selectSubMode('rsvp')"
            >
              <BookOpen class="size-3.5" />
              <span>速读</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="currentSubMode === 'tts'"
              class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
              :class="currentSubMode === 'tts' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="selectSubMode('tts')"
            >
              <Volume2 class="size-3.5" />
              <span>朗读</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="currentSubMode === 'teleprompter'"
              class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
              :class="currentSubMode === 'teleprompter' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="selectSubMode('teleprompter')"
            >
              <MonitorPlay class="size-3.5" />
              <span>提词</span>
            </button>
          </div>

          <div class="flex items-center gap-1.5">
            <!-- Mobile Editor Toggle -->
            <button
              type="button"
              class="lg:hidden h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
              :class="mobileEditorOpen ? 'bg-primary text-primary-foreground' : 'bg-foreground/[0.06] text-foreground'"
              @click="mobileEditorOpen = !mobileEditorOpen"
            >
              <FileText class="size-3" />
              <span>{{ mobileEditorOpen ? '收起文稿' : '编辑文稿' }}</span>
            </button>

            <!-- Teleprompter-only quick controls -->
            <template v-if="currentSubMode === 'teleprompter'">
              <button
                type="button"
                class="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                :class="prompterMirrored ? 'bg-primary text-primary-foreground' : 'bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.12]'"
                title="水平镜像翻转"
                @click="prompterMirrored = !prompterMirrored"
              >
                <FlipHorizontal2 class="size-3" />
                <span>镜像</span>
              </button>
              <button
                type="button"
                class="hidden lg:inline-flex size-7 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground items-center justify-center cursor-pointer transition-colors"
                :title="prompterExpanded ? '显示左侧文稿' : '展开全宽提词'"
                :aria-label="prompterExpanded ? '显示左侧文稿' : '展开全宽提词'"
                @click="prompterExpanded = !prompterExpanded"
              >
                <Minimize2 v-if="prompterExpanded" class="size-3.5" />
                <Maximize2 v-else class="size-3.5" />
              </button>
            </template>
          </div>
        </div>

        <!-- Sub-mode 1: RSVP Speed Reader -->
        <div
          v-if="currentSubMode === 'rsvp'"
          class="flex-1 min-h-0 p-5 sm:p-6 flex flex-col justify-between gap-5 overflow-y-auto"
        >
          <div class="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
            <span>进度 {{ rsvpProgressPct }}% · {{ currentIdx + 1 }} / {{ Math.max(1, tokens.length) }}</span>
            <span>预计剩余 {{ rsvpEtaSec }} 秒</span>
          </div>

          <div
            class="relative w-full min-h-[180px] flex-1 max-h-[260px] rounded-2xl border bg-background/60 flex items-center justify-center overflow-hidden cursor-pointer"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            title="点击播放 / 暂停 (Space)"
            @click="toggleRsvpPlay"
          >
            <div class="pointer-events-none absolute top-3.5 left-1/2 -translate-x-1/2 w-[2px] h-4 rounded-full bg-rose-500/60" />
            <div class="pointer-events-none absolute bottom-3.5 left-1/2 -translate-x-1/2 w-[2px] h-4 rounded-full bg-rose-500/60" />
            <div class="w-full px-6 grid grid-cols-[1fr_auto_1fr] items-baseline text-4xl sm:text-5xl font-semibold tracking-wide">
              <span class="text-right text-foreground/95 whitespace-pre">{{ orpParts.left }}</span>
              <span class="text-rose-500 font-bold">{{ orpParts.mid }}</span>
              <span class="text-left text-foreground/95 whitespace-pre">{{ orpParts.right }}</span>
            </div>
          </div>

          <div class="space-y-4">
            <input
              v-model.number="currentIdx"
              type="range"
              min="0"
              :max="Math.max(0, tokens.length - 1)"
              aria-label="阅读进度"
              class="w-full accent-primary cursor-pointer"
            />

            <div class="flex items-center justify-center gap-2.5">
              <button
                type="button"
                class="size-9 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center cursor-pointer active:scale-95 transition-all"
                title="回到开头"
                aria-label="回到开头"
                @click="resetRsvp"
              >
                <RotateCcw class="size-4" />
              </button>
              <button
                type="button"
                class="size-9 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center cursor-pointer active:scale-95 transition-all"
                title="后退 5 词 (←)"
                aria-label="后退 5 词"
                @click="stepRsvp(-5)"
              >
                <SkipBack class="size-4" />
              </button>
              <button
                type="button"
                class="h-10 px-7 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold shadow-sm inline-flex items-center gap-2 cursor-pointer active:scale-95 transition-all"
                title="播放 / 暂停 (Space)"
                @click="toggleRsvpPlay"
              >
                <Pause v-if="rsvpPlaying" class="size-4" />
                <Play v-else class="size-4 fill-current" />
                <span>{{ rsvpPlaying ? '暂停' : '开始速读' }}</span>
              </button>
              <button
                type="button"
                class="size-9 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center cursor-pointer active:scale-95 transition-all"
                title="前进 5 词 (→)"
                aria-label="前进 5 词"
                @click="stepRsvp(5)"
              >
                <SkipForward class="size-4" />
              </button>
            </div>

            <div class="pt-3 border-t flex flex-wrap sm:flex-nowrap items-center justify-between gap-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <div class="flex items-center gap-2 shrink-0 text-xs">
                <span class="text-muted-foreground">速度</span>
                <span class="font-mono font-semibold text-primary tabular-nums">{{ wpm }} WPM</span>
              </div>
              <input
                v-model.number="wpm"
                type="range"
                min="120"
                max="750"
                step="20"
                aria-label="阅读速度"
                class="flex-1 min-w-[120px] accent-primary cursor-pointer"
              />
              <div class="flex items-center gap-1 shrink-0">
                <button
                  v-for="preset in [220, 320, 480]"
                  :key="preset"
                  type="button"
                  class="h-7 px-2.5 rounded-full text-[11px] font-mono cursor-pointer transition-all"
                  :class="wpm === preset ? 'bg-primary text-primary-foreground font-semibold' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
                  @click="wpm = preset"
                >
                  {{ preset }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Sub-mode 2: Offline Speech Synthesis (TTS) -->
        <div
          v-else-if="currentSubMode === 'tts'"
          class="flex-1 min-h-0 p-5 sm:p-7 flex flex-col items-center justify-center gap-6 overflow-y-auto"
        >
          <div class="text-center space-y-2 max-w-md">
            <div
              class="size-16 mx-auto rounded-2xl flex items-center justify-center transition-all"
              :class="ttsSpeaking && !ttsPaused ? 'bg-primary text-primary-foreground shadow-lg shadow-primary/25 scale-105' : 'bg-primary/12 text-primary'"
            >
              <Volume2 class="size-7" :class="{ 'animate-pulse': ttsSpeaking && !ttsPaused }" />
            </div>
            <div class="text-sm font-semibold text-foreground">
              {{ ttsSpeaking && !ttsPaused ? '正在离线朗读左侧文稿…' : ttsPaused ? '朗读已暂停' : '本地离线语音朗读' }}
            </div>
            <div class="text-xs text-muted-foreground tabular-nums">
              共 {{ sourceText.trim().length }} 字 · 预计 {{ ttsEtaSec }} 秒
              <template v-if="ttsSpeaking && ttsProgressPct > 0"> · 已完成 {{ ttsProgressPct }}%</template>
            </div>
          </div>

          <div class="w-full max-w-md h-1.5 rounded-full bg-foreground/[0.07] overflow-hidden">
            <div
              class="h-full rounded-full bg-primary transition-all duration-300"
              :style="{ width: `${ttsSpeaking ? Math.max(4, ttsProgressPct) : 0}%` }"
            />
          </div>

          <div class="flex items-center gap-2.5">
            <button
              type="button"
              class="h-10 px-7 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center gap-2 cursor-pointer shadow-sm active:scale-95 transition-all"
              @click="toggleTts"
            >
              <Pause v-if="ttsSpeaking && !ttsPaused" class="size-4" />
              <Play v-else class="size-4 fill-current" />
              <span>{{ ttsSpeaking && !ttsPaused ? '暂停' : ttsPaused ? '继续朗读' : '开始朗读' }}</span>
            </button>
            <button
              type="button"
              :disabled="!ttsSpeaking"
              class="h-10 px-4 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
              @click="stopTts"
            >
              <Square class="size-3 fill-current" />
              <span>停止</span>
            </button>
          </div>

          <div
            class="w-full max-w-md rounded-2xl border bg-background/50 p-4 space-y-3.5 text-xs"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <label v-if="voices.length > 0" class="flex items-center justify-between gap-3">
              <span class="text-muted-foreground shrink-0">朗读音色</span>
              <select
                v-model="selectedVoiceUri"
                aria-label="选择音色"
                class="flex-1 min-w-0 max-w-[240px] h-8 px-2.5 rounded-xl bg-foreground/[0.06] text-xs text-foreground outline-none cursor-pointer"
              >
                <option v-for="v in voices.slice(0, 20)" :key="v.voiceURI" :value="v.voiceURI">
                  {{ formatVoiceName(v) }}
                </option>
              </select>
            </label>

            <label class="flex items-center justify-between gap-3">
              <span class="text-muted-foreground tabular-nums w-20 shrink-0">语速 {{ ttsRate.toFixed(1) }}×</span>
              <input v-model.number="ttsRate" type="range" min="0.5" max="2" step="0.1" aria-label="语速" class="flex-1 accent-primary cursor-pointer" />
            </label>

            <label class="flex items-center justify-between gap-3">
              <span class="text-muted-foreground tabular-nums w-20 shrink-0">音调 {{ ttsPitch.toFixed(1) }}</span>
              <input v-model.number="ttsPitch" type="range" min="0.5" max="1.8" step="0.1" aria-label="音调" class="flex-1 accent-primary cursor-pointer" />
            </label>
          </div>
        </div>

        <!-- Sub-mode 3: High-Contrast Studio Teleprompter -->
        <div v-else class="relative flex-1 min-h-[380px] bg-[#101115] text-white overflow-hidden">
          <div class="pointer-events-none absolute top-[32%] inset-x-0 flex items-center justify-between px-4 z-10">
            <span class="size-2 rounded-full bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.8)]" />
            <div class="flex-1 mx-2.5 border-t border-dashed border-amber-400/25" />
            <span class="size-2 rounded-full bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.8)]" />
          </div>

          <div
            ref="scrollerRef"
            class="w-full h-full overflow-y-auto scrollbar-none px-7 sm:px-12 pt-[24vh] pb-[34vh] cursor-pointer [mask-image:linear-gradient(180deg,transparent_0%,black_18%,black_78%,transparent_100%)]"
            :style="{ transform: prompterMirrored ? 'scaleX(-1)' : 'none' }"
            title="点击播放 / 暂停 (Space)"
            @click="togglePrompter"
          >
            <div
              class="max-w-3xl mx-auto font-semibold leading-[1.65] tracking-wide whitespace-pre-wrap text-white/95"
              :style="{ fontSize: `${prompterFontSize}px` }"
            >
              {{ sourceText || '请在左侧输入提词稿件…' }}
            </div>
          </div>

          <!-- Floating Bottom Capsule -->
          <div class="absolute bottom-4 inset-x-3 z-20 flex justify-center pointer-events-none">
            <div class="pointer-events-auto rounded-full bg-zinc-900/88 backdrop-blur-xl ring-1 ring-white/12 px-3 py-2 shadow-2xl flex flex-wrap sm:flex-nowrap items-center justify-center gap-3 text-xs text-white/80">
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="h-8 px-4 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
                  @click="togglePrompter"
                >
                  <Pause v-if="prompterPlaying" class="size-3.5" />
                  <Play v-else class="size-3.5 fill-current" />
                  <span>{{ prompterPlaying ? '暂停' : '开始提词' }}</span>
                </button>
                <button
                  type="button"
                  class="size-8 rounded-full bg-white/10 hover:bg-white/18 text-white flex items-center justify-center cursor-pointer transition-colors"
                  title="回到开头"
                  aria-label="回到开头"
                  @click="resetPrompter"
                >
                  <RotateCcw class="size-3.5" />
                </button>
              </div>
              <div class="hidden sm:block h-4 w-px bg-white/15" />
              <label class="inline-flex items-center gap-2">
                <span class="tabular-nums text-[11px] text-white/65 whitespace-nowrap">速度 {{ prompterSpeed }}</span>
                <input v-model.number="prompterSpeed" type="range" min="12" max="140" step="4" class="w-16 sm:w-20 accent-primary cursor-pointer" />
              </label>
              <label class="inline-flex items-center gap-2 pr-1">
                <span class="tabular-nums text-[11px] text-white/65 whitespace-nowrap">字号 {{ prompterFontSize }}</span>
                <input v-model.number="prompterFontSize" type="range" min="20" max="56" step="2" class="w-16 sm:w-20 accent-primary cursor-pointer" />
              </label>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
