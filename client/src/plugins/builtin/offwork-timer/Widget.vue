<script setup lang="ts">
import { computed } from 'vue';
import { Briefcase, EyeOff } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { useOffworkStore, computeOffworkStats } from '@/stores/offwork';
import type { WidgetSize } from '../../types';

const props = defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const store = useOffworkStore();
const { now } = useClockTick(true);

const stats = computed(() => computeOffworkStats(now.value, store.config));

const statusHeadline = computed(() => {
  if (stats.value.status === 'weekend') return '周末愉快';
  if (stats.value.status === 'after') return '已下班啦';
  if (stats.value.status === 'before') return '距离上班';
  return '距离下班';
});
</script>

<template>
  <!-- 2x1 compact bar -->
  <div v-if="props.size === '2x1'" class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none">
    <div class="min-w-0">
      <div class="text-[10.5px] text-muted-foreground font-medium">{{ statusHeadline }}</div>
      <div class="text-lg font-bold font-mono tabular-nums tracking-tight text-foreground leading-tight mt-0.5">
        {{ stats.status === 'working' || stats.status === 'before' ? stats.countdownText : '安心休息' }}
      </div>
    </div>
    <div class="text-right shrink-0">
      <div class="text-[10px] text-amber-500 font-semibold tabular-nums">发薪 {{ stats.daysToPayday }}天</div>
      <div class="text-[10px] text-muted-foreground tabular-nums mt-0.5">周五 {{ stats.daysToFriday }}天</div>
    </div>
  </div>

  <!-- 2x2 / 4x2 rich iOS card -->
  <div v-else class="h-full w-full p-3.5 bg-card text-foreground flex flex-col justify-between select-none overflow-hidden">
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <div class="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
          <Briefcase class="size-3.5 text-amber-500 shrink-0" />
          <span>{{ statusHeadline }}</span>
        </div>
        <div class="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight text-foreground mt-1 leading-none">
          {{ stats.status === 'working' || stats.status === 'before' ? stats.countdownText : '已圆满收工' }}
        </div>
      </div>

      <span
        class="px-2 py-0.5 rounded-full text-[10px] font-semibold tabular-nums shrink-0"
        :class="
          stats.status === 'working'
            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
        "
      >
        {{ Math.round(stats.progress) }}%
      </span>
    </div>

    <!-- Progress bar -->
    <div class="h-1.5 w-full rounded-full bg-foreground/[0.08] overflow-hidden my-1.5">
      <div
        class="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-500 transition-[width] duration-500"
        :style="{ width: `${stats.progress}%` }"
      />
    </div>

    <!-- Mini Metrics Row -->
    <div class="grid gap-1.5" :class="props.size === '4x2' ? 'grid-cols-3' : 'grid-cols-2'">
      <div class="rounded-xl bg-foreground/[0.05] px-2.5 py-1.5 text-center">
        <div class="text-[10px] text-muted-foreground">发薪倒数</div>
        <div class="text-xs font-bold tabular-nums text-foreground mt-0.5">{{ stats.daysToPayday }} 天</div>
      </div>
      <div class="rounded-xl bg-foreground/[0.05] px-2.5 py-1.5 text-center">
        <div class="text-[10px] text-muted-foreground">距离周五</div>
        <div class="text-xs font-bold tabular-nums text-foreground mt-0.5">{{ stats.daysToFriday }} 天</div>
      </div>
      <div v-if="props.size === '4x2'" class="rounded-xl bg-foreground/[0.05] px-2.5 py-1.5 text-center">
        <div class="text-[10px] text-muted-foreground">今日已赚</div>
        <div class="text-xs font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5 flex items-center justify-center gap-0.5">
          <EyeOff v-if="store.config.hideSalary" class="size-3 text-muted-foreground" />
          <span v-else>¥{{ stats.earnedToday.toFixed(2) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
