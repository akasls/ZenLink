<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Plus, Trash2, TrendingDown, TrendingUp, PiggyBank } from 'lucide-vue-next';
import {
  useLedgerStore,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  getLocalDateKey,
  type LedgerType,
} from '@/stores/ledger';
import { toast } from '@/components/ui/sonner';
import DateTimePicker from '@/components/DateTimePicker.vue';

const props = defineProps<{ active?: boolean }>();

const store = useLedgerStore();
const filterType = ref<'all' | LedgerType>('all');
const mobileSidebarOpen = ref(false);
const showCreateForm = ref(false);

const formType = ref<LedgerType>('expense');
const formAmount = ref('');
const formCategory = ref('餐饮');
const formNote = ref('');
const formDate = ref(getLocalDateKey());
const budgetInput = ref(String(store.budget));

watch(
  () => store.budget,
  (val) => {
    budgetInput.value = String(val);
  }
);

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

function consumePendingCreate() {
  try {
    if (sessionStorage.getItem('zl_ledger_pending_create') === '1') {
      sessionStorage.removeItem('zl_ledger_pending_create');
      showCreateForm.value = true;
      mobileSidebarOpen.value = false;
    }
  } catch {}
}

function handleExternalCreate() {
  try {
    sessionStorage.removeItem('zl_ledger_pending_create');
  } catch {}
  showCreateForm.value = true;
  mobileSidebarOpen.value = false;
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
      consumePendingCreate();
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onMounted(() => {
  consumePendingCreate();
  window.addEventListener('zenlink:ledger-create', handleExternalCreate);
});

onUnmounted(() => {
  mobileSidebarHost?.register(null);
  window.removeEventListener('zenlink:ledger-create', handleExternalCreate);
});

const activeCategories = computed(() =>
  formType.value === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES
);

const filteredEntries = computed(() => {
  if (filterType.value === 'all') return store.monthEntries;
  return store.monthEntries.filter((e) => e.type === filterType.value);
});

const categoryBreakdown = computed(() => {
  const map = new Map<string, number>();
  for (const e of store.monthEntries) {
    if (e.type !== 'expense') continue;
    map.set(e.category, (map.get(e.category) || 0) + e.amount);
  }
  const total = store.monthExpense || 1;
  return Array.from(map.entries())
    .map(([name, amount]) => ({
      name,
      amount,
      pct: Math.round((amount / total) * 100),
      color: EXPENSE_CATEGORIES.find((c) => c.id === name)?.color || '#64748b',
    }))
    .sort((a, b) => b.amount - a.amount);
});

function switchFormType(t: LedgerType) {
  formType.value = t;
  formCategory.value = t === 'expense' ? EXPENSE_CATEGORIES[0].id : INCOME_CATEGORIES[0].id;
}

function submitEntry() {
  const num = Number(formAmount.value);
  if (!Number.isFinite(num) || num <= 0) {
    toast.error('请输入大于 0 的金额');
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
  formAmount.value = '';
  formNote.value = '';
  showCreateForm.value = false;
  toast.success('已记一笔');
}

function saveBudget() {
  const n = Number(budgetInput.value);
  if (!Number.isFinite(n) || n < 0) return;
  store.setBudget(n);
  toast.success('月度预算已更新');
}

function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
</script>

<template>
  <div class="h-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-48 sm:w-52 shrink-0 border-r flex flex-col z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 shadow-xl'
          : 'hidden md:flex'
      "
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div class="p-3">
        <button
          type="button"
          class="w-full h-9 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer"
          @click="showCreateForm = true; mobileSidebarOpen = false"
        >
          <Plus class="size-3.5" />
          <span>记一笔</span>
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2.5 space-y-1">
        <button
          v-for="tab in [
            { id: 'all', label: '本月全部明细' },
            { id: 'expense', label: '仅看支出' },
            { id: 'income', label: '仅看收入' },
          ]"
          :key="tab.id"
          type="button"
          class="w-full px-3 py-2.5 rounded-xl text-left text-xs font-medium transition-colors cursor-pointer"
          :class="
            filterType === tab.id && !showCreateForm
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-muted/60 text-foreground'
          "
          @click="filterType = tab.id as any; showCreateForm = false; mobileSidebarOpen = false"
        >
          {{ tab.label }}
        </button>
      </div>

      <!-- Monthly Budget Quick Setting -->
      <div class="p-3 border-t space-y-2" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="text-[11px] font-medium text-muted-foreground">月度支出预算 (¥)</div>
        <div class="flex items-center gap-1.5">
          <input
            v-model="budgetInput"
            type="number"
            min="0"
            class="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-muted/60 text-xs tabular-nums outline-none"
            @keydown.enter="saveBudget"
          />
          <button
            type="button"
            class="h-8 px-2.5 rounded-xl bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer shrink-0"
            @click="saveBudget"
          >
            保存
          </button>
        </div>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- Inline Create Form -->
      <div v-if="showCreateForm" class="max-w-xl mx-auto space-y-5">
        <div class="flex items-center justify-between">
          <h2 class="text-lg font-semibold">记一笔</h2>
          <button
            type="button"
            class="text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            @click="showCreateForm = false"
          >
            返回明细
          </button>
        </div>

        <div class="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-muted/50">
          <button
            type="button"
            class="h-9 rounded-xl text-xs font-semibold transition-all cursor-pointer"
            :class="formType === 'expense' ? 'bg-rose-500 text-white shadow-xs' : 'text-muted-foreground'"
            @click="switchFormType('expense')"
          >
            支出
          </button>
          <button
            type="button"
            class="h-9 rounded-xl text-xs font-semibold transition-all cursor-pointer"
            :class="formType === 'income' ? 'bg-emerald-500 text-white shadow-xs' : 'text-muted-foreground'"
            @click="switchFormType('income')"
          >
            收入
          </button>
        </div>

        <div class="space-y-4">
          <div class="space-y-1.5">
            <label class="text-xs font-medium text-muted-foreground">金额 (¥)</label>
            <input
              v-model="formAmount"
              type="number"
              inputmode="decimal"
              placeholder="0.00"
              class="w-full h-12 px-4 rounded-2xl bg-muted/40 border border-border/60 text-2xl font-bold tabular-nums outline-none"
              @keydown.enter="submitEntry"
            />
          </div>

          <div class="space-y-1.5">
            <label class="text-xs font-medium text-muted-foreground">分类</label>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="cat in activeCategories"
                :key="cat.id"
                type="button"
                class="h-8 px-3.5 rounded-full text-xs font-medium transition-all cursor-pointer"
                :class="
                  formCategory === cat.id
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-muted/60 text-foreground hover:bg-muted'
                "
                @click="formCategory = cat.id"
              >
                {{ cat.id }}
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-muted-foreground">备注</label>
              <input
                v-model="formNote"
                type="text"
                placeholder="例如：午饭、地铁通勤..."
                class="w-full h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 text-xs outline-none"
                @keydown.enter="submitEntry"
              />
            </div>
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-muted-foreground">日期</label>
              <DateTimePicker
                v-model="formDate"
                mode="date"
                :clearable="false"
                placeholder="选择日期"
                trigger-class="w-full h-10 rounded-xl bg-muted/40 border border-border/60 text-xs font-mono"
              />
            </div>
          </div>

          <div class="pt-1 flex items-center gap-2.5">
            <button
              type="button"
              class="h-9 px-5 rounded-full bg-primary text-primary-foreground text-xs font-semibold cursor-pointer"
              @click="submitEntry"
            >
              保存记录
            </button>
            <button
              type="button"
              class="h-9 px-4 rounded-full bg-muted text-xs font-medium cursor-pointer"
              @click="showCreateForm = false"
            >
              取消
            </button>
          </div>
        </div>
      </div>

      <!-- Dashboard & Ledger List -->
      <div v-else class="max-w-3xl mx-auto space-y-6">
        <div class="flex items-center justify-between gap-2 flex-nowrap">
          <div class="min-w-0">
            <h2 class="text-base sm:text-lg font-semibold truncate">{{ store.currentMonth }} 收支总览</h2>
            <p class="text-xs text-muted-foreground mt-0.5 truncate">
              预算已用 {{ store.budgetUsagePercent }}%（¥{{ fmtMoney(store.monthExpense) }} / ¥{{ fmtMoney(store.budget) }}）
            </p>
          </div>
          <button
            type="button"
            class="md:hidden h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer"
            @click="showCreateForm = true"
          >
            <Plus class="size-3.5" />记一笔
          </button>
        </div>

        <!-- Summary 3 Cards -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
          <div class="rounded-2xl p-3.5 sm:p-4 bg-muted/35 border border-border/50 min-w-0">
            <div class="flex items-center gap-1 text-[11px] text-muted-foreground">
              <TrendingDown class="size-3.5 text-rose-500 shrink-0" />
              <span>本月支出</span>
            </div>
            <div class="text-lg sm:text-xl font-bold tabular-nums mt-1 text-rose-500 truncate">
              ¥{{ fmtMoney(store.monthExpense) }}
            </div>
          </div>

          <div class="rounded-2xl p-3.5 sm:p-4 bg-muted/35 border border-border/50 min-w-0">
            <div class="flex items-center gap-1 text-[11px] text-muted-foreground">
              <TrendingUp class="size-3.5 text-emerald-500 shrink-0" />
              <span>本月收入</span>
            </div>
            <div class="text-lg sm:text-xl font-bold tabular-nums mt-1 text-emerald-500 truncate">
              ¥{{ fmtMoney(store.monthIncome) }}
            </div>
          </div>

          <div class="rounded-2xl p-3.5 sm:p-4 bg-muted/35 border border-border/50 min-w-0">
            <div class="flex items-center gap-1 text-[11px] text-muted-foreground">
              <PiggyBank class="size-3.5 text-sky-500 shrink-0" />
              <span>本月结余</span>
            </div>
            <div class="text-lg sm:text-xl font-bold tabular-nums mt-1 truncate">
              ¥{{ fmtMoney(store.monthIncome - store.monthExpense) }}
            </div>
          </div>
        </div>

        <!-- Category Distribution -->
        <div
          v-if="categoryBreakdown.length > 0"
          class="rounded-2xl p-4 bg-muted/30 border border-border/50 space-y-2.5"
        >
          <div class="text-xs font-semibold">支出分类占比</div>
          <div class="space-y-2">
            <div v-for="c in categoryBreakdown" :key="c.name" class="space-y-1">
              <div class="flex items-center justify-between text-xs">
                <span class="font-medium">{{ c.name }}</span>
                <span class="tabular-nums text-muted-foreground">
                  ¥{{ fmtMoney(c.amount) }} ({{ c.pct }}%)
                </span>
              </div>
              <div class="h-1.5 rounded-full bg-muted overflow-hidden">
                <div class="h-full rounded-full" :style="{ width: `${c.pct}%`, backgroundColor: c.color }" />
              </div>
            </div>
          </div>
        </div>

        <!-- Entries List -->
        <div class="space-y-2">
          <div class="text-xs font-semibold px-1">收支明细（{{ filteredEntries.length }} 笔）</div>
          <div
            v-if="filteredEntries.length === 0"
            class="py-12 rounded-2xl border border-dashed border-border/60 text-center text-xs text-muted-foreground"
          >
            暂无收支记录，点击「记一笔」开始记录
          </div>
          <div
            v-for="item in filteredEntries"
            :key="item.id"
            class="rounded-2xl px-4 py-3 bg-muted/30 border border-border/50 flex items-center justify-between gap-3 group"
          >
            <div class="flex items-center gap-3 min-w-0">
              <span class="px-2.5 py-1 rounded-xl bg-background text-xs font-semibold shrink-0 border border-border/40">
                {{ item.category }}
              </span>
              <div class="min-w-0">
                <div class="text-xs font-medium truncate">{{ item.note || item.category }}</div>
                <div class="text-[10.5px] text-muted-foreground tabular-nums mt-0.5">{{ item.date }}</div>
              </div>
            </div>

            <div class="flex items-center gap-2.5 shrink-0">
              <span
                class="text-sm font-bold tabular-nums"
                :class="item.type === 'expense' ? 'text-rose-500' : 'text-emerald-500'"
              >
                {{ item.type === 'expense' ? '-' : '+' }}¥{{ fmtMoney(item.amount) }}
              </span>
              <button
                type="button"
                class="size-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 opacity-70 group-hover:opacity-100 transition-all cursor-pointer"
                title="删除"
                @click="store.deleteEntry(item.id)"
              >
                <Trash2 class="size-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
