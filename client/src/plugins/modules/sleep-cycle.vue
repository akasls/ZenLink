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
  recommended: boolean;
}

const results = computed<CycleSlot[]>(() => {
  const cycleList = [6, 5, 4, 3];
  if (mode.value === 'wake-at') {
    const [rawH, rawM] = wakeTime.value.split(':').map(Number);
    const h = Number.isFinite(rawH) ? rawH : 7;
    const m = Number.isFinite(rawM) ? rawM : 30;
    const wakeMin = h * 60 + m;
    return cycleList.map((c) => {
      const sleepMin = wakeMin - c * 90 - latencyMin.value;
      return {
        cycles: c,
        hours: `${(c * 1.5).toFixed(1)} 小时`,
        time: fmtHHMM(sleepMin),
        badge: c === 6 ? '深度恢复' : c === 5 ? '黄金推荐' : c === 4 ? '轻量补觉' : '短时应急',
        recommended: c === 5 || c === 6,
      };
    });
  }

  const nowMin = now.value.getHours() * 60 + now.value.getMinutes() + latencyMin.value;
  return [3, 4, 5, 6].map((c) => ({
    cycles: c,
    hours: `${(c * 1.5).toFixed(1)} 小时`,
    time: fmtHHMM(nowMin + c * 90),
    badge: c === 6 ? '深度恢复' : c === 5 ? '黄金推荐' : c === 4 ? '轻量补觉' : '短时应急',
    recommended: c === 5 || c === 6,
  }));
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col items-center p-4 sm:p-6 overflow-y-auto">
    <div class="w-full max-w-4xl my-auto space-y-5">
      <!-- Unified Control Card (Mode + Time + Latency — Zero Floating Top Pill Bar) -->
      <div class="rounded-2xl border bg-card/85 p-4 sm:p-5 space-y-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="inline-flex items-center p-1 rounded-full bg-foreground/[0.06] gap-1">
            <button
              type="button"
              class="px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all"
              :class="mode === 'wake-at' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="mode = 'wake-at'"
            >
              <Sunrise class="size-3.5" />
              <span>计划某时起床</span>
            </button>
            <button
              type="button"
              class="px-3.5 py-1.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all"
              :class="mode === 'sleep-now' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="mode = 'sleep-now'"
            >
              <BedDouble class="size-3.5" />
              <span>现在准备入睡</span>
            </button>
          </div>
          <p class="text-[11px] text-muted-foreground m-0">
            每个完整睡眠周期约 90 分钟，在浅睡切换点醒来更清爽
          </p>
        </div>

        <div class="pt-3 border-t flex flex-wrap items-center justify-between gap-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div v-if="mode === 'wake-at'" class="flex items-center gap-3">
            <span class="text-xs font-medium text-muted-foreground">目标起床时间</span>
            <input
              v-model="wakeTime"
              type="time"
              class="h-10 px-4 rounded-xl bg-foreground/[0.07] text-lg font-mono font-bold text-foreground outline-none focus:bg-foreground/[0.12]"
            />
          </div>
          <div v-else class="flex items-center gap-2 text-xs text-muted-foreground">
            <MoonStar class="size-4 text-primary" />
            <span>当前时间 <strong class="font-mono text-foreground">{{ fmtHHMM(now.getHours() * 60 + now.getMinutes()) }}</strong>，计算最佳闹钟时刻</span>
          </div>

          <div class="flex items-center gap-2.5">
            <span class="text-xs text-muted-foreground">入睡缓冲</span>
            <div class="inline-flex items-center gap-1 p-0.5 rounded-full bg-foreground/[0.06]">
              <button
                v-for="m in [10, 15, 20, 30]"
                :key="m"
                type="button"
                class="px-2.5 py-1 rounded-full text-[11px] font-mono cursor-pointer transition-all"
                :class="latencyMin === m ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'"
                @click="latencyMin = m"
              >
                {{ m }}分
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Cycle Cards Grid -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div
          v-for="slot in results"
          :key="slot.cycles"
          class="rounded-2xl border p-4 flex flex-col items-center text-center gap-1.5 transition-all"
          :class="
            slot.recommended
              ? 'bg-indigo-500/12 border-indigo-500/35 shadow-sm'
              : 'bg-card/80'
          "
          :style="slot.recommended ? undefined : { borderColor: 'var(--zen-glass-border)' }"
        >
          <span
            class="px-2 py-0.5 rounded-full text-[10px] font-semibold inline-flex items-center gap-1"
            :class="slot.recommended ? 'bg-indigo-500 text-white' : 'bg-foreground/[0.07] text-muted-foreground'"
          >
            <Sparkles v-if="slot.recommended" class="size-2.5" />
            <span>{{ slot.badge }}</span>
          </span>
          <div class="text-3xl font-bold font-mono tabular-nums text-foreground mt-1">
            {{ slot.time }}
          </div>
          <div class="text-xs font-medium text-foreground/85">{{ slot.cycles }} 个周期</div>
          <div class="text-[11px] text-muted-foreground">约 {{ slot.hours }}</div>
        </div>
      </div>
    </div>
  </div>
</template>
