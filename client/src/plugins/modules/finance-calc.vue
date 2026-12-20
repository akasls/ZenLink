<script setup lang="ts">
import { ref, computed } from 'vue';
import { Home, TrendingUp } from 'lucide-vue-next';

defineProps<{ active?: boolean }>();

const activeTab = ref<'mortgage' | 'compound'>('mortgage');

// 1. Mortgage Calculator
const loanWan = ref('100'); // 万元
const loanYears = ref('30');
const annualRate = ref('3.1');

const mortgage = computed(() => {
  const P = Math.max(1, Number(loanWan.value) || 0) * 10000;
  const n = Math.max(1, Math.min(40, Math.round(Number(loanYears.value) || 30))) * 12;
  const rawRateStr = String(annualRate.value ?? '').trim();
  const parsedRate = rawRateStr === '' ? 3.1 : Number(rawRateStr);
  const safeAnnual = Number.isFinite(parsedRate) ? Math.max(0, Math.min(30, parsedRate)) : 3.1;
  const r = safeAnnual / 100 / 12;

  // 等额本息（0% 利率零利息快路径）
  const emi = r === 0 ? P / n : (P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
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
  <div class="h-full w-full flex flex-col overflow-hidden">
    <!-- In-Page iOS Segmented Top Switcher -->
    <div
      class="px-4 sm:px-6 py-2.5 border-b flex items-center justify-center shrink-0"
      :style="{ borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="inline-flex items-center gap-1 p-1 rounded-full bg-foreground/[0.06]">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="activeTab === 'mortgage' ? 'bg-primary text-primary-foreground font-semibold shadow-xs' : 'text-foreground/80 hover:text-foreground'"
          @click="activeTab = 'mortgage'"
        >
          <Home class="size-3.5 shrink-0" />
          <span>房贷月供对比</span>
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="activeTab === 'compound' ? 'bg-primary text-primary-foreground font-semibold shadow-xs' : 'text-foreground/80 hover:text-foreground'"
          @click="activeTab = 'compound'"
        >
          <TrendingUp class="size-3.5 shrink-0" />
          <span>复利定投测算</span>
        </button>
      </div>
    </div>

    <!-- Main Stage -->
    <main class="flex-1 min-h-0 min-w-0 overflow-y-auto p-4 sm:p-6">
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

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
          <div class="h-44 flex items-end gap-1 pt-2 overflow-x-auto">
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
