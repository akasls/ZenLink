<script setup lang="ts">
import { ref, computed, onActivated, onDeactivated } from 'vue';
import { Briefcase, Eye, EyeOff, Calendar, Coins, Sparkles, SlidersHorizontal } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { useOffworkStore, computeOffworkStats } from '@/stores/offwork';

const props = defineProps<{ active?: boolean }>();
const store = useOffworkStore();
const isKeptActive = ref(true);
onActivated(() => { isKeptActive.value = true; });
onDeactivated(() => { isKeptActive.value = false; });
const { now } = useClockTick(computed(() => props.active !== false && isKeptActive.value));

const stats = computed(() => computeOffworkStats(now.value, store.config));

const statusTitle = computed(() => {
  if (stats.value.status === 'weekend') return '周末愉快，安心享受自由时光';
  if (stats.value.status === 'after') return '今日工作已圆满收工！';
  if (stats.value.status === 'before') return '距离开工还有';
  return '距离今日下班还有';
});

const ringCircumference = 2 * Math.PI * 102;
const ringOffset = computed(() => ringCircumference * (1 - stats.value.progress / 100));
</script>

<template>
  <!-- Full-Viewport Balanced 2-Column Offwork & Payday Studio -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1.2fr_1fr] gap-5">
      <!-- Left: Hero Countdown Stage -->
      <section
        class="shrink-0 lg:shrink rounded-3xl border p-6 sm:p-8 flex flex-col items-center justify-between gap-6 relative overflow-hidden"
        :style="{
          backgroundColor: 'var(--zen-window-card)',
          borderColor: 'var(--zen-glass-border)',
        }"
      >
        <div
          class="absolute inset-0 pointer-events-none"
          style="background: radial-gradient(circle at 50% 44%, rgba(245,158,11,0.12) 0%, transparent 62%)"
        />

        <div class="relative z-10 w-full flex items-center justify-between gap-2">
          <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold min-w-0">
            <Briefcase class="size-3.5 shrink-0" />
            <span class="truncate">{{ statusTitle }}</span>
          </div>

          <button
            type="button"
            class="h-8 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
            :title="store.config.hideSalary ? '显示薪资金额' : '隐私隐藏金额'"
            @click="store.updateConfig({ hideSalary: !store.config.hideSalary })"
          >
            <EyeOff v-if="store.config.hideSalary" class="size-3.5 text-amber-500" />
            <Eye v-else class="size-3.5 text-muted-foreground" />
            <span>{{ store.config.hideSalary ? '已隐藏金额' : '隐藏金额' }}</span>
          </button>
        </div>

        <!-- Giant Circular Progress Ring -->
        <div class="relative z-10 size-60 sm:size-68 flex items-center justify-center">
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
            <div class="text-4xl sm:text-5xl font-bold font-mono tabular-nums tracking-tight text-foreground">
              {{ stats.status === 'working' || stats.status === 'before' ? stats.countdownText : '00:00:00' }}
            </div>
            <div class="mt-2 text-xs text-muted-foreground tabular-nums">
              今日进度 {{ stats.progress.toFixed(1) }}% · {{ store.config.startTime }} – {{ store.config.endTime }}
            </div>
          </div>
        </div>

        <!-- 3 Compact Bento Metrics -->
        <div class="relative z-10 w-full grid grid-cols-3 gap-3">
          <div class="rounded-2xl bg-foreground/[0.04] p-3.5 flex flex-col items-center text-center gap-1">
            <Coins class="size-4 text-amber-500" />
            <div class="text-[11px] text-muted-foreground">今日已赚</div>
            <div class="text-lg sm:text-xl font-bold font-mono tabular-nums text-foreground">
              {{ store.config.hideSalary ? '¥ ****' : `¥${stats.earnedToday.toFixed(2)}` }}
            </div>
          </div>

          <div class="rounded-2xl bg-foreground/[0.04] p-3.5 flex flex-col items-center text-center gap-1">
            <Calendar class="size-4 text-emerald-500" />
            <div class="text-[11px] text-muted-foreground">距离发薪日</div>
            <div class="text-lg sm:text-xl font-bold font-mono tabular-nums text-foreground">
              {{ stats.daysToPayday }} <span class="text-xs font-sans font-normal text-muted-foreground">天</span>
            </div>
          </div>

          <div class="rounded-2xl bg-foreground/[0.04] p-3.5 flex flex-col items-center text-center gap-1">
            <Sparkles class="size-4 text-indigo-500" />
            <div class="text-[11px] text-muted-foreground">距离周五</div>
            <div class="text-lg sm:text-xl font-bold font-mono tabular-nums text-foreground">
              {{ stats.daysToFriday }} <span class="text-xs font-sans font-normal text-muted-foreground">天</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Right: Schedule & Salary Parameters Card -->
      <section
        class="rounded-3xl border p-6 flex flex-col gap-5"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2">
          <SlidersHorizontal class="size-4 text-amber-500" />
          <h2 class="text-sm font-semibold text-foreground m-0">作息与薪资参数</h2>
        </div>

        <div class="grid grid-cols-2 gap-3.5">
          <label class="block space-y-1.5">
            <span class="text-[11px] text-muted-foreground block">上班时间</span>
            <input
              type="time"
              :value="store.config.startTime"
              class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] text-sm font-mono text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
              @input="store.updateConfig({ startTime: ($event.target as HTMLInputElement).value })"
            />
          </label>

          <label class="block space-y-1.5">
            <span class="text-[11px] text-muted-foreground block">下班时间</span>
            <input
              type="time"
              :value="store.config.endTime"
              class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] text-sm font-mono text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
              @input="store.updateConfig({ endTime: ($event.target as HTMLInputElement).value })"
            />
          </label>

          <label class="block space-y-1.5">
            <span class="text-[11px] text-muted-foreground block">发薪日 (1–31)</span>
            <input
              type="number"
              min="1"
              max="31"
              :value="store.config.payday"
              class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] text-sm font-mono text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
              @input="store.updateConfig({ payday: Math.max(1, Math.min(31, Number(($event.target as HTMLInputElement).value) || 15)) })"
            />
          </label>

          <label class="block space-y-1.5">
            <span class="text-[11px] text-muted-foreground block">月薪估算 (¥)</span>
            <input
              type="number"
              min="0"
              step="500"
              :value="store.config.monthlySalary"
              class="w-full h-10 px-3.5 rounded-xl bg-foreground/[0.06] text-sm font-mono text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
              @input="store.updateConfig({ monthlySalary: Math.max(0, Number(($event.target as HTMLInputElement).value) || 0) })"
            />
          </label>
        </div>

        <div class="rounded-2xl p-4 bg-foreground/[0.035] border space-y-2.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted-foreground">估算日均薪资</span>
            <span class="font-mono font-semibold text-foreground">
              {{ store.config.hideSalary ? '¥ ****' : `¥${stats.dailyWage.toFixed(0)} / 天` }}
            </span>
          </div>
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted-foreground">发薪周期</span>
            <span class="font-mono font-semibold text-foreground">每月 {{ store.config.payday }} 日</span>
          </div>
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted-foreground">周末倒数</span>
            <span class="font-medium text-foreground">
              {{ stats.daysToFriday === 0 ? '已经到周末啦' : `再坚持 ${stats.daysToFriday} 天` }}
            </span>
          </div>
        </div>

        <div
          class="mt-auto rounded-2xl p-3.5 bg-foreground/[0.035] border text-[11.5px] text-muted-foreground leading-relaxed"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          所有作息与薪资参数仅保存在本机浏览器中，不上传云端；可随时点击左上角按钮一键隐藏金额。
        </div>
      </section>
    </div>
  </div>
</template>
