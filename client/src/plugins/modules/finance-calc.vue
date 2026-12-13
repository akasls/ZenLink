<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Home, TrendingUp } from 'lucide-vue-next';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'mortgage' | 'compound'>('mortgage');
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

// 1. Mortgage Calculator
const loanWan = ref('100'); // 万元
const loanYears = ref('30');
const annualRate = ref('3.1');

const mortgage = computed(() => {
  const P = Math.max(1, Number(loanWan.value) || 0) * 10000;
  const n = Math.max(1, Math.min(40, Math.round(Number(loanYears.value) || 30))) * 12;
  const r = Math.max(0.01, Number(annualRate.value) || 3.1) / 100 / 12;

  // 等额本息
  const pow = Math.pow(1 + r, n);
  const emi = (P * r * pow) / (pow - 1);
  const emiTotal = emi * n;
  const emiInterest = emiTotal - P;

  // 等额本金
  const monthlyPrincipal = P / n;
  const epFirst = monthlyPrincipal + P * r;
  const epLast = monthlyPrincipal + monthlyPrincipal * r;
  const epDecrement = monthlyPrincipal * r;
  const epInterest = ((n + 1) * P * r) / 2;
  const epTotal = P + epInterest;

  return {
    emi,
    emiInterest,
    emiTotal,
    epFirst,
    epLast,
    epDecrement,
    epInterest,
    epTotal,
    savedInterest: Math.max(0, emiInterest - epInterest),
  };
});

// 2. Compound Interest
const initPrincipal = ref('50000');
const monthlyDeposit = ref('3000');
const expectedRate = ref('6');
const investYears = ref('15');

const compound = computed(() => {
  const p0 = Math.max(0, Number(initPrincipal.value) || 0);
  const pm = Math.max(0, Number(monthlyDeposit.value) || 0);
  const r = Math.max(0, Number(expectedRate.value) || 0) / 100 / 12;
  const years = Math.max(1, Math.min(40, Math.round(Number(investYears.value) || 15)));

  const yearlyPoints: Array<{ year: number; principal: number; total: number }> = [];
  let balance = p0;
  let invested = p0;
  for (let y = 1; y <= years; y++) {
    for (let m = 0; m < 12; m++) {
      balance = balance * (1 + r) + pm;
      invested += pm;
    }
    yearlyPoints.push({ year: y, principal: invested, total: balance });
  }
  const final = yearlyPoints[yearlyPoints.length - 1] || { principal: p0, total: p0 };
  const maxVal = Math.max(1, final.total);
  return {
    invested: final.principal,
    total: final.total,
    profit: Math.max(0, final.total - final.principal),
    yearlyPoints,
    maxVal,
  };
});

function fmtYuan(n: number): string {
  return Math.round(n).toLocaleString('zh-CN');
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
          :class="activeTab === 'mortgage' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'mortgage'; mobileSidebarOpen = false"
        >
          <Home class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">房贷月供对比</div>
            <div class="text-[10.5px] opacity-70 truncate">等额本息 vs 等额本金</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'compound' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'compound'; mobileSidebarOpen = false"
        >
          <TrendingUp class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">复利定投测算</div>
            <div class="text-[10.5px] opacity-70 truncate">长期资产复利曲线</div>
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
      <!-- 1. Mortgage -->
      <div v-if="activeTab === 'mortgage'" class="max-w-3xl mx-auto space-y-5">
        <h2 class="text-lg font-semibold">房贷还款对比计算器</h2>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">贷款总额（万元）</label>
            <input v-model="loanWan" type="number" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">贷款年限（年）</label>
            <input v-model="loanYears" type="number" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">年利率（%）</label>
            <input v-model="annualRate" type="number" step="0.05" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="rounded-3xl p-5 bg-muted/35 border border-border/50 space-y-3">
            <div class="text-xs font-semibold text-blue-500">等额本息（每月固定）</div>
            <div class="text-3xl font-bold tabular-nums">
              ¥{{ fmtYuan(mortgage.emi) }} <span class="text-xs font-normal text-muted-foreground">/ 月</span>
            </div>
            <div class="text-xs text-muted-foreground space-y-1 tabular-nums pt-2 border-t border-border/40">
              <div class="flex justify-between"><span>累计总利息</span><strong class="text-foreground">¥{{ fmtYuan(mortgage.emiInterest) }}</strong></div>
              <div class="flex justify-between"><span>本息合计</span><strong class="text-foreground">¥{{ fmtYuan(mortgage.emiTotal) }}</strong></div>
            </div>
          </div>

          <div class="rounded-3xl p-5 bg-muted/35 border border-border/50 space-y-3">
            <div class="text-xs font-semibold text-emerald-500">等额本金（逐月递减）</div>
            <div class="text-3xl font-bold tabular-nums">
              ¥{{ fmtYuan(mortgage.epFirst) }} <span class="text-xs font-normal text-muted-foreground">首月</span>
            </div>
            <div class="text-xs text-muted-foreground space-y-1 tabular-nums pt-2 border-t border-border/40">
              <div class="flex justify-between"><span>每月递减</span><strong class="text-foreground">¥{{ mortgage.epDecrement.toFixed(2) }}</strong></div>
              <div class="flex justify-between"><span>末月月供</span><strong class="text-foreground">¥{{ fmtYuan(mortgage.epLast) }}</strong></div>
              <div class="flex justify-between"><span>累计总利息</span><strong class="text-emerald-500">¥{{ fmtYuan(mortgage.epInterest) }}</strong></div>
            </div>
          </div>
        </div>

        <div class="rounded-2xl px-4 py-3 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-medium tabular-nums">
          等额本金比等额本息总计少支付利息约 <strong>¥{{ fmtYuan(mortgage.savedInterest) }}</strong>
        </div>
      </div>

      <!-- 2. Compound -->
      <div v-else class="max-w-3xl mx-auto space-y-5">
        <h2 class="text-lg font-semibold">复利定投增长测算</h2>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">初始本金 (¥)</label>
            <input v-model="initPrincipal" type="number" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">每月定投 (¥)</label>
            <input v-model="monthlyDeposit" type="number" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">年化收益 (%)</label>
            <input v-model="expectedRate" type="number" step="0.5" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">投资年限 (年)</label>
            <input v-model="investYears" type="number" class="w-full h-10 px-3 rounded-xl bg-muted/40 border border-border/60 font-mono text-sm outline-none" />
          </div>
        </div>

        <div class="grid grid-cols-3 gap-3">
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">期末总资产</div>
            <div class="text-xl font-bold tabular-nums mt-1 text-amber-500">¥{{ fmtYuan(compound.total) }}</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">累计投入本金</div>
            <div class="text-xl font-bold tabular-nums mt-1">¥{{ fmtYuan(compound.invested) }}</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">复利总收益</div>
            <div class="text-xl font-bold tabular-nums mt-1 text-emerald-500">+¥{{ fmtYuan(compound.profit) }}</div>
          </div>
        </div>

        <!-- Bar Chart -->
        <div class="rounded-3xl p-5 bg-muted/30 border border-border/50 space-y-3">
          <div class="flex items-center justify-between text-xs">
            <span class="font-semibold">年度资产复利增长趋势</span>
            <span class="text-[11px] text-muted-foreground">深色：累计本金 · 暖色：复利收益</span>
          </div>
          <div class="h-44 flex items-end gap-1.5 pt-2">
            <div
              v-for="pt in compound.yearlyPoints"
              :key="pt.year"
              class="flex-1 h-full flex flex-col justify-end items-center gap-1 group"
              :title="`第 ${pt.year} 年：总资产 ¥${fmtYuan(pt.total)}（本金 ¥${fmtYuan(pt.principal)}）`"
            >
              <div
                class="w-full rounded-t-md bg-amber-400/85 overflow-hidden flex flex-col justify-end transition-all"
                :style="{ height: `${Math.max(4, (pt.total / compound.maxVal) * 100)}%` }"
              >
                <div
                  class="w-full bg-indigo-500/85"
                  :style="{ height: `${Math.round((pt.principal / Math.max(1, pt.total)) * 100)}%` }"
                />
              </div>
              <span class="text-[9px] text-muted-foreground tabular-nums">{{ pt.year }}</span>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
