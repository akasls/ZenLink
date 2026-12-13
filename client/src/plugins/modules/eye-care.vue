<script setup lang="ts">
import { computed } from 'vue';
import { Eye, SunMoon, Play, Pause, Sparkles } from 'lucide-vue-next';
import { useEyeCareStore } from '@/stores/eyecare';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';

defineProps<{ active?: boolean }>();

const store = useEyeCareStore();

const warmthModel = computed({
  get: () => [store.nightShiftWarmth],
  set: (v: number[]) => store.setNightShiftWarmth(v[0] ?? 24),
});

const INTERVALS = [15, 20, 30, 45];
</script>

<template>
  <div class="h-full w-full overflow-y-auto p-5 sm:p-8">
    <div class="max-w-2xl mx-auto space-y-6">
      <!-- Hero 20-20-20 Timer -->
      <div
        class="rounded-3xl p-6 sm:p-8 text-white text-center space-y-4 shadow-lg"
        style="background: linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)"
      >
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-xs font-medium">
          <Eye class="size-3.5" />
          <span>{{ store.resting ? '20 秒远眺放松进行中' : '20-20-20 科学护眼法则' }}</span>
        </div>

        <div class="text-5xl sm:text-6xl font-bold tabular-nums tracking-tight">
          {{ store.formattedRemaining }}
        </div>

        <p class="text-xs sm:text-sm text-white/85 max-w-md mx-auto">
          每专注屏幕 20 分钟，抬头远眺 6 米（20 英尺）外景物 20 秒，有效缓解睫状肌疲劳。
        </p>

        <div class="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <button
            type="button"
            class="h-10 px-6 rounded-full bg-white text-orange-600 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 hover:bg-white/95 active:scale-95 transition-all cursor-pointer shadow-sm"
            @click="store.toggleReminder()"
          >
            <Pause v-if="store.reminderActive" class="size-4 fill-current" />
            <Play v-else class="size-4 fill-current" />
            <span>{{ store.reminderActive ? '暂停提醒' : '开启护眼提醒' }}</span>
          </button>
          <button
            type="button"
            class="h-10 px-5 rounded-full bg-white/20 hover:bg-white/30 text-white text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            @click="store.startRestNow()"
          >
            <Sparkles class="size-4" />
            <span>立即远眺 20 秒</span>
          </button>
        </div>
      </div>

      <!-- Reminder Interval -->
      <div class="rounded-2xl p-4 sm:p-5 bg-muted/35 border border-border/50 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-sm font-semibold">提醒间隔周期</div>
          <div class="text-xs text-muted-foreground mt-0.5">今日已完成 {{ store.todayBreaks }} 次远眺放松</div>
        </div>
        <div class="flex items-center gap-1.5">
          <button
            v-for="m in INTERVALS"
            :key="m"
            type="button"
            class="h-8 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer"
            :class="store.intervalMinutes === m ? 'bg-primary text-primary-foreground' : 'bg-muted hover:bg-muted/80'"
            @click="store.setIntervalMinutes(m)"
          >
            {{ m }} 分钟
          </button>
        </div>
      </div>

      <!-- Global iOS Night Shift Control -->
      <div class="rounded-2xl p-4 sm:p-5 bg-muted/35 border border-border/50 space-y-4">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <span class="size-10 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
              <SunMoon class="size-5" />
            </span>
            <div>
              <div class="text-sm font-semibold">全局夜览护眼滤镜 (Night Shift)</div>
              <div class="text-xs text-muted-foreground mt-0.5">
                降低蓝光刺激，夜间浏览更柔和护眼，同步联动控制中心
              </div>
            </div>
          </div>
          <Switch :checked="store.nightShiftEnabled" @update:checked="store.toggleNightShift()" />
        </div>

        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-xs">
            <span class="text-muted-foreground">暖色温强度</span>
            <span class="font-mono font-semibold tabular-nums">{{ store.nightShiftWarmth }}%</span>
          </div>
          <Slider v-model="warmthModel" :min="10" :max="45" :step="1" />
        </div>
      </div>
    </div>
  </div>
</template>
