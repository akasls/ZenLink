<script setup lang="ts">
import { computed } from 'vue';
import { useClockTick } from '@/composables/useClockTick';
import { useWorldClockStore, WORLD_CITY_DIRECTORY } from '@/stores/worldclock';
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

const timeFormatCache = new Map<string, Intl.DateTimeFormat>();
const dayFormatCache = new Map<string, Intl.DateTimeFormat>();

function getFormatters(tz: string): { timeFmt: Intl.DateTimeFormat; dayFmt: Intl.DateTimeFormat } | null {
  try {
    let timeFmt = timeFormatCache.get(tz);
    if (!timeFmt) {
      timeFmt = new Intl.DateTimeFormat('zh-CN', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      timeFormatCache.set(tz, timeFmt);
    }
    let dayFmt = dayFormatCache.get(tz);
    if (!dayFmt) {
      dayFmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      dayFormatCache.set(tz, dayFmt);
    }
    return { timeFmt, dayFmt };
  } catch {
    return null;
  }
}

const { now } = useClockTick(false);
const worldClockStore = useWorldClockStore();

const zones = computed<string[]>(() => {
  const maxItems = props.size === '2x1' ? 2 : 4;
  if (worldClockStore.pinnedZones.length > 0) return worldClockStore.pinnedZones.slice(0, maxItems);
  const raw = props.config?.zones;
  if (Array.isArray(raw) && raw.length > 0) return raw.slice(0, maxItems);
  return ['Asia/Shanghai', 'Asia/Tokyo', 'Europe/London', 'America/New_York'].slice(0, maxItems);
});

const items = computed(() => {
  const current = now.value;
  const localDateKey = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`;
  return zones.value.map((tz) => {
    let time = '--:--';
    let dayNote = '';
    const fmts = getFormatters(tz);
    if (fmts) {
      try {
        time = fmts.timeFmt.format(current);
        const tzDateKey = fmts.dayFmt.format(current);
        if (tzDateKey !== localDateKey) {
          dayNote = tzDateKey > localDateKey ? '+1d' : '-1d';
        }
      } catch {}
    }
    return {
      tz,
      city: CITY_MAP[tz] || WORLD_CITY_DIRECTORY.find((c) => c.tz === tz)?.city.split(' / ')[0] || tz.split('/').pop() || tz,
      time,
      dayNote,
    };
  });
});
</script>

<template>
  <div class="h-full flex flex-col justify-center bg-card text-foreground p-3 select-none">
    <div
      class="grid gap-2"
      :class="props.size === '4x2' ? 'grid-cols-4 gap-2.5' : 'grid-cols-2'"
    >
      <div
        v-for="item in items"
        :key="item.tz"
        class="flex flex-col rounded-xl px-2.5 py-2 bg-muted/70 min-w-0"
        :class="props.size === '2x1' ? 'items-center text-center' : 'items-start'"
      >
        <div class="flex items-center gap-1 text-[10px] font-medium text-muted-foreground max-w-full">
          <span class="truncate">{{ item.city }}</span>
          <span v-if="item.dayNote" class="text-[9px] font-mono text-rose-500 dark:text-rose-400 shrink-0">{{ item.dayNote }}</span>
        </div>
        <span
          class="font-bold tabular-nums tracking-tight text-foreground mt-0.5 leading-tight"
          :class="props.size === '2x1' ? 'text-sm' : 'text-lg'"
        >
          {{ item.time }}
        </span>
      </div>
    </div>
  </div>
</template>
