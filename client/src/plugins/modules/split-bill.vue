<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Plus, Trash2, Users, ArrowRight, Copy, Check, RotateCcw } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';
import { useCopyFeedback } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();
const authStore = useAuthStore();

interface ExpenseItem {
  id: string;
  title: string;
  amount: number;
  payer: string;
}

interface SavedState {
  members: string[];
  expenses: ExpenseItem[];
}

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_split_bill_v1' : 'zl_split_bill_guest_v1';
}

function defaultState(): SavedState {
  return {
    members: ['小明', '小红', '阿杰'],
    expenses: [
      { id: 'e1', title: '晚餐火锅', amount: 360, payer: '小明' },
      { id: 'e2', title: '奶茶甜品', amount: 90, payer: '小红' },
    ],
  };
}

function loadState(): SavedState {
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const p = JSON.parse(raw);
      if (Array.isArray(p?.members) && p.members.length > 0 && Array.isArray(p?.expenses)) {
        return { members: p.members, expenses: p.expenses };
      }
    }
  } catch {}
  return defaultState();
}

const initial = loadState();
const members = ref<string[]>(initial.members);
const expenses = ref<ExpenseItem[]>(initial.expenses);
const newMember = ref('');
const newTitle = ref('');
const newAmount = ref<number | ''>('');
const newPayer = ref(members.value[0] || '');
const { copiedKey, copy: copyWithFeedback } = useCopyFeedback();
const copied = computed(() => copiedKey.value === 'default');

let hydratingAuth = false;
watch(
  () => authStore.isLoggedIn,
  () => {
    hydratingAuth = true;
    const s = loadState();
    members.value = s.members;
    expenses.value = s.expenses;
    newPayer.value = s.members[0] || '';
    queueMicrotask(() => {
      hydratingAuth = false;
    });
  },
  { flush: 'sync' }
);

watch([members, expenses], () => {
  if (hydratingAuth) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify({ members: members.value, expenses: expenses.value }));
  } catch {}
}, { deep: true });

const totalSpend = computed(() => expenses.value.reduce((s, e) => s + (Number(e.amount) || 0), 0));
const perPerson = computed(() => (members.value.length > 0 ? totalSpend.value / members.value.length : 0));

const balances = computed(() => {
  const paid = new Map<string, number>();
  for (const m of members.value) paid.set(m, 0);
  for (const e of expenses.value) {
    if (paid.has(e.payer)) {
      paid.set(e.payer, (paid.get(e.payer) || 0) + (Number(e.amount) || 0));
    }
  }
  return members.value.map((name) => {
    const p = paid.get(name) || 0;
    return { name, paid: p, net: p - perPerson.value };
  });
});

const transfers = computed(() => {
  const debtors = balances.value
    .filter((b) => b.net < -0.005)
    .map((b) => ({ name: b.name, amount: -b.net }))
    .sort((a, b) => b.amount - a.amount);
  const creditors = balances.value
    .filter((b) => b.net > 0.005)
    .map((b) => ({ name: b.name, amount: b.net }))
    .sort((a, b) => b.amount - a.amount);

  const out: Array<{ from: string; to: string; amount: number }> = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amt = Math.min(debtors[i].amount, creditors[j].amount);
    if (amt > 0.005) {
      out.push({ from: debtors[i].name, to: creditors[j].name, amount: amt });
    }
    debtors[i].amount -= amt;
    creditors[j].amount -= amt;
    if (debtors[i].amount <= 0.005) i++;
    if (creditors[j].amount <= 0.005) j++;
  }
  return out;
});

function addMember() {
  const name = newMember.value.trim();
  if (!name) return;
  if (members.value.includes(name)) {
    toast.warning('成员名称已存在');
    return;
  }
  members.value.push(name);
  if (!newPayer.value) newPayer.value = name;
  newMember.value = '';
}

function removeMember(name: string) {
  if (members.value.length <= 2) {
    toast.warning('至少保留 2 位成员');
    return;
  }
  members.value = members.value.filter((m) => m !== name);
  expenses.value = expenses.value.filter((e) => e.payer !== name);
  if (newPayer.value === name) newPayer.value = members.value[0] || '';
}

function addExpense() {
  const amt = Number(newAmount.value);
  if (!Number.isFinite(amt) || amt <= 0) {
    toast.warning('请输入大于 0 的金额');
    return;
  }
  const payer = newPayer.value || members.value[0];
  if (!payer) return;
  expenses.value.unshift({
    id: `exp-${Date.now()}`,
    title: newTitle.value.trim() || '共同消费',
    amount: Math.round(amt * 100) / 100,
    payer,
  });
  newTitle.value = '';
  newAmount.value = '';
}

function removeExpense(id: string) {
  expenses.value = expenses.value.filter((e) => e.id !== id);
}

function resetDemo() {
  const d = defaultState();
  members.value = d.members;
  expenses.value = d.expenses;
  newPayer.value = d.members[0];
}

function copySettlement() {
  const lines = [
    `AA 分账明细（总计 ¥${totalSpend.value.toFixed(2)}，人均 ¥${perPerson.value.toFixed(2)}）`,
    ...transfers.value.map((t) => `- ${t.from} → ${t.to}：¥${t.amount.toFixed(2)}`),
  ];
  if (transfers.value.length === 0) lines.push('- 账目已平，无需转账');
  void copyWithFeedback(lines.join('\n'), { successMessage: '已复制结算方案' });
}
</script>

<template>
  <!-- Full-Viewport 2-Column Frosted AA Split Bill Studio -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[300px_1fr] xl:grid-cols-[340px_1fr] gap-5">
      <!-- Left Frosted Card: Participants & Balances -->
      <aside
        class="rounded-3xl border p-5 flex flex-col gap-3.5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between text-xs font-semibold text-foreground shrink-0">
          <span class="inline-flex items-center gap-1.5">
            <Users class="size-3.5 text-pink-500" />
            参与成员 ({{ members.length }})
          </span>
          <button type="button" class="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors" @click="resetDemo">
            <RotateCcw class="size-3" />
            重置
          </button>
        </div>

        <form class="flex items-center gap-1.5 shrink-0" @submit.prevent="addMember">
          <input
            v-model="newMember"
            type="text"
            maxlength="12"
            placeholder="添加成员姓名..."
            class="flex-1 min-w-0 h-9 px-3.5 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:ring-2 focus:ring-primary/30 select-text"
          />
          <button
            type="submit"
            class="size-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 cursor-pointer hover:opacity-92 transition-all"
            title="添加成员"
          >
            <Plus class="size-4" />
          </button>
        </form>

        <div class="flex-1 overflow-y-auto scrollbar-none space-y-2 max-h-[260px] lg:max-h-none">
          <div
            v-for="b in balances"
            :key="b.name"
            class="group flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-foreground/[0.04]"
          >
            <div class="min-w-0">
              <div class="text-xs font-semibold text-foreground truncate">{{ b.name }}</div>
              <div class="text-[10.5px] text-muted-foreground tabular-nums mt-0.5">已垫付 ¥{{ b.paid.toFixed(2) }}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span
                class="text-xs font-mono font-bold tabular-nums"
                :class="b.net >= 0 ? 'text-emerald-500' : 'text-rose-500'"
              >
                {{ b.net >= 0 ? '+' : '' }}{{ b.net.toFixed(2) }}
              </span>
              <button
                v-if="members.length > 2"
                type="button"
                class="opacity-75 md:opacity-0 md:group-hover:opacity-100 size-5 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer transition-all"
                @click="removeMember(b.name)"
              >
                <Trash2 class="size-3" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <!-- Right Workspace: Summary, Quick Add, Minimal Settlement & Expense List -->
      <section class="flex flex-col gap-4 min-w-0">
        <div class="grid grid-cols-2 gap-4 shrink-0">
          <div
            class="rounded-3xl border p-5"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="text-xs text-muted-foreground">总支出</div>
            <div class="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-foreground mt-1.5">¥{{ totalSpend.toFixed(2) }}</div>
          </div>
          <div
            class="rounded-3xl border p-5"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="text-xs text-muted-foreground">人均应付 ({{ members.length }} 人)</div>
            <div class="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-pink-500 mt-1.5">¥{{ perPerson.toFixed(2) }}</div>
          </div>
        </div>

        <form
          class="rounded-3xl border p-4 flex flex-wrap items-center gap-2 shrink-0"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          @submit.prevent="addExpense"
        >
          <input
            v-model="newTitle"
            type="text"
            placeholder="消费项目（如：晚餐）"
            class="flex-1 min-w-[150px] h-9 px-3.5 rounded-xl bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/30 select-text"
          />
          <input
            v-model.number="newAmount"
            type="number"
            step="0.01"
            min="0.01"
            placeholder="金额 ¥"
            class="w-24 h-9 px-3 rounded-xl bg-foreground/[0.06] text-xs font-mono text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/30 select-text"
          />
          <div class="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-xl bg-foreground/[0.06] max-w-full">
            <button
              v-for="m in members"
              :key="m"
              type="button"
              class="h-8 px-2.5 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap"
              :class="newPayer === m ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="newPayer = m"
            >
              {{ m }}
            </button>
          </div>
          <button
            type="submit"
            class="h-9 px-4 rounded-xl bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
          >
            <Plus class="size-3.5" />
            <span>记一笔</span>
          </button>
        </form>

        <div class="flex-1 grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div
            class="rounded-3xl border p-5 space-y-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-foreground">最优结算方案（最少转账次数）</span>
              <button
                type="button"
                class="h-7 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-[11px] font-medium text-foreground inline-flex items-center gap-1 cursor-pointer"
                @click="copySettlement"
              >
                <Check v-if="copied" class="size-3 text-emerald-500" />
                <Copy v-else class="size-3" />
                <span>{{ copied ? '已复制' : '复制账单' }}</span>
              </button>
            </div>

            <div v-if="transfers.length === 0" class="py-8 text-center text-xs text-emerald-600 dark:text-emerald-400 font-medium">
              账目已平，无需额外转账
            </div>
            <div v-else class="space-y-2">
              <div
                v-for="(t, idx) in transfers"
                :key="idx"
                class="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-pink-500/[0.08] border border-pink-500/20"
              >
                <div class="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span>{{ t.from }}</span>
                  <ArrowRight class="size-3.5 text-pink-500" />
                  <span>{{ t.to }}</span>
                </div>
                <span class="text-sm font-bold font-mono tabular-nums text-pink-600 dark:text-pink-400">
                  ¥{{ t.amount.toFixed(2) }}
                </span>
              </div>
            </div>
          </div>

          <div
            class="rounded-3xl border p-5 space-y-3"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="text-xs font-semibold text-foreground">支出明细 ({{ expenses.length }})</div>
            <div v-if="expenses.length === 0" class="py-8 text-center text-xs text-muted-foreground">暂无支出记录</div>
            <div v-else class="space-y-2">
              <div
                v-for="e in expenses"
                :key="e.id"
                class="group flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-foreground/[0.04]"
              >
                <div class="min-w-0">
                  <div class="text-xs font-medium text-foreground truncate">{{ e.title }}</div>
                  <div class="text-[10.5px] text-muted-foreground">{{ e.payer }} 垫付</div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="text-xs font-mono font-bold tabular-nums text-foreground">¥{{ e.amount.toFixed(2) }}</span>
                  <button
                    type="button"
                    class="opacity-75 md:opacity-0 md:group-hover:opacity-100 size-6 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer transition-all"
                    @click="removeExpense(e.id)"
                  >
                    <Trash2 class="size-3" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
