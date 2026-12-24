<script setup lang="ts">
import { ref, computed, watch, onMounted, onDeactivated, onUnmounted } from 'vue';
import {
  Plus,
  X,
  Coins,
  Dices,
  RotateCw,
  RotateCcw,
  Sparkles,
  Disc3,
  Trash2,
  ArrowLeft,
} from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

type ToolMode = 'wheel' | 'coin' | 'dice';

const authStore = useAuthStore();
const ADMIN_STORAGE_KEY = 'zl_decision_wheel_v2';
const GUEST_STORAGE_KEY = 'zl_decision_wheel_guest_v2';

function getStorageKey(): string {
  return authStore.isLoggedIn ? ADMIN_STORAGE_KEY : GUEST_STORAGE_KEY;
}

const SLICE_COLORS = [
  '#f43f5e', // Rose
  '#f97316', // Coral Orange
  '#f59e0b', // Warm Amber
  '#10b981', // Emerald
  '#06b6d4', // Cyan
  '#3b82f6', // Sky Blue
  '#6366f1', // Indigo
  '#8b5cf6', // Violet
  '#ec4899', // Pink
  '#14b8a6', // Teal
  '#eab308', // Gold
  '#a855f7', // Purple
];

interface DecisionPreset {
  id: string;
  name: string;
  options: string[];
}

const PRESETS: DecisionPreset[] = [
  { id: 'food', name: '今天吃什么', options: ['火锅', '烤肉', '拉面', '轻食沙拉', '麻辣烫', '炒菜', '寿司', '汉堡'] },
  { id: 'drink', name: '下午茶', options: ['生椰拿铁', '冰美式', '杨枝甘露', '柠檬茶', '抹茶拿铁', '气泡水'] },
  { id: 'weekend', name: '周末去哪', options: ['看电影', '爬山露营', '逛书店', '在家放空', '咖啡馆', '骑行'] },
  { id: 'yesno', name: '做不做', options: ['立刻行动', '再想想', '果断放弃', '大胆一试', '明天再说', '冲就完事'] },
];

const DICE_PIPS: Record<number, Array<[number, number]>> = {
  1: [[1, 1]],
  2: [[0, 2], [2, 0]],
  3: [[0, 2], [1, 1], [2, 0]],
  4: [[0, 0], [0, 2], [2, 0], [2, 2]],
  5: [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
  6: [[0, 0], [0, 1], [0, 2], [2, 0], [2, 1], [2, 2]],
};

function loadSavedState(): {
  activePresetId: string;
  options: string[];
  history: string[];
  coinHeadsLabel: string;
  coinTailsLabel: string;
} {
  try {
    const raw = localStorage.getItem(getStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.options) && parsed.options.length >= 2) {
        return {
          activePresetId: typeof parsed.activePresetId === 'string' ? parsed.activePresetId : 'food',
          options: parsed.options.slice(0, 12),
          history: Array.isArray(parsed.history) ? parsed.history.slice(0, 10) : [],
          coinHeadsLabel: typeof parsed.coinHeadsLabel === 'string' && parsed.coinHeadsLabel.trim() ? parsed.coinHeadsLabel : '去做',
          coinTailsLabel: typeof parsed.coinTailsLabel === 'string' && parsed.coinTailsLabel.trim() ? parsed.coinTailsLabel : '不做',
        };
      }
    }
  } catch {}
  return {
    activePresetId: PRESETS[0].id,
    options: [...PRESETS[0].options],
    history: [],
    coinHeadsLabel: '去做',
    coinTailsLabel: '不做',
  };
}

const rootEl = ref<HTMLElement | null>(null);
const mode = ref<ToolMode>('wheel');
const settingsOpen = ref(false);

const saved = loadSavedState();
const activePresetId = ref(saved.activePresetId);
const options = ref<string[]>(saved.options);
const history = ref<string[]>(saved.history);
const newOption = ref('');

// 转盘状态
const rotation = ref(0);
const spinning = ref(false);
const winner = ref('');
const winnerIndex = ref<number | null>(null);

// 硬币状态
const coinSide = ref<'heads' | 'tails'>('heads');
const coinFlipping = ref(false);
const coinRotY = ref(0);
const coinHeadsLabel = ref(saved.coinHeadsLabel);
const coinTailsLabel = ref(saved.coinTailsLabel);
const coinStats = ref({ heads: 0, tails: 0 });
const coinHasFlipped = ref(false);

// 骰子状态
const diceCount = ref<1 | 2>(1);
const diceValues = ref<number[]>([6]);
const diceRolling = ref(false);
const diceHasRolled = ref(false);

watch(settingsOpen, (open) => {
  window.dispatchEvent(
    new CustomEvent('zenlink:plugin-settings-state', {
      detail: { viewId: 'decision-wheel', open },
    })
  );
});

let hydratingAuthSwitch = false;
watch(
  () => authStore.isLoggedIn,
  () => {
    hydratingAuthSwitch = true;
    const next = loadSavedState();
    activePresetId.value = next.activePresetId;
    options.value = next.options;
    history.value = next.history;
    coinHeadsLabel.value = next.coinHeadsLabel;
    coinTailsLabel.value = next.coinTailsLabel;
    winner.value = '';
    winnerIndex.value = null;
    queueMicrotask(() => {
      hydratingAuthSwitch = false;
    });
  },
  { flush: 'sync' }
);

watch(
  [activePresetId, options, history, coinHeadsLabel, coinTailsLabel],
  () => {
    if (hydratingAuthSwitch) return;
    try {
      localStorage.setItem(
        getStorageKey(),
        JSON.stringify({
          activePresetId: activePresetId.value,
          options: options.value,
          history: history.value,
          coinHeadsLabel: coinHeadsLabel.value,
          coinTailsLabel: coinTailsLabel.value,
        })
      );
      window.dispatchEvent(new CustomEvent('zenlink:decision-updated'));
    } catch {}
  },
  { deep: true }
);

const isCustomOptions = computed(() => {
  const matched = PRESETS.find((p) => p.id === activePresetId.value);
  if (!matched) return true;
  if (matched.options.length !== options.value.length) return true;
  return matched.options.some((o, i) => o !== options.value[i]);
});

const bezelDots = Array.from({ length: 12 }, (_, i) => {
  const angle = (i * 30 - 90) * (Math.PI / 180);
  return {
    cx: 160 + 150 * Math.cos(angle),
    cy: 160 + 150 * Math.sin(angle),
  };
});

const slices = computed(() => {
  const list = options.value.length >= 2 ? options.value : ['选项 A', '选项 B'];
  const count = list.length;
  const step = 360 / count;
  const r = 138;
  const textRadius = count <= 4 ? 76 : count <= 8 ? 88 : 94;
  const fontSize = count <= 4 ? 13 : count <= 8 ? 11.5 : 10;

  return list.map((label, i) => {
    const startAngle = i * step - 90;
    const endAngle = (i + 1) * step - 90;
    const midAngle = startAngle + step / 2;
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const x1 = 160 + r * Math.cos(rad(startAngle));
    const y1 = 160 + r * Math.sin(rad(startAngle));
    const x2 = 160 + r * Math.cos(rad(endAngle));
    const y2 = 160 + r * Math.sin(rad(endAngle));
    const largeArc = step > 180 ? 1 : 0;
    const tx = 160 + textRadius * Math.cos(rad(midAngle));
    const ty = 160 + textRadius * Math.sin(rad(midAngle));
    const maxChars = count <= 6 ? 7 : 5;
    return {
      label,
      displayLabel: label.length > maxChars ? `${label.slice(0, maxChars)}…` : label,
      color: SLICE_COLORS[i % SLICE_COLORS.length],
      path: `M160,160 L${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${largeArc},1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`,
      tx,
      ty,
      fontSize,
      midAngle: midAngle + 90,
    };
  });
});

const winnerColor = computed(() => {
  if (winnerIndex.value === null) return '#f43f5e';
  return SLICE_COLORS[winnerIndex.value % SLICE_COLORS.length];
});

let spinTimer: ReturnType<typeof setTimeout> | null = null;
let coinTimer: ReturnType<typeof setTimeout> | null = null;
let diceInterval: ReturnType<typeof setInterval> | null = null;
let diceTimer: ReturnType<typeof setTimeout> | null = null;

function spinWheel() {
  if (spinning.value || slices.value.length < 2) return;
  spinning.value = true;
  winner.value = '';
  winnerIndex.value = null;

  const extraSpins = (5 + Math.floor(Math.random() * 2)) * 360;
  const randomAngle = Math.floor(Math.random() * 360);
  rotation.value += extraSpins + randomAngle;

  if (spinTimer) clearTimeout(spinTimer);
  spinTimer = setTimeout(() => {
    spinTimer = null;
    spinning.value = false;
    const normalized = ((360 - (rotation.value % 360)) + 360) % 360;
    const step = 360 / slices.value.length;
    const idx = Math.floor(normalized / step) % slices.value.length;
    const picked = slices.value[idx]?.label || '';
    winner.value = picked;
    winnerIndex.value = idx;
    if (picked) {
      history.value = [picked, ...history.value].slice(0, 8);
    }
  }, 3400);
}

function applyPreset(preset: DecisionPreset) {
  if (spinning.value) return;
  activePresetId.value = preset.id;
  options.value = [...preset.options];
  winner.value = '';
  winnerIndex.value = null;
  rotation.value = 0;
}

function resetCurrentOptions() {
  if (spinning.value) return;
  const fallback = PRESETS.find((p) => p.id === activePresetId.value) || PRESETS[0];
  applyPreset(fallback);
  toast.info(`已恢复「${fallback.name}」默认选项`);
}

function addOption() {
  if (spinning.value) return;
  const val = newOption.value.trim().slice(0, 14);
  if (!val) return;
  if (options.value.length >= 12) {
    toast.warning('转盘最多支持 12 个选项');
    return;
  }
  if (options.value.includes(val)) {
    toast.info(`「${val}」已在选项中`);
    return;
  }
  options.value.push(val);
  activePresetId.value = 'custom';
  winner.value = '';
  winnerIndex.value = null;
  newOption.value = '';
}

function removeOption(idx: number) {
  if (spinning.value) return;
  if (options.value.length <= 2) {
    toast.warning('至少保留 2 个选项');
    return;
  }
  options.value.splice(idx, 1);
  activePresetId.value = 'custom';
  winner.value = '';
  winnerIndex.value = null;
}

function removeWinnerOption() {
  if (spinning.value || winnerIndex.value === null) return;
  if (options.value.length <= 2) {
    toast.warning('至少保留 2 个选项');
    return;
  }
  const removed = options.value[winnerIndex.value];
  options.value.splice(winnerIndex.value, 1);
  activePresetId.value = 'custom';
  winner.value = '';
  winnerIndex.value = null;
  if (removed) toast.info(`已从转盘移出「${removed}」`);
}

function flipCoin() {
  if (coinFlipping.value) return;
  coinFlipping.value = true;
  const isHeads = Math.random() < 0.5;
  const targetMod = isHeads ? 0 : 180;
  const base = Math.floor(coinRotY.value / 360) * 360;
  coinRotY.value = base + 1440 + targetMod;

  if (coinTimer) clearTimeout(coinTimer);
  coinTimer = setTimeout(() => {
    coinTimer = null;
    coinFlipping.value = false;
    coinHasFlipped.value = true;
    coinSide.value = isHeads ? 'heads' : 'tails';
    if (isHeads) coinStats.value.heads += 1;
    else coinStats.value.tails += 1;
    const label = isHeads ? (coinHeadsLabel.value.trim() || '正面') : (coinTailsLabel.value.trim() || '反面');
    history.value = [`硬币 · ${label}`, ...history.value].slice(0, 8);
  }, 820);
}

function setDiceCount(n: 1 | 2) {
  if (diceRolling.value) return;
  diceCount.value = n;
  diceValues.value = n === 1 ? [diceValues.value[0] || 6] : [diceValues.value[0] || 6, diceValues.value[1] || 3];
  diceHasRolled.value = false;
}

function rollDice() {
  if (diceRolling.value) return;
  diceRolling.value = true;
  if (diceInterval) clearInterval(diceInterval);
  if (diceTimer) clearTimeout(diceTimer);

  diceInterval = setInterval(() => {
    diceValues.value = Array.from({ length: diceCount.value }, () => Math.floor(Math.random() * 6) + 1);
  }, 70);

  diceTimer = setTimeout(() => {
    if (diceInterval) clearInterval(diceInterval);
    diceInterval = null;
    diceTimer = null;
    const finalVals = Array.from({ length: diceCount.value }, () => Math.floor(Math.random() * 6) + 1);
    diceValues.value = finalVals;
    diceRolling.value = false;
    diceHasRolled.value = true;
    const sum = finalVals.reduce((a, b) => a + b, 0);
    history.value = [
      diceCount.value === 1 ? `骰子 · ${sum} 点` : `双骰 · ${finalVals.join('+')} = ${sum}`,
      ...history.value,
    ].slice(0, 8);
  }, 620);
}

const diceTotal = computed(() => diceValues.value.reduce((a, b) => a + b, 0));

function onPluginSettingsToggle(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string; open?: boolean }>)?.detail;
  if (detail?.viewId !== 'decision-wheel') return;
  settingsOpen.value = typeof detail.open === 'boolean' ? detail.open : !settingsOpen.value;
}

function onKeydown(e: KeyboardEvent) {
  if (!rootEl.value || rootEl.value.offsetParent === null) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (e.key === 'Escape' && settingsOpen.value) {
    e.preventDefault();
    e.stopImmediatePropagation();
    settingsOpen.value = false;
    return;
  }
  if (settingsOpen.value) return;
  const target = e.target as HTMLElement | null;
  const tag = (target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button') return;

  if (e.code === 'Space' || e.key === ' ') {
    e.preventDefault();
    if (mode.value === 'wheel') spinWheel();
    else if (mode.value === 'coin') flipCoin();
    else rollDice();
  }
}

function stopAllAnimations() {
  if (spinTimer) {
    clearTimeout(spinTimer);
    spinTimer = null;
  }
  if (coinTimer) {
    clearTimeout(coinTimer);
    coinTimer = null;
  }
  if (diceInterval) {
    clearInterval(diceInterval);
    diceInterval = null;
  }
  if (diceTimer) {
    clearTimeout(diceTimer);
    diceTimer = null;
  }
  spinning.value = false;
  coinFlipping.value = false;
  diceRolling.value = false;
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive === false) stopAllAnimations();
  }
);

onDeactivated(() => {
  stopAllAnimations();
});

onMounted(() => {
  window.addEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
  window.addEventListener('keydown', onKeydown, true);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:plugin-settings-toggle', onPluginSettingsToggle);
  window.removeEventListener('keydown', onKeydown, true);
  stopAllAnimations();
});
</script>

<template>
  <div ref="rootEl" class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Top Bar: Mode Switcher + Scenario Pills (Hidden in Settings View) -->
    <header
      v-if="!settingsOpen"
      class="px-4 sm:px-6 py-2.5 border-b flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] shrink-0"
        role="tablist"
        aria-label="决策方式"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'wheel'"
          class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer"
          :class="
            mode === 'wheel'
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="mode = 'wheel'"
        >
          <Disc3 class="size-3.5" />
          <span>转盘</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'coin'"
          class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer"
          :class="
            mode === 'coin'
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="mode = 'coin'"
        >
          <Coins class="size-3.5" />
          <span>硬币</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="mode === 'dice'"
          class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer"
          :class="
            mode === 'dice'
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="mode = 'dice'"
        >
          <Dices class="size-3.5" />
          <span>骰子</span>
        </button>
      </div>

      <div
        v-if="mode === 'wheel'"
        class="flex items-center gap-1.5 overflow-x-auto scrollbar-none min-w-0 py-0.5"
        aria-label="预设场景"
      >
        <button
          v-for="p in PRESETS"
          :key="p.id"
          type="button"
          :disabled="spinning"
          class="shrink-0 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer disabled:opacity-50"
          :class="
            activePresetId === p.id
              ? 'bg-primary text-primary-foreground font-medium shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/80 hover:bg-foreground/[0.1]'
          "
          @click="applyPreset(p)"
        >
          {{ p.name }}
        </button>
      </div>
    </header>

    <!-- Settings View (Opened via Top-Right Gear Button) -->
    <main v-if="settingsOpen" class="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5">
      <div class="max-w-xl mx-auto space-y-5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5">
            <button
              type="button"
              class="h-8 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs font-medium text-foreground inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              @click="settingsOpen = false"
            >
              <ArrowLeft class="size-3.5" />
              <span>返回</span>
            </button>
            <h2 class="text-sm font-semibold text-foreground m-0">选项设置</h2>
          </div>
          <button
            v-if="isCustomOptions"
            type="button"
            :disabled="spinning"
            class="h-7 px-2.5 rounded-full bg-foreground/[0.05] hover:bg-foreground/[0.1] text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45"
            @click="resetCurrentOptions"
          >
            <RotateCcw class="size-3" />
            <span>恢复默认</span>
          </button>
        </div>

        <!-- Wheel Options Card -->
        <section
          class="rounded-2xl border p-4 space-y-3.5"
          :style="{
            backgroundColor: 'var(--zen-window-card)',
            borderColor: 'var(--zen-glass-border)',
          }"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-foreground">转盘选项</span>
            <span class="text-[11px] font-mono tabular-nums text-muted-foreground">{{ options.length }} / 12</span>
          </div>

          <form class="flex items-center gap-2" @submit.prevent="addOption">
            <input
              v-model="newOption"
              type="text"
              maxlength="14"
              :disabled="spinning"
              placeholder="输入新选项，回车添加..."
              class="flex-1 min-w-0 h-9 px-3.5 rounded-xl bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:ring-2 focus:ring-primary/35 transition-all"
            />
            <button
              type="submit"
              :disabled="spinning || !newOption.trim()"
              class="h-9 px-3.5 rounded-xl bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 active:scale-95 disabled:opacity-45 inline-flex items-center gap-1 shrink-0 cursor-pointer transition-all"
              aria-label="添加选项"
            >
              <Plus class="size-3.5" />
              <span>添加</span>
            </button>
          </form>

          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div
              v-for="(opt, idx) in options"
              :key="`${opt}-${idx}`"
              class="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.08] text-xs text-foreground/90 transition-colors"
            >
              <span class="flex items-center gap-2 min-w-0">
                <span
                  class="size-2 rounded-full shrink-0"
                  :style="{ backgroundColor: SLICE_COLORS[idx % SLICE_COLORS.length] }"
                />
                <span class="truncate">{{ opt }}</span>
              </span>
              <button
                type="button"
                :disabled="spinning"
                class="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 size-5 rounded-md flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer transition-all shrink-0 disabled:opacity-30"
                title="删除选项"
                aria-label="删除选项"
                @click="removeOption(idx)"
              >
                <X class="size-3" />
              </button>
            </div>
          </div>
        </section>

        <!-- Coin Labels Card -->
        <section
          class="rounded-2xl border p-4 space-y-3"
          :style="{
            backgroundColor: 'var(--zen-window-card)',
            borderColor: 'var(--zen-glass-border)',
          }"
        >
          <span class="text-xs font-semibold text-foreground block">硬币文案</span>
          <div class="grid grid-cols-2 gap-3">
            <label class="space-y-1">
              <span class="text-[11px] text-muted-foreground">正面代表</span>
              <input
                v-model="coinHeadsLabel"
                type="text"
                maxlength="10"
                class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35"
              />
            </label>
            <label class="space-y-1">
              <span class="text-[11px] text-muted-foreground">反面代表</span>
              <input
                v-model="coinTailsLabel"
                type="text"
                maxlength="10"
                class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35"
              />
            </label>
          </div>
        </section>

        <!-- History Management -->
        <section
          v-if="history.length > 0"
          class="rounded-2xl border p-4 space-y-2.5"
          :style="{
            backgroundColor: 'var(--zen-window-card)',
            borderColor: 'var(--zen-glass-border)',
          }"
        >
          <div class="flex items-center justify-between text-xs">
            <span class="font-semibold text-foreground">最近记录</span>
            <button
              type="button"
              class="text-[11px] text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
              @click="history = []"
            >
              清空记录
            </button>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <span
              v-for="(item, idx) in history"
              :key="`${item}-${idx}`"
              class="px-2.5 py-1 rounded-lg text-[11px] bg-foreground/[0.05] text-foreground/85"
            >
              {{ item }}
            </span>
          </div>
        </section>
      </div>
    </main>

    <!-- Pure Centered Main Stage -->
    <main v-else class="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-3 flex flex-col">
      <!-- 1. Pure Centered Wheel Stage -->
      <div
        v-if="mode === 'wheel'"
        class="w-full max-w-xl mx-auto my-auto flex flex-col items-center justify-center gap-3.5 sm:gap-4"
      >
        <!-- Result Slot -->
        <div class="h-9 flex items-center justify-center shrink-0">
          <div
            v-if="winner"
            class="inline-flex items-center gap-2 pl-4 pr-2.5 py-1.5 rounded-full border shadow-xs animate-in fade-in zoom-in-95 duration-200"
            :style="{
              backgroundColor: 'var(--zen-window-card)',
              borderColor: 'var(--zen-glass-border)',
            }"
          >
            <span class="size-2.5 rounded-full shrink-0" :style="{ backgroundColor: winnerColor }" />
            <span class="text-sm font-bold text-foreground">{{ winner }}</span>
            <button
              v-if="options.length > 2"
              type="button"
              class="ml-0.5 size-6 rounded-full hover:bg-destructive/12 text-muted-foreground hover:text-destructive inline-flex items-center justify-center transition-colors cursor-pointer"
              title="从转盘移出该选项"
              aria-label="从转盘移出该选项"
              @click="removeWinnerOption"
            >
              <Trash2 class="size-3" />
            </button>
          </div>
          <div v-else class="text-xs text-muted-foreground">
            {{ spinning ? '转动中，马上揭晓…' : '点击中心圆钮或按空格开始' }}
          </div>
        </div>

        <!-- Tactile Centered Wheel -->
        <div class="relative flex items-center justify-center">
          <div class="absolute -top-2.5 left-1/2 -translate-x-1/2 z-20 drop-shadow-md pointer-events-none">
            <svg width="26" height="30" viewBox="0 0 26 30" fill="none">
              <path
                d="M13 28L3.5 9.5C2 6.5 4.2 3 7.5 3H18.5C21.8 3 24 6.5 22.5 9.5L13 28Z"
                fill="hsl(var(--primary))"
                stroke="white"
                stroke-width="2.2"
                stroke-linejoin="round"
              />
              <circle cx="13" cy="9.5" r="2.5" fill="white" />
            </svg>
          </div>

          <div
            class="relative size-[min(17.5rem,44dvh)] sm:size-[min(19.5rem,46dvh)] lg:size-[min(21rem,48dvh)] rounded-full p-2.5 shadow-xl border shrink-0"
            :style="{
              backgroundColor: 'var(--zen-window-card)',
              borderColor: 'var(--zen-glass-border)',
            }"
          >
            <svg viewBox="0 0 320 320" class="absolute inset-0 size-full pointer-events-none">
              <circle
                v-for="(dot, i) in bezelDots"
                :key="i"
                :cx="dot.cx"
                :cy="dot.cy"
                r="2.2"
                fill="currentColor"
                class="text-foreground/20"
              />
            </svg>

            <svg
              viewBox="0 0 320 320"
              class="relative size-full rounded-full drop-shadow-sm"
              :style="{
                transform: `rotate(${rotation}deg)`,
                transition: spinning ? 'transform 3.4s cubic-bezier(0.14, 0.85, 0.22, 1)' : 'none',
              }"
            >
              <g
                v-for="(s, i) in slices"
                :key="`${s.label}-${i}`"
                :style="{
                  opacity: winnerIndex !== null && winnerIndex !== i ? 0.68 : 1,
                  transition: 'opacity 0.28s ease',
                }"
              >
                <path
                  :d="s.path"
                  :fill="s.color"
                  stroke="rgba(255,255,255,0.35)"
                  stroke-width="1.5"
                />
                <text
                  :x="s.tx"
                  :y="s.ty"
                  fill="white"
                  :font-size="s.fontSize"
                  font-weight="600"
                  text-anchor="middle"
                  dominant-baseline="middle"
                  style="text-shadow: 0 1px 2px rgba(0, 0, 0, 0.28)"
                  :transform="`rotate(${s.midAngle}, ${s.tx}, ${s.ty})`"
                >
                  {{ s.displayLabel }}
                </text>
              </g>
              <circle cx="160" cy="160" r="138" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2" />
            </svg>

            <button
              type="button"
              :disabled="spinning"
              class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 size-16 rounded-full bg-background text-foreground shadow-lg ring-4 ring-white/85 dark:ring-zinc-800/90 flex items-center justify-center font-bold text-xs tracking-wide hover:scale-105 active:scale-95 disabled:opacity-80 transition-transform cursor-pointer"
              aria-label="开始转动转盘"
              @click="spinWheel"
            >
              <Sparkles v-if="spinning" class="size-4 text-primary animate-pulse" />
              <span v-else>GO</span>
            </button>
          </div>
        </div>

        <!-- Primary Action -->
        <button
          type="button"
          :disabled="spinning"
          class="h-9 px-8 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-92 active:scale-95 disabled:opacity-60 transition-all cursor-pointer shadow-sm"
          @click="spinWheel"
        >
          <RotateCw class="size-3.5" :class="{ 'animate-spin': spinning }" />
          <span>{{ spinning ? '抽取中...' : winner ? '再抽一次' : '开始抽签' }}</span>
        </button>

        <!-- Quiet Single-Line Recent Picks -->
        <div
          v-if="history.length > 0"
          class="flex items-center justify-center gap-1.5 flex-wrap max-w-md text-[11px] text-muted-foreground"
        >
          <span>最近：</span>
          <span
            v-for="(item, idx) in history.slice(0, 5)"
            :key="`${item}-${idx}`"
            class="px-2 py-0.5 rounded-full bg-foreground/[0.05] text-foreground/75 truncate max-w-[110px]"
          >
            {{ item }}
          </span>
        </div>
      </div>

      <!-- 2. Pure Centered 3D Coin Stage -->
      <div
        v-else-if="mode === 'coin'"
        class="w-full max-w-md mx-auto my-auto flex flex-col items-center justify-center gap-6 py-4"
      >
        <div class="h-8 flex items-center justify-center">
          <span v-if="coinHasFlipped && !coinFlipping" class="text-sm font-bold text-foreground">
            {{ coinSide === 'heads' ? `正面 · ${coinHeadsLabel || '正面'}` : `反面 · ${coinTailsLabel || '反面'}` }}
          </span>
          <span v-else class="text-xs text-muted-foreground">
            {{ coinFlipping ? '硬币翻转中…' : '点击硬币或按空格抛一次' }}
          </span>
        </div>

        <button
          type="button"
          class="relative size-44 sm:size-48 cursor-pointer focus-visible:outline-none [perspective:900px]"
          aria-label="抛硬币"
          @click="flipCoin"
        >
          <div
            class="relative size-full [transform-style:preserve-3d]"
            :style="{
              transform: `rotateY(${coinRotY}deg)`,
              transition: 'transform 0.82s cubic-bezier(0.22, 1, 0.36, 1)',
            }"
          >
            <div
              class="absolute inset-0 rounded-full flex flex-col items-center justify-center gap-1 shadow-xl [backface-visibility:hidden] border-4 border-amber-200/80 dark:border-amber-300/40"
              style="background: radial-gradient(circle at 32% 28%, #fde68a 0%, #f59e0b 65%, #d97706 100%)"
            >
              <div class="absolute inset-2.5 rounded-full border border-white/40 pointer-events-none" />
              <span class="text-3xl font-black text-amber-950/90 tracking-tight">正</span>
              <span class="text-xs font-semibold text-amber-950/75 max-w-[115px] truncate px-2">
                {{ coinHeadsLabel || '正面' }}
              </span>
            </div>
            <div
              class="absolute inset-0 rounded-full flex flex-col items-center justify-center gap-1 shadow-xl [backface-visibility:hidden] [transform:rotateY(180deg)] border-4 border-slate-200/80 dark:border-slate-400/35"
              style="background: radial-gradient(circle at 32% 28%, #f8fafc 0%, #cbd5e1 65%, #94a3b8 100%)"
            >
              <div class="absolute inset-2.5 rounded-full border border-white/50 pointer-events-none" />
              <span class="text-3xl font-black text-slate-800 tracking-tight">反</span>
              <span class="text-xs font-semibold text-slate-700 max-w-[115px] truncate px-2">
                {{ coinTailsLabel || '反面' }}
              </span>
            </div>
          </div>
        </button>

        <button
          type="button"
          :disabled="coinFlipping"
          class="h-9 px-8 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-92 active:scale-95 disabled:opacity-60 transition-all cursor-pointer shadow-sm"
          @click="flipCoin"
        >
          <Coins class="size-3.5" />
          <span>{{ coinFlipping ? '翻转中...' : '抛硬币' }}</span>
        </button>

        <div
          v-if="coinStats.heads + coinStats.tails > 0"
          class="flex items-center gap-3 text-[11px] text-muted-foreground"
        >
          <span>正面 {{ coinStats.heads }} · 反面 {{ coinStats.tails }}</span>
          <button
            type="button"
            class="hover:text-foreground transition-colors cursor-pointer"
            @click="coinStats = { heads: 0, tails: 0 }; coinHasFlipped = false"
          >
            清零
          </button>
        </div>
      </div>

      <!-- 3. Pure Centered Dice Stage -->
      <div
        v-else
        class="w-full max-w-md mx-auto my-auto flex flex-col items-center justify-center gap-6 py-4"
      >
        <div class="flex items-center gap-1 p-0.5 rounded-full bg-foreground/[0.06]">
          <button
            type="button"
            class="h-7 px-3.5 rounded-full text-xs transition-all cursor-pointer"
            :class="diceCount === 1 ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="setDiceCount(1)"
          >
            单颗骰子
          </button>
          <button
            type="button"
            class="h-7 px-3.5 rounded-full text-xs transition-all cursor-pointer"
            :class="diceCount === 2 ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
            @click="setDiceCount(2)"
          >
            双颗骰子
          </button>
        </div>

        <div class="h-7 flex items-center justify-center">
          <span v-if="diceHasRolled && !diceRolling" class="text-sm font-bold text-foreground">
            {{ diceCount === 1 ? `掷出 ${diceTotal} 点` : `${diceValues[0]} + ${diceValues[1]} = ${diceTotal} 点` }}
          </span>
          <span v-else class="text-xs text-muted-foreground">
            {{ diceRolling ? '摇晃中…' : '点击骰子或按空格掷一次' }}
          </span>
        </div>

        <button
          type="button"
          class="flex items-center justify-center gap-5 cursor-pointer focus-visible:outline-none py-2"
          aria-label="掷骰子"
          @click="rollDice"
        >
          <div
            v-for="(val, idx) in diceValues"
            :key="idx"
            class="size-28 sm:size-32 rounded-[26px] bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/15 shadow-xl p-4 grid grid-cols-3 grid-rows-3 gap-1.5 transition-transform duration-150"
            :class="diceRolling ? (idx % 2 === 0 ? 'scale-95 -rotate-6' : 'scale-95 rotate-6') : 'hover:scale-[1.03] active:scale-95'"
          >
            <template v-for="r in 3" :key="r">
              <div
                v-for="c in 3"
                :key="`${r}-${c}`"
                class="flex items-center justify-center"
              >
                <span
                  v-if="DICE_PIPS[val]?.some(([pr, pc]) => pr === r - 1 && pc === c - 1)"
                  class="rounded-full transition-transform"
                  :class="
                    val === 1
                      ? 'size-5 bg-rose-500 shadow-xs'
                      : val === 4
                        ? 'size-3.5 bg-rose-500/90'
                        : 'size-3.5 bg-zinc-800 dark:bg-zinc-100'
                  "
                />
              </div>
            </template>
          </div>
        </button>

        <button
          type="button"
          :disabled="diceRolling"
          class="h-9 px-8 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-92 active:scale-95 disabled:opacity-60 transition-all cursor-pointer shadow-sm"
          @click="rollDice"
        >
          <Dices class="size-3.5" :class="{ 'animate-bounce': diceRolling }" />
          <span>{{ diceRolling ? '摇晃中...' : '掷骰子' }}</span>
        </button>
      </div>
    </main>
  </div>
</template>
