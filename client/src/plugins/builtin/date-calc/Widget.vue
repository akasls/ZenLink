<script setup lang="ts">
import { computed } from 'vue';
import { CalendarRange } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { getLunarInfo } from '@/utils/lunar';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const { now } = useClockTick(false);
const lunar = computed(() => getLunarInfo(now.value));
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'date-calc')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '日期推算' }}</div>
      <div class="text-[10.5px] text-muted-foreground truncate mt-0.5">
        {{ lunar.weekday }} · 农历{{ lunar.fullText }}
      </div>
    </div>
    <span class="size-8 rounded-full bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
      <CalendarRange class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'date-calc')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-red-500 to-rose-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '日期推算' }}</span>
      <CalendarRange class="size-3.5 opacity-85" />
    </div>
    <div class="flex-1 p-3.5 flex flex-col items-center justify-center gap-1.5 text-center">
      <div class="text-sm font-bold">农历{{ lunar.fullText }}</div>
      <div class="text-xs text-muted-foreground">{{ lunar.weekday }} · 工作日与节气速查</div>
    </div>
  </div>
</template>
