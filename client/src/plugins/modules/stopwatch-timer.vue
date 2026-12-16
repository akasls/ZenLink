<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Timer, Hourglass, Play, Pause, Flag, RotateCcw, Plus, Minus, Trash2 } from 'lucide-vue-next';
import { useStopwatchStore, formatStopwatchMs, formatTimerSec } from '@/stores/stopwatch';

const props = defineProps<{ active?: boolean }>();

const store = useStopwatchStore();
const activeTab = ref<'stopwatch' | 'timers'>('stopwatch');
const mobileSidebarOpen = ref(false);

const newLabel = ref('');
const newMinutes = ref('5');

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

const lapExtremes = computed(() => {
  if (store.swLaps.length < 2) return { min: -1, max: -1 };
  let min = Infinity;
  let max = -Infinity;
  for (const l of store.swLaps) {
    if (l.splitMs < min) min = l.splitMs;
    if (l.splitMs > max) max = l.splitMs;
  }
  return { min, max };
});

function createMultiTimer() {
  const mins = Number(newMinutes.value);
  if (!Number.isFinite(mins) || mins <= 0) return;
  store.addTimer(newLabel.value || `${mins} 分钟计时`, Math.round(mins * 60));
  newLabel.value = '';
}
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'stopwatch' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'stopwatch'; mobileSidebarOpen = false"
        >
          <Timer class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">精密秒表</div>
            <div class="text-[10.5px] opacity-70 truncate">10ms 计次与分圈统计</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'timers' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'timers'; mobileSidebarOpen = false"
        >
          <Hourglass class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">多组倒计时</div>
            <div class="text-[10.5px] opacity-70 truncate">并行运行与铃声提醒</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-8">
      <!-- 1. Stopwatch -->
      <div v-if="activeTab === 'stopwatch'" class="max-w-xl mx-auto space-y-6">
        <div class="text-center py-6">
          <div class="text-5xl sm:text-7xl font-extralight font-mono tabular-nums tracking-tight">
            {{ formatStopwatchMs(store.swElapsedMs) }}
          </div>
        </div>

        <div class="flex items-center justify-center gap-4">
          <button
            type="button"
            class="size-14 rounded-full bg-muted hover:bg-muted/80 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
            :title="store.swRunning ? '分圈计次' : '复位'"
            @click="store.swRunning ? store.lapStopwatch() : store.resetStopwatch()"
          >
            <Flag v-if="store.swRunning" class="size-5" />
            <RotateCcw v-else class="size-5" />
          </button>

          <button
            type="button"
            class="size-16 rounded-full text-white flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer"
            :class="store.swRunning ? 'bg-rose-500 hover:bg-rose-600' : 'bg-emerald-500 hover:bg-emerald-600'"
            @click="store.toggleStopwatch()"
          >
            <Pause v-if="store.swRunning" class="size-6 fill-current" />
            <Play v-else class="size-6 fill-current ml-0.5" />
          </button>
        </div>

        <div v-if="store.swLaps.length > 0" class="rounded-2xl border border-border/60 divide-y divide-border/40 overflow-hidden">
          <div
            v-for="lap in store.swLaps"
            :key="lap.idx"
            class="px-4 py-2.5 flex items-center justify-between text-xs font-mono tabular-nums"
            :class="
              lap.splitMs === lapExtremes.min
                ? 'text-emerald-500 font-semibold'
                : lap.splitMs === lapExtremes.max
                  ? 'text-rose-500 font-semibold'
                  : 'text-foreground/85'
            "
          >
            <span>计次 {{ lap.idx }}</span>
            <span>+{{ formatStopwatchMs(lap.splitMs) }}</span>
            <span class="opacity-70">{{ formatStopwatchMs(lap.totalMs) }}</span>
          </div>
        </div>
      </div>

      <!-- 2. Multi Timers -->
      <div v-else class="max-w-2xl mx-auto space-y-5">
        <div class="flex flex-wrap items-center gap-2">
          <input
            v-model="newLabel"
            type="text"
            placeholder="计时名称（如：泡茶、敷面膜...）"
            class="flex-1 min-w-[160px] h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 text-xs outline-none"
            @keydown.enter="createMultiTimer"
          />
          <div class="inline-flex items-center h-10 px-1.5 gap-1 rounded-xl bg-muted/40 border border-border/60 shrink-0">
            <button
              type="button"
              class="size-7 rounded-lg hover:bg-foreground/[0.09] text-foreground flex items-center justify-center cursor-pointer transition-colors"
              title="减少 1 分钟"
              @click="newMinutes = String(Math.max(1, (Number(newMinutes) || 1) - 1))"
            >
              <Minus class="size-3.5" />
            </button>
            <input
              v-model="newMinutes"
              type="number"
              min="1"
              max="180"
              class="w-10 bg-transparent font-mono text-xs font-semibold text-center text-foreground outline-none"
            />
            <span class="text-[11px] text-muted-foreground pr-0.5">分</span>
            <button
              type="button"
              class="size-7 rounded-lg hover:bg-foreground/[0.09] text-foreground flex items-center justify-center cursor-pointer transition-colors"
              title="增加 1 分钟"
              @click="newMinutes = String(Math.min(180, (Number(newMinutes) || 1) + 1))"
            >
              <Plus class="size-3.5" />
            </button>
          </div>
          <button
            type="button"
            class="h-10 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            @click="createMultiTimer"
          >
            <Plus class="size-3.5" />新建计时
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div
            v-for="t in store.timers"
            :key="t.id"
            class="rounded-2xl p-4 bg-muted/35 border border-border/50 space-y-3"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold truncate">{{ t.label }}</span>
              <button
                type="button"
                class="text-muted-foreground hover:text-rose-500 cursor-pointer"
                @click="store.deleteTimer(t.id)"
              >
                <Trash2 class="size-3.5" />
              </button>
            </div>

            <div class="text-3xl font-bold font-mono tabular-nums tracking-tight">
              {{ formatTimerSec(t.remainingSec) }}
            </div>

            <div class="h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                class="h-full rounded-full bg-orange-500 transition-all duration-500"
                :style="{ width: `${Math.round((t.remainingSec / Math.max(1, t.totalSec)) * 100)}%` }"
              />
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                class="flex-1 h-8 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                :class="t.running ? 'bg-rose-500 text-white' : 'bg-primary text-primary-foreground'"
                @click="store.toggleTimer(t.id)"
              >
                <Pause v-if="t.running" class="size-3.5" />
                <Play v-else class="size-3.5" />
                <span>{{ t.running ? '暂停' : '开始' }}</span>
              </button>
              <button
                type="button"
                class="size-8 rounded-full bg-muted hover:bg-muted/80 flex items-center justify-center cursor-pointer"
                title="重置"
                @click="store.resetTimer(t.id)"
              >
                <RotateCcw class="size-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
