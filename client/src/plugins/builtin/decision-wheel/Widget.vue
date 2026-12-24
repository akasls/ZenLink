<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Dices, RotateCw, Utensils } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

defineProps<{ size: WidgetSize; config?: Record<string, any> }>();
const emit = defineEmits<{ openApp: [viewId: string] }>();

const authStore = useAuthStore();
const ADMIN_STORAGE_KEY = 'zl_decision_wheel_v2';
const GUEST_STORAGE_KEY = 'zl_decision_wheel_guest_v2';

function getStorageKey(): string {
  return authStore.isLoggedIn ? ADMIN_STORAGE_KEY : GUEST_STORAGE_KEY;
}
const DEFAULT_FOOD_OPTIONS = ['火锅', '烤肉', '拉面', '轻食沙拉', '麻辣烫', '炒菜', '寿司', '汉堡'];
const PRESET_TITLES: Record<string, string> = {
  food: '今天吃什么',
  drink: '下午茶',
  weekend: '周末去哪',
  yesno: '做不做',
  custom: '今天吃什么',
};

const activePresetId = ref('food');
const options = ref<string[]>([...DEFAULT_FOOD_OPTIONS]);
const picked = ref('');
const rolling = ref(false);
let rollInterval: ReturnType<typeof setInterval> | null = null;
let rollTimeout: ReturnType<typeof setTimeout> | null = null;

function loadState() {
  try {
    const raw = localStorage.getItem(getStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.options) && parsed.options.length >= 2) {
        activePresetId.value = typeof parsed.activePresetId === 'string' ? parsed.activePresetId : 'food';
        options.value = parsed.options.slice(0, 12);
        if (!picked.value && Array.isArray(parsed.history) && parsed.history.length > 0) {
          const latest = String(parsed.history[0] || '');
          if (latest && !latest.startsWith('硬币') && !latest.startsWith('骰子') && !latest.startsWith('双骰')) {
            picked.value = latest;
          }
        }
        return;
      }
    }
  } catch {}
  activePresetId.value = 'food';
  options.value = [...DEFAULT_FOOD_OPTIONS];
}

watch(
  () => authStore.isLoggedIn,
  () => {
    picked.value = '';
    loadState();
  }
);

const topicTitle = computed(() => PRESET_TITLES[activePresetId.value] || '今天吃什么');

function quickPick() {
  if (rolling.value || options.value.length === 0) return;
  rolling.value = true;
  if (rollInterval) clearInterval(rollInterval);
  if (rollTimeout) clearTimeout(rollTimeout);

  const pool = options.value;
  rollInterval = setInterval(() => {
    picked.value = pool[Math.floor(Math.random() * pool.length)];
  }, 65);

  rollTimeout = setTimeout(() => {
    if (rollInterval) clearInterval(rollInterval);
    rollInterval = null;
    const finalPick = pool[Math.floor(Math.random() * pool.length)];
    picked.value = finalPick;
    rolling.value = false;
    try {
      const key = getStorageKey();
      const raw = localStorage.getItem(key);
      let parsed: Record<string, any> = {};
      if (raw) {
        try {
          const p = JSON.parse(raw);
          if (p && typeof p === 'object' && !Array.isArray(p)) parsed = p;
        } catch {}
      }
      const prevHist = Array.isArray(parsed?.history) ? parsed.history : [];
      localStorage.setItem(
        key,
        JSON.stringify({
          ...parsed,
          activePresetId: activePresetId.value,
          options: options.value,
          history: [finalPick, ...prevHist].slice(0, 10),
        })
      );
      window.dispatchEvent(new CustomEvent('zenlink:decision-updated'));
    } catch {}
    toast.success(`${topicTitle.value}：${finalPick}`);
  }, 560);
}

onMounted(() => {
  loadState();
  window.addEventListener('zenlink:decision-updated', loadState);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:decision-updated', loadState);
  if (rollInterval) clearInterval(rollInterval);
  if (rollTimeout) clearTimeout(rollTimeout);
});
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full w-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'decision-wheel')"
  >
    <div class="min-w-0">
      <div class="text-[10.5px] text-muted-foreground font-medium truncate">
        {{ topicTitle }}
      </div>
      <div class="text-sm font-bold truncate mt-0.5 text-foreground">
        {{ picked || options.slice(0, 3).join(' · ') }}
      </div>
    </div>
    <button
      type="button"
      class="h-7 px-2.5 rounded-full bg-pink-500 hover:bg-pink-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 shadow-xs active:scale-95 transition-all cursor-pointer"
      title="随机抽一个"
      @click.stop="quickPick"
    >
      <RotateCw class="size-3" :class="rolling ? 'animate-spin' : ''" />
      <span>抽一个</span>
    </button>
  </div>

  <!-- 2x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'decision-wheel')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
          <Utensils v-if="activePresetId === 'food'" class="size-3" />
          <Dices v-else class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title && config.title !== '幸运决策' ? config.title : topicTitle }}</span>
      </div>
      <span class="text-[10.5px] font-mono tabular-nums text-muted-foreground shrink-0">{{ options.length }} 项</span>
    </div>

    <div class="flex-1 p-3 flex flex-col items-center justify-between gap-2 text-center min-h-0">
      <div class="flex-1 flex flex-col items-center justify-center min-h-0 w-full">
        <div class="text-[10.5px] text-muted-foreground mb-1">
          {{ picked ? '这次就选它' : topicTitle }}
        </div>
        <div
          class="text-lg font-bold tracking-tight truncate max-w-full px-1 transition-all"
          :class="rolling ? 'text-pink-500 scale-105' : 'text-foreground'"
        >
          {{ picked || '点下方随机抽' }}
        </div>
        <div class="text-[10px] text-muted-foreground/85 truncate max-w-full mt-1">
          {{ options.slice(0, 4).join(' · ') }}
        </div>
      </div>

      <button
        type="button"
        class="w-full h-7 rounded-full bg-pink-500/15 hover:bg-pink-500 text-pink-600 dark:text-pink-400 hover:text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer shrink-0"
        @click.stop="quickPick"
      >
        <RotateCw class="size-3" :class="rolling ? 'animate-spin' : ''" />
        <span>{{ rolling ? '抽取中...' : picked ? '换一个' : '帮我决定' }}</span>
      </button>
    </div>
  </div>
</template>
