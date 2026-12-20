<script setup lang="ts">
import { ref, watch, inject, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import { Trash2, Copy, Check, History, Delete } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();
const authStore = useAuthStore();

interface CalcRecord {
  id: string;
  expr: string;
  result: string;
  time: string;
}

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_calc_history_v1' : 'zl_calc_history_guest_v1';
}

function loadHistory(): CalcRecord[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
  } catch {
    return [];
  }
}

const history = ref<CalcRecord[]>(loadHistory());
const mode = ref<'standard' | 'scientific'>('scientific');
const angleUnit = ref<'DEG' | 'RAD'>('DEG');
const display = ref('0');
const expression = ref('');
const pendingOp = ref<'+' | '-' | '*' | '/' | '^' | null>(null);
const acc = ref<number | null>(null);
const waitingNext = ref(false);
const copied = ref(false);
const mobileSidebarOpen = ref(false);

let hydratingAuth = false;
watch(() => authStore.isLoggedIn, () => {
  hydratingAuth = true;
  history.value = loadHistory();
  hydratingAuth = false;
});

watch(history, (list) => {
  if (hydratingAuth) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list.slice(0, 50)));
  } catch {}
}, { deep: true });

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return '错误';
  if (Math.abs(n) >= 1e12 || (Math.abs(n) > 0 && Math.abs(n) < 1e-7)) {
    return n.toExponential(6).replace(/\.?0+e/, 'e');
  }
  const rounded = Number(n.toPrecision(12));
  return String(rounded);
}

function opSymbol(op: string): string {
  if (op === '*') return '×';
  if (op === '/') return '÷';
  if (op === '-') return '−';
  if (op === '^') return '^';
  return '+';
}

function inputDigit(d: string) {
  if (display.value === '错误') {
    clearAll();
  }
  if (waitingNext.value) {
    display.value = d === '.' ? '0.' : d;
    waitingNext.value = false;
    return;
  }
  if (d === '.') {
    if (!display.value.includes('.')) display.value += '.';
    return;
  }
  display.value = display.value === '0' ? d : (display.value.length < 16 ? display.value + d : display.value);
}

function computeBinary(a: number, b: number, op: '+' | '-' | '*' | '/' | '^'): number {
  if (op === '+') return a + b;
  if (op === '-') return a - b;
  if (op === '*') return a * b;
  if (op === '/') return b === 0 ? NaN : a / b;
  return Math.pow(a, b);
}

function chooseOp(op: '+' | '-' | '*' | '/' | '^') {
  const cur = Number(display.value);
  if (!Number.isFinite(cur)) return;
  if (acc.value !== null && pendingOp.value && !waitingNext.value) {
    const res = computeBinary(acc.value, cur, pendingOp.value);
    acc.value = res;
    display.value = formatNum(res);
  } else {
    acc.value = cur;
  }
  pendingOp.value = op;
  expression.value = `${formatNum(acc.value)} ${opSymbol(op)}`;
  waitingNext.value = true;
}

function pushHistory(expr: string, result: string) {
  if (result === '错误') return;
  const d = new Date();
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  history.value.unshift({ id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, expr, result, time });
  if (history.value.length > 50) history.value.length = 50;
}

function evaluate() {
  if (acc.value === null || !pendingOp.value) return;
  const cur = Number(display.value);
  const expr = `${formatNum(acc.value)} ${opSymbol(pendingOp.value)} ${formatNum(cur)}`;
  const res = computeBinary(acc.value, cur, pendingOp.value);
  const resStr = formatNum(res);
  expression.value = `${expr} =`;
  display.value = resStr;
  pushHistory(expr, resStr);
  acc.value = null;
  pendingOp.value = null;
  waitingNext.value = true;
}

function clearAll() {
  display.value = '0';
  expression.value = '';
  acc.value = null;
  pendingOp.value = null;
  waitingNext.value = false;
}

function backspace() {
  if (waitingNext.value || display.value === '错误') return;
  if (display.value.length <= 1 || (display.value.length === 2 && display.value.startsWith('-'))) {
    display.value = '0';
  } else {
    display.value = display.value.slice(0, -1);
  }
}

function toggleSign() {
  const n = Number(display.value);
  if (!Number.isFinite(n) || n === 0) return;
  display.value = formatNum(-n);
}

function percent() {
  const n = Number(display.value);
  if (!Number.isFinite(n)) return;
  display.value = formatNum(n / 100);
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > 170) return NaN;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function applyUnary(fn: string) {
  const n = Number(display.value);
  if (!Number.isFinite(n)) return;
  const rad = angleUnit.value === 'DEG' ? (n * Math.PI) / 180 : n;
  let res = n;
  let label = '';
  switch (fn) {
    case 'sin': res = Math.sin(rad); label = `sin(${formatNum(n)})`; break;
    case 'cos': res = Math.cos(rad); label = `cos(${formatNum(n)})`; break;
    case 'tan': res = Math.tan(rad); label = `tan(${formatNum(n)})`; break;
    case 'sqrt': res = n < 0 ? NaN : Math.sqrt(n); label = `√(${formatNum(n)})`; break;
    case 'sq': res = n * n; label = `(${formatNum(n)})²`; break;
    case 'inv': res = n === 0 ? NaN : 1 / n; label = `1/(${formatNum(n)})`; break;
    case 'ln': res = n <= 0 ? NaN : Math.log(n); label = `ln(${formatNum(n)})`; break;
    case 'log10': res = n <= 0 ? NaN : Math.log10(n); label = `log₁₀(${formatNum(n)})`; break;
    case 'fact': res = factorial(n); label = `${formatNum(n)}!`; break;
    case 'pi': display.value = formatNum(Math.PI); waitingNext.value = false; return;
    case 'e': display.value = formatNum(Math.E); waitingNext.value = false; return;
  }
  const resStr = formatNum(res);
  expression.value = `${label} =`;
  display.value = resStr;
  pushHistory(label, resStr);
  waitingNext.value = true;
}

async function copyDisplay() {
  try {
    await navigator.clipboard.writeText(display.value);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1400);
    toast.success(`已复制 ${display.value}`);
  } catch {
    toast.error('复制失败');
  }
}

function useHistoryResult(rec: CalcRecord) {
  display.value = rec.result;
  waitingNext.value = false;
  mobileSidebarOpen.value = false;
}

const isKeptActive = ref(true);

function handleKeydown(e: KeyboardEvent) {
  if (props.active === false || !isKeptActive.value) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.key >= '0' && e.key <= '9') { e.preventDefault(); inputDigit(e.key); }
  else if (e.key === '.') { e.preventDefault(); inputDigit('.'); }
  else if (e.key === '+' || e.key === '-' || e.key === '*' || e.key === '/') { e.preventDefault(); chooseOp(e.key); }
  else if (e.key === '^') { e.preventDefault(); chooseOp('^'); }
  else if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); evaluate(); }
  else if (e.key === 'Backspace') { e.preventDefault(); backspace(); }
  else if (e.key === 'Delete') { e.preventDefault(); clearAll(); }
  else if (e.key === '%') { e.preventDefault(); percent(); }
}

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>('zenWindowMobileSidebar', null);
function syncMobileSidebar() {
  if (props.active === false) return;
  windowMobileSidebar?.register(() => {
    mobileSidebarOpen.value = !mobileSidebarOpen.value;
  });
}
watch(() => props.active, (val) => {
  if (val !== false) syncMobileSidebar();
});
onActivated(() => {
  isKeptActive.value = true;
  syncMobileSidebar();
});
onDeactivated(() => {
  isKeptActive.value = false;
});
onMounted(() => {
  syncMobileSidebar();
  window.addEventListener('keydown', handleKeydown);
});
onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown);
  if (props.active !== false) windowMobileSidebar?.register(null);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative select-none">
    <!-- Mobile Backdrop -->
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="mobileSidebarOpen = false"
    />

    <!-- Left Sidebar: History Tape -->
    <aside
      class="w-60 sm:w-64 border-r flex-col shrink-0 overflow-hidden z-20"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="p-3 border-b flex items-center justify-between shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <span class="text-xs font-semibold text-foreground inline-flex items-center gap-1.5">
          <History class="size-3.5 text-amber-500" />
          计算历史
        </span>
        <button
          v-if="history.length > 0"
          type="button"
          class="text-[11px] text-muted-foreground hover:text-destructive inline-flex items-center gap-1 cursor-pointer"
          @click="history = []"
        >
          <Trash2 class="size-3" />
          <span>清空</span>
        </button>
      </div>

      <div class="flex-1 overflow-y-auto p-2 space-y-1.5">
        <div v-if="history.length === 0" class="py-12 text-center text-xs text-muted-foreground">
          暂无计算记录
        </div>
        <button
          v-for="item in history"
          :key="item.id"
          type="button"
          class="w-full text-right px-3 py-2 rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.09] transition-colors cursor-pointer"
          @click="useHistoryResult(item)"
        >
          <div class="text-[11px] text-muted-foreground font-mono truncate">{{ item.expr }}</div>
          <div class="text-base font-bold text-foreground font-mono tabular-nums truncate mt-0.5">= {{ item.result }}</div>
        </button>
      </div>
    </aside>

    <!-- Main Calculator Body -->
    <section class="flex-1 min-w-0 flex flex-col items-center p-4 sm:p-6 overflow-y-auto">
      <div class="w-full max-w-md my-auto flex flex-col gap-3">
        <!-- Mode Toggle -->
        <div class="flex items-center justify-between gap-2">
          <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]">
            <button
              type="button"
              class="px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer"
              :class="mode === 'standard' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="mode = 'standard'"
            >
              标准
            </button>
            <button
              type="button"
              class="px-3 py-1 rounded-full text-xs font-medium transition-all cursor-pointer"
              :class="mode === 'scientific' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="mode = 'scientific'"
            >
              科学
            </button>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="md:hidden h-7 px-2.5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-[11px] text-foreground inline-flex items-center gap-1 cursor-pointer"
              title="计算历史"
              @click="mobileSidebarOpen = !mobileSidebarOpen"
            >
              <History class="size-3 text-amber-500" />
              <span>历史</span>
              <span v-if="history.length > 0" class="tabular-nums opacity-70">({{ history.length }})</span>
            </button>
            <button
              v-if="mode === 'scientific'"
              type="button"
              class="h-7 px-2.5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-[11px] font-mono font-semibold text-foreground cursor-pointer"
              @click="angleUnit = angleUnit === 'DEG' ? 'RAD' : 'DEG'"
            >
              {{ angleUnit }}
            </button>
            <button
              type="button"
              class="h-7 px-2.5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-[11px] text-foreground inline-flex items-center gap-1 cursor-pointer"
              @click="copyDisplay"
            >
              <Check v-if="copied" class="size-3 text-emerald-500" />
              <Copy v-else class="size-3" />
              <span>{{ copied ? '已复制' : '复制' }}</span>
            </button>
          </div>
        </div>

        <!-- LCD Readout -->
        <div
          class="rounded-2xl border px-4 py-3.5 text-right bg-card/85"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="h-5 text-xs font-mono text-muted-foreground truncate">
            {{ expression || '\u00A0' }}
          </div>
          <div class="text-4xl sm:text-5xl font-light font-mono tabular-nums tracking-tight text-foreground truncate mt-1">
            {{ display }}
          </div>
        </div>

        <!-- Scientific Strip -->
        <div v-if="mode === 'scientific'" class="grid grid-cols-5 gap-2">
          <button
            v-for="item in [
              { id: 'sin', label: 'sin' },
              { id: 'cos', label: 'cos' },
              { id: 'tan', label: 'tan' },
              { id: 'ln', label: 'ln' },
              { id: 'log10', label: 'log₁₀' },
              { id: 'sqrt', label: '√x' },
              { id: 'sq', label: 'x²' },
              { id: 'inv', label: '1/x' },
              { id: 'fact', label: 'n!' },
              { id: 'pi', label: 'π' },
            ]"
            :key="item.id"
            type="button"
            class="h-9 rounded-xl bg-foreground/[0.06] hover:bg-foreground/[0.12] active:scale-95 text-xs font-mono font-medium text-foreground transition-all cursor-pointer"
            @click="applyUnary(item.id)"
          >
            {{ item.label }}
          </button>
        </div>

        <!-- Standard iOS Keypad -->
        <div class="grid grid-cols-4 gap-2.5">
          <button type="button" class="h-13 rounded-2xl bg-foreground/[0.12] hover:bg-foreground/[0.18] active:scale-95 text-sm font-semibold text-foreground cursor-pointer transition-all" @click="clearAll">AC</button>
          <button type="button" class="h-13 rounded-2xl bg-foreground/[0.12] hover:bg-foreground/[0.18] active:scale-95 text-sm font-semibold text-foreground cursor-pointer transition-all" @click="toggleSign">+/−</button>
          <button type="button" class="h-13 rounded-2xl bg-foreground/[0.12] hover:bg-foreground/[0.18] active:scale-95 text-sm font-semibold text-foreground cursor-pointer transition-all" @click="percent">%</button>
          <button
            type="button"
            class="h-13 rounded-2xl active:scale-95 text-xl font-semibold cursor-pointer transition-all"
            :class="pendingOp === '/' && waitingNext ? 'bg-white text-amber-500 ring-2 ring-amber-500' : 'bg-amber-500 hover:bg-amber-400 text-white'"
            @click="chooseOp('/')"
          >÷</button>

          <button v-for="n in ['7', '8', '9']" :key="n" type="button" class="h-13 rounded-2xl bg-card/90 border hover:bg-foreground/[0.08] active:scale-95 text-lg font-medium text-foreground cursor-pointer transition-all" :style="{ borderColor: 'var(--zen-glass-border)' }" @click="inputDigit(n)">{{ n }}</button>
          <button
            type="button"
            class="h-13 rounded-2xl active:scale-95 text-xl font-semibold cursor-pointer transition-all"
            :class="pendingOp === '*' && waitingNext ? 'bg-white text-amber-500 ring-2 ring-amber-500' : 'bg-amber-500 hover:bg-amber-400 text-white'"
            @click="chooseOp('*')"
          >×</button>

          <button v-for="n in ['4', '5', '6']" :key="n" type="button" class="h-13 rounded-2xl bg-card/90 border hover:bg-foreground/[0.08] active:scale-95 text-lg font-medium text-foreground cursor-pointer transition-all" :style="{ borderColor: 'var(--zen-glass-border)' }" @click="inputDigit(n)">{{ n }}</button>
          <button
            type="button"
            class="h-13 rounded-2xl active:scale-95 text-xl font-semibold cursor-pointer transition-all"
            :class="pendingOp === '-' && waitingNext ? 'bg-white text-amber-500 ring-2 ring-amber-500' : 'bg-amber-500 hover:bg-amber-400 text-white'"
            @click="chooseOp('-')"
          >−</button>

          <button v-for="n in ['1', '2', '3']" :key="n" type="button" class="h-13 rounded-2xl bg-card/90 border hover:bg-foreground/[0.08] active:scale-95 text-lg font-medium text-foreground cursor-pointer transition-all" :style="{ borderColor: 'var(--zen-glass-border)' }" @click="inputDigit(n)">{{ n }}</button>
          <button
            type="button"
            class="h-13 rounded-2xl active:scale-95 text-xl font-semibold cursor-pointer transition-all"
            :class="pendingOp === '+' && waitingNext ? 'bg-white text-amber-500 ring-2 ring-amber-500' : 'bg-amber-500 hover:bg-amber-400 text-white'"
            @click="chooseOp('+')"
          >+</button>

          <button type="button" class="h-13 rounded-2xl bg-card/90 border hover:bg-foreground/[0.08] active:scale-95 text-lg font-medium text-foreground cursor-pointer transition-all" :style="{ borderColor: 'var(--zen-glass-border)' }" @click="inputDigit('0')">0</button>
          <button type="button" class="h-13 rounded-2xl bg-card/90 border hover:bg-foreground/[0.08] active:scale-95 text-lg font-medium text-foreground cursor-pointer transition-all" :style="{ borderColor: 'var(--zen-glass-border)' }" @click="inputDigit('.')">.</button>
          <button type="button" class="h-13 rounded-2xl bg-card/90 border hover:bg-foreground/[0.08] active:scale-95 text-foreground flex items-center justify-center cursor-pointer transition-all" :style="{ borderColor: 'var(--zen-glass-border)' }" title="退格" @click="backspace">
            <Delete class="size-4" />
          </button>
          <button type="button" class="h-13 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-95 text-xl font-semibold text-white cursor-pointer transition-all" @click="evaluate">=</button>
        </div>
      </div>
    </section>
  </div>
</template>
