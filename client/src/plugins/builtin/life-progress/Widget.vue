<script setup lang="ts">
import { computed } from 'vue';
import { useClockTick } from '@/composables/useClockTick';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const { now } = useClockTick(false);

const metrics = computed(() => {
  const d = now.value;
  const year = d.getFullYear();
  const startOfDay = new Date(year, d.getMonth(), d.getDate()).getTime();
  const dayPct = Math.min(100, Math.max(0, ((d.getTime() - startOfDay) / 86400000) * 100));

  const dow = (d.getDay() + 6) % 7; // Mon=0..Sun=6
  const startOfWeek = new Date(year, d.getMonth(), d.getDate() - dow).getTime();
  const weekPct = Math.min(100, Math.max(0, ((d.getTime() - startOfWeek) / (7 * 86400000)) * 100));

  const startOfMonth = new Date(year, d.getMonth(), 1).getTime();
  const nextMonth = new Date(year, d.getMonth() + 1, 1).getTime();
  const monthPct = Math.min(100, Math.max(0, ((d.getTime() - startOfMonth) / (nextMonth - startOfMonth)) * 100));

  const startOfYear = new Date(year, 0, 1).getTime();
  const nextYear = new Date(year + 1, 0, 1).getTime();
  const totalDays = Math.round((nextYear - startOfYear) / 86400000);
  const passedDays = Math.floor((d.getTime() - startOfYear) / 86400000) + 1;
  const remainDays = Math.max(0, totalDays - passedDays);
  const yearPct = Math.min(100, Math.max(0, ((d.getTime() - startOfYear) / (nextYear - startOfYear)) * 100));

  return {
    year,
    remainDays,
    rows: [
      { label: '今日', pct: dayPct, color: '#38bdf8' },
      { label: '本周', pct: weekPct, color: '#34d399' },
      { label: '本月', pct: monthPct, color: '#f59e0b' },
      { label: `${year}年`, pct: yearPct, color: '#a78bfa' },
    ],
    yearPct,
  };
});
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex flex-col justify-between select-none cursor-pointer"
    @click="emit('openApp', 'life-progress')"
  >
    <div class="flex items-baseline justify-between gap-2">
      <span class="text-xs font-semibold">{{ metrics.year }} 年进度</span>
      <span class="text-sm font-bold tabular-nums text-violet-500">{{ metrics.yearPct.toFixed(1) }}%</span>
    </div>
    <div class="space-y-1">
      <div class="h-2 rounded-full bg-muted overflow-hidden">
        <div
          class="h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 transition-all"
          :style="{ width: `${metrics.yearPct}%` }"
        />
      </div>
      <div class="flex justify-between text-[10px] text-muted-foreground tabular-nums">
        <span>珍惜当下</span>
        <span>余 {{ metrics.remainDays }} 天</span>
      </div>
    </div>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'life-progress')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-violet-500 to-purple-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '时光进度' }}</span>
      <span class="text-[10px] text-white/85 tabular-nums">余 {{ metrics.remainDays }} 天</span>
    </div>

    <div class="flex-1 p-3 flex flex-col justify-around gap-1.5">
      <div v-for="row in metrics.rows" :key="row.label" class="space-y-1">
        <div class="flex items-center justify-between text-[11px]">
          <span class="font-medium text-foreground/90">{{ row.label }}</span>
          <span class="font-semibold tabular-nums text-muted-foreground">{{ row.pct.toFixed(1) }}%</span>
        </div>
        <div class="h-1.5 rounded-full bg-muted overflow-hidden">
          <div
            class="h-full rounded-full transition-all duration-300"
            :style="{ width: `${row.pct}%`, backgroundColor: row.color }"
          />
        </div>
      </div>
    </div>
  </div>
</template>
