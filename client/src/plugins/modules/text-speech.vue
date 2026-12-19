<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Play, Pause, Square, Volume2, RotateCcw, Trash2 } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const SAMPLE_TEXT =
  '欢迎使用 ZenLink 语音朗读。它直接调用浏览器内置的本地语音合成引擎，无需上传任何文本到云端，即可流畅朗读中文与英文内容。你可以自由调节语速与音调，在阅读长文章或校验文案语感时解放双眼。';

const text = ref(SAMPLE_TEXT);
const voices = ref<SpeechSynthesisVoice[]>([]);
const selectedVoiceUri = ref('');
const rate = ref(1.0);
const pitch = ref(1.0);
const speaking = ref(false);
const paused = ref(false);
const spokenCharIdx = ref(0);

const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;

const progressPct = computed(() => {
  const len = text.value.trim().length;
  if (!speaking.value || len === 0) return 0;
  return Math.max(0, Math.min(100, Math.round((spokenCharIdx.value / len) * 100)));
});

const estimatedSec = computed(() => {
  const len = text.value.trim().length;
  if (!len) return 0;
  return Math.max(1, Math.ceil(len / (4.5 * Math.max(0.5, rate.value))));
});

function formatVoiceName(v: SpeechSynthesisVoice): string {
  const clean = v.name
    .replace(/^Microsoft\s+/i, '')
    .replace(/\s+Online\s*\(Natural\)/i, '')
    .replace(/\s*-\s*Chinese.*$/i, '')
    .trim();
  return `${clean.slice(0, 18)} (${v.lang})`;
}

function loadVoices() {
  if (!supported) return;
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

function stopSpeech() {
  if (!supported) return;
  window.speechSynthesis.cancel();
  speaking.value = false;
  paused.value = false;
  spokenCharIdx.value = 0;
}

function startOrToggle() {
  if (!supported) {
    toast.warning('当前浏览器不支持系统语音合成 API');
    return;
  }
  const content = text.value.trim();
  if (!content) {
    toast.warning('请输入要朗读的文字');
    return;
  }
  if (speaking.value && !paused.value) {
    window.speechSynthesis.pause();
    paused.value = true;
    return;
  }
  if (speaking.value && paused.value) {
    window.speechSynthesis.resume();
    paused.value = false;
    return;
  }

  window.speechSynthesis.cancel();
  spokenCharIdx.value = 0;
  const utter = new SpeechSynthesisUtterance(content);
  utter.rate = rate.value;
  utter.pitch = pitch.value;
  const chosen = voices.value.find((v) => v.voiceURI === selectedVoiceUri.value);
  if (chosen) {
    utter.voice = chosen;
    utter.lang = chosen.lang;
  }
  utter.onstart = () => {
    speaking.value = true;
    paused.value = false;
  };
  utter.onboundary = (e) => {
    if (typeof e.charIndex === 'number') {
      spokenCharIdx.value = e.charIndex;
    }
  };
  utter.onend = () => {
    speaking.value = false;
    paused.value = false;
    spokenCharIdx.value = 0;
  };
  utter.onerror = () => {
    speaking.value = false;
    paused.value = false;
    spokenCharIdx.value = 0;
  };
  window.speechSynthesis.speak(utter);
}

watch(
  () => props.active,
  (val) => {
    if (val === false && speaking.value) {
      stopSpeech();
    }
  }
);

onMounted(() => {
  loadVoices();
  if (supported) {
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
  }
});

onUnmounted(() => {
  stopSpeech();
  if (supported) {
    window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
  }
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Unified Top Control Bar -->
    <div
      class="px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-2.5 shrink-0"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="h-8 px-4 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95 transition-all"
          @click="startOrToggle"
        >
          <Pause v-if="speaking && !paused" class="size-3.5" />
          <Play v-else class="size-3.5 fill-current" />
          <span>{{ speaking && !paused ? '暂停' : paused ? '继续朗读' : '开始朗读' }}</span>
        </button>

        <button
          type="button"
          :disabled="!speaking"
          class="h-8 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
          @click="stopSpeech"
        >
          <Square class="size-3 fill-current" />
          <span>停止</span>
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        <label class="inline-flex items-center gap-2">
          <span class="tabular-nums whitespace-nowrap">语速 {{ rate.toFixed(1) }}×</span>
          <input v-model.number="rate" type="range" min="0.5" max="2" step="0.1" class="w-20 sm:w-24 accent-primary cursor-pointer" />
        </label>
        <label class="inline-flex items-center gap-2">
          <span class="tabular-nums whitespace-nowrap">音调 {{ pitch.toFixed(1) }}</span>
          <input v-model.number="pitch" type="range" min="0.5" max="1.8" step="0.1" class="w-20 accent-primary cursor-pointer" />
        </label>
      </div>
    </div>

    <!-- Main Content -->
    <div class="flex-1 min-h-0 flex flex-col p-4 sm:p-6 gap-3.5 overflow-hidden max-w-3xl w-full mx-auto">
      <!-- Voice Selector Strip -->
      <div v-if="voices.length > 0" class="flex items-center gap-1.5 overflow-x-auto pb-0.5 shrink-0 scrollbar-none">
        <Volume2 class="size-3.5 text-muted-foreground shrink-0 mr-0.5" />
        <button
          v-for="v in voices.slice(0, 10)"
          :key="v.voiceURI"
          type="button"
          class="h-7 px-2.5 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer transition-all shrink-0"
          :class="selectedVoiceUri === v.voiceURI ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'"
          @click="selectedVoiceUri = v.voiceURI"
        >
          {{ formatVoiceName(v) }}
        </button>
      </div>

      <!-- Reading Text Card -->
      <div
        class="flex-1 min-h-0 flex flex-col rounded-2xl border overflow-hidden"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div
          class="px-4 py-2.5 border-b flex items-center justify-between gap-2 text-[11px] text-muted-foreground"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <span class="tabular-nums">
            {{ text.trim().length }} 字 · 约 {{ estimatedSec }} 秒
            <template v-if="speaking && progressPct > 0"> · 已朗读 {{ progressPct }}%</template>
          </span>
          <div class="flex items-center gap-3">
            <button
              v-if="text.trim()"
              type="button"
              class="inline-flex items-center gap-1 hover:text-destructive transition-colors cursor-pointer"
              @click="stopSpeech(); text = ''"
            >
              <Trash2 class="size-3" />
              <span>清空</span>
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer"
              @click="stopSpeech(); text = SAMPLE_TEXT"
            >
              <RotateCcw class="size-3" />
              <span>示例</span>
            </button>
          </div>
        </div>

        <!-- Subtle Reading Progress Indicator -->
        <div v-if="speaking" class="h-0.5 w-full bg-foreground/[0.06] overflow-hidden shrink-0">
          <div
            class="h-full bg-primary transition-all duration-300"
            :style="{ width: `${Math.max(4, progressPct)}%` }"
          />
        </div>

        <textarea
          v-model="text"
          placeholder="粘贴任意中文或英文文本，点击上方按钮离线朗读..."
          class="flex-1 w-full p-4 bg-transparent text-sm leading-7 text-foreground outline-none resize-none select-text"
        />
      </div>
    </div>
  </div>
</template>
