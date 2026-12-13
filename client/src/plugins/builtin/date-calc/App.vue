<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { CalendarRange, CalendarPlus, Leaf } from 'lucide-vue-next';
import { getLunarInfo } from '@/utils/lunar';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'diff' | 'offset' | 'solar'>('diff');
const mobileSidebarOpen = ref(false);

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

function fmtYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseYmd(s: string): Date | null {
  const m = s.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

const today = new Date();
const nextYear = new Date(today.getFullYear() + 1, 0, 1);

// 1. Date Diff
const startDateStr = ref(fmtYmd(today));
const endDateStr = ref(fmtYmd(nextYear));

const diffStats = computed(() => {
  const a = parseYmd(startDateStr.value);
  const b = parseYmd(endDateStr.value);
  if (!a || !b) return null;
  const minD = a <= b ? a : b;
  const maxD = a <= b ? b : a;
  const totalDays = Math.round((maxD.getTime() - minD.getTime()) / 86400000);
  let workdays = 0;
  let weekends = 0;
  const cur = new Date(minD);
  const limit = Math.min(totalDays, 36500);
  for (let i = 0; i < limit; i++) {
    const dow = cur.getDay();
    if (dow === 0 || dow === 6) weekends++;
    else workdays++;
    cur.setDate(cur.getDate() + 1);
  }
  return {
    totalDays,
    weeks: (totalDays / 7).toFixed(1),
    workdays,
    weekends,
  };
});

// 2. Date Offset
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

// 3. 24 Solar Terms
const SOLAR_TERMS = [
  { season: '春', color: '#10b981', terms: ['立春 · 2/4', '雨水 · 2/19', '惊蛰 · 3/5', '春分 · 3/20', '清明 · 4/5', '谷雨 · 4/20'] },
  { season: '夏', color: '#f59e0b', terms: ['立夏 · 5/5', '小满 · 5/21', '芒种 · 6/5', '夏至 · 6/21', '小暑 · 7/7', '大暑 · 7/22'] },
  { season: '秋', color: '#f97316', terms: ['立秋 · 8/7', '处暑 · 8/23', '白露 · 9/7', '秋分 · 9/23', '寒露 · 10/8', '霜降 · 10/23'] },
  { season: '冬', color: '#38bdf8', terms: ['立冬 · 11/7', '小雪 · 11/22', '大雪 · 12/7', '冬至 · 12/22', '小寒 · 1/5', '大寒 · 1/20'] },
];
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
          :class="activeTab === 'diff' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'diff'; mobileSidebarOpen = false"
        >
          <CalendarRange class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">日期间隔与工作日</div>
            <div class="text-[10.5px] opacity-70 truncate">自动剔除周末</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'offset' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'offset'; mobileSidebarOpen = false"
        >
          <CalendarPlus class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">±N 天日期推算</div>
            <div class="text-[10.5px] opacity-70 truncate">同步换算农历星期</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'solar' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'solar'; mobileSidebarOpen = false"
        >
          <Leaf class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">二十四节气</div>
            <div class="text-[10.5px] opacity-70 truncate">四季农时速查</div>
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
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- 1. Date Diff -->
      <div v-if="activeTab === 'diff'" class="max-w-2xl mx-auto space-y-5">
        <h2 class="text-lg font-semibold">日期间隔与工作日计算</h2>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">开始日期 (YYYY-MM-DD)</label>
            <input v-model="startDateStr" type="text" class="w-full h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">结束日期 (YYYY-MM-DD)</label>
            <input v-model="endDateStr" type="text" class="w-full h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
        </div>

        <div v-if="diffStats" class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">相隔总天数</div>
            <div class="text-2xl font-bold tabular-nums mt-1 text-red-500">{{ diffStats.totalDays }}</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">折合周数</div>
            <div class="text-2xl font-bold tabular-nums mt-1">{{ diffStats.weeks }}</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">工作日</div>
            <div class="text-2xl font-bold tabular-nums mt-1 text-emerald-500">{{ diffStats.workdays }}</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">周末天数</div>
            <div class="text-2xl font-bold tabular-nums mt-1 text-sky-500">{{ diffStats.weekends }}</div>
          </div>
        </div>
      </div>

      <!-- 2. Date Offset -->
      <div v-else-if="activeTab === 'offset'" class="max-w-2xl mx-auto space-y-5">
        <h2 class="text-lg font-semibold">±N 天目标日期推算</h2>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">基准日期 (YYYY-MM-DD)</label>
            <input v-model="baseDateStr" type="text" class="w-full h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">增减天数（负数为往前推）</label>
            <input v-model="offsetDays" type="number" class="w-full h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
        </div>

        <div class="flex flex-wrap gap-1.5">
          <button v-for="d in [-30, 7, 30, 100, 180, 365]" :key="d" type="button" class="h-7 px-3 rounded-full bg-muted/60 hover:bg-muted text-xs font-mono cursor-pointer" @click="offsetDays = String(d)">
            {{ d > 0 ? `+${d}天` : `${d}天` }}
          </button>
        </div>

        <div v-if="offsetResult" class="rounded-3xl p-6 bg-muted/35 border border-border/50 text-center space-y-1.5">
          <div class="text-xs text-muted-foreground">推算目标日期</div>
          <div class="text-3xl font-bold font-mono tabular-nums">{{ offsetResult.ymd }}</div>
          <div class="text-sm text-primary font-medium">
            {{ offsetResult.weekday }} · 农历{{ offsetResult.lunar }}
          </div>
        </div>
      </div>

      <!-- 3. 24 Solar Terms -->
      <div v-else class="max-w-3xl mx-auto space-y-4">
        <h2 class="text-lg font-semibold">全年二十四节气速查</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div v-for="group in SOLAR_TERMS" :key="group.season" class="rounded-2xl p-4 bg-muted/30 border border-border/50 space-y-2.5">
            <div class="flex items-center gap-2">
              <span class="size-6 rounded-full text-white text-xs font-bold flex items-center justify-center" :style="{ backgroundColor: group.color }">
                {{ group.season }}
              </span>
              <span class="text-xs font-semibold">{{ group.season }}季六节气</span>
            </div>
            <div class="grid grid-cols-2 gap-1.5">
              <div v-for="t in group.terms" :key="t" class="px-2.5 py-1.5 rounded-xl bg-background/70 text-xs font-medium">
                {{ t }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
