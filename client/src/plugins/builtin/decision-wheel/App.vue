<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue';
import { Plus, Trash2, Coins, Dices, RotateCw, Sparkles, History, RotateCcw } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const authStore = useAuthStore();
const ADMIN_STORAGE_KEY = 'zl_decision_wheel_v2';
const GUEST_STORAGE_KEY = 'zl_decision_wheel_guest_v2';

function getStorageKey(): string {
  return authStore.isLoggedIn ? ADMIN_STORAGE_KEY : GUEST_STORAGE_KEY;
}

const SLICE_COLORS = [
  '#f43f5e',
  '#f97316',
  '#eab308',
  '#10b981',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
];

interface DecisionPreset {
  id: string;
  name: string;
  options: string[];
}

const PRESETS: DecisionPreset[] = [
  { id: 'food', name: '今天吃什么', options: ['火锅', '烤肉', '拉面', '轻食沙拉', '麻辣烫', '炒菜', '寿司', '汉堡'] },
  { id: 'drink', name: '下午茶喝什么', options: ['生椰拿铁', '美式咖啡', '杨枝甘露', '柠檬茶', '抹茶拿铁', '气泡水'] },
  { id: 'weekend', name: '周末去哪玩', options: ['看电影', '爬山露营', '逛书店', '在家放空', '咖啡馆', '骑行'] },
  { id: 'yesno', name: '做还是不做', options: ['立刻行动', '再想想', '果断放弃', '大胆一试', '明天再说', '冲就完事'] },
];

function loadSavedState(): { activePresetId: string; options: string[]; history: string[] } {
  try {
    const raw = localStorage.getItem(getStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.options) && parsed.options.length >= 2) {
        return {
          activePresetId: typeof parsed.activePresetId === 'string' ? parsed.activePresetId : 'food',
          options: parsed.options.slice(0, 12),
          history: Array.isArray(parsed.history) ? parsed.history.slice(0, 10) : [],
        };
      }
    }
  } catch {}
  return { activePresetId: PRESETS[0].id, options: [...PRESETS[0].options], history: [] };
}

const saved = loadSavedState();
const activePresetId = ref(saved.activePresetId);
const options = ref<string[]>(saved.options);
const history = ref<string[]>(saved.history);
const newOption = ref('');
const rotation = ref(0);
const spinning = ref(false);
const winner = ref('');
const coinResult = ref('');
const coinFlipping = ref(false);
const diceResult = ref<number | null>(null);
const diceRolling = ref(false);

let hydratingAuthSwitch = false;
watch(
  () => authStore.isLoggedIn,
  () => {
    hydratingAuthSwitch = true;
    const next = loadSavedState();
    activePresetId.value = next.activePresetId;
    options.value = next.options;
    history.value = next.history;
    winner.value = '';
    hydratingAuthSwitch = false;
  }
);

watch(
  [activePresetId, options, history],
  () => {
    if (hydratingAuthSwitch) return;
    try {
      localStorage.setItem(
        getStorageKey(),
        JSON.stringify({
          activePresetId: activePresetId.value,
          options: options.value,
          history: history.value,
        })
      );
      window.dispatchEvent(new CustomEvent('zenlink:decision-updated'));
    } catch {}
  },
  { deep: true }
);

const slices = computed(() => {
  const list = options.value.length >= 2 ? options.value : ['选项 A', '选项 B'];
  const count = list.length;
  const step = 360 / count;
  return list.map((label, i) => {
    const startAngle = i * step - 90;
    const endAngle = (i + 1) * step - 90;
    const midAngle = startAngle + step / 2;
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const r = 132;
    const x1 = 150 + r * Math.cos(rad(startAngle));
    const y1 = 150 + r * Math.sin(rad(startAngle));
    const x2 = 150 + r * Math.cos(rad(endAngle));
    const y2 = 150 + r * Math.sin(rad(endAngle));
    const largeArc = step > 180 ? 1 : 0;
    const tx = 150 + 84 * Math.cos(rad(midAngle));
    const ty = 150 + 84 * Math.sin(rad(midAngle));
    return {
      label,
      color: SLICE_COLORS[i % SLICE_COLORS.length],
      path: `M150,150 L${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${largeArc},1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`,
      tx,
      ty,
      midAngle: midAngle + 90,
    };
  });
});

let spinTimer: ReturnType<typeof setTimeout> | null = null;
let coinTimer: ReturnType<typeof setTimeout> | null = null;
let diceTimer: ReturnType<typeof setTimeout> | null = null;

function spinWheel() {
  if (spinning.value || slices.value.length < 2) return;
  spinning.value = true;
  winner.value = '';
  const extraSpins = 5 * 360;
  const randomAngle = Math.floor(Math.random() * 360);
  rotation.value += extraSpins + randomAngle;

  if (spinTimer) clearTimeout(spinTimer);
  spinTimer = setTimeout(() => {
    spinning.value = false;
    const normalized = ((360 - (rotation.value % 360)) + 360) % 360;
    const step = 360 / slices.value.length;
    const idx = Math.floor(normalized / step) % slices.value.length;
    const picked = slices.value[idx]?.label || '';
    winner.value = picked;
    if (picked) {
      history.value = [picked, ...history.value].slice(0, 10);
      toast.success(`抽中：${picked}`);
    }
  }, 3600);
}

function applyPreset(preset: DecisionPreset) {
  activePresetId.value = preset.id;
  options.value = [...preset.options];
  winner.value = '';
}

function addOption() {
  const val = newOption.value.trim();
  if (!val) return;
  if (options.value.length >= 12) {
    toast.warning('转盘最多支持 12 个选项');
    return;
  }
  options.value.push(val.slice(0, 12));
  activePresetId.value = 'custom';
  newOption.value = '';
}

function removeOption(idx: number) {
  if (options.value.length <= 2) {
    toast.warning('至少保留 2 个选项');
    return;
  }
  options.value.splice(idx, 1);
  activePresetId.value = 'custom';
}

function flipCoin() {
  if (coinFlipping.value) return;
  coinFlipping.value = true;
  if (coinTimer) clearTimeout(coinTimer);
  coinTimer = setTimeout(() => {
    coinTimer = null;
    coinFlipping.value = false;
    const res = Math.random() < 0.5 ? '正面 · 执行' : '反面 · 跳过';
    coinResult.value = res;
    history.value = [`硬币：${res}`, ...history.value].slice(0, 10);
  }, 320);
}

function rollDice() {
  if (diceRolling.value) return;
  diceRolling.value = true;
  if (diceTimer) clearTimeout(diceTimer);
  diceTimer = setTimeout(() => {
    diceTimer = null;
    diceRolling.value = false;
    const n = Math.floor(Math.random() * 6) + 1;
    diceResult.value = n;
    history.value = [`骰子：${n} 点`, ...history.value].slice(0, 10);
  }, 320);
}

onUnmounted(() => {
  if (spinTimer) clearTimeout(spinTimer);
  if (coinTimer) clearTimeout(coinTimer);
  if (diceTimer) clearTimeout(diceTimer);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden">
    <!-- Top iOS Preset Pill Strip -->
    <nav
      class="px-3.5 sm:px-5 py-2.5 border-b flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
      aria-label="决策场景"
    >
      <div class="flex items-center gap-1.5 sm:mx-auto">
        <button
          v-for="p in PRESETS"
          :key="p.id"
          type="button"
          class="shrink-0 h-8 px-3.5 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activePresetId === p.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.1]'
          "
          @click="applyPreset(p)"
        >
          {{ p.name }}
        </button>
      </div>
    </nav>

    <!-- Responsive Centered Stage: Wheel + Options Studio -->
    <main class="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
      <div class="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-6 items-start">
        <!-- Left Main Wheel Stage -->
        <div class="flex flex-col items-center justify-center gap-5 min-w-0">
          <!-- 结果横幅 -->
          <div class="h-10 flex items-center justify-center">
            <div
              v-if="winner"
              class="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-primary/15 text-primary text-sm font-bold shadow-xs animate-in fade-in zoom-in-95 duration-200"
            >
              <Sparkles class="size-4" />
              <span>抽中结果：{{ winner }}</span>
            </div>
            <div v-else class="text-xs text-muted-foreground text-center">
              {{ spinning ? '命运齿轮转动中...' : '点击中心按钮或下方「开始抽签」做出决定' }}
            </div>
          </div>

          <!-- 转盘主体 -->
          <div class="relative flex items-center justify-center select-none">
            <!-- 顶部指针 -->
            <div class="absolute -top-3 left-1/2 -translate-x-1/2 z-20 drop-shadow-md">
              <svg width="24" height="28" viewBox="0 0 24 28" fill="none">
                <path d="M12 26L2 6C2 3.2 4.2 1 7 1H17C19.8 1 22 3.2 22 6L12 26Z" fill="hsl(var(--primary))" stroke="white" stroke-width="2" />
              </svg>
            </div>

            <div
              class="relative size-[17rem] sm:size-[20rem] rounded-full p-2 shadow-xl border"
              :style="{
                backgroundColor: 'var(--zen-window-card)',
                borderColor: 'var(--zen-glass-border)',
              }"
            >
              <svg
                viewBox="0 0 300 300"
                class="size-full rounded-full"
                :style="{
                  transform: `rotate(${rotation}deg)`,
                  transition: spinning ? 'transform 3.6s cubic-bezier(0.16, 1, 0.2, 1)' : 'none',
                }"
              >
                <g v-for="(s, i) in slices" :key="i">
                  <path :d="s.path" :fill="s.color" stroke="rgba(255,255,255,0.28)" stroke-width="1.5" />
                  <text
                    :x="s.tx"
                    :y="s.ty"
                    fill="white"
                    font-size="11.5"
                    font-weight="700"
                    text-anchor="middle"
                    dominant-baseline="middle"
                    :transform="`rotate(${s.midAngle}, ${s.tx}, ${s.ty})`"
                  >
                    {{ s.label.length > 6 ? s.label.slice(0, 6) + '…' : s.label }}
                  </text>
                </g>
              </svg>

              <!-- 中心启动圆钮 -->
              <button
                type="button"
                :disabled="spinning"
                class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 size-16 rounded-full bg-card text-foreground shadow-lg ring-4 ring-white/85 dark:ring-zinc-800 flex items-center justify-center font-bold text-xs hover:scale-105 active:scale-95 disabled:opacity-75 transition-transform cursor-pointer"
                @click="spinWheel"
              >
                {{ spinning ? '抽取中' : 'GO' }}
              </button>
            </div>
          </div>

          <!-- 主操作与快捷工具 -->
          <div class="w-full max-w-lg space-y-3">
            <div class="flex items-center justify-center gap-2.5 flex-wrap">
              <button
                type="button"
                :disabled="spinning"
                class="h-9 px-6 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 active:scale-95 disabled:opacity-60 transition-all cursor-pointer shadow-sm"
                @click="spinWheel"
              >
                <RotateCw class="size-3.5" :class="{ 'animate-spin': spinning }" />
                <span>{{ spinning ? '正在抽签...' : '开始抽签' }}</span>
              </button>

              <button
                type="button"
                class="h-9 px-4 rounded-full border text-xs font-medium text-foreground hover:bg-foreground/[0.06] active:scale-95 inline-flex items-center gap-1.5 transition-all cursor-pointer"
                :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
                @click="flipCoin"
              >
                <Coins class="size-3.5 text-amber-500" />
                <span>{{ coinFlipping ? '翻转中...' : (coinResult || '抛硬币') }}</span>
              </button>

              <button
                type="button"
                class="h-9 px-4 rounded-full border text-xs font-medium text-foreground hover:bg-foreground/[0.06] active:scale-95 inline-flex items-center gap-1.5 transition-all cursor-pointer"
                :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
                @click="rollDice"
              >
                <Dices class="size-3.5 text-pink-500" />
                <span>{{ diceRolling ? '摇晃中...' : (diceResult ? `掷出 ${diceResult} 点` : '掷骰子') }}</span>
              </button>
            </div>

            <!-- 最近抽签记录 -->
            <div
              v-if="history.length > 0"
              class="rounded-2xl border px-3.5 py-2.5 space-y-2"
              :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="flex items-center justify-between text-[11px] text-muted-foreground">
                <span class="inline-flex items-center gap-1">
                  <History class="size-3" />
                  <span>最近记录</span>
                </span>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 hover:text-foreground cursor-pointer"
                  @click="history = []"
                >
                  <RotateCcw class="size-2.5" />
                  <span>清空</span>
                </button>
              </div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  v-for="(h, idx) in history"
                  :key="`${h}-${idx}`"
                  class="px-2.5 py-0.5 rounded-full text-[11px] bg-foreground/[0.06] text-foreground/85"
                >
                  {{ h }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Right Options Manager Card (always visible, stacks cleanly on mobile) -->
        <div
          class="rounded-2xl border p-3.5 sm:p-4 space-y-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-foreground">转盘选项</span>
            <span class="text-[11px] font-mono tabular-nums text-muted-foreground">{{ options.length }} / 12</span>
          </div>

          <div class="flex items-center gap-1.5">
            <input
              v-model="newOption"
              type="text"
              maxlength="12"
              placeholder="添加自定义选项..."
              class="flex-1 min-w-0 h-8 px-3 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1]"
              @keydown.enter.prevent="addOption"
            />
            <button
              type="button"
              class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 cursor-pointer shadow-xs"
              title="添加选项"
              aria-label="添加选项"
              @click="addOption"
            >
              <Plus class="size-4" />
            </button>
          </div>

          <div class="grid grid-cols-2 lg:grid-cols-1 gap-1.5 max-h-[320px] overflow-y-auto pr-0.5">
            <div
              v-for="(opt, idx) in options"
              :key="`${opt}-${idx}`"
              class="group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.08] text-xs transition-colors"
            >
              <span class="flex items-center gap-2 min-w-0">
                <span
                  class="size-2.5 rounded-full shrink-0"
                  :style="{ backgroundColor: SLICE_COLORS[idx % SLICE_COLORS.length] }"
                />
                <span class="truncate text-foreground/90">{{ opt }}</span>
              </span>
              <button
                type="button"
                class="opacity-70 lg:opacity-0 lg:group-hover:opacity-100 size-5 rounded-full flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer transition-all shrink-0"
                title="删除选项"
                aria-label="删除选项"
                @click="removeOption(idx)"
              >
                <Trash2 class="size-3" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
