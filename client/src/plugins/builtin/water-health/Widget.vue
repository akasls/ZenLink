<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Droplets, Plus } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

const authStore = useAuthStore();
const intake = ref(0);
const goal = ref(2000);

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getKey() {
  return authStore.isLoggedIn ? 'zl_water_v1' : 'zl_water_guest_v1';
}

function load() {
  try {
    const raw = localStorage.getItem(getKey());
    if (!raw) {
      intake.value = 0;
      goal.value = 2000;
      return;
    }
    const parsed = JSON.parse(raw);
    goal.value = Number(parsed?.goal) || 2000;
    intake.value = parsed?.date === getTodayKey() ? Number(parsed?.intake) || 0 : 0;
  } catch {
    intake.value = 0;
  }
}

function addWater(ml = 250) {
  intake.value += ml;
  try {
    localStorage.setItem(
      getKey(),
      JSON.stringify({ date: getTodayKey(), intake: intake.value, goal: goal.value })
    );
    window.dispatchEvent(new CustomEvent('zenlink:water-updated'));
  } catch {}
  toast.success(`已记录喝水 +${ml}ml`);
}

onMounted(() => {
  load();
  window.addEventListener('zenlink:water-updated', load);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:water-updated', load);
});

const pct = computed(() => Math.min(100, Math.round((intake.value / Math.max(500, goal.value)) * 100)));
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer relative overflow-hidden"
    @click="emit('openApp', 'water-health')"
  >
    <div
      class="absolute inset-y-0 left-0 bg-sky-500/12 transition-all duration-500 pointer-events-none"
      :style="{ width: `${pct}%` }"
    />
    <div class="min-w-0 relative z-10">
      <div class="text-[10.5px] text-muted-foreground flex items-center gap-1">
        <Droplets class="size-3 text-sky-500" />
        <span>今日饮水 · {{ pct }}%</span>
      </div>
      <div class="text-sm font-bold tabular-nums mt-0.5">
        {{ intake }} <span class="text-[11px] font-normal text-muted-foreground">/ {{ goal }} ml</span>
      </div>
    </div>
    <button
      type="button"
      class="relative z-10 h-7 px-2.5 rounded-full bg-sky-500 text-white text-[11px] font-semibold inline-flex items-center gap-0.5 shrink-0 hover:bg-sky-600 active:scale-95 transition-all cursor-pointer"
      @click.stop="addWater(250)"
    >
      <Plus class="size-3" />250ml
    </button>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden relative"
    @click="emit('openApp', 'water-health')"
  >
    <div
      class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-sky-500/25 to-sky-400/5 transition-all duration-700 pointer-events-none"
      :style="{ height: `${pct}%` }"
    />
    <div class="zen-widget-header relative z-10 h-9 px-3.5 bg-gradient-to-r from-sky-500 to-cyan-500 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '饮水追踪' }}</span>
      <span class="text-[10px] font-semibold tabular-nums">{{ pct }}%</span>
    </div>
    <div class="relative z-10 flex-1 p-3.5 flex flex-col items-center justify-center gap-2 text-center">
      <div class="text-2xl font-bold tabular-nums text-sky-600 dark:text-sky-400">
        {{ intake }} <span class="text-xs font-normal text-muted-foreground">ml</span>
      </div>
      <div class="text-[10.5px] text-muted-foreground">每日目标 {{ goal }} ml</div>
      <button
        type="button"
        class="mt-1 h-8 px-4 rounded-full bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-sky-600 active:scale-95 transition-all cursor-pointer shadow-xs"
        @click.stop="addWater(250)"
      >
        <Plus class="size-3.5" />喝一杯 (+250ml)
      </button>
    </div>
  </div>
</template>
