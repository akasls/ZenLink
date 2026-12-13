<script setup lang="ts">
import { computed } from 'vue';
import { Play } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const authStore = useAuthStore();

const todayMinutes = computed(() => {
  try {
    const key = authStore.isLoggedIn ? 'zl_breathe_stats_v1' : 'zl_breathe_stats_guest_v1';
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const sec = Number(parsed?.[today]) || 0;
    return Math.round(sec / 60);
  } catch {
    return 0;
  }
});

const MODES = [
  { name: '箱式减压', rhythm: '4-4-4-4' },
  { name: '深度助眠', rhythm: '4-7-8' },
  { name: '专注平衡', rhythm: '5-5' },
];
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 text-white flex items-center justify-between gap-2.5 select-none cursor-pointer"
    style="background: linear-gradient(135deg, #0f766e 0%, #0e7490 55%, #164e63 100%)"
    @click="emit('openApp', 'breathe')"
  >
    <div class="flex items-center gap-2.5 min-w-0">
      <svg viewBox="0 0 48 48" class="size-9 shrink-0">
        <g transform="translate(24 24)">
          <circle v-for="i in 6" :key="i" cx="0" cy="-7.5" r="8" fill="#5eead4" fill-opacity="0.34" :transform="`rotate(${(i - 1) * 60})`" />
        </g>
      </svg>
      <div class="min-w-0">
        <div class="text-xs font-semibold truncate">{{ config?.title || '正念呼吸' }}</div>
        <div class="text-[10.5px] text-white/70 truncate">今日正念 {{ todayMinutes }} 分钟</div>
      </div>
    </div>
    <span class="size-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
      <Play class="size-3.5 fill-current ml-0.5" />
    </span>
  </div>

  <!-- 2x2 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full p-3.5 text-white flex flex-col items-center justify-between select-none cursor-pointer relative overflow-hidden"
    style="background: radial-gradient(circle at 50% 42%, #115e59 0%, #0f172a 100%)"
    @click="emit('openApp', 'breathe')"
  >
    <div class="w-full flex items-center justify-between text-[11px]">
      <span class="font-semibold">{{ config?.title || '正念呼吸' }}</span>
      <span class="text-white/65 tabular-nums">{{ todayMinutes }}m</span>
    </div>

    <svg viewBox="0 0 100 100" class="size-20 my-auto">
      <g transform="translate(50 50)" class="animate-[spin_28s_linear_infinite]">
        <circle
          v-for="i in 6"
          :key="i"
          cx="0"
          cy="-16"
          r="18"
          fill="#2dd4bf"
          fill-opacity="0.32"
          :transform="`rotate(${(i - 1) * 60})`"
        />
      </g>
    </svg>

    <div class="text-[11px] text-teal-200/85 font-medium">轻触开始 1 分钟深呼吸</div>
  </div>

  <!-- 4x2 -->
  <div
    v-else
    class="h-full p-4 text-white flex items-center justify-between gap-4 select-none cursor-pointer"
    style="background: radial-gradient(circle at 22% 50%, #115e59 0%, #0f172a 100%)"
    @click="emit('openApp', 'breathe')"
  >
    <div class="flex items-center gap-3.5 min-w-0">
      <svg viewBox="0 0 100 100" class="size-24 shrink-0">
        <g transform="translate(50 50)" class="animate-[spin_32s_linear_infinite]">
          <circle
            v-for="i in 6"
            :key="i"
            cx="0"
            cy="-17"
            r="19"
            fill="#2dd4bf"
            fill-opacity="0.34"
            :transform="`rotate(${(i - 1) * 60})`"
          />
        </g>
      </svg>
      <div class="min-w-0">
        <div class="text-sm font-semibold">{{ config?.title || '正念呼吸' }}</div>
        <div class="text-xs text-teal-200/80 mt-0.5">放慢节奏，清空思绪</div>
        <div class="text-[11px] text-white/60 tabular-nums mt-2">今日已练习 {{ todayMinutes }} 分钟</div>
      </div>
    </div>

    <div class="flex flex-col gap-1.5 shrink-0 w-32">
      <div
        v-for="m in MODES"
        :key="m.name"
        class="rounded-xl px-2.5 py-1.5 bg-white/10 border border-white/10 flex items-center justify-between text-[11px]"
      >
        <span class="font-medium">{{ m.name }}</span>
        <span class="font-mono text-[10px] text-teal-300">{{ m.rhythm }}</span>
      </div>
    </div>
  </div>
</template>
