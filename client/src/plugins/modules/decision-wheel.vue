<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Plus, Trash2, Coins, Dices, RotateCw } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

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

const PRESETS: Array<{ id: string; name: string; options: string[] }> = [
  { id: 'food', name: '今天吃什么', options: ['火锅', '烤肉', '拉面', '轻食沙拉', '麻辣烫', '炒菜', '寿司', '汉堡'] },
  { id: 'drink', name: '下午茶喝什么', options: ['生椰拿铁', '美式咖啡', '杨枝甘露', '柠檬茶', '抹茶拿铁', '气泡水'] },
  { id: 'weekend', name: '周末去哪玩', options: ['看电影', '爬山露营', '逛书店', '在家打游戏', '咖啡馆放空', '骑行'] },
  { id: 'yesno', name: '做还是不做', options: ['立刻行动', '再想想', '果断放弃', '大胆一试', '明天再说', '冲就完事'] },
];

const options = ref<string[]>([...PRESETS[0].options]);
const newOption = ref('');
const rotation = ref(0);
const spinning = ref(false);
const winner = ref('');
const history = ref<string[]>([]);
const coinResult = ref('');
const diceResult = ref<number | null>(null);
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

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

const slices = computed(() => {
  const list = options.value.length >= 2 ? options.value : ['选项 A', '选项 B'];
  const count = list.length;
  const step = 360 / count;
  return list.map((label, i) => {
    const startAngle = i * step - 90;
    const endAngle = (i + 1) * step - 90;
    const midAngle = startAngle + step / 2;
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const r = 130;
    const x1 = 150 + r * Math.cos(rad(startAngle));
    const y1 = 150 + r * Math.sin(rad(startAngle));
    const x2 = 150 + r * Math.cos(rad(endAngle));
    const y2 = 150 + r * Math.sin(rad(endAngle));
    const largeArc = step > 180 ? 1 : 0;
    const tx = 150 + 82 * Math.cos(rad(midAngle));
    const ty = 150 + 82 * Math.sin(rad(midAngle));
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
      history.value = [picked, ...history.value].slice(0, 8);
      toast.success(`抽中：${picked}`);
    }
  }, 3600);
}

onUnmounted(() => {
  if (spinTimer) clearTimeout(spinTimer);
});

function addOption() {
  const val = newOption.value.trim();
  if (!val) return;
  if (options.value.length >= 12) {
    toast.error('最多支持 12 个选项');
    return;
  }
  options.value.push(val);
  newOption.value = '';
}

function removeOption(idx: number) {
  if (options.value.length <= 2) {
    toast.error('至少保留 2 个选项');
    return;
  }
  options.value.splice(idx, 1);
}

function flipCoin() {
  coinResult.value = Math.random() < 0.5 ? '正面 (Yes)' : '反面 (No)';
}

function rollDice() {
  diceResult.value = Math.floor(Math.random() * 6) + 1;
}
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[244px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-3 space-y-5">
        <div class="space-y-1.5">
          <div class="px-1 text-[11px] font-medium text-muted-foreground">场景预设</div>
          <button
            v-for="p in PRESETS"
            :key="p.id"
            type="button"
            class="w-full px-3 py-2 rounded-xl text-left text-xs font-medium hover:bg-muted/70 transition-colors cursor-pointer"
            @click="options = [...p.options]; winner = ''; mobileSidebarOpen = false"
          >
            {{ p.name }}
          </button>
        </div>

        <!-- Options Editor -->
        <div class="space-y-2">
          <div class="px-1 text-[11px] font-medium text-muted-foreground">转盘选项 ({{ options.length }})</div>
          <div class="flex items-center gap-1.5">
            <input
              v-model="newOption"
              type="text"
              placeholder="新增选项..."
              class="flex-1 min-w-0 h-8 px-2.5 rounded-xl bg-muted/60 text-xs outline-none"
              @keydown.enter="addOption"
            />
            <button
              type="button"
              class="size-8 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0 cursor-pointer"
              @click="addOption"
            >
              <Plus class="size-3.5" />
            </button>
          </div>
          <div class="space-y-1 max-h-44 overflow-y-auto pr-0.5">
            <div
              v-for="(opt, i) in options"
              :key="`${opt}-${i}`"
              class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-muted/40 text-xs"
            >
              <span class="truncate">{{ opt }}</span>
              <button
                type="button"
                class="text-muted-foreground hover:text-rose-500 cursor-pointer shrink-0"
                @click="removeOption(i)"
              >
                <Trash2 class="size-3" />
              </button>
            </div>
          </div>
        </div>

        <!-- Mini Coin & Dice -->
        <div class="grid grid-cols-2 gap-2 pt-2 border-t border-border/50">
          <button
            type="button"
            class="rounded-xl p-2.5 bg-muted/45 hover:bg-muted text-center space-y-1 cursor-pointer transition-colors"
            @click="flipCoin"
          >
            <Coins class="size-4 mx-auto text-amber-500" />
            <div class="text-[11px] font-medium">{{ coinResult || '抛硬币' }}</div>
          </button>
          <button
            type="button"
            class="rounded-xl p-2.5 bg-muted/45 hover:bg-muted text-center space-y-1 cursor-pointer transition-colors"
            @click="rollDice"
          >
            <Dices class="size-4 mx-auto text-rose-500" />
            <div class="text-[11px] font-medium">{{ diceResult ? `${diceResult} 点` : '掷骰子' }}</div>
          </button>
        </div>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Wheel Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-6 flex flex-col items-center justify-center gap-5 select-none">
      <!-- Top Pointer + Wheel -->
      <div class="relative flex items-center justify-center">
        <!-- Pointer Triangle -->
        <div class="absolute -top-2.5 z-20 w-0 h-0 border-l-[10px] border-r-[10px] border-t-[18px] border-l-transparent border-r-transparent border-t-rose-500 drop-shadow-md" />

        <div
          class="size-[280px] sm:size-[320px] rounded-full shadow-2xl ring-4 ring-border/50 overflow-hidden"
          :style="{
            transform: `rotate(${rotation}deg)`,
            transition: spinning ? 'transform 3.6s cubic-bezier(0.15, 0.85, 0.12, 1)' : 'none',
          }"
        >
          <svg viewBox="0 0 300 300" class="size-full">
            <g v-for="(s, idx) in slices" :key="idx">
              <path :d="s.path" :fill="s.color" stroke="rgba(255,255,255,0.4)" stroke-width="1.5" />
              <text
                :x="s.tx"
                :y="s.ty"
                fill="#ffffff"
                font-size="11.5"
                font-weight="700"
                text-anchor="middle"
                dominant-baseline="middle"
                :transform="`rotate(${s.midAngle}, ${s.tx}, ${s.ty})`"
              >
                {{ s.label.slice(0, 6) }}
              </text>
            </g>
          </svg>
        </div>

        <!-- Center Spin Trigger -->
        <button
          type="button"
          class="absolute z-20 size-16 rounded-full bg-white text-zinc-900 dark:bg-zinc-900 dark:text-white shadow-xl ring-4 ring-white/85 dark:ring-zinc-700 flex items-center justify-center font-bold text-xs hover:scale-105 active:scale-95 transition-transform cursor-pointer"
          :disabled="spinning"
          @click="spinWheel"
        >
          <RotateCw v-if="spinning" class="size-5 animate-spin text-rose-500" />
          <span v-else>开始</span>
        </button>
      </div>

      <!-- Result Banner -->
      <div class="h-10 flex items-center justify-center">
        <div
          v-if="winner"
          class="px-5 py-1.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 text-sm font-bold"
        >
          🎉 最终决定：{{ winner }}
        </div>
        <div v-else class="text-xs text-muted-foreground">
          点击转盘中央「开始」按钮即可随机抽签
        </div>
      </div>

      <!-- Recent History -->
      <div v-if="history.length > 0" class="flex flex-wrap items-center justify-center gap-1.5 max-w-md">
        <span class="text-[11px] text-muted-foreground">最近结果：</span>
        <span
          v-for="(h, idx) in history"
          :key="`${h}-${idx}`"
          class="px-2 py-0.5 rounded-full bg-muted/70 text-[11px]"
        >
          {{ h }}
        </span>
      </div>
    </main>
  </div>
</template>
