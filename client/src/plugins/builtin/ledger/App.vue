<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  Plus,
  Trash2,
  TrendingDown,
  TrendingUp,
  PiggyBank,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
  X,
  Receipt,
} from 'lucide-vue-next';
import {
  useLedgerStore,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  getLocalDateKey,
  getLocalMonthKey,
  type LedgerEntry,
  type LedgerType,
} from '@/stores/ledger';
import { toast } from '@/components/ui/sonner';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import DateTimePicker from '@/components/DateTimePicker.vue';

const props = defineProps<{ active?: boolean }>();

const store = useLedgerStore();

// Selected month (YYYY-MM) for browsing current & historical months
const selectedMonth = ref(getLocalMonthKey());
const filterType = ref<'all' | LedgerType>('all');
const filterCategory = ref('');
const searchQuery = ref('');
const mobileFormOpen = ref(false);
const budgetPopoverOpen = ref(false);

const amountInputRef = ref<HTMLInputElement | null>(null);
const formType = ref<LedgerType>('expense');
const formAmount = ref('');
const formCategory = ref(EXPENSE_CATEGORIES[0].id);
const formNote = ref('');
const formDate = ref(getLocalDateKey());
const budgetInput = ref(String(store.budget));

const BUDGET_PRESETS = [2000, 3000, 5000, 8000];
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

watch(
  () => store.budget,
  (val) => {
    budgetInput.value = String(val);
  }
);

function focusQuickForm() {
  mobileFormOpen.value = true;
  nextTick(() => {
    amountInputRef.value?.focus();
    amountInputRef.value?.select();
  });
}

function consumePendingCreate() {
  try {
    if (sessionStorage.getItem('zl_ledger_pending_create') === '1') {
      sessionStorage.removeItem('zl_ledger_pending_create');
      focusQuickForm();
    }
  } catch {}
}

function handleExternalCreate() {
  try {
    sessionStorage.removeItem('zl_ledger_pending_create');
  } catch {}
  focusQuickForm();
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      consumePendingCreate();
    }
  },
  { immediate: true }
);

onMounted(() => {
  consumePendingCreate();
  window.addEventListener('zenlink:ledger-create', handleExternalCreate);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:ledger-create', handleExternalCreate);
});

const isCurrentMonth = computed(() => selectedMonth.value === store.currentMonth);

const selectedMonthLabel = computed(() => {
  const [y, m] = selectedMonth.value.split('-');
  return `${y}年${Number(m)}月`;
});

function shiftMonth(delta: number) {
  const [y, m] = selectedMonth.value.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  selectedMonth.value = getLocalMonthKey(d);
  filterCategory.value = '';
}

function resetToCurrentMonth() {
  selectedMonth.value = store.currentMonth;
  filterCategory.value = '';
}

const activeCategories = computed(() =>
  formType.value === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES
);

const monthEntries = computed(() => store.getEntriesForMonth(selectedMonth.value));

const monthExpense = computed(() =>
  monthEntries.value.filter((e) => e.type === 'expense').reduce((s, e) => s + e.amount, 0)
);

const monthIncome = computed(() =>
  monthEntries.value.filter((e) => e.type === 'income').reduce((s, e) => s + e.amount, 0)
);

const monthBalance = computed(() => monthIncome.value - monthExpense.value);
const monthExpenseCount = computed(() => monthEntries.value.filter((e) => e.type === 'expense').length);
const monthIncomeCount = computed(() => monthEntries.value.filter((e) => e.type === 'income').length);

const monthBudgetPct = computed(() => {
  if (store.budget <= 0) return 0;
  return Math.min(100, Math.round((monthExpense.value / store.budget) * 100));
});

const budgetRemaining = computed(() => store.budget - monthExpense.value);

const avgDailyExpense = computed(() => {
  if (monthExpense.value <= 0) return 0;
  const now = new Date();
  const [y, m] = selectedMonth.value.split('-').map(Number);
  const days = isCurrentMonth.value
    ? Math.max(1, now.getDate())
    : new Date(y, m, 0).getDate();
  return monthExpense.value / days;
});

function getCategoryColor(type: LedgerType, category: string): string {
  const list = type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;
  return list.find((c) => c.id === category)?.color || '#64748b';
}

const categoryBreakdown = computed(() => {
  const map = new Map<string, number>();
  for (const e of monthEntries.value) {
    if (e.type !== 'expense') continue;
    map.set(e.category, (map.get(e.category) || 0) + e.amount);
  }
  const total = monthExpense.value || 1;
  return Array.from(map.entries())
    .map(([name, amount]) => ({
      name,
      amount,
      pct: Math.round((amount / total) * 100),
      ratio: amount / total,
      color: getCategoryColor('expense', name),
    }))
    .sort((a, b) => b.amount - a.amount);
});

// SVG Donut Ring segments (radius = 44 -> circumference ≈ 276.46)
const RING_CIRCUMFERENCE = 2 * Math.PI * 44;
const donutSegments = computed(() => {
  let offset = 0;
  return categoryBreakdown.value.map((c) => {
    const len = Math.max(0, c.ratio * RING_CIRCUMFERENCE);
    const seg = {
      name: c.name,
      color: c.color,
      dashArray: `${Math.max(0, len - 1.5)} ${RING_CIRCUMFERENCE}`,
      dashOffset: -offset,
    };
    offset += len;
    return seg;
  });
});

const filteredEntries = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return monthEntries.value.filter((e) => {
    if (filterType.value !== 'all' && e.type !== filterType.value) return false;
    if (filterCategory.value && e.category !== filterCategory.value) return false;
    if (q) {
      const hay = `${e.category} ${e.note} ${e.date}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

interface DateGroup {
  date: string;
  label: string;
  expense: number;
  income: number;
  items: LedgerEntry[];
}

function formatDateHeading(dateStr: string): string {
  const today = getLocalDateKey();
  const yest = getLocalDateKey(new Date(Date.now() - 86400_000));
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const md = `${m}月${d}日`;
  if (dateStr === today) return `今天 · ${md}`;
  if (dateStr === yest) return `昨天 · ${md}`;
  return `${md} · ${WEEKDAYS[dt.getDay()] || ''}`;
}

const groupedEntries = computed<DateGroup[]>(() => {
  const map = new Map<string, DateGroup>();
  for (const item of filteredEntries.value) {
    let g = map.get(item.date);
    if (!g) {
      g = {
        date: item.date,
        label: formatDateHeading(item.date),
        expense: 0,
        income: 0,
        items: [],
      };
      map.set(item.date, g);
    }
    g.items.push(item);
    if (item.type === 'expense') g.expense += item.amount;
    else g.income += item.amount;
  }
  return Array.from(map.values());
});

function switchFormType(t: LedgerType) {
  formType.value = t;
  formCategory.value = t === 'expense' ? EXPENSE_CATEGORIES[0].id : INCOME_CATEGORIES[0].id;
}

function toggleCategoryFilter(catName: string) {
  if (filterCategory.value === catName) {
    filterCategory.value = '';
  } else {
    filterCategory.value = catName;
    filterType.value = 'expense';
  }
}

function submitEntry() {
  const num = Number(formAmount.value);
  if (!Number.isFinite(num) || num <= 0) {
    toast.error('请输入大于 0 的金额');
    amountInputRef.value?.focus();
    return;
  }
  const normalizedDate = (formDate.value || '').trim() || getLocalDateKey();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
    toast.error('请选择有效日期（YYYY-MM-DD）');
    return;
  }
  store.addEntry({
    type: formType.value,
    amount: num,
    category: formCategory.value,
    note: formNote.value,
    date: normalizedDate,
  });
  const entryMonth = normalizedDate.slice(0, 7);
  if (entryMonth && entryMonth !== selectedMonth.value) {
    selectedMonth.value = entryMonth;
  }
  formAmount.value = '';
  formNote.value = '';
  mobileFormOpen.value = false;
  toast.success('已记一笔');
}

function saveBudget(val?: number) {
  const n = typeof val === 'number' ? val : Number(budgetInput.value);
  if (!Number.isFinite(n) || n < 0) return;
  store.setBudget(n);
  budgetInput.value = String(Math.round(n));
  budgetPopoverOpen.value = false;
  toast.success('月度预算已更新');
}

function escapeCsvCell(raw: string): string {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function exportCsv() {
  if (monthEntries.value.length === 0) {
    toast.info('当前月份暂无记录可导出');
    return;
  }
  const rows = [
    ['日期', '类型', '分类', '金额', '备注'],
    ...monthEntries.value.map((e) => [
      e.date,
      e.type === 'expense' ? '支出' : '收入',
      e.category,
      e.amount.toFixed(2),
      e.note || '',
    ]),
  ];
  const csv = '\uFEFF' + rows.map((r) => r.map((c) => escapeCsvCell(String(c))).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zenlink-ledger-${selectedMonth.value}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success(`已导出 ${selectedMonthLabel.value} 账单`);
}

function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Unified Clean Top Bar: Month Switcher Left + Budget & Export Right -->
    <header
      class="px-3.5 sm:px-5 py-2.5 border-b flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div class="flex items-center gap-1.5 shrink-0">
        <div class="inline-flex items-center rounded-full bg-foreground/[0.06] p-0.5 shrink-0">
          <button
            type="button"
            class="size-7 rounded-full hover:bg-background/80 text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer transition-colors"
            title="上个月"
            aria-label="上个月"
            @click="shiftMonth(-1)"
          >
            <ChevronLeft class="size-3.5" />
          </button>
          <span class="px-1.5 sm:px-2.5 text-xs font-semibold text-foreground tabular-nums whitespace-nowrap">
            {{ selectedMonthLabel }}
          </span>
          <button
            type="button"
            class="size-7 rounded-full hover:bg-background/80 text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer transition-colors"
            title="下个月"
            aria-label="下个月"
            @click="shiftMonth(1)"
          >
            <ChevronRight class="size-3.5" />
          </button>
        </div>

        <button
          v-if="!isCurrentMonth"
          type="button"
          class="h-7 px-2.5 rounded-full bg-primary/12 hover:bg-primary/20 text-primary text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors"
          @click="resetToCurrentMonth"
        >
          回本月
        </button>
      </div>

      <div class="flex items-center gap-1.5 shrink-0 ml-auto">
        <Popover v-model:open="budgetPopoverOpen">
          <PopoverTrigger as-child>
            <button
              type="button"
              class="h-7 px-2 sm:px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs text-foreground/85 inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              title="设置月度预算"
            >
              <SlidersHorizontal class="size-3 text-muted-foreground shrink-0" />
              <span class="hidden sm:inline text-muted-foreground">预算</span>
              <span class="font-mono tabular-nums font-medium">¥{{ store.budget.toLocaleString('zh-CN') }}</span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" class="w-64 p-3.5 space-y-3">
            <div class="text-xs font-semibold text-foreground">月度支出预算 (¥)</div>
            <div class="flex items-center gap-1.5">
              <input
                v-model="budgetInput"
                type="number"
                min="0"
                class="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-muted/60 text-xs tabular-nums outline-none focus:ring-2 focus:ring-primary/35"
                @keydown.enter="saveBudget()"
              />
              <button
                type="button"
                class="h-8 px-3 rounded-xl bg-primary text-primary-foreground text-xs font-medium cursor-pointer shrink-0"
                @click="saveBudget()"
              >
                保存
              </button>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <button
                v-for="p in BUDGET_PRESETS"
                :key="p"
                type="button"
                class="h-6 px-2.5 rounded-full text-[11px] font-mono tabular-nums cursor-pointer transition-colors"
                :class="store.budget === p ? 'bg-primary text-primary-foreground font-medium' : 'bg-muted/70 text-muted-foreground hover:text-foreground'"
                @click="saveBudget(p)"
              >
                ¥{{ p }}
              </button>
            </div>
          </PopoverContent>
        </Popover>

        <button
          type="button"
          class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs text-foreground/85 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
          title="导出本月 CSV 账单"
          @click="exportCsv"
        >
          <Download class="size-3 text-muted-foreground" />
          <span class="hidden sm:inline">导出</span>
        </button>

        <button
          type="button"
          class="lg:hidden h-7 px-3 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer shadow-xs active:scale-95 transition-all"
          @click="mobileFormOpen = !mobileFormOpen"
        >
          <Plus class="size-3.5" />
          <span>{{ mobileFormOpen ? '收起' : '记一笔' }}</span>
        </button>
      </div>
    </header>

    <!-- Full-Window Balanced 2-Column Finance Workspace -->
    <main class="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden p-4 sm:p-5">
      <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[360px_1fr] xl:grid-cols-[390px_1fr] 2xl:grid-cols-[420px_1fr] gap-4 sm:gap-5">
        <!-- Left Column: Always-Ready Quick Entry + Expense Breakdown Ring -->
        <aside class="min-h-0 flex flex-col gap-4 lg:overflow-y-auto scrollbar-none">
          <!-- 1. Quick Record Card (Always visible on desktop, collapsible on mobile) -->
          <section
            class="rounded-2xl border p-4 space-y-3.5 shrink-0"
            :class="mobileFormOpen ? 'block' : 'hidden lg:block'"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-foreground">快速记一笔</span>
              <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]">
                <button
                  type="button"
                  class="h-6 px-3 rounded-full text-[11px] font-medium transition-all cursor-pointer"
                  :class="formType === 'expense' ? 'bg-rose-500 text-white shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                  @click="switchFormType('expense')"
                >
                  支出
                </button>
                <button
                  type="button"
                  class="h-6 px-3 rounded-full text-[11px] font-medium transition-all cursor-pointer"
                  :class="formType === 'income' ? 'bg-emerald-500 text-white shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                  @click="switchFormType('income')"
                >
                  收入
                </button>
              </div>
            </div>

            <!-- Crisp Amount Field -->
            <div class="relative flex items-center">
              <span
                class="absolute left-3.5 text-lg font-bold select-none pointer-events-none"
                :class="formType === 'expense' ? 'text-rose-500' : 'text-emerald-500'"
              >
                ¥
              </span>
              <input
                ref="amountInputRef"
                v-model="formAmount"
                type="number"
                step="0.01"
                inputmode="decimal"
                placeholder="0.00"
                aria-label="金额"
                class="w-full h-11 pl-9 pr-3.5 rounded-xl bg-foreground/[0.05] focus:bg-foreground/[0.08] text-xl font-bold tabular-nums text-foreground placeholder:text-muted-foreground/45 outline-none focus:ring-2 focus:ring-primary/35 transition-all select-text"
                @keydown.enter="submitEntry"
              />
            </div>

            <!-- Compact Category Grid -->
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="cat in activeCategories"
                :key="cat.id"
                type="button"
                class="h-8 px-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer truncate"
                :class="
                  formCategory === cat.id
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-foreground/[0.045] text-foreground/85 hover:bg-foreground/[0.09]'
                "
                @click="formCategory = cat.id"
              >
                <span
                  class="size-2 rounded-full shrink-0"
                  :style="{ backgroundColor: formCategory === cat.id ? 'currentColor' : cat.color }"
                />
                <span class="truncate">{{ cat.id }}</span>
              </button>
            </div>

            <!-- Note + Date Row -->
            <div class="grid grid-cols-[1fr_132px] gap-2">
              <input
                v-model="formNote"
                type="text"
                maxlength="40"
                placeholder="备注（如：午饭、地铁）"
                aria-label="备注"
                class="min-w-0 h-9 px-3 rounded-xl bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:ring-2 focus:ring-primary/35 select-text"
                @keydown.enter="submitEntry"
              />
              <DateTimePicker
                v-model="formDate"
                mode="date"
                :clearable="false"
                placeholder="日期"
                trigger-class="w-full h-9 rounded-xl bg-foreground/[0.05] border-0 text-[11px] font-mono px-2.5"
              />
            </div>

            <button
              type="button"
              class="w-full h-9 rounded-xl bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs active:scale-[0.99] transition-all"
              @click="submitEntry"
            >
              <Plus class="size-3.5" />
              <span>{{ formType === 'expense' ? '记录支出' : '记录收入' }}</span>
            </button>
          </section>

          <!-- 2. Expense Category Ring & Breakdown Card -->
          <section
            class="rounded-2xl border p-4 space-y-3.5 lg:flex-1 lg:min-h-0 flex flex-col shrink-0 lg:shrink"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center justify-between gap-2 shrink-0">
              <span class="text-xs font-semibold text-foreground">支出构成</span>
              <button
                v-if="filterCategory"
                type="button"
                class="text-[11px] text-primary hover:underline cursor-pointer"
                @click="filterCategory = ''"
              >
                清除筛选
              </button>
              <span v-else class="text-[11px] text-muted-foreground tabular-nums">
                {{ categoryBreakdown.length }} 类
              </span>
            </div>

            <div class="flex items-center gap-4 shrink-0">
              <!-- Lightweight SVG Donut Chart -->
              <div class="relative size-24 shrink-0 flex items-center justify-center">
                <svg viewBox="0 0 120 120" class="size-full -rotate-90">
                  <circle
                    cx="60"
                    cy="60"
                    r="44"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="13"
                    class="text-foreground/[0.07]"
                  />
                  <circle
                    v-for="seg in donutSegments"
                    :key="seg.name"
                    cx="60"
                    cy="60"
                    r="44"
                    fill="none"
                    :stroke="seg.color"
                    stroke-width="13"
                    stroke-linecap="butt"
                    :stroke-dasharray="seg.dashArray"
                    :stroke-dashoffset="seg.dashOffset"
                    class="transition-all duration-300"
                    :opacity="filterCategory && filterCategory !== seg.name ? 0.3 : 1"
                  />
                </svg>
                <div class="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
                  <span class="text-[10px] text-muted-foreground leading-none">
                    {{ categoryBreakdown[0]?.name || '支出' }}
                  </span>
                  <span class="text-xs font-bold tabular-nums text-foreground mt-1 leading-none">
                    {{ categoryBreakdown[0] ? `${categoryBreakdown[0].pct}%` : '0%' }}
                  </span>
                </div>
              </div>

              <!-- Top Categories Quick Legend -->
              <div v-if="categoryBreakdown.length > 0" class="flex-1 min-w-0 space-y-2 overflow-y-auto max-h-36 pr-0.5">
                <button
                  v-for="c in categoryBreakdown"
                  :key="c.name"
                  type="button"
                  class="w-full text-left space-y-1 rounded-lg px-1.5 py-1 transition-colors cursor-pointer"
                  :class="filterCategory === c.name ? 'bg-primary/10' : 'hover:bg-foreground/[0.04]'"
                  @click="toggleCategoryFilter(c.name)"
                >
                  <div class="flex items-center justify-between gap-2 text-xs">
                    <span class="flex items-center gap-1.5 min-w-0">
                      <span class="size-2 rounded-full shrink-0" :style="{ backgroundColor: c.color }" />
                      <span class="font-medium text-foreground/90 truncate">{{ c.name }}</span>
                    </span>
                    <span class="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                      ¥{{ fmtMoney(c.amount) }} · {{ c.pct }}%
                    </span>
                  </div>
                  <div class="h-1 rounded-full bg-foreground/[0.07] overflow-hidden">
                    <div class="h-full rounded-full transition-all duration-300" :style="{ width: `${c.pct}%`, backgroundColor: c.color }" />
                  </div>
                </button>
              </div>
              <div v-else class="flex-1 text-xs text-muted-foreground leading-relaxed">
                本月暂无支出记录，记下一笔后将自动生成分类占比图表。
              </div>
            </div>
          </section>
        </aside>

        <!-- Right Column: Monthly KPIs + Date-Grouped Transaction Feed -->
        <section class="min-h-0 flex flex-col gap-4 lg:overflow-hidden">
          <!-- KPI Summary Strip -->
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
            <!-- Expense + Budget Bar -->
            <div
              class="rounded-2xl border p-4 space-y-2.5 min-w-0"
              :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span class="inline-flex items-center gap-1">
                  <TrendingDown class="size-3.5 text-rose-500 shrink-0" />
                  <span>本月支出</span>
                </span>
                <span class="tabular-nums">{{ monthExpenseCount }} 笔</span>
              </div>
              <div class="text-xl sm:text-2xl font-bold tabular-nums tracking-tight text-rose-500 truncate">
                ¥{{ fmtMoney(monthExpense) }}
              </div>
              <div class="space-y-1">
                <div class="h-1.5 rounded-full bg-foreground/[0.07] overflow-hidden">
                  <div
                    class="h-full rounded-full transition-all duration-300"
                    :class="monthBudgetPct > 90 ? 'bg-rose-500' : monthBudgetPct > 70 ? 'bg-amber-500' : 'bg-emerald-500'"
                    :style="{ width: `${monthBudgetPct}%` }"
                  />
                </div>
                <div class="flex items-center justify-between text-[10.5px] tabular-nums text-muted-foreground">
                  <span :class="budgetRemaining < 0 ? 'text-rose-500 font-medium' : ''">
                    {{ budgetRemaining >= 0 ? `预算剩余 ¥${fmtMoney(budgetRemaining)}` : `超支 ¥${fmtMoney(Math.abs(budgetRemaining))}` }}
                  </span>
                  <span>{{ monthBudgetPct }}%</span>
                </div>
              </div>
            </div>

            <!-- Income -->
            <div
              class="rounded-2xl border p-4 flex flex-col justify-between gap-2 min-w-0"
              :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span class="inline-flex items-center gap-1">
                  <TrendingUp class="size-3.5 text-emerald-500 shrink-0" />
                  <span>本月收入</span>
                </span>
                <span class="tabular-nums">{{ monthIncomeCount }} 笔</span>
              </div>
              <div class="text-xl sm:text-2xl font-bold tabular-nums tracking-tight text-emerald-500 truncate">
                ¥{{ fmtMoney(monthIncome) }}
              </div>
              <div class="text-[10.5px] text-muted-foreground tabular-nums">
                {{ monthIncome > 0 ? `收支比 ${monthExpense > 0 ? Math.round((monthExpense / monthIncome) * 100) : 0}%` : '暂无入账记录' }}
              </div>
            </div>

            <!-- Net Balance -->
            <div
              class="rounded-2xl border p-4 flex flex-col justify-between gap-2 min-w-0"
              :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span class="inline-flex items-center gap-1">
                  <PiggyBank class="size-3.5 text-sky-500 shrink-0" />
                  <span>本月结余</span>
                </span>
                <span class="tabular-nums">共 {{ monthEntries.length }} 笔</span>
              </div>
              <div
                class="text-xl sm:text-2xl font-bold tabular-nums tracking-tight truncate"
                :class="monthBalance < 0 ? 'text-rose-500' : 'text-foreground'"
              >
                {{ monthBalance < 0 ? '-' : '' }}¥{{ fmtMoney(Math.abs(monthBalance)) }}
              </div>
              <div class="text-[10.5px] text-muted-foreground tabular-nums">
                日均支出 ¥{{ fmtMoney(avgDailyExpense) }}
              </div>
            </div>
          </div>

          <!-- Transaction Stream Card -->
          <div
            class="flex-1 min-h-[260px] flex flex-col rounded-2xl border overflow-hidden"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <!-- Stream Toolbar: Filter Tabs + Active Category Chip + Search -->
            <div
              class="px-4 py-2.5 border-b flex items-center justify-between gap-2 flex-wrap shrink-0"
              :style="{ borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center gap-2 flex-wrap">
                <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]" role="tablist" aria-label="筛选收支类型">
                  <button
                    v-for="tab in [
                      { id: 'all', label: '全部' },
                      { id: 'expense', label: '支出' },
                      { id: 'income', label: '收入' },
                    ]"
                    :key="tab.id"
                    type="button"
                    role="tab"
                    :aria-selected="filterType === tab.id"
                    class="h-7 px-3 rounded-full text-xs transition-all cursor-pointer whitespace-nowrap"
                    :class="
                      filterType === tab.id
                        ? 'bg-background text-foreground font-semibold shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    "
                    @click="filterType = tab.id as any; if (tab.id === 'income') filterCategory = ''"
                  >
                    {{ tab.label }}
                  </button>
                </div>

                <button
                  v-if="filterCategory"
                  type="button"
                  class="h-7 px-2.5 rounded-full bg-primary/12 text-primary text-xs font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-primary/20 transition-colors"
                  @click="filterCategory = ''"
                >
                  <span>{{ filterCategory }}</span>
                  <X class="size-3" />
                </button>
              </div>

              <div class="relative w-full sm:w-48">
                <Search class="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="searchQuery"
                  type="text"
                  placeholder="搜索备注或分类..."
                  aria-label="搜索账单"
                  class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:ring-2 focus:ring-primary/35 select-text"
                />
                <button
                  v-if="searchQuery"
                  type="button"
                  aria-label="清空搜索"
                  class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full hover:bg-foreground/15 flex items-center justify-center text-muted-foreground cursor-pointer"
                  @click="searchQuery = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
            </div>

            <!-- Date-Grouped Ledger List -->
            <div class="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 space-y-4">
              <div
                v-if="groupedEntries.length === 0"
                class="h-full min-h-[200px] flex flex-col items-center justify-center text-center gap-2 text-muted-foreground"
              >
                <Receipt class="size-8 opacity-30" />
                <div class="text-xs font-medium text-foreground/75">
                  {{ searchQuery || filterCategory ? '没有符合筛选条件的账单' : `${selectedMonthLabel} 暂无收支记录` }}
                </div>
                <div class="text-[11px] text-muted-foreground/80">
                  {{ searchQuery || filterCategory ? '试试清除筛选条件或切换月份' : '在左侧输入金额即可快速记下一笔' }}
                </div>
              </div>

              <div v-for="group in groupedEntries" :key="group.date" class="space-y-1.5">
                <div class="px-2 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span class="font-medium">{{ group.label }}</span>
                  <span class="font-mono tabular-nums space-x-2">
                    <span v-if="group.expense > 0">支 ¥{{ fmtMoney(group.expense) }}</span>
                    <span v-if="group.income > 0" class="text-emerald-600 dark:text-emerald-400">收 ¥{{ fmtMoney(group.income) }}</span>
                  </span>
                </div>

                <div class="rounded-xl border divide-y overflow-hidden" :style="{ borderColor: 'var(--zen-glass-border)' }">
                  <div
                    v-for="item in group.items"
                    :key="item.id"
                    class="group px-3.5 py-2.5 bg-background/45 hover:bg-foreground/[0.04] flex items-center justify-between gap-3 transition-colors"
                    :style="{ borderColor: 'var(--zen-glass-border)' }"
                  >
                    <div class="flex items-center gap-3 min-w-0">
                      <span
                        class="size-8 rounded-xl flex items-center justify-center text-[11px] font-semibold shrink-0"
                        :style="{
                          backgroundColor: `${getCategoryColor(item.type, item.category)}18`,
                          color: getCategoryColor(item.type, item.category),
                        }"
                      >
                        {{ item.category.slice(0, 2) }}
                      </span>
                      <div class="min-w-0">
                        <div class="text-xs font-medium text-foreground truncate">
                          {{ item.note || item.category }}
                        </div>
                        <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">
                          {{ item.category }}
                        </div>
                      </div>
                    </div>

                    <div class="flex items-center gap-2 shrink-0">
                      <span
                        class="text-sm font-bold font-mono tabular-nums"
                        :class="item.type === 'expense' ? 'text-rose-500' : 'text-emerald-500'"
                      >
                        {{ item.type === 'expense' ? '-' : '+' }}¥{{ fmtMoney(item.amount) }}
                      </span>
                      <button
                        type="button"
                        class="size-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
                        title="删除记录"
                        aria-label="删除记录"
                        @click="store.deleteEntry(item.id)"
                      >
                        <Trash2 class="size-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>
