<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { Play, Pause, Square, Volume2, Sparkles } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const SAMPLE_TEXT =
  '欢迎使用 ZenLink 语音朗读工具。它直接调用浏览器内置的本地语音合成引擎，无需上传任何文本到云端，即可流畅朗读中文与英文内容。你可以自由调节语速与音调，在阅读长文章或校验文案语感时解放双眼。';

const text = ref(SAMPLE_TEXT);
const voices = ref<SpeechSynthesisVoice[]>([]);
const selectedVoiceUri = ref('');
const rate = ref(1.0);
const pitch = ref(1.0);
const speaking = ref(false);
const paused = ref(false);

const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;

function loadVoices() {
  if (!supported) return;
  const list = window.speechSynthesis.getVoices();
  // Prefer Chinese & English voices first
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
  utter.onend = () => {
    speaking.value = false;
    paused.value = false;
  };
  utter.onerror = () => {
    speaking.value = false;
    paused.value = false;
  };
  window.speechSynthesis.speak(utter);
}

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
  <div class="flex-1 min-h-0 h-full flex flex-col p-5 sm:p-6 gap-4 overflow-hidden">
    <!-- Top Controls Card -->
    <div class="rounded-2xl border bg-card/85 p-4 flex flex-wrap items-center justify-between gap-4 shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="flex items-center gap-2.5">
        <button
          type="button"
          class="h-10 px-5 rounded-full bg-sky-500 hover:bg-sky-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95 transition-all"
          @click="startOrToggle"
        >
          <Pause v-if="speaking && !paused" class="size-3.5" />
          <Play v-else class="size-3.5" />
          <span>{{ speaking && !paused ? '暂停' : paused ? '继续朗读' : '开始朗读' }}</span>
        </button>

        <button
          type="button"
          :disabled="!speaking"
          class="h-10 px-3.5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.14] text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
          @click="stopSpeech"
        >
          <Square class="size-3 fill-current" />
          <span>停止</span>
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-4">
        <label class="inline-flex items-center gap-2 text-xs text-muted-foreground">
          <span>语速 {{ rate.toFixed(1) }}×</span>
          <input v-model.number="rate" type="range" min="0.5" max="2" step="0.1" class="w-24 accent-sky-500 cursor-pointer" />
        </label>
        <label class="inline-flex items-center gap-2 text-xs text-muted-foreground">
          <span>音调 {{ pitch.toFixed(1) }}</span>
          <input v-model.number="pitch" type="range" min="0.5" max="1.8" step="0.1" class="w-20 accent-sky-500 cursor-pointer" />
        </label>
      </div>
    </div>

    <!-- Voice Chips -->
    <div v-if="voices.length > 0" class="flex items-center gap-1.5 overflow-x-auto pb-1 shrink-0 scrollbar-none">
      <Volume2 class="size-3.5 text-muted-foreground shrink-0 mr-1" />
      <button
        v-for="v in voices.slice(0, 10)"
        :key="v.voiceURI"
        type="button"
        class="px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer transition-all shrink-0"
        :class="selectedVoiceUri === v.voiceURI ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
        @click="selectedVoiceUri = v.voiceURI"
      >
        {{ v.name.slice(0, 22) }} ({{ v.lang }})
      </button>
    </div>

    <!-- Text Canvas -->
    <div class="flex-1 min-h-0 flex flex-col rounded-2xl border bg-card/85 overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="px-4 py-2 border-b flex items-center justify-between text-[11px] text-muted-foreground" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <span>朗读文本 ({{ text.length }} 字)</span>
        <button type="button" class="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer" @click="text = SAMPLE_TEXT">
          <Sparkles class="size-3" />
          <span>恢复示例</span>
        </button>
      </div>
      <textarea
        v-model="text"
        placeholder="粘贴任意中文或英文文本，点击上方按钮离线朗读..."
        class="flex-1 w-full p-4 bg-transparent text-sm leading-7 text-foreground outline-none resize-none"
      />
    </div>
  </div>
</template>
