<script setup lang="ts">
import { ref, computed } from 'vue';
import { Home, TrendingUp } from 'lucide-vue-next';

defineProps<{ active?: boolean }>();

const activeTab = ref<'mortgage' | 'compound'>('mortgage');

const loanWan = ref('100');
const loanYears = ref('30');
const annualRate = ref('3.1');

const mortgage = computed(() => {
  const P = Math.max(1, Number(loanWan.value) || 0) * 10000;
  const n = Math.max(1, Math.min(40, Math.round(Number(loanYears.value) || 30))) * 12;
  const rawRateStr = String(annualRate.value ?? '').trim();
  const parsedRate = rawRateStr === '' ? 3.1 : Number(rawRateStr);
  const safeAnnual = Number.isFinite(parsedRate) ? Math.max(0, Math.min(30, parsedRate)) : 3.1;
  const r = safeAnnual / 100 / 12;

  const emi = r === 0 ? P / n : (P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  const emiTotal = emi * n;
  const emiInterest = emiTotal - P;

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
  <!-- Full-Viewport Balanced 2-Column Mortgage & Compound Studio -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[340px_1fr] xl:grid-cols-[380px_1fr] gap-5">
      <!-- Left: Mode Switcher & Parameter Inputs -->
      <section
        class="rounded-3xl p-6 border flex flex-col gap-5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="grid grid-cols-2 gap-1 p-1 rounded-full bg-foreground/[0.06]">
          <button
            type="button"
            class="h-8 rounded-full text-xs inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            :class="activeTab === 'mortgage' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="activeTab = 'mortgage'"
          >
            <Home class="size-3.5" />
            <span>房贷对比</span>
          </button>
          <button
            type="button"
            class="h-8 rounded-full text-xs inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            :class="activeTab === 'compound' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="activeTab = 'compound'"
          >
            <TrendingUp class="size-3.5" />
            <span>复利定投</span>
          </button>
        </div>

        <template v-if="activeTab === 'mortgage'">
          <div class="space-y-4">
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">贷款总额（万元）</span>
              <input v-model="loanWan" type="number" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">贷款年限（年）</span>
              <input v-model="loanYears" type="number" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">年利率（%）</span>
              <input v-model="annualRate" type="number" step="0.05" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
          </div>
          <div class="mt-auto rounded-2xl p-4 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-medium leading-relaxed tabular-nums">
            等额本金比等额本息总计少支付利息约 <strong>¥{{ fmtYuan(mortgage.savedInterest) }}</strong>
          </div>
        </template>

        <template v-else>
          <div class="space-y-4">
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">初始本金 (¥)</span>
              <input v-model="initPrincipal" type="number" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">每月定投 (¥)</span>
              <input v-model="monthlyDeposit" type="number" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">预期年化收益 (%)</span>
              <input v-model="expectedRate" type="number" step="0.5" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
            <label class="block space-y-1.5">
              <span class="text-[11px] text-muted-foreground">投资年限 (年)</span>
              <input v-model="investYears" type="number" class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text" />
            </label>
          </div>
        </template>
      </section>

      <!-- Right: Full-Height Results & Chart -->
      <section
        class="rounded-3xl p-6 border flex flex-col gap-5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <template v-if="activeTab === 'mortgage'">
          <h2 class="text-sm font-semibold text-foreground m-0">还款方案实时对比</h2>
          <div class="flex-1 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="rounded-3xl p-6 bg-foreground/[0.04] border flex flex-col justify-between gap-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <div class="space-y-2">
                <div class="text-xs font-semibold text-blue-500">等额本息（每月固定）</div>
                <div class="text-3xl sm:text-4xl font-bold font-mono tabular-nums text-foreground">
                  ¥{{ fmtYuan(mortgage.emi) }}
                  <span class="text-xs font-sans font-normal text-muted-foreground">/ 月</span>
                </div>
              </div>
              <div class="text-xs text-muted-foreground space-y-2 tabular-nums pt-4 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
                <div class="flex justify-between"><span>累计总利息</span><strong class="font-mono text-foreground">¥{{ fmtYuan(mortgage.emiInterest) }}</strong></div>
                <div class="flex justify-between"><span>本息合计</span><strong class="font-mono text-foreground">¥{{ fmtYuan(mortgage.emiTotal) }}</strong></div>
              </div>
            </div>

            <div class="rounded-3xl p-6 bg-foreground/[0.04] border flex flex-col justify-between gap-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <div class="space-y-2">
                <div class="text-xs font-semibold text-emerald-500">等额本金（逐月递减）</div>
                <div class="text-3xl sm:text-4xl font-bold font-mono tabular-nums text-foreground">
                  ¥{{ fmtYuan(mortgage.epFirst) }}
                  <span class="text-xs font-sans font-normal text-muted-foreground">首月</span>
                </div>
              </div>
              <div class="text-xs text-muted-foreground space-y-2 tabular-nums pt-4 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
                <div class="flex justify-between"><span>每月递减</span><strong class="font-mono text-foreground">¥{{ mortgage.epDecrement.toFixed(2) }}</strong></div>
                <div class="flex justify-between"><span>末月月供</span><strong class="font-mono text-foreground">¥{{ fmtYuan(mortgage.epLast) }}</strong></div>
                <div class="flex justify-between"><span>累计总利息</span><strong class="font-mono text-emerald-500">¥{{ fmtYuan(mortgage.epInterest) }}</strong></div>
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5 shrink-0">
            <div class="rounded-2xl p-4 bg-foreground/[0.04]">
              <div class="text-[11px] text-muted-foreground">期末总资产</div>
              <div class="text-2xl font-bold font-mono tabular-nums mt-1 text-amber-500">¥{{ fmtYuan(compound.total) }}</div>
            </div>
            <div class="rounded-2xl p-4 bg-foreground/[0.04]">
              <div class="text-[11px] text-muted-foreground">累计投入本金</div>
              <div class="text-2xl font-bold font-mono tabular-nums mt-1 text-foreground">¥{{ fmtYuan(compound.invested) }}</div>
            </div>
            <div class="rounded-2xl p-4 bg-foreground/[0.04]">
              <div class="text-[11px] text-muted-foreground">复利总收益</div>
              <div class="text-2xl font-bold font-mono tabular-nums mt-1 text-emerald-500">+¥{{ fmtYuan(compound.profit) }}</div>
            </div>
          </div>

          <div class="flex-1 min-h-[220px] rounded-2xl p-5 bg-foreground/[0.035] border flex flex-col gap-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="flex items-center justify-between text-xs shrink-0">
              <span class="font-semibold text-foreground">年度资产复利增长趋势</span>
              <span class="text-[11px] text-muted-foreground">深蓝：累计本金 · 琥珀：复利收益</span>
            </div>
            <div class="flex-1 flex items-end gap-1.5 pt-2 overflow-x-auto">
              <div
                v-for="pt in compound.yearlyPoints"
                :key="pt.year"
                class="flex-1 min-w-[14px] h-full flex flex-col justify-end items-center gap-1"
                :title="`第 ${pt.year} 年：总资产 ¥${fmtYuan(pt.total)}（本金 ¥${fmtYuan(pt.principal)}）`"
              >
                <div
                  class="w-full rounded-t-md bg-amber-400/85 overflow-hidden flex flex-col justify-end transition-all"
                  :style="{ height: `${Math.max(5, (pt.total / compound.maxVal) * 100)}%` }"
                >
                  <div
                    class="w-full bg-indigo-500/85"
                    :style="{ height: `${Math.round((pt.principal / Math.max(1, pt.total)) * 100)}%` }"
                  />
                </div>
                <span class="text-[9.5px] font-mono text-muted-foreground tabular-nums">{{ pt.year }}</span>
              </div>
            </div>
          </div>
        </template>
      </section>
    </div>
  </div>
</template>
