<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue';
import { Play, Pause, RotateCcw, FlipHorizontal2, FileEdit } from 'lucide-vue-next';

const props = defineProps<{ active?: boolean }>();

const script = ref(`大家好，欢迎来到今天的分享！

在这个快节奏的时代，拥有一个完全属于自己的、清爽高效的个人数字桌面，能让我们把注意力重新聚焦在真正重要的创造上。

ZenLink OS 将书签导航、云端笔记、代码片段、AI 助手与数十款离线效率工具融为一体：
按下 Ctrl+K 即可唤出全局 Spotlight 搜索并直接进行数学运算；
打开控制中心，一键切换护眼夜览、自然白噪音与待机锁屏。

希望这套系统能陪伴你度过每一个专注而充实的清晨与夜晚。感谢观看！`);

const playing = ref(false);
const speed = ref(42); // px per second
const fontSize = ref(34);
const mirrored = ref(false);
const editing = ref(false);
const scrollerRef = ref<HTMLElement | null>(null);

let rafId = 0;
let lastTime = 0;

function tick(ts: number) {
  if (!playing.value) return;
  if (!lastTime) lastTime = ts;
  const dt = (ts - lastTime) / 1000;
  lastTime = ts;
  const el = scrollerRef.value;
  if (el) {
    el.scrollTop += speed.value * dt;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
      playing.value = false;
      lastTime = 0;
      return;
    }
  }
  rafId = requestAnimationFrame(tick);
}

function togglePlay() {
  if (editing.value) editing.value = false;
  if (playing.value) {
    playing.value = false;
    if (rafId) cancelAnimationFrame(rafId);
    lastTime = 0;
  } else {
    playing.value = true;
    lastTime = 0;
    rafId = requestAnimationFrame(tick);
  }
}

function resetScroll() {
  playing.value = false;
  if (rafId) cancelAnimationFrame(rafId);
  lastTime = 0;
  if (scrollerRef.value) scrollerRef.value.scrollTop = 0;
}

function onKeydown(e: KeyboardEvent) {
  if (props.active === false || editing.value) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => {
  if (rafId) cancelAnimationFrame(rafId);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
    <!-- Top Control Bar -->
    <div
      class="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="flex items-center gap-2">
        <button
          type="button"
          class="h-8 px-4 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
          @click="togglePlay"
        >
          <Pause v-if="playing" class="size-3.5" />
          <Play v-else class="size-3.5" />
          <span>{{ playing ? '暂停 (Space)' : '开始提词' }}</span>
        </button>
        <button
          type="button"
          class="size-8 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.14] flex items-center justify-center cursor-pointer"
          title="回到开头"
          @click="resetScroll"
        >
          <RotateCcw class="size-3.5" />
        </button>
        <button
          type="button"
          class="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
          :class="mirrored ? 'bg-primary text-primary-foreground' : 'bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.13]'"
          title="镜像翻转（适配物理提词分光镜）"
          @click="mirrored = !mirrored"
        >
          <FlipHorizontal2 class="size-3.5" />
          <span>镜像</span>
        </button>
        <button
          type="button"
          class="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
          :class="editing ? 'bg-primary text-primary-foreground' : 'bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.13]'"
          @click="editing = !editing; if (editing && playing) togglePlay()"
        >
          <FileEdit class="size-3.5" />
          <span>{{ editing ? '完成编辑' : '编辑稿件' }}</span>
        </button>
      </div>

      <div class="flex items-center gap-4 text-xs text-muted-foreground">
        <label class="inline-flex items-center gap-2">
          <span class="tabular-nums">速度 {{ speed }}</span>
          <input v-model.number="speed" type="range" min="12" max="140" step="4" class="w-24 accent-amber-500 cursor-pointer" />
        </label>
        <label class="inline-flex items-center gap-2">
          <span class="tabular-nums">字号 {{ fontSize }}px</span>
          <input v-model.number="fontSize" type="range" min="20" max="64" step="2" class="w-24 accent-amber-500 cursor-pointer" />
        </label>
      </div>
    </div>

    <!-- Script Editor Mode -->
    <div v-if="editing" class="flex-1 p-5 flex flex-col">
      <textarea
        v-model="script"
        placeholder="粘贴或输入你的演讲稿、视频口播文案..."
        class="flex-1 w-full rounded-2xl border bg-card/85 p-4 text-sm leading-7 text-foreground outline-none resize-none"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      />
    </div>

    <!-- OLED High-Contrast Teleprompter Stage -->
    <div v-else class="relative flex-1 min-h-0 bg-black text-white overflow-hidden">
      <!-- Reading Guide Line -->
      <div class="pointer-events-none absolute top-[30%] inset-x-0 flex items-center justify-between px-3 z-10">
        <span class="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.9)]" />
        <div class="flex-1 mx-2 border-t border-dashed border-amber-400/30" />
        <span class="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.9)]" />
      </div>

      <div
        ref="scrollerRef"
        class="w-full h-full overflow-y-auto px-8 sm:px-16 py-[28vh] scroll-auto"
        :style="{ transform: mirrored ? 'scaleX(-1)' : 'none' }"
      >
        <div
          class="max-w-3xl mx-auto font-semibold leading-[1.6] tracking-wide whitespace-pre-wrap text-white/95"
          :style="{ fontSize: `${fontSize}px` }"
        >
          {{ script }}
        </div>
      </div>
    </div>
  </div>
</template>
