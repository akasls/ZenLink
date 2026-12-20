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

const TOOL_GROUPS: Array<{
  label: string;
  items: Array<{ id: CalcToolId; label: string; icon: any }>;
}> = [
  {
    label: '日常计算',
    items: [
      { id: 'calculator', label: '标准计算器', icon: Calculator },
      { id: 'converter', label: '单位与汇率', icon: ArrowLeftRight },
      { id: 'date-calc', label: '日期推算', icon: CalendarRange },
    ],
  },
  {
    label: '财务估算',
    items: [
      { id: 'finance-calc', label: '理财与房贷', icon: Landmark },
      { id: 'salary-tax', label: '薪资个税估算', icon: Wallet },
      { id: 'split-bill', label: 'AA 分账', icon: Users },
    ],
  },
];

const FLAT_TOOLS = TOOL_GROUPS.flatMap((g) => g.items);

function parseToolId(raw: string | null): CalcToolId {
  if (raw && FLAT_TOOLS.some((t) => t.id === raw)) return raw as CalcToolId;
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
  <div class="flex-1 min-h-0 h-full flex flex-col md:flex-row overflow-hidden select-none">
    <!-- Mobile Only: Single 1-Row Scrollable Chip Bar -->
    <nav
      class="md:hidden px-3 py-2 border-b flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
      aria-label="计算工具导航"
    >
      <button
        v-for="item in FLAT_TOOLS"
        :key="item.id"
        type="button"
        class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer"
        :class="
          activeTool === item.id
            ? 'bg-primary text-primary-foreground font-medium shadow-xs'
            : 'bg-foreground/[0.06] text-foreground/80'
        "
        @click="activeTool = item.id"
      >
        <component :is="item.icon" class="size-3.5 shrink-0" />
        <span>{{ item.label }}</span>
      </button>
    </nav>

    <!-- Desktop Left Grouped Studio Rail (Zero Top Horizontal Tabs!) -->
    <aside
      class="hidden md:flex w-[184px] shrink-0 border-r flex-col p-3 gap-4 overflow-y-auto scrollbar-none"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
      aria-label="计算工具侧栏"
    >
      <div v-for="group in TOOL_GROUPS" :key="group.label" class="space-y-1">
        <div class="px-2.5 pb-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground/75">
          {{ group.label }}
        </div>
        <button
          v-for="item in group.items"
          :key="item.id"
          type="button"
          class="w-full h-9 px-2.5 rounded-xl text-xs flex items-center gap-2.5 transition-all cursor-pointer text-left"
          :class="
            activeTool === item.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'text-foreground/80 hover:bg-foreground/[0.06] hover:text-foreground'
          "
          @click="activeTool = item.id"
        >
          <component :is="item.icon" class="size-4 shrink-0" :class="activeTool === item.id ? '' : 'opacity-70'" />
          <span class="truncate">{{ item.label }}</span>
        </button>
      </div>
    </aside>

    <!-- Content Stage -->
    <div class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive :max="6">
        <CalculatorCore v-if="activeTool === 'calculator'" :active="props.active" />
        <Converter v-else-if="activeTool === 'converter'" :active="props.active" />
        <DateCalc v-else-if="activeTool === 'date-calc'" :active="props.active" />
        <FinanceCalc v-else-if="activeTool === 'finance-calc'" :active="props.active" />
        <SalaryTax v-else-if="activeTool === 'salary-tax'" :active="props.active" />
        <SplitBill v-else :active="props.active" />
      </KeepAlive>
    </div>
  </div>
</template>
