<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue';
import { Play, Pause, RotateCcw, FlipHorizontal2, FileEdit } from 'lucide-vue-next';

const props = defineProps<{ active?: boolean }>();

const script = ref(`大家好，欢迎来到今天的分享！

在这个信息过载的时代，拥有一个清爽高效的个人数字工作台，能让我们把注意力重新聚焦在真正重要的创造上。

ZenLink 将网址导航、云端笔记、代码片段、AI 助手与专注工具融为一体：
按下 Ctrl+K 即可唤出全局搜索，快速定位任意书签与功能；
打开阅读与学习，随时开启速读训练、演说提词、离线朗读与闪卡复习。

希望这套工具能陪伴你度过每一个专注而充实的清晨与夜晚。感谢观看！`);

const playing = ref(false);
const speed = ref(42);
const fontSize = ref(34);
const mirrored = ref(false);
const editing = ref(false);
const scrollerRef = ref<HTMLElement | null>(null);

let rafId = 0;
let lastTime = 0;

function stopLoop() {
  playing.value = false;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  lastTime = 0;
}

function tick(ts: number) {
  if (!playing.value) return;
  if (!lastTime) lastTime = ts;
  const dt = (ts - lastTime) / 1000;
  lastTime = ts;
  const el = scrollerRef.value;
  if (el) {
    el.scrollTop += speed.value * dt;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
      stopLoop();
      return;
    }
  }
  rafId = requestAnimationFrame(tick);
}

function togglePlay() {
  if (editing.value) editing.value = false;
  if (playing.value) {
    stopLoop();
  } else {
    const el = scrollerRef.value;
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 4) {
      el.scrollTop = 0;
    }
    playing.value = true;
    lastTime = 0;
    rafId = requestAnimationFrame(tick);
  }
}

function resetScroll() {
  stopLoop();
  if (scrollerRef.value) scrollerRef.value.scrollTop = 0;
}

function onKeydown(e: KeyboardEvent) {
  if (props.active === false || editing.value) return;
  const target = e.target as HTMLElement | null;
  const tag = (target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'button') return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    speed.value = Math.min(140, speed.value + 4);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    speed.value = Math.max(12, speed.value - 4);
  }
}

watch(
  () => props.active,
  (val) => {
    if (val === false && playing.value) {
      stopLoop();
    }
  }
);

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => {
  stopLoop();
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Top Control Bar -->
    <div
      class="px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-2.5 shrink-0"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          class="h-8 px-4 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-xs"
          @click="togglePlay"
        >
          <Pause v-if="playing" class="size-3.5" />
          <Play v-else class="size-3.5 fill-current" />
          <span>{{ playing ? '暂停' : '开始提词' }}</span>
        </button>
        <button
          type="button"
          class="size-8 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center cursor-pointer transition-colors"
          title="回到开头"
          aria-label="回到开头"
          @click="resetScroll"
        >
          <RotateCcw class="size-3.5" />
        </button>
        <button
          type="button"
          class="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all"
          :class="mirrored ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.12]'"
          title="水平镜像翻转"
          @click="mirrored = !mirrored"
        >
          <FlipHorizontal2 class="size-3.5" />
          <span>镜像</span>
        </button>
        <button
          type="button"
          class="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all"
          :class="editing ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.12]'"
          @click="editing = !editing; if (editing && playing) stopLoop()"
        >
          <FileEdit class="size-3.5" />
          <span>{{ editing ? '完成编辑' : '编辑稿件' }}</span>
        </button>
      </div>

      <div class="flex items-center gap-4 text-xs text-muted-foreground">
        <label class="inline-flex items-center gap-2">
          <span class="tabular-nums whitespace-nowrap">速度 {{ speed }}</span>
          <input v-model.number="speed" type="range" min="12" max="140" step="4" class="w-20 sm:w-24 accent-primary cursor-pointer" />
        </label>
        <label class="inline-flex items-center gap-2">
          <span class="tabular-nums whitespace-nowrap">字号 {{ fontSize }}</span>
          <input v-model.number="fontSize" type="range" min="20" max="60" step="2" class="w-20 sm:w-24 accent-primary cursor-pointer" />
        </label>
      </div>
    </div>

    <!-- Script Editor Mode -->
    <div v-if="editing" class="flex-1 min-h-0 p-4 sm:p-6 flex flex-col">
      <div class="max-w-3xl w-full mx-auto flex-1 flex flex-col">
        <textarea
          v-model="script"
          placeholder="粘贴或输入你的演讲稿、视频口播文案..."
          class="flex-1 w-full rounded-2xl border p-4 text-sm leading-7 text-foreground outline-none focus:ring-2 focus:ring-primary/35 resize-none select-text"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        />
      </div>
    </div>

    <!-- High-Contrast Studio Teleprompter Stage -->
    <div
      v-else
      class="relative flex-1 min-h-0 bg-[#101115] text-white overflow-hidden cursor-pointer"
      title="点击播放 / 暂停"
      @click="togglePlay"
    >
      <!-- Subtle Focal Guide Line -->
      <div class="pointer-events-none absolute top-[32%] inset-x-0 flex items-center justify-between px-4 z-10">
        <span class="size-2 rounded-full bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.8)]" />
        <div class="flex-1 mx-2.5 border-t border-dashed border-amber-400/25" />
        <span class="size-2 rounded-full bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.8)]" />
      </div>

      <div
        ref="scrollerRef"
        class="w-full h-full overflow-y-auto scrollbar-none px-8 sm:px-16 py-[30vh] [mask-image:linear-gradient(180deg,transparent_0%,black_18%,black_82%,transparent_100%)]"
        :style="{ transform: mirrored ? 'scaleX(-1)' : 'none' }"
      >
        <div
          class="max-w-3xl mx-auto font-semibold leading-[1.65] tracking-wide whitespace-pre-wrap text-white/95"
          :style="{ fontSize: `${fontSize}px` }"
        >
          {{ script }}
        </div>
      </div>
    </div>
  </div>
</template>
