<script setup lang="ts">
import { ref } from 'vue';
import { RotateCw } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const QUICK_CARDS = [
  { front: 'Idempotent', back: '幂等的：多次执行产生相同结果' },
  { front: 'lsof -i :3000', back: '查看占用 3000 端口的进程' },
  { front: 'Ephemeral', back: '短暂的、瞬息的（常用于临时存储）' },
  { front: 'HTTP 304', back: 'Not Modified · 协商缓存命中' },
];

const idx = ref(0);
const flipped = ref(false);

function nextCard() {
  flipped.value = false;
  idx.value = (idx.value + 1) % QUICK_CARDS.length;
}
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="flipped = !flipped"
  >
    <div class="min-w-0 flex-1">
      <div class="text-[10px] text-violet-500 font-semibold">
        {{ flipped ? '背面释义 · 点击翻回' : '每日闪卡 · 点击翻面' }}
      </div>
      <div class="text-xs font-bold truncate mt-0.5">
        {{ flipped ? QUICK_CARDS[idx].back : QUICK_CARDS[idx].front }}
      </div>
    </div>
    <button
      type="button"
      class="size-7 rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0 hover:bg-violet-500/25 cursor-pointer"
      title="下一张"
      @click.stop="nextCard"
    >
      <RotateCw class="size-3.5" />
    </button>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'flashcards')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-violet-500 to-fuchsia-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '闪卡记忆' }}</span>
      <button
        type="button"
        class="size-6 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer"
        title="换一张"
        @click.stop="nextCard"
      >
        <RotateCw class="size-3" />
      </button>
    </div>
    <div
      class="flex-1 p-3.5 flex flex-col items-center justify-center text-center gap-1.5"
      @click.stop="flipped = !flipped"
    >
      <span class="text-[10px] uppercase tracking-wider text-violet-500 font-semibold">
        {{ flipped ? '答案' : '问题' }}
      </span>
      <div class="text-sm font-bold leading-snug">
        {{ flipped ? QUICK_CARDS[idx].back : QUICK_CARDS[idx].front }}
      </div>
      <span class="text-[10px] text-muted-foreground mt-1">点击卡片翻转</span>
    </div>
  </div>
</template>
