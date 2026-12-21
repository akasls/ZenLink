<script setup lang="ts">
import { ref, computed } from 'vue';
import { Timer, Hourglass, Play, Pause, Flag, RotateCcw, Plus, Minus, Trash2 } from 'lucide-vue-next';
import { useStopwatchStore, formatStopwatchMs, formatTimerSec } from '@/stores/stopwatch';

defineProps<{ active?: boolean }>();

const store = useStopwatchStore();
const newLabel = ref('');
const newMinutes = ref('5');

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
  <!-- Full-Viewport Balanced 2-Column Stopwatch & Multi-Timer Studio -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1fr_1.15fr] gap-5">
      <!-- Left: Precision Stopwatch -->
      <section
        class="rounded-3xl p-6 border flex flex-col gap-5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between text-xs">
          <div class="flex items-center gap-2 font-semibold text-foreground">
            <Timer class="size-4 text-primary" />
            <span>精密秒表</span>
          </div>
          <span class="text-[11px] font-mono tabular-nums text-muted-foreground">
            {{ store.swLaps.length }} 次计圈
          </span>
        </div>

        <div class="flex-1 flex flex-col items-center justify-center py-6 gap-6">
          <div class="text-5xl sm:text-6xl xl:text-7xl font-extralight font-mono tabular-nums tracking-tight text-foreground">
            {{ formatStopwatchMs(store.swElapsedMs) }}
          </div>

          <div class="flex items-center justify-center gap-4">
            <button
              type="button"
              class="size-13 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] flex items-center justify-center transition-all active:scale-95 cursor-pointer"
              :title="store.swRunning ? '分圈计次' : '复位'"
              @click="store.swRunning ? store.lapStopwatch() : store.resetStopwatch()"
            >
              <Flag v-if="store.swRunning" class="size-5" />
              <RotateCcw v-else class="size-5" />
            </button>

            <button
              type="button"
              class="size-15 rounded-full text-white flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer"
              :class="store.swRunning ? 'bg-rose-500 hover:bg-rose-600' : 'bg-emerald-500 hover:bg-emerald-600'"
              @click="store.toggleStopwatch()"
            >
              <Pause v-if="store.swRunning" class="size-6 fill-current" />
              <Play v-else class="size-6 fill-current ml-0.5" />
            </button>
          </div>
        </div>

        <div
          v-if="store.swLaps.length > 0"
          class="rounded-2xl border divide-y divide-border/40 overflow-hidden max-h-60 overflow-y-auto scrollbar-none"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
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
      </section>

      <!-- Right: Multi Countdown Timers -->
      <section
        class="rounded-3xl p-6 border flex flex-col gap-4"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between shrink-0">
          <div class="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Hourglass class="size-4 text-primary" />
            <span>多组倒计时</span>
          </div>
          <span class="text-[11px] font-mono text-muted-foreground tabular-nums">{{ store.timers.length }} 组</span>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <input
            v-model="newLabel"
            type="text"
            placeholder="计时名称（如：泡茶、敷面膜...）"
            class="flex-1 min-w-[140px] h-9 px-3.5 rounded-xl bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/30 select-text"
            @keydown.enter="createMultiTimer"
          />
          <div class="inline-flex items-center h-9 px-1 gap-1 rounded-xl bg-foreground/[0.05] shrink-0">
            <button
              type="button"
              class="size-6 rounded-lg hover:bg-foreground/[0.09] text-foreground flex items-center justify-center cursor-pointer transition-colors"
              title="减少 1 分钟"
              @click="newMinutes = String(Math.max(1, (Number(newMinutes) || 1) - 1))"
            >
              <Minus class="size-3" />
            </button>
            <input
              v-model="newMinutes"
              type="number"
              min="1"
              max="180"
              class="w-9 bg-transparent font-mono text-xs font-semibold text-center text-foreground outline-none select-text"
            />
            <span class="text-[11px] text-muted-foreground pr-0.5">分</span>
            <button
              type="button"
              class="size-6 rounded-lg hover:bg-foreground/[0.09] text-foreground flex items-center justify-center cursor-pointer transition-colors"
              title="增加 1 分钟"
              @click="newMinutes = String(Math.min(180, (Number(newMinutes) || 1) + 1))"
            >
              <Plus class="size-3" />
            </button>
          </div>
          <button
            type="button"
            class="h-9 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-92 transition-all"
            @click="createMultiTimer"
          >
            <Plus class="size-3.5" />新建
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 content-start flex-1">
          <div
            v-for="t in store.timers"
            :key="t.id"
            class="rounded-2xl p-4 bg-foreground/[0.035] border space-y-3"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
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

            <div class="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight">
              {{ formatTimerSec(t.remainingSec) }}
            </div>

            <div class="h-1.5 rounded-full bg-foreground/[0.08] overflow-hidden">
              <div
                class="h-full rounded-full bg-primary transition-all duration-500"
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
                class="size-8 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] flex items-center justify-center cursor-pointer"
                title="重置"
                @click="store.resetTimer(t.id)"
              >
                <RotateCcw class="size-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
