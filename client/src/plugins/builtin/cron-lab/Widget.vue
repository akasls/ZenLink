<script setup lang="ts">
import { Timer, Globe } from 'lucide-vue-next';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const QUICK_CRONS = [
  { expr: '*/5 * * * *', label: '每 5 分钟' },
  { expr: '0 9 * * 1-5', label: '工作日 09:00' },
  { expr: '0 0 * * *', label: '每日零点' },
];
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'cron-lab')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || 'Cron 与状态码' }}</div>
      <div class="text-[10.5px] font-mono text-muted-foreground truncate mt-0.5">0 9 * * 1-5 · HTTP</div>
    </div>
    <span class="size-8 rounded-full bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
      <Timer class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'cron-lab')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-teal-500 to-emerald-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || 'Cron 与状态码' }}</span>
      <Globe class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-2.5 flex flex-col justify-around gap-1.5">
      <div
        v-for="row in QUICK_CRONS"
        :key="row.expr"
        class="rounded-xl bg-muted/45 px-3 py-1.5 flex items-center justify-between gap-2"
      >
        <span class="font-mono text-[11px] font-semibold text-teal-600 dark:text-teal-400">{{ row.expr }}</span>
        <span class="text-[10.5px] text-muted-foreground truncate">{{ row.label }}</span>
      </div>
    </div>
  </div>
</template>
