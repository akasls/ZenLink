<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted, onActivated, onDeactivated, type Ref } from 'vue';
import { Play, Pause, RotateCcw, SkipBack, SkipForward, FileText, Trash2, Sparkles } from 'lucide-vue-next';

const props = defineProps<{ active?: boolean }>();

const headerActionsEl = inject<Ref<HTMLElement | null>>('studyHeaderActions', ref(null));
const isActivated = ref(true);

const SAMPLES = [
  {
    id: 'zh-focus',
    title: '中文示例',
    text: '在信息过载的时代，真正稀缺的不是知识，而是持续不被打断的深度注意力。RSVP 快速序列视觉呈现技术将文本逐段固定在视线正中央，消除眼球频繁扫视带来的回读损耗，帮助你用更少的精力完成高质量阅读。试着放慢呼吸，跟随屏幕中央的红色锚点，让大脑直接吸收语义。',
  },
  {
    id: 'en-design',
    title: '英文示例',
    text: 'Good software feels invisible. When every control has a clear purpose, typography guides the eye effortlessly, and transitions mirror physical motion, tools stop demanding attention and start amplifying human creativity. Simplicity is not the absence of capability; it is the discipline of removing friction.',
  },
];

const sampleIdx = ref(0);
const sourceText = ref(SAMPLES[0].text);
const wpm = ref(300);
const playing = ref(false);
const currentIdx = ref(0);
const editMode = ref(false);

let timer: ReturnType<typeof setTimeout> | null = null;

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

const progressPct = computed(() => {
  if (tokens.value.length <= 1) return 0;
  return Math.round((currentIdx.value / (tokens.value.length - 1)) * 100);
});

const etaSec = computed(() => {
  const remain = Math.max(0, tokens.value.length - currentIdx.value);
  return Math.ceil((remain / Math.max(60, wpm.value)) * 60);
});

function clearTick() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function scheduleNext() {
  clearTick();
  if (!playing.value) return;
  if (currentIdx.value >= tokens.value.length - 1) {
    playing.value = false;
    return;
  }
  const token = tokens.value[currentIdx.value] || '';
  const baseMs = Math.round(60000 / Math.max(80, wpm.value));
  const factor = /[。！？.!?]$/.test(token) ? 1.85 : /[，；：,;]$/.test(token) ? 1.35 : 1;
  timer = setTimeout(() => {
    currentIdx.value += 1;
    scheduleNext();
  }, Math.round(baseMs * factor));
}

function togglePlay() {
  if (tokens.value.length === 0) return;
  if (playing.value) {
    playing.value = false;
    clearTick();
  } else {
    if (currentIdx.value >= tokens.value.length - 1) currentIdx.value = 0;
    editMode.value = false;
    playing.value = true;
    scheduleNext();
  }
}

function resetReader() {
  playing.value = false;
  clearTick();
  currentIdx.value = 0;
}

function step(delta: number) {
  playing.value = false;
  clearTick();
  currentIdx.value = Math.max(0, Math.min(Math.max(0, tokens.value.length - 1), currentIdx.value + delta));
}

function cycleSample() {
  resetReader();
  sampleIdx.value = (sampleIdx.value + 1) % SAMPLES.length;
  sourceText.value = SAMPLES[sampleIdx.value].text;
  editMode.value = false;
}

function onKeydown(e: KeyboardEvent) {
  if (!isActivated.value || props.active === false || editMode.value) return;
  const target = e.target as HTMLElement | null;
  const tag = (target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'button') return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    step(-5);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    step(5);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    wpm.value = Math.min(750, wpm.value + 20);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    wpm.value = Math.max(120, wpm.value - 20);
  }
}

watch(
  () => props.active,
  (val) => {
    if (val === false && playing.value) {
      playing.value = false;
      clearTick();
    }
  }
);

onActivated(() => {
  isActivated.value = true;
});
onDeactivated(() => {
  isActivated.value = false;
  if (playing.value) {
    playing.value = false;
    clearTick();
  }
});

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => {
  clearTick();
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Teleport 2 clean contextual buttons into unified top bar -->
    <Teleport v-if="isActivated && headerActionsEl" :to="headerActionsEl">
      <button
        type="button"
        class="h-7 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        @click="cycleSample"
      >
        <Sparkles class="size-3 text-amber-500 shrink-0" />
        <span>换示例</span>
      </button>
      <button
        type="button"
        class="h-7 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all"
        :class="editMode ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground'"
        @click="editMode = !editMode; if (editMode && playing) togglePlay()"
      >
        <FileText class="size-3.5 shrink-0" />
        <span>{{ editMode ? '返回速读' : '编辑原文' }}</span>
      </button>
    </Teleport>

    <!-- Main Centered Reading Stage -->
    <section class="flex-1 min-h-0 min-w-0 flex flex-col px-4 sm:px-6 py-5 overflow-y-auto">
      <div class="max-w-3xl w-full mx-auto flex-1 flex flex-col">
        <!-- Source Text Editor -->
        <div v-if="editMode" class="flex-1 flex flex-col gap-3">
          <div class="flex items-center justify-between text-xs text-muted-foreground">
            <span>共 {{ sourceText.trim().length }} 字 · 已切分 {{ tokens.length }} 词段</span>
            <button
              v-if="sourceText.trim()"
              type="button"
              class="inline-flex items-center gap-1 hover:text-destructive transition-colors cursor-pointer"
              @click="sourceText = ''; currentIdx = 0"
            >
              <Trash2 class="size-3" />
              <span>清空</span>
            </button>
          </div>
          <textarea
            v-model="sourceText"
            placeholder="粘贴任意中文或英文文章、学习笔记..."
            class="flex-1 min-h-[260px] w-full rounded-2xl border p-4 text-sm leading-7 text-foreground outline-none focus:ring-2 focus:ring-primary/35 resize-none select-text"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            @input="currentIdx = 0"
          />
        </div>

        <!-- RSVP Focal Stage -->
        <div v-else class="flex-1 flex flex-col items-center justify-center gap-5 my-auto">
          <div class="w-full flex items-center justify-between text-xs text-muted-foreground tabular-nums">
            <span>{{ progressPct }}% · {{ currentIdx + 1 }} / {{ Math.max(1, tokens.length) }}</span>
            <span>剩余约 {{ etaSec }} 秒</span>
          </div>

          <!-- True Center-Locked ORP Display -->
          <div
            class="relative w-full h-44 sm:h-52 lg:h-60 rounded-3xl border flex items-center justify-center overflow-hidden shadow-sm cursor-pointer"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            title="点击播放 / 暂停"
            @click="togglePlay"
          >
            <div class="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 w-[2px] h-4 rounded-full bg-rose-500/60" />
            <div class="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 w-[2px] h-4 rounded-full bg-rose-500/60" />

            <div class="w-full px-6 grid grid-cols-[1fr_auto_1fr] items-baseline text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-wide">
              <span class="text-right text-foreground/95 whitespace-pre">{{ orpParts.left }}</span>
              <span class="text-rose-500 font-bold">{{ orpParts.mid }}</span>
              <span class="text-left text-foreground/95 whitespace-pre">{{ orpParts.right }}</span>
            </div>
          </div>

          <input
            v-model.number="currentIdx"
            type="range"
            min="0"
            :max="Math.max(0, tokens.length - 1)"
            aria-label="阅读进度"
            class="w-full accent-primary cursor-pointer"
          />

          <div class="flex items-center gap-2.5">
            <button
              type="button"
              class="size-10 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center cursor-pointer active:scale-95 transition-all"
              title="回到开头"
              aria-label="回到开头"
              @click="resetReader"
            >
              <RotateCcw class="size-4" />
            </button>
            <button
              type="button"
              class="size-10 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center cursor-pointer active:scale-95 transition-all"
              title="后退 5 词 (←)"
              aria-label="后退 5 词"
              @click="step(-5)"
            >
              <SkipBack class="size-4" />
            </button>
            <button
              type="button"
              class="h-11 px-8 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold shadow-sm inline-flex items-center gap-2 cursor-pointer active:scale-95 transition-all"
              title="播放 / 暂停 (Space)"
              @click="togglePlay"
            >
              <Pause v-if="playing" class="size-4" />
              <Play v-else class="size-4 fill-current" />
              <span>{{ playing ? '暂停' : '开始速读' }}</span>
            </button>
            <button
              type="button"
              class="size-10 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center cursor-pointer active:scale-95 transition-all"
              title="前进 5 词 (→)"
              aria-label="前进 5 词"
              @click="step(5)"
            >
              <SkipForward class="size-4" />
            </button>
          </div>

          <div
            class="w-full rounded-2xl border px-4 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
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
    </section>
  </div>
</template>
