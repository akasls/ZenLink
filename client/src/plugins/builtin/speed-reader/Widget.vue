<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue';
import { BookOpen, MonitorPlay, Volume2, Layers } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { useWindowCloseRefresh } from '@/composables/useWindowCloseRefresh';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const emit = defineEmits<{ openApp: [viewId: string] }>();

const authStore = useAuthStore();
const pendingCardCount = ref(6);
const totalCardCount = ref(6);

const STUDY_TOOLS = [
  { id: 'speed-reader', label: '专注速读', desc: 'RSVP 视觉训练', icon: BookOpen, bg: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  { id: 'teleprompter', label: '提词器', desc: '镜像滚动提词', icon: MonitorPlay, bg: 'bg-orange-500/15 text-orange-600 dark:text-orange-400' },
  { id: 'text-speech', label: '语音朗读', desc: '离线 TTS 播报', icon: Volume2, bg: 'bg-sky-500/15 text-sky-600 dark:text-sky-400' },
  { id: 'flashcards', label: '闪卡记忆', desc: '主动回忆卡片', icon: Layers, bg: 'bg-rose-500/15 text-rose-600 dark:text-rose-400' },
];

function loadCardCount() {
  try {
    const key = authStore.isLoggedIn ? 'zl_flashcards_v1' : 'zl_flashcards_guest_v1';
    const raw = localStorage.getItem(key);
    if (!raw) {
      totalCardCount.value = 6;
      pendingCardCount.value = 6;
      return;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      totalCardCount.value = parsed.length;
      pendingCardCount.value = parsed.filter((c: any) => !c?.mastered).length;
    } else {
      totalCardCount.value = 6;
      pendingCardCount.value = 6;
    }
  } catch {
    totalCardCount.value = 6;
    pendingCardCount.value = 6;
  }
}

let openToolTimer: ReturnType<typeof setTimeout> | null = null;

function openStudyTool(toolId: string) {
  try {
    localStorage.setItem('zl_suite_tool_speed-reader', toolId);
  } catch {}
  emit('openApp', 'speed-reader');
  if (openToolTimer) clearTimeout(openToolTimer);
  openToolTimer = setTimeout(() => {
    openToolTimer = null;
    window.dispatchEvent(
      new CustomEvent('zenlink:suite-select', { detail: { suiteKey: 'speed-reader', toolId } })
    );
  }, 50);
}

watch(() => authStore.isLoggedIn, loadCardCount);
useWindowCloseRefresh('speed-reader', loadCardCount);

onMounted(() => {
  loadCardCount();
  window.addEventListener('storage', loadCardCount);
  window.addEventListener('zenlink:flashcards-updated', loadCardCount);
});

onUnmounted(() => {
  window.removeEventListener('storage', loadCardCount);
  window.removeEventListener('zenlink:flashcards-updated', loadCardCount);
  if (openToolTimer) {
    clearTimeout(openToolTimer);
    openToolTimer = null;
  }
});
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'speed-reader')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '阅读与学习' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">
        速读 · 提词器 · 朗读 · {{ pendingCardCount > 0 ? `${pendingCardCount} 张待复习` : `${totalCardCount} 张闪卡` }}
      </div>
    </div>
    <span class="size-8 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
      <BookOpen class="size-4" />
    </span>
  </div>

  <!-- 2x2 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'speed-reader')"
  >
    <div class="zen-widget-header h-9 px-3 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
          <BookOpen class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '阅读与学习' }}</span>
      </div>
      <span class="text-[10px] font-mono tabular-nums text-muted-foreground shrink-0">
        {{ pendingCardCount > 0 ? `${pendingCardCount} 待复习` : `${totalCardCount} 张` }}
      </span>
    </div>

    <div class="flex-1 min-h-0 p-2.5 grid grid-cols-2 gap-2">
      <button
        v-for="t in STUDY_TOOLS"
        :key="t.id"
        type="button"
        class="rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.085] active:scale-[0.97] p-2 flex flex-col items-start justify-between transition-all cursor-pointer text-left"
        @click.stop="openStudyTool(t.id)"
      >
        <span class="size-6 rounded-lg flex items-center justify-center shrink-0" :class="t.bg">
          <component :is="t.icon" class="size-3.5" />
        </span>
        <span class="text-[11px] font-medium truncate w-full">{{ t.label }}</span>
      </button>
    </div>
  </div>

  <!-- 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'speed-reader')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
          <BookOpen class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '阅读与学习' }}</span>
      </div>
      <span class="text-[10.5px] font-mono tabular-nums text-muted-foreground shrink-0">
        {{ pendingCardCount > 0 ? `${pendingCardCount} 张待复习` : '全部已掌握' }}
      </span>
    </div>

    <div class="flex-1 min-h-0 p-3 grid grid-cols-2 gap-2">
      <button
        v-for="t in STUDY_TOOLS"
        :key="t.id"
        type="button"
        class="rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.085] active:scale-[0.98] px-3 py-2 flex items-center gap-2.5 transition-all cursor-pointer text-left min-w-0"
        @click.stop="openStudyTool(t.id)"
      >
        <span class="size-8 rounded-xl flex items-center justify-center shrink-0" :class="t.bg">
          <component :is="t.icon" class="size-4" />
        </span>
        <div class="min-w-0">
          <div class="text-xs font-semibold truncate">{{ t.label }}</div>
          <div class="text-[10px] text-muted-foreground truncate">{{ t.desc }}</div>
        </div>
      </button>
    </div>
  </div>
</template>
