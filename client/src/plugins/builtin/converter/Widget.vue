<script setup lang="ts">
import { ref, computed } from 'vue';
import { ArrowLeftRight } from 'lucide-vue-next';
import { convertValue, formatConverted } from './units';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const amount = ref('100');
const fromCur = ref('USD');
const toCur = ref('CNY');

const numericAmount = computed(() => {
  const n = Number(amount.value);
  return Number.isFinite(n) ? n : 0;
});

const converted = computed(() =>
  formatConverted(convertValue('currency', numericAmount.value, fromCur.value, toCur.value))
);

const multiBoard = computed(() => {
  const base = numericAmount.value || 100;
  return [
    { code: 'USD', label: '美元', val: formatConverted(convertValue('currency', base, 'CNY', 'USD')) },
    { code: 'EUR', label: '欧元', val: formatConverted(convertValue('currency', base, 'CNY', 'EUR')) },
    { code: 'JPY', label: '日元', val: formatConverted(convertValue('currency', base, 'CNY', 'JPY')) },
    { code: 'HKD', label: '港币', val: formatConverted(convertValue('currency', base, 'CNY', 'HKD')) },
  ];
});

function swapCurrencies() {
  const tmp = fromCur.value;
  fromCur.value = toCur.value;
  toCur.value = tmp;
}
</script>

<template>
  <!-- 2x1 紧凑汇率速查 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'converter')"
  >
    <div class="min-w-0">
      <div class="text-[10.5px] text-muted-foreground font-medium">参考汇率</div>
      <div class="text-sm font-bold tabular-nums mt-0.5 truncate">
        1 {{ fromCur }} ≈ {{ formatConverted(convertValue('currency', 1, fromCur, toCur)) }} {{ toCur }}
      </div>
    </div>
    <button
      type="button"
      class="size-8 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 hover:bg-amber-500/25 active:scale-95 transition-all cursor-pointer"
      title="互换币种"
      @click.stop="swapCurrencies"
    >
      <ArrowLeftRight class="size-3.5" />
    </button>
  </div>

  <!-- 2x2 桌面迷你即时换算器 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'converter')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-amber-500 to-orange-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '汇率换算' }}</span>
      <button
        type="button"
        class="size-6 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer"
        title="互换"
        @click.stop="swapCurrencies"
      >
        <ArrowLeftRight class="size-3" />
      </button>
    </div>

    <div class="flex-1 p-3 flex flex-col justify-center gap-2.5" @click.stop>
      <div class="rounded-xl bg-muted/60 px-2.5 py-1.5 flex items-center justify-between gap-2">
        <span class="text-[11px] font-semibold text-muted-foreground">{{ fromCur }}</span>
        <input
          v-model="amount"
          type="number"
          inputmode="decimal"
          class="w-full text-right text-sm font-bold tabular-nums bg-transparent outline-none"
        />
      </div>
      <div class="rounded-xl bg-amber-500/10 px-2.5 py-2 flex items-center justify-between gap-2">
        <span class="text-[11px] font-semibold text-amber-600 dark:text-amber-400">{{ toCur }}</span>
        <span class="text-base font-bold tabular-nums text-amber-600 dark:text-amber-400 truncate">
          {{ converted }}
        </span>
      </div>
    </div>
  </div>

  <!-- 4x2 多币种速算看板 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'converter')"
  >
    <div class="zen-widget-header h-9 px-4 bg-gradient-to-r from-amber-500 to-orange-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold">{{ config?.title || '汇率与单位换算' }}</span>
      <span class="text-[10.5px] text-white/85 tabular-nums">基准：¥{{ numericAmount || 100 }} CNY</span>
    </div>

    <div class="flex-1 p-3 grid grid-cols-2 gap-2 content-center">
      <div
        v-for="row in multiBoard"
        :key="row.code"
        class="rounded-xl bg-muted/50 px-3 py-2 flex items-center justify-between gap-2"
      >
        <div>
          <div class="text-xs font-semibold">{{ row.code }}</div>
          <div class="text-[10px] text-muted-foreground">{{ row.label }}</div>
        </div>
        <div class="text-sm font-bold tabular-nums text-foreground">{{ row.val }}</div>
      </div>
    </div>
  </div>
</template>
