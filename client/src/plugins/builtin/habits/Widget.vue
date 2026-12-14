<script setup lang="ts">
import { computed } from 'vue';
import { Check, Flame, Plus } from 'lucide-vue-next';
import { useHabitsStore, computeHabitStreak, getRecentDateKeys, getTodayKey } from '@/stores/habits';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
}>();

const store = useHabitsStore();
const today = computed(() => getTodayKey());
const last7Days = computed(() => getRecentDateKeys(7));

const ringCircumference = 2 * Math.PI * 18;
const ringOffset = computed(
  () => ringCircumference - (store.todayProgress / 100) * ringCircumference
);

const nextPending = computed(() =>
  store.habits.find((h) => !h.records.includes(today.value)) || store.habits[0] || null
);

function openHabits() {
  emit('openApp', 'habits');
}
</script>

<template>
  <!-- 2x1 紧凑进度环 + 快捷打卡 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-3 select-none cursor-pointer"
    @click="openHabits"
  >
    <div class="flex items-center gap-2.5 min-w-0">
      <div class="relative size-11 shrink-0 flex items-center justify-center">
        <svg class="size-11 -rotate-90" viewBox="0 0 44 44">
          <circle cx="22" cy="22" r="18" fill="none" stroke="currentColor" stroke-width="4" class="text-muted/60" />
          <circle
            cx="22"
            cy="22"
            r="18"
            fill="none"
            stroke="#10b981"
            stroke-width="4"
            stroke-linecap="round"
            :stroke-dasharray="ringCircumference"
            :stroke-dashoffset="ringOffset"
            class="transition-all duration-300"
          />
        </svg>
        <span class="absolute text-[10px] font-bold tabular-nums">{{ store.todayProgress }}%</span>
      </div>
      <div class="min-w-0">
        <div class="text-xs font-semibold truncate">
          {{ config?.title || '健康与习惯' }}
        </div>
        <div class="text-[10.5px] text-muted-foreground tabular-nums mt-0.5 truncate">
          今日 {{ store.todayCompletedCount }}/{{ store.habits.length }}
        </div>
      </div>
    </div>

    <button
      v-if="nextPending"
      type="button"
      class="h-7 px-2.5 rounded-full text-[11px] font-medium shrink-0 inline-flex items-center gap-1 transition-all active:scale-95 cursor-pointer"
      :class="
        store.isChecked(nextPending.id)
          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
          : 'bg-emerald-500 text-white hover:bg-emerald-600'
      "
      @click.stop="store.toggleCheck(nextPending.id)"
    >
      <Check class="size-3" />
      <span class="max-w-[5.5rem] truncate">
        {{ store.isChecked(nextPending.id) ? '全部完成' : nextPending.name }}
      </span>
    </button>
  </div>

  <!-- 2x2 iOS 打卡卡片 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="openHabits"
  >
    <div
      class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-emerald-500 to-teal-500 text-white flex items-center justify-between shrink-0"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="text-xs font-semibold truncate">{{ config?.title || '健康与习惯' }}</span>
        <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-white/20 tabular-nums font-medium">
          {{ store.todayCompletedCount }}/{{ store.habits.length }}
        </span>
      </div>
      <Plus class="size-3.5 opacity-85 shrink-0" />
    </div>

    <div class="flex-1 min-h-0 p-2.5 flex flex-col justify-around gap-1 overflow-hidden">
      <div
        v-if="store.habits.length === 0"
        class="h-full flex items-center justify-center text-xs text-muted-foreground"
      >
        点击添加第一个习惯
      </div>
      <button
        v-for="h in store.habits.slice(0, 4)"
        :key="h.id"
        type="button"
        class="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-xl hover:bg-muted/60 active:scale-[0.985] transition-all cursor-pointer text-left"
        @click.stop="store.toggleCheck(h.id)"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="size-4.5 rounded-full flex items-center justify-center shrink-0 transition-all border"
            :style="
              store.isChecked(h.id)
                ? { backgroundColor: h.color, borderColor: h.color, color: '#ffffff' }
                : { borderColor: h.color }
            "
          >
            <Check v-if="store.isChecked(h.id)" class="size-2.5 stroke-[3]" />
          </span>
          <span
            class="text-xs font-medium truncate transition-opacity"
            :class="store.isChecked(h.id) ? 'line-through opacity-55' : ''"
          >
            {{ h.name }}
          </span>
        </div>
        <span
          v-if="computeHabitStreak(h.records) > 0"
          class="inline-flex items-center gap-0.5 text-[10px] font-semibold tabular-nums text-amber-500 shrink-0"
        >
          <Flame class="size-3" />
          {{ computeHabitStreak(h.records) }}
        </span>
      </button>
    </div>
  </div>

  <!-- 4x2 进度环 + 7 天打卡热力矩阵 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="openHabits"
  >
    <div
      class="zen-widget-header h-9 px-4 bg-gradient-to-r from-emerald-500 to-teal-500 text-white flex items-center justify-between shrink-0"
    >
      <div class="flex items-center gap-2">
        <span class="text-xs font-semibold">{{ config?.title || '健康与习惯' }}</span>
        <span class="text-[10px] px-1.5 py-0.5 rounded-full bg-white/20 tabular-nums font-medium">
          今日 {{ store.todayCompletedCount }}/{{ store.habits.length }} · {{ store.todayProgress }}%
        </span>
      </div>
      <span class="text-[10px] text-white/80">近 7 天记录</span>
    </div>

    <div class="flex-1 min-h-0 p-3 flex flex-col justify-around gap-1.5 overflow-hidden">
      <div
        v-for="h in store.habits.slice(0, 4)"
        :key="h.id"
        class="flex items-center justify-between gap-3 px-1.5 py-0.5 rounded-xl hover:bg-muted/50 transition-colors"
      >
        <button
          type="button"
          class="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
          @click.stop="store.toggleCheck(h.id)"
        >
          <span
            class="size-4.5 rounded-full flex items-center justify-center shrink-0 border transition-all"
            :style="
              store.isChecked(h.id)
                ? { backgroundColor: h.color, borderColor: h.color, color: '#ffffff' }
                : { borderColor: h.color }
            "
          >
            <Check v-if="store.isChecked(h.id)" class="size-2.5 stroke-[3]" />
          </span>
          <span class="text-xs font-medium truncate">{{ h.name }}</span>
        </button>

        <div class="flex items-center gap-1 shrink-0">
          <button
            v-for="dk in last7Days"
            :key="dk"
            type="button"
            class="size-4 rounded-[5px] transition-transform hover:scale-110 cursor-pointer"
            :style="
              h.records.includes(dk)
                ? { backgroundColor: h.color }
                : undefined
            "
            :class="h.records.includes(dk) ? '' : 'bg-muted/80'"
            :title="dk"
            @click.stop="store.toggleCheck(h.id, dk)"
          />
        </div>
      </div>
    </div>
  </div>
</template>
