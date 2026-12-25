<script setup lang="ts">
import { ref, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { Calculator, ArrowLeftRight, Landmark, Wallet, Users, CalendarRange } from 'lucide-vue-next';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const CalculatorCore = defineAsyncComponent(() => import('@/plugins/modules/calculator-core.vue'));
const Converter = defineAsyncComponent(() => import('@/plugins/modules/converter.vue'));
const DateCalc = defineAsyncComponent(() => import('@/plugins/modules/date-calc.vue'));
const FinanceCalc = defineAsyncComponent(() => import('@/plugins/modules/finance-calc.vue'));
const SalaryTax = defineAsyncComponent(() => import('@/plugins/modules/salary-tax.vue'));
const SplitBill = defineAsyncComponent(() => import('@/plugins/modules/split-bill.vue'));

type CalcToolId = 'calculator' | 'converter' | 'date-calc' | 'finance-calc' | 'salary-tax' | 'split-bill';
const STORAGE_KEY = 'zl_suite_tool_calculator';

const TOOLS: Array<{ id: CalcToolId; label: string; shortLabel: string; icon: any }> = [
  { id: 'calculator', label: '标准计算', shortLabel: '计算', icon: Calculator },
  { id: 'converter', label: '单位汇率', shortLabel: '换算', icon: ArrowLeftRight },
  { id: 'date-calc', label: '日期推算', shortLabel: '日期', icon: CalendarRange },
  { id: 'finance-calc', label: '房贷复利', shortLabel: '理财', icon: Landmark },
  { id: 'salary-tax', label: '薪资个税', shortLabel: '个税', icon: Wallet },
  { id: 'split-bill', label: 'AA 分账', shortLabel: '分账', icon: Users },
];

function parseToolId(raw: string | null): CalcToolId {
  if (raw && TOOLS.some((t) => t.id === raw)) return raw as CalcToolId;
  return 'calculator';
}

function loadInitialTool(): CalcToolId {
  try {
    return parseToolId(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'calculator';
  }
}

const activeTool = ref<CalcToolId>(loadInitialTool());

watch(activeTool, (id) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
});

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'calculator' || !detail.toolId) return;
  activeTool.value = parseToolId(detail.toolId);
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Single Frosted-Glass Top Pill Bar -->
    <header
      class="px-4 sm:px-6 py-2.5 border-b flex items-center justify-between gap-3 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="grid grid-cols-6 sm:inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] w-full sm:w-auto max-w-full overflow-x-auto scrollbar-none shrink-0"
        role="tablist"
        aria-label="计算与换算导航"
      >
        <button
          v-for="tab in TOOLS"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTool === tab.id"
          class="h-7 px-1.5 sm:px-3 rounded-full text-[11px] sm:text-xs inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
          :class="
            activeTool === tab.id
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="activeTool = tab.id"
        >
          <component :is="tab.icon" class="size-3.5 hidden sm:block shrink-0" />
          <span class="sm:hidden">{{ tab.shortLabel }}</span>
          <span class="hidden sm:inline">{{ tab.label }}</span>
        </button>
      </div>

      <span class="hidden lg:inline text-[11px] text-muted-foreground shrink-0">
        支持键盘数字与运算符直接输入
      </span>
    </header>

    <main class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <CalculatorCore v-if="activeTool === 'calculator'" :active="props.active" />
        <Converter v-else-if="activeTool === 'converter'" :active="props.active" />
        <DateCalc v-else-if="activeTool === 'date-calc'" :active="props.active" />
        <FinanceCalc v-else-if="activeTool === 'finance-calc'" :active="props.active" />
        <SalaryTax v-else-if="activeTool === 'salary-tax'" :active="props.active" />
        <SplitBill v-else :active="props.active" />
      </KeepAlive>
    </main>
  </div>
</template>
