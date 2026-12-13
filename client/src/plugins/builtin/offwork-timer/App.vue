<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Briefcase, Eye, EyeOff, Calendar, Coins, Sparkles, SlidersHorizontal } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { useOffworkStore, computeOffworkStats } from '@/stores/offwork';

const props = defineProps<{ active?: boolean }>();
const store = useOffworkStore();
const { now } = useClockTick(true);
const mobileSidebarOpen = ref(false);

const stats = computed(() => computeOffworkStats(now.value, store.config));

const statusTitle = computed(() => {
  if (stats.value.status === 'weekend') return '周末愉快，安心享受自由时光';
  if (stats.value.status === 'after') return '今日工作已圆满收工！';
  if (stats.value.status === 'before') return '距离开工还有';
  return '距离今日下班还有';
});

const ringCircumference = 2 * Math.PI * 102;
const ringOffset = computed(() => ringCircumference * (1 - stats.value.progress / 100));

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>('zenWindowMobileSidebar', null);
function syncMobileSidebar() {
  if (props.active === false) return;
  windowMobileSidebar?.register(() => {
    mobileSidebarOpen.value = !mobileSidebarOpen.value;
  });
}
watch(() => props.active, (val) => {
  if (val !== false) syncMobileSidebar();
});
onMounted(syncMobileSidebar);
onUnmounted(() => {
  if (props.active !== false) windowMobileSidebar?.register(null);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="mobileSidebarOpen = false"
    />

    <!-- Left Sidebar: Schedule & Salary Settings -->
    <aside
      class="w-64 border-r flex-col shrink-0 overflow-y-auto z-20 p-4 space-y-4"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="flex items-center gap-2 text-xs font-semibold text-foreground">
        <SlidersHorizontal class="size-3.5 text-amber-500" />
        <span>作息与薪资参数</span>
      </div>

      <div class="space-y-3">
        <label class="block space-y-1">
          <span class="text-[11px] text-muted-foreground">上班时间</span>
          <input
            type="time"
            :value="store.config.startTime"
            class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-xs font-mono text-foreground outline-none focus:bg-foreground/[0.1]"
            @input="store.updateConfig({ startTime: ($event.target as HTMLInputElement).value })"
          />
        </label>

        <label class="block space-y-1">
          <span class="text-[11px] text-muted-foreground">下班时间</span>
          <input
            type="time"
            :value="store.config.endTime"
            class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-xs font-mono text-foreground outline-none focus:bg-foreground/[0.1]"
            @input="store.updateConfig({ endTime: ($event.target as HTMLInputElement).value })"
          />
        </label>

        <label class="block space-y-1">
          <span class="text-[11px] text-muted-foreground">每月发薪日（1–31 号）</span>
          <input
            type="number"
            min="1"
            max="31"
            :value="store.config.payday"
            class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-xs font-mono text-foreground outline-none focus:bg-foreground/[0.1]"
            @input="store.updateConfig({ payday: Math.max(1, Math.min(31, Number(($event.target as HTMLInputElement).value) || 15)) })"
          />
        </label>

        <label class="block space-y-1">
          <span class="text-[11px] text-muted-foreground">月薪估算（仅本地计算）</span>
          <input
            type="number"
            min="0"
            step="500"
            :value="store.config.monthlySalary"
            class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] text-xs font-mono text-foreground outline-none focus:bg-foreground/[0.1]"
            @input="store.updateConfig({ monthlySalary: Math.max(0, Number(($event.target as HTMLInputElement).value) || 0) })"
          />
        </label>

        <button
          type="button"
          class="w-full h-9 px-3 rounded-xl bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs font-medium text-foreground flex items-center justify-between cursor-pointer transition-colors"
          @click="store.updateConfig({ hideSalary: !store.config.hideSalary })"
        >
          <span class="inline-flex items-center gap-1.5">
            <EyeOff v-if="store.config.hideSalary" class="size-3.5 text-amber-500" />
            <Eye v-else class="size-3.5 text-muted-foreground" />
            <span>隐私隐藏金额</span>
          </span>
          <span class="text-[11px] text-muted-foreground">{{ store.config.hideSalary ? '已隐藏' : '显示中' }}</span>
        </button>
      </div>

      <div class="mt-auto pt-3 border-t text-[11px] text-muted-foreground leading-relaxed" :style="{ borderColor: 'var(--zen-glass-border)' }">
        所有作息与薪资数据仅保存在本机浏览器中，不上传云端。
      </div>
    </aside>

    <!-- Main Stage -->
    <section class="flex-1 min-w-0 flex flex-col items-center justify-center p-6 overflow-y-auto">
      <div class="w-full max-w-xl flex flex-col items-center gap-6">
        <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold">
          <Briefcase class="size-3.5" />
          <span>{{ statusTitle }}</span>
        </div>

        <!-- Giant Circular Progress Ring -->
        <div class="relative size-60 flex items-center justify-center">
          <svg viewBox="0 0 240 240" class="size-full -rotate-90">
            <circle cx="120" cy="120" r="102" fill="none" stroke="currentColor" class="text-foreground/[0.08]" stroke-width="11" />
            <circle
              cx="120"
              cy="120"
              r="102"
              fill="none"
              stroke="#f59e0b"
              stroke-width="11"
              stroke-linecap="round"
              :stroke-dasharray="ringCircumference"
              :stroke-dashoffset="ringOffset"
              class="transition-[stroke-dashoffset] duration-700 ease-out"
            />
          </svg>
          <div class="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
            <div class="text-4xl font-bold font-mono tabular-nums tracking-tight text-foreground">
              {{ stats.status === 'working' || stats.status === 'before' ? stats.countdownText : '00:00:00' }}
            </div>
            <div class="mt-1.5 text-xs text-muted-foreground tabular-nums">
              今日进度 {{ stats.progress.toFixed(1) }}% · {{ store.config.startTime }} - {{ store.config.endTime }}
            </div>
          </div>
        </div>

        <!-- 3 Bento Cards -->
        <div class="w-full grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="rounded-2xl border bg-card/85 p-4 flex flex-col items-center text-center gap-1" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <Coins class="size-4 text-amber-500" />
            <div class="text-[11px] text-muted-foreground mt-0.5">今日已赚</div>
            <div class="text-xl font-bold font-mono tabular-nums text-foreground">
              {{ store.config.hideSalary ? '¥ ****' : `¥${stats.earnedToday.toFixed(2)}` }}
            </div>
            <div class="text-[10px] text-muted-foreground tabular-nums">
              日均 {{ store.config.hideSalary ? '****' : `¥${stats.dailyWage.toFixed(0)}` }}
            </div>
          </div>

          <div class="rounded-2xl border bg-card/85 p-4 flex flex-col items-center text-center gap-1" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <Calendar class="size-4 text-emerald-500" />
            <div class="text-[11px] text-muted-foreground mt-0.5">距离发薪日</div>
            <div class="text-xl font-bold font-mono tabular-nums text-foreground">
              {{ stats.daysToPayday }} <span class="text-xs font-normal text-muted-foreground">天</span>
            </div>
            <div class="text-[10px] text-muted-foreground">每月 {{ store.config.payday }} 日</div>
          </div>

          <div class="rounded-2xl border bg-card/85 p-4 flex flex-col items-center text-center gap-1" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <Sparkles class="size-4 text-indigo-500" />
            <div class="text-[11px] text-muted-foreground mt-0.5">距离周五</div>
            <div class="text-xl font-bold font-mono tabular-nums text-foreground">
              {{ stats.daysToFriday }} <span class="text-xs font-normal text-muted-foreground">天</span>
            </div>
            <div class="text-[10px] text-muted-foreground">
              {{ stats.daysToFriday === 0 ? '已经到周末啦' : '坚持就是胜利' }}
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
