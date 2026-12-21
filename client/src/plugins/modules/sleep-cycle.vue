<script setup lang="ts">
import { ref, computed } from 'vue';
import { MoonStar, Sunrise, BedDouble, Sparkles } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';

defineProps<{ active?: boolean }>();

type CalcMode = 'wake-at' | 'sleep-now';

const mode = ref<CalcMode>('wake-at');
const wakeTime = ref('07:30');
const latencyMin = ref(15);
const { now } = useClockTick(false);

function fmtHHMM(totalMin: number): string {
  const m = ((totalMin % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

interface CycleSlot {
  cycles: number;
  hours: string;
  time: string;
  badge: string;
  desc: string;
  recommended: boolean;
}

const results = computed<CycleSlot[]>(() => {
  const cycleList = mode.value === 'wake-at' ? [6, 5, 4, 3] : [3, 4, 5, 6];
  const [rawH, rawM] = wakeTime.value.split(':').map(Number);
  const wakeMin = (Number.isFinite(rawH) ? rawH : 7) * 60 + (Number.isFinite(rawM) ? rawM : 30);
  const nowMin = now.value.getHours() * 60 + now.value.getMinutes() + latencyMin.value;

  return cycleList.map((c) => {
    const t = mode.value === 'wake-at' ? wakeMin - c * 90 - latencyMin.value : nowMin + c * 90;
    return {
      cycles: c,
      hours: `${(c * 1.5).toFixed(1)} 小时`,
      time: fmtHHMM(t),
      badge: c === 6 ? '深度恢复' : c === 5 ? '黄金推荐' : c === 4 ? '轻量补觉' : '短时应急',
      desc:
        c === 6
          ? '充沛精力，适合高强度工作前夜'
          : c === 5
            ? '多数成年人最舒适的黄金作息'
            : c === 4
              ? '适合晚睡日维持白天基本状态'
              : '仅作临时应急，次日建议补觉',
      recommended: c === 5 || c === 6,
    };
  });
});
</script>

<template>
  <!-- Full-Viewport Fluid Sleep Cycle Planner -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col gap-5">
      <!-- Top Unified Control Card -->
      <section
        class="rounded-3xl border p-5 space-y-4 shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] gap-1">
            <button
              type="button"
              class="h-8 px-4 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all"
              :class="mode === 'wake-at' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="mode = 'wake-at'"
            >
              <Sunrise class="size-3.5" />
              <span>计划某时起床</span>
            </button>
            <button
              type="button"
              class="h-8 px-4 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all"
              :class="mode === 'sleep-now' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="mode = 'sleep-now'"
            >
              <BedDouble class="size-3.5" />
              <span>现在准备入睡</span>
            </button>
          </div>
          <p class="text-xs text-muted-foreground m-0">
            每个完整睡眠周期约 90 分钟，在浅睡切换点醒来最清爽
          </p>
        </div>

        <div class="pt-4 border-t flex flex-wrap items-center justify-between gap-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div v-if="mode === 'wake-at'" class="flex items-center gap-3">
            <span class="text-xs font-medium text-muted-foreground">目标起床时间</span>
            <input
              v-model="wakeTime"
              type="time"
              class="h-10 px-4 rounded-xl bg-foreground/[0.06] text-lg font-mono font-bold text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
            />
          </div>
          <div v-else class="flex items-center gap-2 text-xs text-muted-foreground">
            <MoonStar class="size-4 text-primary" />
            <span>
              当前时间 <strong class="font-mono text-foreground text-sm">{{ fmtHHMM(now.getHours() * 60 + now.getMinutes()) }}</strong>，已计入 {{ latencyMin }} 分钟入睡缓冲
            </span>
          </div>

          <div class="flex items-center gap-2.5">
            <span class="text-xs text-muted-foreground">入睡缓冲</span>
            <div class="inline-flex items-center gap-1 p-0.5 rounded-full bg-foreground/[0.06]">
              <button
                v-for="m in [10, 15, 20, 30]"
                :key="m"
                type="button"
                class="h-7 px-3 rounded-full text-xs font-mono cursor-pointer transition-all"
                :class="latencyMin === m ? 'bg-foreground text-background font-semibold' : 'text-muted-foreground hover:text-foreground'"
                @click="latencyMin = m"
              >
                {{ m }}分
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Full-Width Expandable Cycle Cards -->
      <section class="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          v-for="slot in results"
          :key="slot.cycles"
          class="rounded-3xl border p-6 flex flex-col items-center justify-center text-center gap-2.5 transition-all"
          :class="slot.recommended ? 'ring-1 ring-primary/35' : ''"
          :style="{
            backgroundColor: slot.recommended ? 'hsl(var(--primary) / 0.08)' : 'var(--zen-window-card)',
            borderColor: slot.recommended ? 'hsl(var(--primary) / 0.35)' : 'var(--zen-glass-border)',
          }"
        >
          <span
            class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1"
            :class="slot.recommended ? 'bg-primary text-primary-foreground' : 'bg-foreground/[0.07] text-muted-foreground'"
          >
            <Sparkles v-if="slot.recommended" class="size-3" />
            <span>{{ slot.badge }}</span>
          </span>
          <div class="text-4xl sm:text-5xl font-bold font-mono tabular-nums text-foreground mt-1">
            {{ slot.time }}
          </div>
          <div class="text-xs font-semibold text-foreground/90">
            {{ mode === 'wake-at' ? '建议入睡' : '建议闹钟' }} · {{ slot.cycles }} 周期（{{ slot.hours }}）
          </div>
          <p class="text-[11px] text-muted-foreground leading-relaxed m-0 max-w-[14rem]">
            {{ slot.desc }}
          </p>
        </div>
      </section>

      <!-- Quiet Sleep Stage Guide Bar -->
      <section
        class="rounded-2xl border px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground shrink-0"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2 flex-wrap">
          <span class="font-semibold text-foreground">90 分钟周期构成：</span>
          <span class="px-2.5 py-0.5 rounded-full bg-foreground/[0.05]">浅度睡眠 (~45%)</span>
          <span class="px-2.5 py-0.5 rounded-full bg-foreground/[0.05]">深度修复 (~25%)</span>
          <span class="px-2.5 py-0.5 rounded-full bg-foreground/[0.05]">REM 快速眼动 (~25%)</span>
        </div>
        <span class="text-[11px]">睡前 1 小时配合「护眼夜览」与「4-7-8 呼吸」入睡更快</span>
      </section>
    </div>
  </div>
</template>
