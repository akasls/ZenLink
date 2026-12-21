<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Clock, Grid3x3, Target, Plus, Trash2 } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { useAuthStore } from '@/stores/auth';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

interface CustomGoal {
  id: string;
  title: string;
  progress: number;
  color: string;
}

const GOAL_COLORS = ['#8b5cf6', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899'];

const authStore = useAuthStore();
const { now } = useClockTick(false);
const newGoalTitle = ref('');

function getGoalsKey() {
  return authStore.isLoggedIn ? 'zl_life_goals_v1' : 'zl_life_goals_guest_v1';
}

function loadGoals(): CustomGoal[] {
  try {
    const raw = localStorage.getItem(getGoalsKey());
    if (!raw) {
      return [
        { id: 'g-1', title: '年度深度阅读计划', progress: 45, color: '#8b5cf6' },
        { id: 'g-2', title: '年度运动健身目标', progress: 60, color: '#10b981' },
      ];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const goals = ref<CustomGoal[]>(loadGoals());

function persistGoals() {
  try {
    localStorage.setItem(getGoalsKey(), JSON.stringify(goals.value));
  } catch {}
}

watch(
  () => authStore.isLoggedIn,
  () => {
    goals.value = loadGoals();
  }
);

function addGoal() {
  const title = newGoalTitle.value.trim();
  if (!title) return;
  goals.value.unshift({
    id: `g-${Date.now()}`,
    title,
    progress: 0,
    color: GOAL_COLORS[goals.value.length % GOAL_COLORS.length],
  });
  newGoalTitle.value = '';
  persistGoals();
  toast.success('已添加目标');
}

function updateGoalProgress(id: string, val: number) {
  const g = goals.value.find((item) => item.id === id);
  if (!g) return;
  g.progress = Math.max(0, Math.min(100, Math.round(val)));
  persistGoals();
}

function deleteGoal(id: string) {
  goals.value = goals.value.filter((item) => item.id !== id);
  persistGoals();
}

const stats = computed(() => {
  const d = now.value;
  const year = d.getFullYear();
  const startOfDay = new Date(year, d.getMonth(), d.getDate()).getTime();
  const dayPct = ((d.getTime() - startOfDay) / 86400000) * 100;
  const remainHours = Math.max(0, Math.ceil((86400000 - (d.getTime() - startOfDay)) / 3600000));

  const dow = (d.getDay() + 6) % 7;
  const startOfWeek = new Date(year, d.getMonth(), d.getDate() - dow).getTime();
  const weekPct = ((d.getTime() - startOfWeek) / (7 * 86400000)) * 100;

  const startOfMonth = new Date(year, d.getMonth(), 1).getTime();
  const nextMonth = new Date(year, d.getMonth() + 1, 1).getTime();
  const monthPct = ((d.getTime() - startOfMonth) / (nextMonth - startOfMonth)) * 100;

  const qIdx = Math.floor(d.getMonth() / 3);
  const startOfQuarter = new Date(year, qIdx * 3, 1).getTime();
  const nextQuarter = new Date(year, qIdx * 3 + 3, 1).getTime();
  const quarterPct = ((d.getTime() - startOfQuarter) / (nextQuarter - startOfQuarter)) * 100;

  const startOfYear = new Date(year, 0, 1).getTime();
  const nextYear = new Date(year + 1, 0, 1).getTime();
  const totalDays = Math.round((nextYear - startOfYear) / 86400000);
  const dayOfYear = Math.floor((d.getTime() - startOfYear) / 86400000) + 1;
  const yearPct = ((d.getTime() - startOfYear) / (nextYear - startOfYear)) * 100;

  return {
    year,
    totalDays,
    dayOfYear,
    remainDays: Math.max(0, totalDays - dayOfYear),
    cards: [
      { id: 'day', title: '今日已过', pct: dayPct, sub: `今日剩余约 ${remainHours} 小时`, color: '#38bdf8' },
      { id: 'week', title: '本周已过', pct: weekPct, sub: `本周第 ${dow + 1} 天`, color: '#34d399' },
      { id: 'month', title: `${d.getMonth() + 1} 月已过`, pct: monthPct, sub: `本月第 ${d.getDate()} 天`, color: '#f59e0b' },
      { id: 'quarter', title: `第 ${qIdx + 1} 季度`, pct: quarterPct, sub: `${year} Q${qIdx + 1}`, color: '#ec4899' },
      { id: 'year', title: `${year} 全年进度`, pct: yearPct, sub: `第 ${dayOfYear} / ${totalDays} 天 · 剩余 ${Math.max(0, totalDays - dayOfYear)} 天`, color: '#8b5cf6' },
    ],
  };
});
</script>

<template>
  <!-- Full-Viewport Balanced 2-Column Time & Goals Dashboard -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1.15fr_1fr] gap-5">
      <!-- Left Column: Time Progress + 365-Day Year Dot Matrix -->
      <section class="flex flex-col gap-5">
        <div
          class="rounded-3xl p-5 sm:p-6 border space-y-3.5"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-baseline justify-between gap-2">
            <div class="flex items-center gap-2">
              <Clock class="size-4 text-primary" />
              <h2 class="text-sm font-semibold m-0">{{ stats.year }} 时光进度</h2>
            </div>
            <span class="text-[11px] text-muted-foreground tabular-nums">
              第 {{ stats.dayOfYear }} 天 · 余 {{ stats.remainDays }} 天
            </span>
          </div>

          <div class="space-y-3">
            <div
              v-for="card in stats.cards"
              :key="card.id"
              class="rounded-2xl p-3.5 bg-foreground/[0.035] border space-y-2"
              :style="{ borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-baseline justify-between gap-2">
                <div>
                  <div class="text-xs font-semibold">{{ card.title }}</div>
                  <div class="text-[10.5px] text-muted-foreground mt-0.5">{{ card.sub }}</div>
                </div>
                <span class="text-lg font-bold font-mono tabular-nums" :style="{ color: card.color }">
                  {{ card.pct.toFixed(2) }}%
                </span>
              </div>
              <div class="h-2 rounded-full bg-foreground/[0.08] overflow-hidden">
                <div
                  class="h-full rounded-full transition-all duration-500"
                  :style="{ width: `${Math.min(100, Math.max(0, card.pct))}%`, backgroundColor: card.color }"
                />
              </div>
            </div>
          </div>
        </div>

        <div
          class="flex-1 rounded-3xl p-5 sm:p-6 border space-y-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-baseline justify-between gap-2">
            <div class="flex items-center gap-2">
              <Grid3x3 class="size-4 text-violet-500" />
              <h3 class="text-xs font-semibold m-0">{{ stats.year }} 年度点阵</h3>
            </div>
            <span class="text-xs font-mono font-semibold tabular-nums text-violet-500">
              {{ ((stats.dayOfYear / stats.totalDays) * 100).toFixed(1) }}%
            </span>
          </div>

          <div class="grid grid-cols-[repeat(auto-fill,minmax(10px,1fr))] gap-1">
            <span
              v-for="day in stats.totalDays"
              :key="day"
              class="aspect-square rounded-full transition-transform hover:scale-125"
              :class="
                day < stats.dayOfYear
                  ? 'bg-violet-500/85'
                  : day === stats.dayOfYear
                    ? 'bg-amber-400 ring-2 ring-amber-400/40 animate-pulse'
                    : 'bg-muted-foreground/20'
              "
              :title="`第 ${day} 天`"
            />
          </div>
        </div>
      </section>

      <!-- Right Column: Custom Goals & Milestones -->
      <section
        class="rounded-3xl p-5 sm:p-6 border flex flex-col gap-4"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between shrink-0">
          <div class="flex items-center gap-2">
            <Target class="size-4 text-primary" />
            <h2 class="text-sm font-semibold m-0">自定义目标进度</h2>
          </div>
          <span class="text-[11px] font-mono text-muted-foreground tabular-nums">{{ goals.length }} 项</span>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <input
            v-model="newGoalTitle"
            type="text"
            placeholder="输入年度或阶段里程碑目标..."
            class="flex-1 min-w-0 h-9 px-3.5 rounded-xl bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/30 select-text"
            @keydown.enter="addGoal"
          />
          <button
            type="button"
            class="h-9 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer hover:opacity-92 transition-all"
            @click="addGoal"
          >
            <Plus class="size-3.5" />添加
          </button>
        </div>

        <div v-if="goals.length === 0" class="flex-1 py-12 flex items-center justify-center text-xs text-muted-foreground">
          暂无自定义目标，上方输入即可创建
        </div>
        <div v-else class="flex-1 overflow-y-auto scrollbar-none space-y-3 pr-0.5">
          <div
            v-for="g in goals"
            :key="g.id"
            class="rounded-2xl p-4 bg-foreground/[0.035] border space-y-3"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold truncate">{{ g.title }}</span>
              <div class="flex items-center gap-2 shrink-0">
                <span class="text-xs font-mono font-bold tabular-nums" :style="{ color: g.color }">
                  {{ g.progress }}%
                </span>
                <button
                  type="button"
                  class="size-6 rounded-lg flex items-center justify-center text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                  @click="deleteGoal(g.id)"
                >
                  <Trash2 class="size-3.5" />
                </button>
              </div>
            </div>
            <Slider
              :model-value="[g.progress]"
              :min="0"
              :max="100"
              :step="1"
              @update:model-value="(v) => updateGoalProgress(g.id, v?.[0] ?? 0)"
            />
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
