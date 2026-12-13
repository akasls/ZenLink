<script setup lang="ts">
import { ref, computed } from 'vue';
import { Wallet, ShieldCheck, Percent } from 'lucide-vue-next';

defineProps<{ active?: boolean }>();

const grossMonthly = ref(18000);
const housingFundPct = ref(12); // 公积金比例 5%-12%
const socialPct = ref(10.5); // 养老8%+医疗2%+失业0.5%
const specialDeduction = ref(1500); // 专项附加扣除（租房/房贷/赡养等）
const monthsPerYear = ref(13);

// China annual comprehensive income tax brackets
const BRACKETS = [
  { max: 36000, rate: 0.03, quick: 0 },
  { max: 144000, rate: 0.1, quick: 2520 },
  { max: 300000, rate: 0.2, quick: 16920 },
  { max: 420000, rate: 0.25, quick: 31920 },
  { max: 660000, rate: 0.3, quick: 52920 },
  { max: 960000, rate: 0.35, quick: 85920 },
  { max: Infinity, rate: 0.45, quick: 181920 },
];

const summary = computed(() => {
  const gross = Math.max(0, Number(grossMonthly.value) || 0);
  const social = gross * (Math.max(0, Number(socialPct.value) || 0) / 100);
  const housing = gross * (Math.max(0, Number(housingFundPct.value) || 0) / 100);
  const spec = Math.max(0, Number(specialDeduction.value) || 0);

  const annualGross = gross * 12;
  const annualSocial = (social + housing) * 12;
  const annualTaxable = Math.max(0, annualGross - 60000 - annualSocial - spec * 12);

  const bracket = BRACKETS.find((b) => annualTaxable <= b.max) || BRACKETS[BRACKETS.length - 1];
  const annualTax = Math.max(0, annualTaxable * bracket.rate - bracket.quick);
  const avgMonthlyTax = annualTax / 12;
  const netMonthly = Math.max(0, gross - social - housing - avgMonthlyTax);

  const extraMonths = Math.max(0, (Number(monthsPerYear.value) || 12) - 12);
  const bonusGross = gross * extraMonths;
  // Separate annual bonus tax estimate (divide by 12 to find bracket)
  const bonusBracket = BRACKETS.find((b) => bonusGross <= b.max) || BRACKETS[0];
  const bonusTax = bonusGross > 0 ? Math.max(0, bonusGross * bonusBracket.rate - bonusBracket.quick / 12) : 0;
  const annualNetTotal = netMonthly * 12 + Math.max(0, bonusGross - bonusTax);
  const annualHousingBothSides = housing * 2 * 12;

  const pct = (v: number) => (gross > 0 ? Math.round((v / gross) * 100) : 0);

  return {
    gross,
    social,
    housing,
    avgMonthlyTax,
    netMonthly,
    annualTax,
    annualNetTotal,
    annualHousingBothSides,
    marginalRate: Math.round(bracket.rate * 100),
    netPct: pct(netMonthly),
    insPct: pct(social + housing),
    taxPct: pct(avgMonthlyTax),
  };
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6">
    <div class="max-w-3xl mx-auto space-y-5">
      <!-- Top Take-Home Hero -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div class="rounded-2xl border bg-emerald-500/10 border-emerald-500/30 p-4">
          <div class="text-xs text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1.5">
            <Wallet class="size-3.5" />
            <span>月均税后实发</span>
          </div>
          <div class="text-3xl font-bold font-mono tabular-nums text-foreground mt-1.5">
            ¥{{ Math.round(summary.netMonthly).toLocaleString() }}
          </div>
          <div class="text-[11px] text-muted-foreground mt-1">到手比例 {{ summary.netPct }}%</div>
        </div>

        <div class="rounded-2xl border bg-card/85 p-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
            <ShieldCheck class="size-3.5 text-sky-500" />
            <span>年税后总收入 ({{ monthsPerYear }} 薪)</span>
          </div>
          <div class="text-2xl font-bold font-mono tabular-nums text-foreground mt-1.5">
            ¥{{ Math.round(summary.annualNetTotal).toLocaleString() }}
          </div>
          <div class="text-[11px] text-muted-foreground mt-1">含双边公积金约 ¥{{ Math.round(summary.annualHousingBothSides).toLocaleString() }}/年</div>
        </div>

        <div class="rounded-2xl border bg-card/85 p-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
            <Percent class="size-3.5 text-amber-500" />
            <span>月均个税 / 边际税率</span>
          </div>
          <div class="text-2xl font-bold font-mono tabular-nums text-foreground mt-1.5">
            ¥{{ Math.round(summary.avgMonthlyTax).toLocaleString() }}
          </div>
          <div class="text-[11px] text-muted-foreground mt-1">适用综合税率 {{ summary.marginalRate }}%</div>
        </div>
      </div>

      <!-- Visual Breakdown Bar -->
      <div class="rounded-2xl border bg-card/85 p-4 space-y-2.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="text-xs font-semibold text-foreground">月薪去向构成</div>
        <div class="h-3 w-full rounded-full overflow-hidden flex bg-foreground/[0.08]">
          <div class="bg-emerald-500 transition-all duration-300" :style="{ width: `${summary.netPct}%` }" />
          <div class="bg-sky-500 transition-all duration-300" :style="{ width: `${summary.insPct}%` }" />
          <div class="bg-amber-500 transition-all duration-300" :style="{ width: `${summary.taxPct}%` }" />
        </div>
        <div class="flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground tabular-nums">
          <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full bg-emerald-500" />实发 ¥{{ Math.round(summary.netMonthly) }}</span>
          <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full bg-sky-500" />五险 ¥{{ Math.round(summary.social) }} + 公积金 ¥{{ Math.round(summary.housing) }}</span>
          <span class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full bg-amber-500" />个税 ¥{{ Math.round(summary.avgMonthlyTax) }}</span>
        </div>
      </div>

      <!-- Inputs Card -->
      <div class="rounded-2xl border bg-card/85 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <label class="space-y-1">
          <span class="text-xs text-muted-foreground">税前月薪 (元)</span>
          <input v-model.number="grossMonthly" type="number" step="1000" min="0" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
        </label>
        <label class="space-y-1">
          <span class="text-xs text-muted-foreground">公积金个人比例 (%)</span>
          <input v-model.number="housingFundPct" type="number" step="1" min="0" max="12" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
        </label>
        <label class="space-y-1">
          <span class="text-xs text-muted-foreground">五险个人合计 (%)</span>
          <input v-model.number="socialPct" type="number" step="0.5" min="0" max="20" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
        </label>
        <label class="space-y-1">
          <span class="text-xs text-muted-foreground">专项附加扣除 (元/月)</span>
          <input v-model.number="specialDeduction" type="number" step="500" min="0" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
        </label>
        <label class="space-y-1">
          <span class="text-xs text-muted-foreground">全年发薪月数</span>
          <input v-model.number="monthsPerYear" type="number" step="1" min="12" max="24" class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-sm text-foreground outline-none" />
        </label>
      </div>
    </div>
  </div>
</template>
