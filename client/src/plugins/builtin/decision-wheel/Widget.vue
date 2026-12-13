<script setup lang="ts">
import { ref } from 'vue';
import { Shuffle, Dices } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const QUICK_FOODS = ['火锅', '烤肉', '拉面', '轻食沙拉', '麻辣烫', '炒菜', '寿司', '汉堡', '饺子', '砂锅粥'];
const picked = ref('今天吃什么？');
const spinning = ref(false);

function quickRoll() {
  if (spinning.value) return;
  spinning.value = true;
  let count = 0;
  const iv = setInterval(() => {
    picked.value = QUICK_FOODS[Math.floor(Math.random() * QUICK_FOODS.length)];
    count++;
    if (count >= 10) {
      clearInterval(iv);
      spinning.value = false;
    }
  }, 60);
}
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'decision-wheel')"
  >
    <div class="min-w-0">
      <div class="text-[10.5px] text-muted-foreground">快捷抽签</div>
      <div class="text-sm font-bold truncate mt-0.5">{{ picked }}</div>
    </div>
    <button
      type="button"
      class="h-7 px-2.5 rounded-full bg-rose-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 hover:bg-rose-600 active:scale-95 transition-all cursor-pointer"
      @click.stop="quickRoll"
    >
      <Shuffle class="size-3" :class="spinning ? 'animate-spin' : ''" />
      <span>抽一个</span>
    </button>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'decision-wheel')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-rose-500 to-pink-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '幸运决策' }}</span>
      <Dices class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-2.5 text-center">
      <div class="text-lg font-bold tracking-tight truncate max-w-full">{{ picked }}</div>
      <button
        type="button"
        class="h-8 px-4 rounded-full bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-rose-600 active:scale-95 transition-all cursor-pointer shadow-xs"
        @click.stop="quickRoll"
      >
        <Shuffle class="size-3.5" :class="spinning ? 'animate-spin' : ''" />
        <span>帮我做决定</span>
      </button>
    </div>
  </div>
</template>
