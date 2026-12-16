<script setup lang="ts">
import { computed } from 'vue';
import { Plus } from 'lucide-vue-next';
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
          {{ items[0].meta.displayDate }}
        </div>
        <div class="text-sm font-semibold text-white truncate mt-0.5">{{ items[0].ev.title }}</div>
      </div>
      <div class="flex items-baseline gap-0.5 shrink-0">
        <span v-if="items[0].meta.isToday" class="text-lg font-bold text-emerald-200 leading-none">今天</span>
        <template v-else>
          <span class="text-2xl font-bold tabular-nums leading-none">{{ items[0].meta.absDays }}</span>
          <span class="text-[11px] text-white/75">天</span>
        </template>
      </div>
    </template>
    <div v-else class="w-full text-center text-xs text-white/70">点击添加倒数日</div>
  </div>

  <!-- 2x2 / 4x2 深邃星夜 iOS 纪念日卡片（无顶部冗余标题，极简信息层次） -->
  <div
    v-else
    class="group h-full text-white flex flex-col justify-center select-none relative cursor-pointer overflow-hidden p-3"
    :style="{ background: heroCover }"
    @click="openItem()"
  >
    <button
      type="button"
      class="absolute top-2 right-2 z-10 size-5 rounded-full bg-white/15 hover:bg-white/28 text-white flex items-center justify-center opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 active:scale-90 transition-all cursor-pointer"
      title="新建倒数日"
      aria-label="新建倒数日"
      @click.stop="openCreate"
    >
      <Plus class="size-3 stroke-[2.5]" />
    </button>

    <div v-if="items.length === 0" class="flex-1 flex items-center justify-center text-xs text-white/70 px-3">
      点击添加倒数日
    </div>

    <div v-else class="flex-1 flex flex-col justify-around gap-1 min-h-0">
      <button
        v-for="row in items"
        :key="row.ev.id"
        type="button"
        :aria-label="`打开倒数日：${row.ev.title}`"
        class="w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded-xl hover:bg-white/10 active:scale-[0.985] transition-all cursor-pointer text-left"
        @click.stop="openItem(row.ev.id)"
      >
        <div class="min-w-0 flex-1">
          <div class="text-xs font-medium text-white/95 truncate leading-snug">{{ row.ev.title }}</div>
          <div v-if="size === '4x2'" class="text-[10px] text-white/55 tabular-nums truncate mt-0.5">
            {{ row.meta.displayDate }}
          </div>
        </div>
        <div class="flex items-baseline gap-0.5 shrink-0">
          <span v-if="row.meta.isToday" class="text-sm font-semibold text-emerald-200 leading-none">今天</span>
          <template v-else>
            <span class="text-lg sm:text-xl font-bold tabular-nums tracking-tight text-white leading-none">
              {{ row.meta.absDays }}
            </span>
            <span class="text-[10px] text-white/75">天</span>
          </template>
        </div>
      </button>
    </div>
  </div>
</template>
