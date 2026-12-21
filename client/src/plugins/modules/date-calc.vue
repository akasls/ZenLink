<script setup lang="ts">
import { ref, computed } from 'vue';
import { CalendarRange, CalendarPlus, Leaf } from 'lucide-vue-next';
import { getLunarInfo } from '@/utils/lunar';

defineProps<{ active?: boolean }>();

const activeTab = ref<'diff' | 'offset' | 'solar'>('diff');

function fmtYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseYmd(s: string): Date | null {
  const m = s.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mon = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(y, mon - 1, day);
  if (Number.isNaN(d.getTime()) || d.getFullYear() !== y || d.getMonth() !== mon - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

const today = new Date();
const nextYear = new Date(today.getFullYear() + 1, 0, 1);

const startDateStr = ref(fmtYmd(today));
const endDateStr = ref(fmtYmd(nextYear));

const diffStats = computed(() => {
  const a = parseYmd(startDateStr.value);
  const b = parseYmd(endDateStr.value);
  if (!a || !b) return null;
  const minD = a <= b ? a : b;
  const maxD = a <= b ? b : a;
  const totalDays = Math.round((maxD.getTime() - minD.getTime()) / 86400000);
  const fullWeeks = Math.floor(totalDays / 7);
  const remDays = totalDays % 7;
  let weekends = fullWeeks * 2;
  const startDow = minD.getDay();
  for (let i = 0; i < remDays; i++) {
    const dow = (startDow + i) % 7;
    if (dow === 0 || dow === 6) weekends++;
  }
  const workdays = totalDays - weekends;
  return {
    totalDays,
    weeks: (totalDays / 7).toFixed(1),
    workdays,
    weekends,
  };
});

const baseDateStr = ref(fmtYmd(today));
const offsetDays = ref('100');

const offsetResult = computed(() => {
  const base = parseYmd(baseDateStr.value);
  const delta = Math.round(Number(offsetDays.value));
  if (!base || !Number.isFinite(delta)) return null;
  const target = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta);
  const lunar = getLunarInfo(target);
  return {
    ymd: fmtYmd(target),
    weekday: lunar.weekday,
    lunar: lunar.fullText,
  };
});

const SOLAR_TERMS = [
  { season: '春', color: '#10b981', terms: ['立春 · 2/4', '雨水 · 2/19', '惊蛰 · 3/5', '春分 · 3/20', '清明 · 4/5', '谷雨 · 4/20'] },
  { season: '夏', color: '#f59e0b', terms: ['立夏 · 5/5', '小满 · 5/21', '芒种 · 6/5', '夏至 · 6/21', '小暑 · 7/7', '大暑 · 7/22'] },
  { season: '秋', color: '#f97316', terms: ['立秋 · 8/7', '处暑 · 8/23', '白露 · 9/7', '秋分 · 9/23', '寒露 · 10/8', '霜降 · 10/23'] },
  { season: '冬', color: '#38bdf8', terms: ['立冬 · 11/7', '小雪 · 11/22', '大雪 · 12/7', '冬至 · 12/22', '小寒 · 1/5', '大寒 · 1/20'] },
];
</script>

<template>
  <!-- Full-Viewport Date Diff, Offset & 24 Solar Terms Workspace -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col gap-5">
      <!-- Mode Pills Bar -->
      <div class="flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div class="inline-flex items-center gap-1 p-1 rounded-full bg-foreground/[0.06]">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
            :class="activeTab === 'diff' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="activeTab = 'diff'"
          >
            <CalendarRange class="size-3.5 shrink-0" />
            <span>日期间隔</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
            :class="activeTab === 'offset' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="activeTab = 'offset'"
          >
            <CalendarPlus class="size-3.5 shrink-0" />
            <span>±N 天推算</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
            :class="activeTab === 'solar' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="activeTab = 'solar'"
          >
            <Leaf class="size-3.5 shrink-0" />
            <span>二十四节气</span>
          </button>
        </div>
        <span class="text-xs font-mono text-muted-foreground">今日 {{ fmtYmd(today) }}</span>
      </div>

      <!-- 1. Date Diff (2-Column) -->
      <div v-if="activeTab === 'diff'" class="flex-1 flex flex-col lg:grid lg:grid-cols-[1fr_1.2fr] gap-5">
        <section
          class="rounded-3xl p-6 border flex flex-col gap-5"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <h2 class="text-sm font-semibold text-foreground m-0">日期间隔与工作日计算</h2>
          <div class="space-y-4">
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">开始日期 (YYYY-MM-DD)</span>
              <input v-model="startDateStr" type="date" class="w-full h-11 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">结束日期 (YYYY-MM-DD)</span>
              <input v-model="endDateStr" type="date" class="w-full h-11 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
          </div>
          <div class="mt-auto text-xs text-muted-foreground">
            精确统计起止区间内的总天数、周数、自然工作日与双休日。
          </div>
        </section>

        <section
          class="rounded-3xl p-6 border flex flex-col justify-center"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div v-if="diffStats" class="grid grid-cols-2 gap-4">
            <div class="rounded-2xl p-5 bg-foreground/[0.04]">
              <div class="text-xs text-muted-foreground">相隔总天数</div>
              <div class="text-3xl sm:text-4xl font-bold font-mono tabular-nums mt-2 text-rose-500">{{ diffStats.totalDays }}</div>
            </div>
            <div class="rounded-2xl p-5 bg-foreground/[0.04]">
              <div class="text-xs text-muted-foreground">折合周数</div>
              <div class="text-3xl sm:text-4xl font-bold font-mono tabular-nums mt-2 text-foreground">{{ diffStats.weeks }}</div>
            </div>
            <div class="rounded-2xl p-5 bg-foreground/[0.04]">
              <div class="text-xs text-muted-foreground">自然工作日</div>
              <div class="text-3xl sm:text-4xl font-bold font-mono tabular-nums mt-2 text-emerald-500">{{ diffStats.workdays }}</div>
            </div>
            <div class="rounded-2xl p-5 bg-foreground/[0.04]">
              <div class="text-xs text-muted-foreground">周末天数</div>
              <div class="text-3xl sm:text-4xl font-bold font-mono tabular-nums mt-2 text-sky-500">{{ diffStats.weekends }}</div>
            </div>
          </div>
          <div v-else class="text-center text-xs text-muted-foreground py-12">
            请输入有效的起止日期
          </div>
        </section>
      </div>

      <!-- 2. Date Offset (2-Column) -->
      <div v-else-if="activeTab === 'offset'" class="flex-1 flex flex-col lg:grid lg:grid-cols-[1fr_1.2fr] gap-5">
        <section
          class="rounded-3xl p-6 border flex flex-col gap-5"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <h2 class="text-sm font-semibold text-foreground m-0">±N 天目标日期推算</h2>
          <div class="space-y-4">
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">基准日期</span>
              <input v-model="baseDateStr" type="date" class="w-full h-11 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">增减天数（负数为往前推）</span>
              <input v-model="offsetDays" type="number" class="w-full h-11 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="d in [-30, 7, 30, 100, 180, 365]"
              :key="d"
              type="button"
              class="h-8 px-3.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-mono cursor-pointer transition-colors"
              @click="offsetDays = String(d)"
            >
              {{ d > 0 ? `+${d}天` : `${d}天` }}
            </button>
          </div>
        </section>

        <section
          class="rounded-3xl p-6 sm:p-8 border flex flex-col items-center justify-center text-center gap-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <template v-if="offsetResult">
            <div class="text-xs text-muted-foreground">推算目标日期</div>
            <div class="text-4xl sm:text-5xl font-bold font-mono tabular-nums text-foreground">{{ offsetResult.ymd }}</div>
            <div class="px-4 py-1.5 rounded-full bg-primary/12 text-sm text-primary font-semibold">
              {{ offsetResult.weekday }} · 农历{{ offsetResult.lunar }}
            </div>
          </template>
          <div v-else class="text-xs text-muted-foreground">请输入有效的基准日期和偏移天数</div>
        </section>
      </div>

      <!-- 3. 24 Solar Terms (Full-Width 4-Column) -->
      <div v-else class="flex-1 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 content-start">
        <section
          v-for="group in SOLAR_TERMS"
          :key="group.season"
          class="rounded-3xl p-5 border space-y-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center gap-2.5">
            <span class="size-7 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0" :style="{ backgroundColor: group.color }">
              {{ group.season }}
            </span>
            <span class="text-sm font-semibold text-foreground">{{ group.season }}季六节气</span>
          </div>
          <div class="space-y-2">
            <div v-for="t in group.terms" :key="t" class="px-3.5 py-2.5 rounded-2xl bg-foreground/[0.04] text-xs font-medium text-foreground">
              {{ t }}
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
