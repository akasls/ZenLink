<script setup lang="ts">
import { ref, computed, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { Globe, Timer, Sunset, Hourglass } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { useWorldClockStore } from '@/stores/worldclock';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const WorldClockStudio = defineAsyncComponent(() => import('@/plugins/modules/world-clock.vue'));
const StopwatchTimerStudio = defineAsyncComponent(() => import('@/plugins/modules/stopwatch-timer.vue'));
const OffworkTimerStudio = defineAsyncComponent(() => import('@/plugins/modules/offwork-timer.vue'));
const LifeProgressStudio = defineAsyncComponent(() => import('@/plugins/modules/life-progress.vue'));

type ToolId = 'world-clock' | 'stopwatch-timer' | 'offwork-timer' | 'life-progress';

const STORAGE_KEY = 'zl_suite_tool_desktop-clock';

const TOOLS: Array<{ id: ToolId; label: string; shortLabel: string; icon: any }> = [
  { id: 'world-clock', label: '世界时钟', shortLabel: '世界', icon: Globe },
  { id: 'stopwatch-timer', label: '秒表与倒计时', shortLabel: '秒表', icon: Timer },
  { id: 'offwork-timer', label: '下班倒计时', shortLabel: '下班', icon: Sunset },
  { id: 'life-progress', label: '时光进度', shortLabel: '时光', icon: Hourglass },
];

const worldClockStore = useWorldClockStore();
const { now } = useClockTick(computed(() => props.active !== false));
const activeTool = ref<ToolId>('world-clock');

const localTimeStr = computed(() => {
  const d = now.value;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
});

function applyIncomingToolId(raw: string | null | undefined) {
  if (raw === 'world-clock' || raw === 'stopwatch-timer' || raw === 'offwork-timer' || raw === 'life-progress') {
    activeTool.value = raw;
  } else {
    activeTool.value = 'world-clock';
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
  if (!detail || detail.suiteKey !== 'desktop-clock' || !detail.toolId) return;
  applyIncomingToolId(detail.toolId);
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Single Frosted-Glass Top Bar -->
    <header
      class="px-4 sm:px-6 py-2.5 border-b flex items-center justify-between gap-3 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="grid grid-cols-4 sm:inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] w-full sm:w-auto shrink-0"
        role="tablist"
        aria-label="桌面时钟导航"
      >
        <button
          v-for="tab in TOOLS"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTool === tab.id"
          class="h-7 px-2 sm:px-3.5 rounded-full text-[11.5px] sm:text-xs inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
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

      <!-- Live Local Clock & Pinned Cities Summary -->
      <div class="hidden md:flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums shrink-0">
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-emerald-500" />
          本地 <strong class="font-mono text-foreground">{{ localTimeStr }}</strong>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-sky-500" />
          已选 <strong class="font-mono text-foreground">{{ worldClockStore.pinnedZones.length }}</strong> 城
        </span>
      </div>
    </header>

    <main class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <WorldClockStudio v-if="activeTool === 'world-clock'" :active="props.active" />
        <StopwatchTimerStudio v-else-if="activeTool === 'stopwatch-timer'" :active="props.active" />
        <OffworkTimerStudio v-else-if="activeTool === 'offwork-timer'" :active="props.active" />
        <LifeProgressStudio v-else :active="props.active" />
      </KeepAlive>
    </main>
  </div>
</template>
