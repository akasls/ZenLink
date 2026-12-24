<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Check, Flame, HeartPulse, Droplets, Plus } from 'lucide-vue-next';
import { useHabitsStore, computeHabitStreak, getRecentDateKeys, getTodayKey } from '@/stores/habits';
import { useAuthStore } from '@/stores/auth';
import { useClockTick } from '@/composables/useClockTick';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
}>();

const store = useHabitsStore();
const authStore = useAuthStore();
const { now } = useClockTick(false);
const dayTickKey = computed(() => `${now.value.getFullYear()}-${now.value.getMonth()}-${now.value.getDate()}`);
const today = computed(() => {
  void dayTickKey.value;
  return getTodayKey();
});
const last7Days = computed(() => {
  void dayTickKey.value;
  return getRecentDateKeys(7);
});

const waterIntake = ref(0);
const waterGoal = ref(2000);

function waterKey() {
  return authStore.isLoggedIn ? 'zl_water_v1' : 'zl_water_guest_v1';
}

function loadWater() {
  try {
    const raw = localStorage.getItem(waterKey());
    if (!raw) {
      waterIntake.value = 0;
      waterGoal.value = 2000;
      return;
    }
    const parsed = JSON.parse(raw);
    waterGoal.value = Math.max(500, Math.min(8000, Number(parsed?.goal) || 2000));
    waterIntake.value = parsed?.date === getTodayKey() ? Number(parsed?.intake) || 0 : 0;
  } catch {
    waterIntake.value = 0;
  }
}

function quickDrink250() {
  try {
    const key = waterKey();
    const raw = localStorage.getItem(key);
    let parsed: Record<string, any> = {};
    if (raw) {
      try {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object' && !Array.isArray(p)) parsed = p;
      } catch {}
    }
    const isToday = parsed?.date === getTodayKey();
    const nextIntake = (isToday ? Number(parsed?.intake) || 0 : 0) + 250;
    const goal = Math.max(500, Math.min(8000, Number(parsed?.goal) || 2000));
    const logs = isToday && Array.isArray(parsed?.logs) ? parsed.logs : [];
    const time = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    logs.unshift({ time, ml: 250 });
    localStorage.setItem(key, JSON.stringify({ date: getTodayKey(), intake: nextIntake, goal, logs: logs.slice(0, 20) }));
    waterIntake.value = nextIntake;
    waterGoal.value = goal;
    window.dispatchEvent(new CustomEvent('zenlink:water-updated'));
    toast.success('已补充水分 +250ml');
  } catch {}
}

watch(() => authStore.isLoggedIn, loadWater);
onMounted(() => {
  loadWater();
  window.addEventListener('zenlink:water-updated', loadWater);
});
onUnmounted(() => {
  window.removeEventListener('zenlink:water-updated', loadWater);
});

const smCirc = 2 * Math.PI * 16;
const smOffset = computed(() => smCirc - (store.todayProgress / 100) * smCirc);

const lgCirc = 2 * Math.PI * 26;
const lgOffset = computed(() => lgCirc - (store.todayProgress / 100) * lgCirc);

const nextPending = computed(() =>
  store.habits.find((h) => !h.records.includes(today.value)) || store.habits[0] || null
);

const bestStreak = computed(() =>
  store.habits.reduce((max, h) => Math.max(max, computeHabitStreak(h.records)), 0)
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
      <div class="relative size-10 shrink-0 flex items-center justify-center">
        <svg class="size-10 -rotate-90" viewBox="0 0 40 40">
          <circle cx="20" cy="20" r="16" fill="none" stroke="currentColor" stroke-width="3.5" class="text-foreground/10" />
          <circle
            cx="20"
            cy="20"
            r="16"
            fill="none"
            stroke="#10b981"
            stroke-width="3.5"
            stroke-linecap="round"
            :stroke-dasharray="smCirc"
            :stroke-dashoffset="smOffset"
            class="transition-all duration-300"
          />
        </svg>
        <span class="absolute text-[9.5px] font-bold tabular-nums text-foreground">{{ store.todayProgress }}%</span>
      </div>
      <div class="min-w-0">
        <div class="text-xs font-semibold text-foreground truncate">{{ config?.title || '健康与习惯' }}</div>
        <div class="text-[10.5px] text-muted-foreground tabular-nums mt-0.5 truncate">
          今日 {{ store.todayCompletedCount }}/{{ store.habits.length }} · {{ waterIntake }}ml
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
          : 'bg-foreground/[0.08] hover:bg-foreground/[0.14] text-foreground'
      "
      @click.stop="store.toggleCheck(nextPending.id)"
    >
      <Check class="size-3" />
      <span class="max-w-[5rem] truncate">
        {{ store.isChecked(nextPending.id) ? '已完成' : nextPending.name }}
      </span>
    </button>
  </div>

  <!-- 2x2 统一原生磨砂顶栏（告别突兀大色块彩顶） -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="openHabits"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
          <HeartPulse class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '健康与习惯' }}</span>
      </div>
      <span class="text-[10.5px] font-mono tabular-nums text-muted-foreground shrink-0">
        {{ store.todayCompletedCount }}/{{ store.habits.length }}
      </span>
    </div>

    <div class="flex-1 min-h-0 p-2.5 flex flex-col gap-2 overflow-hidden">
      <!-- 紧凑进度条 -->
      <div class="space-y-1 shrink-0 px-0.5">
        <div class="flex items-center justify-between text-[10px] text-muted-foreground tabular-nums">
          <span>今日完成度</span>
          <span class="font-mono font-semibold text-foreground">{{ store.todayProgress }}%</span>
        </div>
        <div class="h-1.5 rounded-full bg-foreground/[0.08] overflow-hidden">
          <div
            class="h-full rounded-full bg-emerald-500 transition-all duration-300"
            :style="{ width: `${store.todayProgress}%` }"
          />
        </div>
      </div>

      <!-- 习惯快捷打卡列表 -->
      <div class="flex-1 min-h-0 flex flex-col justify-start gap-1 overflow-hidden">
        <div v-if="store.habits.length === 0" class="flex-1 flex items-center justify-center text-[11px] text-muted-foreground">
          点击添加第一个习惯
        </div>
        <button
          v-for="h in store.habits.slice(0, 3)"
          :key="h.id"
          type="button"
          class="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.08] active:scale-[0.985] transition-all cursor-pointer text-left"
          @click.stop="store.toggleCheck(h.id)"
        >
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class="size-3.5 rounded-full flex items-center justify-center shrink-0 transition-all border-[1.5px]"
              :style="
                store.isChecked(h.id)
                  ? { backgroundColor: h.color, borderColor: h.color, color: '#ffffff' }
                  : { borderColor: h.color }
              "
            >
              <Check v-if="store.isChecked(h.id)" class="size-2.5 stroke-[3]" />
            </span>
            <span
              class="text-[11px] font-medium text-foreground truncate"
              :class="store.isChecked(h.id) ? 'line-through opacity-50' : ''"
            >
              {{ h.name }}
            </span>
          </div>
          <span
            v-if="computeHabitStreak(h.records) > 0"
            class="inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold tabular-nums text-amber-500 shrink-0"
          >
            <Flame class="size-2.5" />
            {{ computeHabitStreak(h.records) }}
          </span>
        </button>
      </div>
    </div>
  </div>

  <!-- 4x2 统一原生顶栏 + 圆环概览 + 饮水快捷 + 7日点阵 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="openHabits"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
          <HeartPulse class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '健康与习惯' }}</span>
      </div>
      <div class="flex items-center gap-2 text-[10.5px] text-muted-foreground tabular-nums shrink-0">
        <button
          type="button"
          class="h-6 px-2 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground inline-flex items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer"
          title="快捷记录喝水 250ml"
          @click.stop="quickDrink250"
        >
          <Droplets class="size-2.5 text-sky-500" />
          <span>{{ waterIntake }}ml</span>
          <Plus class="size-2.5 opacity-70" />
        </button>
        <span class="hidden sm:inline-flex items-center gap-0.5 font-mono">
          <Flame class="size-2.5 text-amber-500" />{{ bestStreak }}天
        </span>
      </div>
    </div>

    <div class="flex-1 min-h-0 p-3 flex items-stretch gap-3 overflow-hidden">
      <!-- 左侧：圆环概览 -->
      <div class="w-24 shrink-0 flex flex-col items-center justify-center border-r pr-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="relative size-16 flex items-center justify-center">
          <svg class="size-16 -rotate-90" viewBox="0 0 64 64">
            <circle cx="32" cy="32" r="26" fill="none" stroke="currentColor" stroke-width="5.5" class="text-foreground/10" />
            <circle
              cx="32"
              cy="32"
              r="26"
              fill="none"
              stroke="#10b981"
              stroke-width="5.5"
              stroke-linecap="round"
              :stroke-dasharray="lgCirc"
              :stroke-dashoffset="lgOffset"
              class="transition-all duration-300"
            />
          </svg>
          <div class="absolute flex flex-col items-center leading-none">
            <span class="text-sm font-bold tabular-nums text-foreground">{{ store.todayProgress }}%</span>
            <span class="text-[9px] text-muted-foreground mt-0.5">已完成</span>
          </div>
        </div>
      </div>

      <!-- 右侧：习惯 7 日点阵 -->
      <div class="flex-1 min-w-0 flex flex-col justify-center gap-1.5 overflow-hidden">
        <div v-if="store.habits.length === 0" class="text-center text-xs text-muted-foreground">
          点击添加你的每日健康与习惯
        </div>
        <button
          v-for="h in store.habits.slice(0, 3)"
          :key="h.id"
          type="button"
          class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
          @click.stop="store.toggleCheck(h.id)"
        >
          <div class="flex items-center gap-2 min-w-0">
            <span
              class="size-3.5 rounded-full flex items-center justify-center shrink-0 border-[1.5px]"
              :style="
                store.isChecked(h.id)
                  ? { backgroundColor: h.color, borderColor: h.color, color: '#ffffff' }
                  : { borderColor: h.color }
              "
            >
              <Check v-if="store.isChecked(h.id)" class="size-2.5 stroke-[3]" />
            </span>
            <span class="text-xs font-medium text-foreground truncate" :class="store.isChecked(h.id) ? 'opacity-55 line-through' : ''">{{ h.name }}</span>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <span
              v-for="dk in last7Days"
              :key="dk"
              class="size-2 rounded-full transition-colors"
              :style="{
                backgroundColor: h.records.includes(dk) ? h.color : 'hsl(var(--foreground) / 0.14)',
              }"
            />
          </div>
        </button>
      </div>
    </div>
  </div>
</template>
