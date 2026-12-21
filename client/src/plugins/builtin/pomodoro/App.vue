<script setup lang="ts">
import { ref, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { Timer, Headphones, Flame, Volume2 } from 'lucide-vue-next';
import { usePomodoroStore } from '@/stores/pomodoro';
import { useAmbienceStore } from '@/stores/ambience';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const PomodoroCore = defineAsyncComponent(() => import('@/plugins/modules/pomodoro-core.vue'));
const AmbienceStudio = defineAsyncComponent(() => import('@/plugins/modules/ambience.vue'));
const HiitTimerStudio = defineAsyncComponent(() => import('@/plugins/modules/hiit-timer.vue'));

type ToolId = 'pomodoro' | 'ambience' | 'hiit-timer';

const STORAGE_KEY = 'zl_suite_tool_pomodoro';

const TOOLS: Array<{ id: ToolId; label: string; shortLabel: string; icon: any }> = [
  { id: 'pomodoro', label: '番茄专注', shortLabel: '番茄', icon: Timer },
  { id: 'ambience', label: '专注白噪', shortLabel: '白噪', icon: Headphones },
  { id: 'hiit-timer', label: 'HIIT 间歇训练', shortLabel: 'HIIT', icon: Flame },
];

const pomoStore = usePomodoroStore();
const ambienceStore = useAmbienceStore();
const activeTool = ref<ToolId>('pomodoro');

function applyIncomingToolId(raw: string | null | undefined) {
  if (raw === 'pomodoro' || raw === 'ambience' || raw === 'hiit-timer') {
    activeTool.value = raw;
  } else {
    activeTool.value = 'pomodoro';
  }
}

try {
  applyIncomingToolId(localStorage.getItem(STORAGE_KEY));
} catch {}

watch(activeTool, (id) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
});

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'pomodoro' || !detail.toolId) return;
  applyIncomingToolId(detail.toolId);
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Single Frosted-Glass Top Bar (Eliminates Double Stacked Sidebars) -->
    <header
      class="px-4 sm:px-6 py-2.5 border-b flex items-center justify-between gap-3 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="grid grid-cols-3 sm:inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] w-full sm:w-auto shrink-0"
        role="tablist"
        aria-label="番茄专注导航"
      >
        <button
          v-for="tab in TOOLS"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTool === tab.id"
          class="h-7 px-2.5 sm:px-3.5 rounded-full text-xs inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
          :class="
            activeTool === tab.id
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="activeTool = tab.id"
        >
          <component :is="tab.icon" class="size-3.5 hidden sm:block shrink-0" />
          <span class="sm:hidden">{{ tab.shortLabel }}</span>
          <span class="hidden sm:inline">{{ tab.label }}</span>
        </button>
      </div>

      <!-- Live Daily Focus & Ambience Summary -->
      <div class="hidden md:flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums shrink-0">
        <button
          v-if="ambienceStore.playing"
          type="button"
          class="h-6 px-2.5 rounded-full bg-primary/14 text-primary text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-primary/20 transition-colors"
          @click="activeTool = 'ambience'"
        >
          <Volume2 class="size-3" />
          <span>白噪播放中</span>
        </button>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-rose-500" />
          今日 <strong class="font-mono text-foreground">{{ pomoStore.todaySessions.length }}</strong> 次 ·
          <strong class="font-mono text-foreground">{{ pomoStore.todayTotalMinutes }}</strong> 分
        </span>
      </div>
    </header>

    <main class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <PomodoroCore v-if="activeTool === 'pomodoro'" :active="props.active" />
        <AmbienceStudio v-else-if="activeTool === 'ambience'" :active="props.active" />
        <HiitTimerStudio v-else :active="props.active" />
      </KeepAlive>
    </main>
  </div>
</template>
