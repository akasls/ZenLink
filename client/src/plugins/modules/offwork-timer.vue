<script setup lang="ts">
import { ref, computed, onActivated, onDeactivated } from 'vue';
import { Briefcase, Eye, EyeOff, Calendar, Coins, Sparkles, SlidersHorizontal } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { useOffworkStore, computeOffworkStats } from '@/stores/offwork';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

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
  <section class="flex-1 min-h-0 h-full flex flex-col items-center p-4 sm:p-6 overflow-y-auto">
    <div class="w-full max-w-xl my-auto flex flex-col items-center gap-5 sm:gap-6">
      <!-- Top Action Bar: Status Pill + Privacy Toggle + Schedule/Salary Popover -->
      <div class="w-full flex items-center justify-between gap-2">
        <div class="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/12 text-amber-600 dark:text-amber-400 text-xs font-semibold min-w-0">
          <Briefcase class="size-3.5 shrink-0" />
          <span class="truncate">{{ statusTitle }}</span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            class="h-8 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            :title="store.config.hideSalary ? '显示薪资金额' : '隐私隐藏金额'"
            @click="store.updateConfig({ hideSalary: !store.config.hideSalary })"
          >
            <EyeOff v-if="store.config.hideSalary" class="size-3.5 text-amber-500" />
            <Eye v-else class="size-3.5 text-muted-foreground" />
            <span class="hidden sm:inline">{{ store.config.hideSalary ? '已隐藏' : '隐藏金额' }}</span>
          </button>

          <Popover>
            <PopoverTrigger as-child>
              <button
                type="button"
                class="h-8 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <SlidersHorizontal class="size-3.5 text-amber-500 shrink-0" />
                <span>作息设置</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" class="w-72 p-4 space-y-3">
              <div class="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <SlidersHorizontal class="size-3.5 text-amber-500" />
                <span>作息与薪资参数</span>
              </div>

              <div class="grid grid-cols-2 gap-2.5">
                <label class="block space-y-1">
                  <span class="text-[11px] text-muted-foreground">上班时间</span>
                  <input
                    type="time"
                    :value="store.config.startTime"
                    class="w-full h-9 px-2.5 rounded-xl bg-muted/60 text-xs font-mono text-foreground outline-none"
                    @input="store.updateConfig({ startTime: ($event.target as HTMLInputElement).value })"
                  />
                </label>

                <label class="block space-y-1">
                  <span class="text-[11px] text-muted-foreground">下班时间</span>
                  <input
                    type="time"
                    :value="store.config.endTime"
                    class="w-full h-9 px-2.5 rounded-xl bg-muted/60 text-xs font-mono text-foreground outline-none"
                    @input="store.updateConfig({ endTime: ($event.target as HTMLInputElement).value })"
                  />
                </label>
              </div>

              <div class="grid grid-cols-2 gap-2.5">
                <label class="block space-y-1">
                  <span class="text-[11px] text-muted-foreground">发薪日 (1-31)</span>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    :value="store.config.payday"
                    class="w-full h-9 px-2.5 rounded-xl bg-muted/60 text-xs font-mono text-foreground outline-none"
                    @input="store.updateConfig({ payday: Math.max(1, Math.min(31, Number(($event.target as HTMLInputElement).value) || 15)) })"
                  />
                </label>

                <label class="block space-y-1">
                  <span class="text-[11px] text-muted-foreground">月薪估算 (¥)</span>
                  <input
                    type="number"
                    min="0"
                    step="500"
                    :value="store.config.monthlySalary"
                    class="w-full h-9 px-2.5 rounded-xl bg-muted/60 text-xs font-mono text-foreground outline-none"
                    @input="store.updateConfig({ monthlySalary: Math.max(0, Number(($event.target as HTMLInputElement).value) || 0) })"
                  />
                </label>
              </div>

              <p class="text-[10.5px] text-muted-foreground leading-relaxed m-0">
                所有作息与薪资数据仅保存在本机浏览器中，不上传云端。
              </p>
            </PopoverContent>
          </Popover>
        </div>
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
</template>
