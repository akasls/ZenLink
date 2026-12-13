<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Play, Pause, RotateCcw, SkipBack, SkipForward, FileText, Sparkles } from 'lucide-vue-next';

const props = defineProps<{ active?: boolean }>();

const SAMPLES = [
  {
    id: 'zh-focus',
    title: '深度工作与注意力管理',
    text: '在信息过载的时代，真正稀缺的不是知识，而是持续不被打断的深度注意力。RSVP 快速序列视觉呈现技术将文本逐段固定在视线正中央，消除眼球频繁扫视带来的回读损耗，帮助你用更少的精力完成高质量阅读。试着放慢呼吸，跟随屏幕中央的红色锚点，让大脑直接吸收语义。',
  },
  {
    id: 'en-design',
    title: 'Simplicity in Software Design',
    text: 'Good software feels invisible. When every control has a clear purpose, typography guides the eye effortlessly, and transitions mirror physical motion, tools stop demanding attention and start amplifying human creativity. Simplicity is not the absence of capability; it is the discipline of removing friction.',
  },
];

const sourceText = ref(SAMPLES[0].text);
const wpm = ref(300);
const playing = ref(false);
const currentIdx = ref(0);
const editMode = ref(false);
const mobileSidebarOpen = ref(false);

let timer: ReturnType<typeof setTimeout> | null = null;

// Tokenize mixed CJK + English cleanly into short readable RSVP chunks
const tokens = computed<string[]>(() => {
  const raw = sourceText.value.trim();
  if (!raw) return [];
  const out: string[] = [];
  const parts = raw.split(/\s+/);
  for (const part of parts) {
    if (!part) continue;
    if (/[\u4e00-\u9fff]/.test(part)) {
      // Split CJK text into natural 2-4 char chunks respecting punctuation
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

// Optimal Recognition Point (ORP) highlight split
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
  // Slight natural pause on sentence-ending punctuation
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

function loadSample(text: string) {
  resetReader();
  sourceText.value = text;
  editMode.value = false;
  mobileSidebarOpen.value = false;
}

function onKeydown(e: KeyboardEvent) {
  if (props.active === false || editMode.value) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-5); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); step(5); }
}

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>('zenWindowMobileSidebar', null);
function syncMobileSidebar() {
  if (props.active === false) return;
  windowMobileSidebar?.register(() => {
    mobileSidebarOpen.value = !mobileSidebarOpen.value;
  });
}
watch(() => props.active, (val) => {
  if (val !== false) syncMobileSidebar();
  if (val === false && playing.value) {
    playing.value = false;
    clearTick();
  }
});
onMounted(() => {
  syncMobileSidebar();
  window.addEventListener('keydown', onKeydown);
});
onUnmounted(() => {
  clearTick();
  window.removeEventListener('keydown', onKeydown);
  if (props.active !== false) windowMobileSidebar?.register(null);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="mobileSidebarOpen = false"
    />

    <!-- Left Sidebar: Samples & Speed Settings -->
    <aside
      class="w-60 border-r flex-col shrink-0 overflow-hidden z-20 p-3 space-y-4"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="space-y-1.5">
        <div class="text-[11px] font-semibold text-muted-foreground px-1">示例文章</div>
        <button
          v-for="s in SAMPLES"
          :key="s.id"
          type="button"
          class="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-foreground/85 hover:bg-foreground/[0.06] transition-colors cursor-pointer flex items-center gap-2"
          @click="loadSample(s.text)"
        >
          <Sparkles class="size-3.5 text-amber-500 shrink-0" />
          <span class="truncate">{{ s.title }}</span>
        </button>
      </div>

      <div class="space-y-2 border-t pt-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex items-center justify-between text-xs">
          <span class="text-muted-foreground">阅读速度</span>
          <span class="font-mono font-bold text-primary tabular-nums">{{ wpm }} WPM</span>
        </div>
        <input v-model.number="wpm" type="range" min="120" max="750" step="20" class="w-full accent-primary cursor-pointer" />
        <div class="grid grid-cols-3 gap-1">
          <button
            v-for="preset in [220, 320, 480]"
            :key="preset"
            type="button"
            class="py-1 rounded-lg text-[11px] font-mono cursor-pointer transition-colors"
            :class="wpm === preset ? 'bg-primary text-primary-foreground font-semibold' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
            @click="wpm = preset"
          >
            {{ preset }}
          </button>
        </div>
      </div>

      <div class="mt-auto pt-3 border-t text-[11px] text-muted-foreground space-y-1" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex justify-between tabular-nums"><span>总词段</span><span class="text-foreground font-mono">{{ tokens.length }}</span></div>
        <div class="flex justify-between tabular-nums"><span>预计剩余</span><span class="text-foreground font-mono">{{ etaSec }} 秒</span></div>
        <div class="pt-1 text-[10px] opacity-75">快捷键：Space 播放/暂停，←/→ 快退/快进</div>
      </div>
    </aside>

    <!-- Main Stage -->
    <section class="flex-1 min-w-0 flex flex-col p-6 overflow-y-auto">
      <div class="flex items-center justify-between mb-4">
        <span class="text-xs text-muted-foreground tabular-nums">进度 {{ progressPct }}% ({{ currentIdx + 1 }} / {{ Math.max(1, tokens.length) }})</span>
        <button
          type="button"
          class="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          :class="editMode ? 'bg-primary text-primary-foreground' : 'bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground'"
          @click="editMode = !editMode; if (editMode && playing) togglePlay()"
        >
          <FileText class="size-3.5" />
          <span>{{ editMode ? '返回速读视窗' : '粘贴 / 编辑原文' }}</span>
        </button>
      </div>

      <!-- Source Text Editor -->
      <div v-if="editMode" class="flex-1 flex flex-col gap-3">
        <textarea
          v-model="sourceText"
          placeholder="粘贴任意中文或英文文章、学习笔记..."
          class="flex-1 w-full rounded-2xl border bg-card/85 p-4 text-sm leading-7 text-foreground outline-none resize-none"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          @input="currentIdx = 0"
        />
      </div>

      <!-- RSVP Focal Display -->
      <div v-else class="flex-1 flex flex-col items-center justify-center gap-6">
        <div
          class="relative w-full max-w-xl h-44 rounded-3xl border bg-card/90 flex items-center justify-center overflow-hidden shadow-xs"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <!-- Center Vertical Guides -->
          <div class="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 w-0.5 h-4 rounded-full bg-rose-500/45" />
          <div class="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 w-0.5 h-4 rounded-full bg-rose-500/45" />

          <div class="text-4xl sm:text-5xl font-semibold tracking-wide select-none px-4 text-center">
            <span class="text-foreground">{{ orpParts.left }}</span><span class="text-rose-500 font-bold">{{ orpParts.mid }}</span><span class="text-foreground">{{ orpParts.right }}</span>
          </div>
        </div>

        <!-- Scrubber -->
        <div class="w-full max-w-xl">
          <input
            v-model.number="currentIdx"
            type="range"
            min="0"
            :max="Math.max(0, tokens.length - 1)"
            class="w-full accent-amber-500 cursor-pointer"
          />
        </div>

        <!-- Playback Controls -->
        <div class="flex items-center gap-3">
          <button type="button" class="size-10 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] flex items-center justify-center cursor-pointer active:scale-95 transition-all" title="重置" @click="resetReader">
            <RotateCcw class="size-4" />
          </button>
          <button type="button" class="size-10 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] flex items-center justify-center cursor-pointer active:scale-95 transition-all" title="后退 5 词" @click="step(-5)">
            <SkipBack class="size-4" />
          </button>
          <button
            type="button"
            class="h-12 px-8 rounded-full bg-amber-500 hover:bg-amber-400 text-white text-sm font-semibold shadow-md inline-flex items-center gap-2 cursor-pointer active:scale-95 transition-all"
            @click="togglePlay"
          >
            <Pause v-if="playing" class="size-4" />
            <Play v-else class="size-4" />
            <span>{{ playing ? '暂停' : '开始速读' }}</span>
          </button>
          <button type="button" class="size-10 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] flex items-center justify-center cursor-pointer active:scale-95 transition-all" title="前进 5 词" @click="step(5)">
            <SkipForward class="size-4" />
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
