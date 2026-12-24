<script setup lang="ts">
import { computed, onUnmounted } from 'vue';
import { Plus, Wallet } from 'lucide-vue-next';
import { useLedgerStore } from '@/stores/ledger';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const store = useLedgerStore();

const recentList = computed(() => store.monthEntries.slice(0, 3));

function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

let openCreateTimer: ReturnType<typeof setTimeout> | null = null;

function openCreateLedger() {
  try {
    sessionStorage.setItem('zl_ledger_pending_create', '1');
  } catch {}
  emit('openApp', 'ledger');
  if (openCreateTimer) clearTimeout(openCreateTimer);
  openCreateTimer = setTimeout(() => {
    openCreateTimer = null;
    window.dispatchEvent(new CustomEvent('zenlink:ledger-create'));
  }, 50);
}

onUnmounted(() => {
  if (openCreateTimer) {
    clearTimeout(openCreateTimer);
    openCreateTimer = null;
  }
});
</script>

<template>
  <!-- 2x1 本月支出 + 预算条 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex flex-col justify-between select-none cursor-pointer"
    @click="emit('openApp', 'ledger')"
  >
    <div class="flex items-baseline justify-between gap-2">
      <span class="text-[11px] font-medium text-muted-foreground">本月支出</span>
      <span class="text-base font-bold tabular-nums">¥{{ fmtMoney(store.monthExpense) }}</span>
    </div>
    <div class="space-y-1">
      <div class="h-1.5 rounded-full bg-muted overflow-hidden">
        <div
          class="h-full rounded-full transition-all duration-300"
          :class="store.budgetUsagePercent >= 90 ? 'bg-rose-500' : 'bg-pink-500'"
          :style="{ width: `${store.budgetUsagePercent}%` }"
        />
      </div>
      <div class="flex items-center justify-between text-[10px] text-muted-foreground tabular-nums">
        <span>预算 ¥{{ fmtMoney(store.budget) }}</span>
        <span>{{ store.budgetUsagePercent }}%</span>
      </div>
    </div>
  </div>

  <!-- 2x2 收支卡片 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'ledger')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
          <Wallet class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '极简记账' }}</span>
      </div>
      <button
        type="button"
        class="size-5 rounded-full bg-primary/15 hover:bg-primary text-primary hover:text-primary-foreground flex items-center justify-center shrink-0 active:scale-90 transition-all cursor-pointer"
        title="快速记一笔"
        aria-label="快速记一笔"
        @click.stop="openCreateLedger"
      >
        <Plus class="size-3 stroke-[2.5]" />
      </button>
    </div>

    <div class="flex-1 p-3 flex flex-col justify-between min-h-0">
      <div>
        <div class="text-[10.5px] text-muted-foreground">本月支出</div>
        <div class="text-2xl font-bold tabular-nums tracking-tight mt-0.5">
          ¥{{ fmtMoney(store.monthExpense) }}
        </div>
        <div class="text-[10.5px] text-muted-foreground tabular-nums mt-0.5">
          今日 ¥{{ fmtMoney(store.todayExpense) }} · 收入 ¥{{ fmtMoney(store.monthIncome) }}
        </div>
      </div>

      <div class="space-y-1">
        <div class="h-1.5 rounded-full bg-muted overflow-hidden">
          <div
            class="h-full rounded-full transition-all"
            :class="store.budgetUsagePercent >= 90 ? 'bg-rose-500' : 'bg-pink-500'"
            :style="{ width: `${store.budgetUsagePercent}%` }"
          />
        </div>
        <div class="flex justify-between text-[10px] text-muted-foreground tabular-nums">
          <span>预算 ¥{{ fmtMoney(store.budget) }}</span>
          <span>{{ store.budgetUsagePercent }}%</span>
        </div>
      </div>
    </div>
  </div>

  <!-- 4x2 收支看板 + 最近明细 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'ledger')"
  >
    <div class="zen-widget-header h-9 px-4 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
          <Wallet class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '极简记账' }}</span>
      </div>
      <span class="text-[10.5px] font-mono text-muted-foreground tabular-nums shrink-0">
        ¥{{ fmtMoney(store.monthExpense) }} / ¥{{ fmtMoney(store.budget) }}
      </span>
    </div>

    <div class="flex-1 min-h-0 p-3 flex flex-col justify-around gap-1 overflow-hidden">
      <div v-if="recentList.length === 0" class="h-full flex items-center justify-center text-xs text-muted-foreground">
        本月暂无记账记录，点击记一笔
      </div>
      <div
        v-for="item in recentList"
        :key="item.id"
        class="flex items-center justify-between gap-2 px-2 py-1 rounded-xl bg-muted/40"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="px-1.5 py-0.5 rounded-md bg-background text-[10px] font-medium shrink-0">
            {{ item.category }}
          </span>
          <span class="text-xs truncate text-foreground/90">
            {{ item.note || item.date }}
          </span>
        </div>
        <span
          class="text-xs font-bold tabular-nums shrink-0"
          :class="item.type === 'expense' ? 'text-rose-500' : 'text-emerald-500'"
        >
          {{ item.type === 'expense' ? '-' : '+' }}¥{{ fmtMoney(item.amount) }}
        </span>
      </div>
    </div>
  </div>
</template>
