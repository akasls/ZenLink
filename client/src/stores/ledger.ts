import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { useAuthStore } from './auth';

export type LedgerType = 'expense' | 'income';

export interface LedgerEntry {
  id: string;
  type: LedgerType;
  amount: number;
  category: string;
  note: string;
  /** YYYY-MM-DD */
  date: string;
  createdAt: number;
}

export const EXPENSE_CATEGORIES = [
  { id: '餐饮', color: '#f97316' },
  { id: '交通', color: '#0ea5e9' },
  { id: '购物', color: '#ec4899' },
  { id: '订阅', color: '#8b5cf6' },
  { id: '居住', color: '#14b8a6' },
  { id: '娱乐', color: '#eab308' },
  { id: '医疗', color: '#ef4444' },
  { id: '其他', color: '#64748b' },
];

export const INCOME_CATEGORIES = [
  { id: '薪资', color: '#10b981' },
  { id: '副业', color: '#06b6d4' },
  { id: '理财', color: '#3b82f6' },
  { id: '报销', color: '#8b5cf6' },
  { id: '其他', color: '#64748b' },
];

interface LedgerStoragePayload {
  budget: number;
  entries: LedgerEntry[];
}

const AUTH_KEY = 'zl_ledger_v1';
const GUEST_KEY = 'zl_ledger_guest_v1';

export function getLocalMonthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function getLocalDateKey(d = new Date()): string {
  return `${getLocalMonthKey(d)}-${String(d.getDate()).padStart(2, '0')}`;
}

function loadPayload(isAuth: boolean): LedgerStoragePayload {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_KEY : GUEST_KEY);
    if (!raw) return { budget: 3000, entries: [] };
    const parsed = JSON.parse(raw);
    const budget = typeof parsed?.budget === 'number' && parsed.budget >= 0 ? parsed.budget : 3000;
    const entries = Array.isArray(parsed?.entries)
      ? parsed.entries.filter(
          (x: any) =>
            x &&
            typeof x.id === 'string' &&
            (x.type === 'expense' || x.type === 'income') &&
            typeof x.amount === 'number' &&
            Number.isFinite(x.amount)
        )
      : [];
    return { budget, entries };
  } catch {
    return { budget: 3000, entries: [] };
  }
}

export const useLedgerStore = defineStore('ledger', () => {
  const authStore = useAuthStore();
  const initial = loadPayload(authStore.isLoggedIn);
  const budget = ref<number>(initial.budget);
  const entries = ref<LedgerEntry[]>(initial.entries);

  function persist() {
    try {
      const payload: LedgerStoragePayload = {
        budget: budget.value,
        entries: entries.value,
      };
      localStorage.setItem(authStore.isLoggedIn ? AUTH_KEY : GUEST_KEY, JSON.stringify(payload));
    } catch {}
  }

  watch(
    () => authStore.isLoggedIn,
    (logged) => {
      const next = loadPayload(logged);
      budget.value = next.budget;
      entries.value = next.entries;
    }
  );

  const todayStamp = ref(getLocalDateKey());
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        const cur = getLocalDateKey();
        if (cur !== todayStamp.value) todayStamp.value = cur;
      }
    });
  }

  const currentMonth = computed(() => todayStamp.value.slice(0, 7));
  const todayKey = computed(() => todayStamp.value);

  const monthEntries = computed(() =>
    entries.value
      .filter((e) => e.date.startsWith(currentMonth.value))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
  );

  const monthExpense = computed(() =>
    monthEntries.value
      .filter((e) => e.type === 'expense')
      .reduce((sum, e) => sum + e.amount, 0)
  );

  const monthIncome = computed(() =>
    monthEntries.value
      .filter((e) => e.type === 'income')
      .reduce((sum, e) => sum + e.amount, 0)
  );

  const todayExpense = computed(() =>
    entries.value
      .filter((e) => e.type === 'expense' && e.date === todayKey.value)
      .reduce((sum, e) => sum + e.amount, 0)
  );

  const budgetUsagePercent = computed(() => {
    if (budget.value <= 0) return 0;
    return Math.min(100, Math.round((monthExpense.value / budget.value) * 100));
  });

  function getEntriesForMonth(monthKey: string): LedgerEntry[] {
    return entries.value
      .filter((e) => e.date.startsWith(monthKey))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  }

  function addEntry(payload: {
    type: LedgerType;
    amount: number;
    category: string;
    note?: string;
    date?: string;
  }) {
    const cleanAmount = Math.max(0.01, Math.round(payload.amount * 100) / 100);
    const entry: LedgerEntry = {
      id: `led-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: payload.type,
      amount: cleanAmount,
      category: payload.category || '其他',
      note: (payload.note || '').trim(),
      date: payload.date || getLocalDateKey(),
      createdAt: Date.now(),
    };
    entries.value.unshift(entry);
    persist();
    return entry;
  }

  function deleteEntry(id: string) {
    entries.value = entries.value.filter((e) => e.id !== id);
    persist();
  }

  function setBudget(val: number) {
    budget.value = Math.max(0, Math.round(val));
    persist();
  }

  return {
    budget,
    entries,
    currentMonth,
    monthEntries,
    monthExpense,
    monthIncome,
    todayExpense,
    budgetUsagePercent,
    getEntriesForMonth,
    addEntry,
    deleteEntry,
    setBudget,
  };
});
