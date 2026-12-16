<script setup lang="ts">
import { computed } from 'vue';
import { CalendarClock, Plus } from 'lucide-vue-next';
import {
  useCountdownStore,
  computeCountdownMetrics,
  COUNTDOWN_COVERS,
} from '@/stores/countdown';
import { useClockTick } from '@/composables/useClockTick';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
}>();

const store = useCountdownStore();
const { now } = useClockTick(false);
const todayKey = computed(() => `${now.value.getFullYear()}-${now.value.getMonth()}-${now.value.getDate()}`);

const items = computed(() => {
  void todayKey.value;
  const limit = props.size === '2x1' ? 2 : props.size === '4x2' ? 4 : 3;
  return store.sortedEvents.slice(0, limit).map((ev) => ({
    ev,
    meta: computeCountdownMetrics(ev),
  }));
});

const heroCover = computed(() => {
  const first = items.value[0]?.ev;
  return COUNTDOWN_COVERS[first?.coverId || 'moonlight'].background;
});

function openItem(id?: string) {
  emit('openApp', 'countdown', id ? { countdownId: id } : undefined);
}

function openCreate() {
  emit('openApp', 'countdown', { createNew: true });
}
</script>

<template>
  <!-- 2x1 紧凑条 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 text-white flex items-center justify-between gap-2 select-none cursor-pointer relative"
    :style="{ background: heroCover }"
    @click="openItem(items[0]?.ev.id)"
  >
    <template v-if="items[0]">
      <div class="min-w-0">
        <div class="text-[10px] text-white/65 tabular-nums truncate">
          {{ items[0].meta.displayDate }} · {{ items[0].meta.statusLabel }}
        </div>
        <div class="text-sm font-semibold text-white truncate mt-0.5">{{ items[0].ev.title }}</div>
      </div>
      <div class="flex items-baseline gap-0.5 shrink-0">
        <span class="text-2xl font-bold tabular-nums leading-none">{{ items[0].meta.absDays }}</span>
        <span class="text-[11px] text-white/75">天</span>
      </div>
    </template>
    <div v-else class="w-full text-center text-xs text-white/70">点击添加倒数日</div>
  </div>

  <!-- 2x2 / 4x2 深邃星夜 iOS 纪念日卡片 -->
  <div
    v-else
    class="h-full text-white flex flex-col justify-between select-none relative cursor-pointer overflow-hidden"
    :style="{ background: heroCover }"
    @click="openItem()"
  >
    <!-- 顶部半透明星夜顶栏 + 快捷新建按钮 -->
    <div class="zen-widget-header px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2 shrink-0 border-b border-white/10">
      <div class="flex items-center gap-1.5 min-w-0">
        <CalendarClock class="size-3.5 text-sky-300 shrink-0" />
        <span class="text-xs font-semibold text-white/95 truncate">{{ config?.title || '倒数日' }}</span>
      </div>
      <button
        type="button"
        class="size-5 rounded-full bg-white/15 hover:bg-white/28 text-white flex items-center justify-center shrink-0 active:scale-90 transition-all cursor-pointer"
        title="新建倒数日"
        aria-label="新建倒数日"
        @click.stop="openCreate"
      >
        <Plus class="size-3 stroke-[2.5]" />
      </button>
    </div>

    <div v-if="items.length === 0" class="flex-1 flex items-center justify-center text-xs text-white/70 px-3">
      点击 + 添加第一个倒数日
    </div>

    <div v-else class="flex-1 flex flex-col justify-around gap-0.5 px-2.5 py-1.5 min-h-0">
      <button
        v-for="row in items"
        :key="row.ev.id"
        type="button"
        :aria-label="`打开倒数日：${row.ev.title}`"
        class="w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded-xl hover:bg-white/10 active:scale-[0.985] transition-all cursor-pointer text-left"
        @click.stop="openItem(row.ev.id)"
      >
        <div class="min-w-0 flex-1">
          <div class="text-xs font-medium text-white/95 truncate leading-tight">{{ row.ev.title }}</div>
          <div class="text-[9.5px] tabular-nums truncate mt-0.5 flex items-center gap-1">
            <span
              class="px-1 py-px rounded text-[9px] font-medium leading-tight"
              :class="
                row.meta.isToday
                  ? 'bg-emerald-400/25 text-emerald-200'
                  : row.meta.isPast
                    ? 'bg-white/12 text-white/65'
                    : 'bg-sky-400/20 text-sky-200'
              "
            >
              {{ row.meta.isToday ? '今天' : row.meta.isPast ? '已过' : '还有' }}
            </span>
            <span v-if="size === '4x2'" class="text-white/55">{{ row.meta.displayDate }}</span>
          </div>
        </div>
        <div class="flex items-baseline gap-0.5 shrink-0">
          <span class="text-lg sm:text-xl font-bold tabular-nums tracking-tight text-white leading-none">
            {{ row.meta.absDays }}
          </span>
          <span class="text-[10px] text-white/75">天</span>
        </div>
      </button>
    </div>
  </div>
</template>
