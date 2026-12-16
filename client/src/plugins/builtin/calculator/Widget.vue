<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Calculator, Check, Copy, Maximize2 } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

const props = withDefaults(
  defineProps<{
    size?: WidgetSize;
    config?: Record<string, any>;
    inModal?: boolean;
  }>(),
  {
    size: '2x2',
    inModal: false,
  }
);

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const rootRef = ref<HTMLElement | null>(null);
onMounted(() => {
  if (props.inModal) {
    rootRef.value?.focus({ preventScroll: true });
  }
});

type Op = '+' | '-' | '*' | '/';

const OP_SYMBOL: Record<Op, string> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
};

const display = ref('0');
const prevValue = ref<number | null>(null);
const operator = ref<Op | null>(null);
const resetNext = ref(false);
const lastEquation = ref('');
const calcHistory = ref<Array<{ eq: string; result: string }>>([]);
const copiedResult = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

async function copyDisplayResult() {
  if (!display.value || display.value === '错误') return;
  try {
    await navigator.clipboard.writeText(display.value);
    copiedResult.value = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { copiedResult.value = false; }, 1400);
    toast.success(`已复制结果 ${display.value}`);
  } catch {
    toast.error('复制失败');
  }
}

onUnmounted(() => {
  if (copiedTimer) clearTimeout(copiedTimer);
});

const expressionLine = computed(() => {
  if (prevValue.value !== null && operator.value) {
    const rhs = resetNext.value ? '' : ` ${display.value}`;
    return `${formatNum(prevValue.value)} ${OP_SYMBOL[operator.value]}${rhs}`;
  }
  return lastEquation.value;
});

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return '错误';
  const rounded = Math.round(n * 1e10) / 1e10;
  return String(rounded).slice(0, 14);
}

function inputDigit(d: string) {
  lastEquation.value = '';
  if (resetNext.value || display.value === '0' || display.value === '错误') {
    display.value = d === '.' ? '0.' : d;
    resetNext.value = false;
    return;
  }
  if (d === '.' && display.value.includes('.')) return;
  if (display.value.length >= 14) return;
  display.value += d;
}

function compute(a: number, b: number, op: Op): number {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return b === 0 ? NaN : a / b;
  }
}

function selectOp(op: Op) {
  lastEquation.value = '';
  const current = Number(display.value);
  if (!Number.isFinite(current)) return;

  if (prevValue.value !== null && operator.value && !resetNext.value) {
    const res = compute(prevValue.value, current, operator.value);
    display.value = formatNum(res);
    prevValue.value = Number.isFinite(res) ? res : null;
  } else {
    prevValue.value = current;
  }
  operator.value = op;
  resetNext.value = true;
}

function evaluate() {
  if (prevValue.value === null || !operator.value) return;
  const current = Number(display.value);
  const eq = `${formatNum(prevValue.value)} ${OP_SYMBOL[operator.value]} ${formatNum(current)} =`;
  const res = compute(prevValue.value, current, operator.value);
  lastEquation.value = eq;
  const formatted = formatNum(res);
  display.value = formatted;
  if (formatted !== '错误') {
    calcHistory.value = [{ eq, result: formatted }, ...calcHistory.value].slice(0, 5);
  }
  prevValue.value = null;
  operator.value = null;
  resetNext.value = true;
}

function clearAll() {
  display.value = '0';
  prevValue.value = null;
  operator.value = null;
  resetNext.value = false;
  lastEquation.value = '';
}

function backspace() {
  if (resetNext.value || display.value === '错误') {
    display.value = '0';
    resetNext.value = false;
    return;
  }
  if (display.value.length <= 1 || (display.value.length === 2 && display.value.startsWith('-'))) {
    display.value = '0';
  } else {
    display.value = display.value.slice(0, -1);
  }
}

function percent() {
  const cur = Number(display.value);
  if (!Number.isFinite(cur)) return;
  display.value = formatNum(cur / 100);
}

function handleKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
    e.preventDefault();
    copyDisplayResult();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[0-9.]$/.test(e.key)) {
    e.preventDefault();
    inputDigit(e.key);
  } else if (e.key === '+' || e.key === '-' || e.key === '*' || e.key === '/') {
    e.preventDefault();
    selectOp(e.key as Op);
  } else if (e.key === '%') {
    e.preventDefault();
    percent();
  } else if (e.key === 'Enter' || e.key === '=') {
    e.preventDefault();
    evaluate();
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    backspace();
  } else if (e.key === 'Escape') {
    if (display.value !== '0' || prevValue.value !== null || operator.value !== null) {
      e.stopPropagation();
      clearAll();
    }
  } else if (e.key.toLowerCase() === 'c') {
    clearAll();
  }
}

const KEYS: Array<{
  label: string;
  kind: 'fn' | 'op' | 'num' | 'eq';
  op?: Op;
  span?: number;
  action: () => void;
}> = [
  { label: 'C', kind: 'fn', action: clearAll },
  { label: '⌫', kind: 'fn', action: backspace },
  { label: '%', kind: 'fn', action: percent },
  { label: '÷', kind: 'op', op: '/', action: () => selectOp('/') },
  { label: '7', kind: 'num', action: () => inputDigit('7') },
  { label: '8', kind: 'num', action: () => inputDigit('8') },
  { label: '9', kind: 'num', action: () => inputDigit('9') },
  { label: '×', kind: 'op', op: '*', action: () => selectOp('*') },
  { label: '4', kind: 'num', action: () => inputDigit('4') },
  { label: '5', kind: 'num', action: () => inputDigit('5') },
  { label: '6', kind: 'num', action: () => inputDigit('6') },
  { label: '−', kind: 'op', op: '-', action: () => selectOp('-') },
  { label: '1', kind: 'num', action: () => inputDigit('1') },
  { label: '2', kind: 'num', action: () => inputDigit('2') },
  { label: '3', kind: 'num', action: () => inputDigit('3') },
  { label: '+', kind: 'op', op: '+', action: () => selectOp('+') },
  { label: '0', kind: 'num', span: 2, action: () => inputDigit('0') },
  { label: '.', kind: 'num', action: () => inputDigit('.') },
  { label: '=', kind: 'eq', action: evaluate },
];
</script>

<template>
  <!-- 2x1 紧凑单行计算器入口（避免 5 行键盘被压缩失真） -->
  <div
    v-if="!inModal && size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-[#1c1c1e] text-white flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'calculator')"
  >
    <div class="flex items-center gap-2.5 min-w-0">
      <span class="size-9 rounded-xl bg-gradient-to-br from-orange-400 to-orange-600 text-white flex items-center justify-center shrink-0 shadow-sm">
        <Calculator class="size-4.5" />
      </span>
      <div class="min-w-0">
        <div class="text-xs font-semibold truncate text-white/95">{{ config?.title || '全能计算器' }}</div>
        <div class="text-[10.5px] text-zinc-400 truncate mt-0.5">计算 · 汇率 · 房贷 · 个税</div>
      </div>
    </div>
    <div class="text-right shrink-0">
      <div class="text-base font-semibold tabular-nums leading-tight text-white max-w-[6rem] truncate">
        {{ display }}
      </div>
      <div v-if="expressionLine" class="text-[9.5px] font-mono text-zinc-400 max-w-[6rem] truncate">
        {{ expressionLine }}
      </div>
    </div>
  </div>

  <div
    v-else
    ref="rootRef"
    class="h-full min-h-0 flex flex-col justify-between bg-[#1c1c1e] text-white select-none outline-none"
    :class="inModal ? 'gap-2.5 p-3 rounded-2xl shadow-inner' : 'gap-1.5 p-2.5'"
    tabindex="0"
    @keydown="handleKeydown"
  >
    <!-- Two-line Calculator Display (Live Expression + Click-to-Copy + Expand Full Suite) -->
    <div
      class="group relative w-full text-right rounded-xl bg-white/[0.08] hover:bg-white/[0.11] border border-white/10 shrink-0 transition-colors cursor-pointer"
      :class="inModal ? 'px-3.5 py-2.5' : 'px-2.5 py-1.5 rounded-lg'"
      title="点击复制计算结果 (Ctrl+C)"
      @click="copyDisplayResult"
    >
      <div class="flex items-center justify-between gap-1.5">
        <div class="inline-flex items-center gap-1 shrink-0">
          <button
            type="button"
            class="size-4 rounded flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="复制计算结果"
            aria-label="复制计算结果"
            @click.stop="copyDisplayResult"
          >
            <Check v-if="copiedResult" class="size-3 text-emerald-400" />
            <Copy v-else class="size-2.5" />
          </button>
          <button
            v-if="!inModal"
            type="button"
            class="size-4 rounded flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="打开全能计算器（历史记录与换算套件）"
            aria-label="展开全能计算器"
            @click.stop="emit('openApp', 'calculator')"
          >
            <Maximize2 class="size-2.5" />
          </button>
        </div>
        <div
          class="font-mono tabular-nums text-zinc-400 truncate flex-1"
          :class="inModal ? 'h-4 text-xs leading-4' : 'h-3 text-[10px] leading-3'"
        >
          {{ expressionLine || '\u00A0' }}
        </div>
      </div>
      <div
        class="font-semibold tabular-nums tracking-tight text-white truncate leading-tight"
        :class="inModal ? 'text-2xl sm:text-3xl mt-0.5' : 'text-base sm:text-lg'"
      >
        {{ display }}
      </div>
    </div>

    <!-- Modal History Chips -->
    <div v-if="inModal && calcHistory.length > 0" class="flex items-center gap-1.5 overflow-x-auto pb-0.5 shrink-0">
      <button
        v-for="(h, idx) in calcHistory"
        :key="idx"
        type="button"
        class="px-2 py-0.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[10.5px] font-mono text-zinc-300 shrink-0 cursor-pointer transition-colors"
        :title="`${h.eq} ${h.result}（点击载入）`"
        @click="display = h.result; resetNext = false"
      >
        {{ h.result }}
      </button>
    </div>

    <!-- Tactile iOS Calculator Keypad -->
    <div
      class="grid grid-cols-4 grid-rows-5 flex-1 min-h-0"
      :class="inModal ? 'gap-2' : 'gap-1'"
    >
      <button
        v-for="k in KEYS"
        :key="k.label"
        type="button"
        class="font-medium transition-all cursor-pointer flex items-center justify-center active:scale-95 min-h-0 leading-none"
        :class="[
          inModal ? 'rounded-xl text-sm sm:text-base' : 'rounded-lg text-[11px]',
          k.span === 2 ? 'col-span-2' : '',
          k.kind === 'eq'
            ? 'bg-[#ff9f0a] text-white hover:bg-[#ffb340] shadow-sm font-semibold'
            : k.kind === 'op' && operator === k.op && resetNext
              ? 'bg-white text-[#ff9f0a] font-bold'
              : k.kind === 'op'
                ? 'bg-[#ff9f0a] text-white hover:bg-[#ffb340] font-semibold'
                : k.kind === 'fn'
                  ? 'bg-[#505054] text-white hover:bg-[#636368]'
                  : 'bg-[#333336] text-white hover:bg-[#444448]',
        ]"
        @click="k.action()"
      >
        {{ k.label }}
      </button>
    </div>
  </div>
</template>
