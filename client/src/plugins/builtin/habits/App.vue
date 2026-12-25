<script setup lang="ts">
import { ref, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { CheckCircle2, Droplets, Wind, Eye, Moon } from 'lucide-vue-next';
import { useHabitsStore } from '@/stores/habits';
import { useAuthStore } from '@/stores/auth';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const HabitsCore = defineAsyncComponent(() => import('@/plugins/modules/habits-core.vue'));
const WaterHealth = defineAsyncComponent(() => import('@/plugins/modules/water-health.vue'));
const BreatheStudio = defineAsyncComponent(() => import('@/plugins/modules/breathe.vue'));
const EyeCareStudio = defineAsyncComponent(() => import('@/plugins/modules/eye-care.vue'));
const SleepCycleStudio = defineAsyncComponent(() => import('@/plugins/modules/sleep-cycle.vue'));

type ToolId = 'habits' | 'water-health' | 'breathe' | 'eye-care' | 'sleep-cycle';

const STORAGE_KEY = 'zl_suite_tool_habits';

const TOOLS: Array<{ id: ToolId; label: string; shortLabel: string; icon: any }> = [
  { id: 'habits', label: '习惯打卡', shortLabel: '习惯', icon: CheckCircle2 },
  { id: 'water-health', label: '饮水健康', shortLabel: '饮水', icon: Droplets },
  { id: 'breathe', label: '正念呼吸', shortLabel: '呼吸', icon: Wind },
  { id: 'eye-care', label: '护眼夜览', shortLabel: '护眼', icon: Eye },
  { id: 'sleep-cycle', label: '睡眠周期', shortLabel: '睡眠', icon: Moon },
];

const habitsStore = useHabitsStore();
const authStore = useAuthStore();
const activeTool = ref<ToolId>('habits');
const todayWaterMl = ref(0);

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function loadTodayWater() {
  try {
    const key = authStore.isLoggedIn ? 'zl_water_v1' : 'zl_water_guest_v1';
    const raw = localStorage.getItem(key);
    if (!raw) {
      todayWaterMl.value = 0;
      return;
    }
    const parsed = JSON.parse(raw);
    todayWaterMl.value = parsed?.date === getTodayKey() ? Number(parsed?.intake) || 0 : 0;
  } catch {
    todayWaterMl.value = 0;
  }
}

function applyIncomingToolId(raw: string | null) {
  if (
    raw === 'habits' ||
    raw === 'water-health' ||
    raw === 'breathe' ||
    raw === 'eye-care' ||
    raw === 'sleep-cycle'
  ) {
    activeTool.value = raw;
  } else {
    activeTool.value = 'habits';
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

watch(() => authStore.isLoggedIn, loadTodayWater);

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'habits' || !detail.toolId) return;
  applyIncomingToolId(detail.toolId);
}

onMounted(() => {
  loadTodayWater();
  window.addEventListener('zenlink:suite-select', handleSuiteSelect);
  window.addEventListener('zenlink:water-updated', loadTodayWater);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:suite-select', handleSuiteSelect);
  window.removeEventListener('zenlink:water-updated', loadTodayWater);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Single Frosted-Glass Top Bar (Eliminates Double Stacked Sidebars!) -->
    <header
      class="px-4 sm:px-6 py-2.5 border-b flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="grid grid-cols-5 sm:inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] w-full sm:w-auto max-w-full overflow-x-auto scrollbar-none shrink-0"
        role="tablist"
        aria-label="健康与习惯导航"
      >
        <button
          v-for="tab in TOOLS"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTool === tab.id"
          class="h-7 px-2 sm:px-3 rounded-full text-[11.5px] sm:text-xs inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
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

      <!-- Live Daily Wellness Summary -->
      <div class="hidden md:flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums shrink-0">
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-emerald-500" />
          习惯 <strong class="font-mono text-foreground">{{ habitsStore.todayCompletedCount }}/{{ habitsStore.habits.length }}</strong>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-sky-500" />
          饮水 <strong class="font-mono text-foreground">{{ todayWaterMl }} ml</strong>
        </span>
      </div>
    </header>

    <main class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <HabitsCore v-if="activeTool === 'habits'" :active="props.active" />
        <WaterHealth v-else-if="activeTool === 'water-health'" :active="props.active" />
        <BreatheStudio v-else-if="activeTool === 'breathe'" :active="props.active" />
        <EyeCareStudio v-else-if="activeTool === 'eye-care'" :active="props.active" />
        <SleepCycleStudio v-else :active="props.active" />
      </KeepAlive>
    </main>
  </div>
</template>
