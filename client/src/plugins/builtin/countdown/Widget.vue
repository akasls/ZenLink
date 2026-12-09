<script setup lang="ts">
import { computed } from 'vue';
import { useClockTick } from '@/composables/useClockTick';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
}>();

const { now } = useClockTick(false);

const title = computed(() => String(props.config?.title || '目标日').trim());
const targetDateStr = computed(() =>
  String(props.config?.targetDate || `${now.value.getFullYear() + 1}-01-01`)
);

const diffDays = computed(() => {
  const parts = targetDateStr.value.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const today = new Date(now.value.getFullYear(), now.value.getMonth(), now.value.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86400000);
});

const statusLabel = computed(() => {
  if (diffDays.value === 0) return '就是今天';
  return diffDays.value > 0 ? '还有' : '已过去';
});
</script>

<template>
  <div
    class="h-full flex select-none"
    :class="props.size === '1x1' ? 'flex-col items-center justify-center text-center' : 'items-center justify-between gap-3 px-1'"
  >
    <div :class="props.size === '1x1' ? 'space-y-0.5' : 'min-w-0'">
      <div class="text-xs font-semibold text-foreground/90 truncate">{{ title }}</div>
      <div v-if="props.size !== '1x1'" class="text-[11px] text-muted-foreground tabular-nums mt-0.5">
        {{ targetDateStr }}
      </div>
    </div>

    <div class="flex items-baseline gap-1 shrink-0">
      <span v-if="props.size !== '1x1'" class="text-[11px] text-muted-foreground">{{ statusLabel }}</span>
      <span
        class="font-semibold tracking-tight tabular-nums text-foreground leading-none"
        :class="props.size === '1x1' ? 'text-3xl mt-1' : 'text-3xl'"
      >
        {{ Math.abs(diffDays) }}
      </span>
      <span class="text-xs text-muted-foreground">天</span>
    </div>
  </div>
</template>
