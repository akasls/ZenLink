<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Keyboard, Gauge, RotateCcw } from 'lucide-vue-next';

import { useAuthStore } from '@/stores/auth';
const props = defineProps<{ active?: boolean }>();
const authStore = useAuthStore();
function getWpmKey() {
  return authStore.isLoggedIn ? 'zl_typing_best_wpm_v1' : 'zl_typing_best_wpm_guest_v1';
}

const activeTab = ref<'typing' | 'tester'>('typing');
const mobileSidebarOpen = ref(false);

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

// 1. Typing Speed Test
const PASSAGES: Record<string, { label: string; text: string }> = {
  en: {
    label: '英文段落',
    text: 'Simplicity is about subtracting the obvious and adding the meaningful. Great tools stay out of your way and let ideas flow naturally across every screen.',
  },
  code: {
    label: '编程代码',
    text: 'export function debounce<T extends (...args: any[]) => void>(fn: T, delay = 200) { let timer: number | null = null; return (...args: Parameters<T>) => { if (timer) clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); }; }',
  },
  zh: {
    label: '中文段落',
    text: '好的设计是尽可能少的设计。把复杂留给底层系统，把安静、克制与高效留给每天面对屏幕的自己，让每一次点击都轻快自然。',
  },
};

const mode = ref<'en' | 'code' | 'zh'>('en');
const typed = ref('');
const startedAt = ref<number | null>(null);
const finishedAt = ref<number | null>(null);
const bestWpm = ref(Number(localStorage.getItem(getWpmKey())) || 0);
watch(() => authStore.isLoggedIn, () => {
  bestWpm.value = Number(localStorage.getItem(getWpmKey())) || 0;
});

const targetText = computed(() => PASSAGES[mode.value].text);

const metrics = computed(() => {
  const src = targetText.value;
  const input = typed.value;
  let correct = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === src[i]) correct++;
  }
  const accuracy = input.length === 0 ? 100 : Math.round((correct / input.length) * 100);
  const end = finishedAt.value || (startedAt.value ? Date.now() : 0);
  const elapsedMin = startedAt.value ? Math.max(0.02, (end - startedAt.value) / 60000) : 0;
  const unitDivisor = mode.value === 'zh' ? 1 : 5;
  const wpm = elapsedMin > 0 ? Math.round(correct / unitDivisor / elapsedMin) : 0;
  const progress = Math.min(100, Math.round((input.length / src.length) * 100));
  return { correct, accuracy, wpm, progress };
});

function onTypingInput() {
  if (!startedAt.value && typed.value.length > 0) {
    startedAt.value = Date.now();
  }
  if (typed.value.length >= targetText.value.length && !finishedAt.value) {
    finishedAt.value = Date.now();
    if (metrics.value.wpm > bestWpm.value) {
      bestWpm.value = metrics.value.wpm;
      try {
        localStorage.setItem(getWpmKey(), String(bestWpm.value));
      } catch {}
    }
  }
}

function resetTyping() {
  typed.value = '';
  startedAt.value = null;
  finishedAt.value = null;
}

watch(mode, resetTyping);

// 2. Keyboard Key Tester
const KEY_ROWS = [
  ['Escape', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal', 'Backspace'],
  ['Tab', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight'],
  ['CapsLock', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'Enter'],
  ['ShiftLeft', 'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash', 'ShiftRight'],
  ['ControlLeft', 'MetaLeft', 'AltLeft', 'Space', 'AltRight', 'ControlRight'],
];

const KEY_LABELS: Record<string, string> = {
  Escape: 'Esc', Minus: '-', Equal: '=', Backspace: '⌫', Tab: 'Tab',
  BracketLeft: '[', BracketRight: ']', CapsLock: 'Caps', Semicolon: ';',
  Quote: "'", Enter: '↵', ShiftLeft: 'Shift', ShiftRight: 'Shift',
  Comma: ',', Period: '.', Slash: '/', ControlLeft: 'Ctrl', ControlRight: 'Ctrl',
  MetaLeft: '⌘/Win', AltLeft: 'Alt', AltRight: 'Alt', Space: 'Space',
};

function keyLabel(code: string) {
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

const activeKeys = ref<Set<string>>(new Set());
const testedKeys = ref<Set<string>>(new Set());
const lastKeyInfo = ref('按下键盘任意键开始检测');

function onKeyDown(e: KeyboardEvent) {
  if (props.active === false || activeTab.value !== 'tester') return;
  activeKeys.value = new Set(activeKeys.value).add(e.code);
  testedKeys.value = new Set(testedKeys.value).add(e.code);
  lastKeyInfo.value = `Key: "${e.key}" · Code: ${e.code}`;
}

function onKeyUp(e: KeyboardEvent) {
  if (activeKeys.value.has(e.code)) {
    const next = new Set(activeKeys.value);
    next.delete(e.code);
    activeKeys.value = next;
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  mobileSidebarHost?.register(null);
});
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'typing' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'typing'; mobileSidebarOpen = false"
        >
          <Gauge class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">打字测速 (WPM)</div>
            <div class="text-[10.5px] opacity-70 truncate">中英与代码实时统计</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'tester' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'tester'; mobileSidebarOpen = false"
        >
          <Keyboard class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">按键触发检测</div>
            <div class="text-[10.5px] opacity-70 truncate">机械键盘键位排查</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- 1. Typing Speed -->
      <div v-if="activeTab === 'typing'" class="max-w-3xl mx-auto space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <button
              v-for="(item, key) in PASSAGES"
              :key="key"
              type="button"
              class="h-8 px-3.5 rounded-full text-xs font-medium cursor-pointer transition-colors"
              :class="mode === key ? 'bg-primary text-primary-foreground' : 'bg-muted/60 hover:bg-muted'"
              @click="mode = key as any"
            >
              {{ item.label }}
            </button>
          </div>
          <button
            type="button"
            class="h-8 px-3 rounded-full bg-muted text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            @click="resetTyping"
          >
            <RotateCcw class="size-3.5" />重新开始
          </button>
        </div>

        <div class="grid grid-cols-3 gap-3">
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">实时速度</div>
            <div class="text-2xl font-bold tabular-nums mt-1 text-indigo-500">{{ metrics.wpm }} WPM</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">准确率</div>
            <div class="text-2xl font-bold tabular-nums mt-1 text-emerald-500">{{ metrics.accuracy }}%</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">历史最高</div>
            <div class="text-2xl font-bold tabular-nums mt-1">{{ bestWpm }} WPM</div>
          </div>
        </div>

        <!-- Character Highlight Stage -->
        <div class="rounded-3xl p-5 bg-muted/30 border border-border/60 font-mono text-sm sm:text-base leading-loose select-none">
          <span
            v-for="(ch, idx) in targetText"
            :key="idx"
            :class="
              idx < typed.length
                ? typed[idx] === ch
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'bg-rose-500/25 text-rose-600 dark:text-rose-300 rounded'
                : idx === typed.length
                  ? 'bg-primary/25 text-foreground rounded px-[1px]'
                  : 'text-muted-foreground/65'
            "
          >{{ ch }}</span>
        </div>

        <textarea
          v-model="typed"
          rows="4"
          placeholder="在此照着上方文本开始打字..."
          class="w-full p-4 rounded-2xl bg-muted/40 border border-border/60 font-mono text-sm outline-none resize-none"
          @input="onTypingInput"
        />
      </div>

      <!-- 2. Keyboard Tester -->
      <div v-else class="max-w-4xl mx-auto space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-base font-semibold">键盘按键触发检测器</h2>
            <p class="text-xs font-mono text-muted-foreground mt-0.5">{{ lastKeyInfo }}（已检测 {{ testedKeys.size }} 键）</p>
          </div>
          <button
            type="button"
            class="h-8 px-3 rounded-full bg-muted text-xs font-medium cursor-pointer"
            @click="testedKeys = new Set(); lastKeyInfo = '已重置记录'"
          >
            重置记录
          </button>
        </div>

        <div class="rounded-3xl p-3.5 sm:p-5 bg-muted/30 border border-border/50 space-y-1.5 select-none">
          <div v-for="(row, rIdx) in KEY_ROWS" :key="rIdx" class="flex items-center gap-1 sm:gap-1.5 w-full">
            <div
              v-for="code in row"
              :key="code"
              class="h-10 sm:h-11 rounded-lg sm:rounded-xl border flex items-center justify-center text-[10px] sm:text-[11px] font-mono font-semibold transition-all min-w-0 px-1"
              :class="[
                code === 'Space'
                  ? 'flex-[5]'
                  : code.includes('Shift') || code === 'Backspace' || code === 'Enter' || code === 'CapsLock' || code === 'Tab'
                    ? 'flex-[1.6]'
                    : code === 'Escape'
                      ? 'flex-[1.35]'
                      : 'flex-1',
                activeKeys.has(code)
                  ? 'bg-primary text-primary-foreground border-primary scale-95 shadow-md'
                  : testedKeys.has(code)
                    ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 border-emerald-500/40'
                    : 'bg-background/80 text-foreground/80 border-border/60',
              ]"
            >
              <span class="truncate">{{ keyLabel(code) }}</span>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
