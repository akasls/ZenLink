<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config: Record<string, any>;
}>();

const CITY_MAP: Record<string, string> = {
  'Asia/Shanghai': '北京',
  'Asia/Tokyo': '东京',
  'Asia/Singapore': '新加坡',
  'Europe/London': '伦敦',
  'Europe/Berlin': '柏林',
  'America/New_York': '纽约',
  'America/Los_Angeles': '旧金山',
  'Australia/Sydney': '悉尼',
};

const now = ref(new Date());
let timer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  timer = setInterval(() => {
    now.value = new Date();
  }, 15_000);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});

const zones = computed<string[]>(() => {
  const raw = props.config?.zones;
  const maxItems = props.size === '2x1' ? 2 : props.size === '4x2' ? 4 : 4;
  if (Array.isArray(raw) && raw.length > 0) return raw.slice(0, maxItems);
  return ['Asia/Shanghai', 'Asia/Tokyo', 'Europe/London', 'America/New_York'].slice(0, maxItems);
});

const items = computed(() => {
  return zones.value.map((tz) => {
    let time = '--:--';
    let dayNote = '';
    try {
      time = new Intl.DateTimeFormat('zh-CN', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(now.value);
      const localDay = now.value.getDate();
      const tzDay = Number(
        new Intl.DateTimeFormat('en-US', { timeZone: tz, day: 'numeric' }).format(now.value)
      );
      if (tzDay !== localDay) {
        dayNote = tzDay > localDay ? '+1d' : '-1d';
      }
    } catch {}
    return {
      tz,
      city: CITY_MAP[tz] || tz.split('/').pop() || tz,
      time,
      dayNote,
    };
  });
});
</script>

<template>
  <div class="h-full flex flex-col justify-center select-none">
    <div
      class="grid gap-2"
      :class="props.size === '4x2' ? 'grid-cols-4 gap-3' : 'grid-cols-2'"
    >
      <div
        v-for="item in items"
        :key="item.tz"
        class="flex flex-col rounded-xl px-2 py-1.5 bg-foreground/[0.05] min-w-0"
        :class="props.size === '2x1' ? 'items-center text-center' : 'items-start'"
      >
        <div class="flex items-center gap-1 text-[10px] text-muted-foreground max-w-full">
          <span class="truncate">{{ item.city }}</span>
          <span v-if="item.dayNote" class="text-[9px] font-mono opacity-75 shrink-0">{{ item.dayNote }}</span>
        </div>
        <span
          class="font-semibold tabular-nums tracking-tight text-foreground mt-0.5 leading-tight"
          :class="props.size === '2x1' ? 'text-sm' : 'text-lg'"
        >
          {{ item.time }}
        </span>
      </div>
    </div>
  </div>
</template>
