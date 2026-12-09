<script setup lang="ts">
import { ref, computed } from 'vue';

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
  display.value = formatNum(res);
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
  if (/^[0-9.]$/.test(e.key)) {
    e.preventDefault();
    inputDigit(e.key);
  } else if (e.key === '+' || e.key === '-' || e.key === '*' || e.key === '/') {
    e.preventDefault();
    selectOp(e.key as Op);
  } else if (e.key === 'Enter' || e.key === '=') {
    e.preventDefault();
    evaluate();
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    backspace();
  } else if (e.key === 'Escape' || e.key.toLowerCase() === 'c') {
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
  <div
    class="h-full min-h-0 flex flex-col justify-between gap-1.5 select-none outline-none"
    tabindex="0"
    @keydown="handleKeydown"
  >
    <!-- Two-line Calculator Display (Live Expression + Current Value) -->
    <div class="px-2 py-1 text-right rounded-lg bg-foreground/[0.06] border border-foreground/10 shrink-0">
      <div class="h-3 text-[10px] font-mono tabular-nums text-muted-foreground truncate leading-3">
        {{ expressionLine || '\u00A0' }}
      </div>
      <div class="text-base sm:text-lg font-semibold tabular-nums tracking-tight text-foreground truncate leading-tight">
        {{ display }}
      </div>
    </div>

    <!-- Tactile Keypad -->
    <div class="grid grid-cols-4 grid-rows-5 gap-1 flex-1 min-h-0">
      <button
        v-for="k in KEYS"
        :key="k.label"
        type="button"
        class="rounded-md text-[11px] font-medium transition-all cursor-pointer flex items-center justify-center active:scale-95 min-h-0 leading-none"
        :class="[
          k.span === 2 ? 'col-span-2' : '',
          k.kind === 'eq'
            ? 'bg-orange-500 text-white hover:bg-orange-600 shadow-sm'
            : k.kind === 'op' && operator === k.op && resetNext
              ? 'bg-orange-500 text-white font-semibold ring-2 ring-orange-400/40'
              : k.kind === 'op'
                ? 'bg-orange-500/15 text-orange-500 dark:text-orange-400 hover:bg-orange-500/25 font-semibold'
                : k.kind === 'fn'
                  ? 'bg-foreground/10 text-muted-foreground hover:text-foreground hover:bg-foreground/15'
                  : 'bg-foreground/[0.05] text-foreground hover:bg-foreground/10',
        ]"
        @click="k.action()"
      >
        {{ k.label }}
      </button>
    </div>
  </div>
</template>
