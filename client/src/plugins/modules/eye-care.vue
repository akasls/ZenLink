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
const WARMTH_PRESETS = [
  { label: '柔和阅读', value: 16 },
  { label: '夜间办公', value: 26 },
  { label: '深度防蓝光', value: 38 },
];
</script>

<template>
  <!-- Full-Viewport Balanced 2-Column Eye Care & Night Shift Workspace -->
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col select-none">
    <div class="min-h-full w-full flex flex-col lg:grid lg:grid-cols-[1.15fr_1fr] gap-5">
      <!-- Left: Full-Height 20-20-20 Timer Stage -->
      <section
        class="shrink-0 lg:shrink min-h-[320px] rounded-3xl p-6 sm:p-8 text-white flex flex-col items-center justify-center text-center gap-5 shadow-lg relative overflow-hidden"
        style="background: linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)"
      >
        <div class="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-white/20 backdrop-blur-sm text-xs font-medium">
          <Eye class="size-3.5" />
          <span>{{ store.resting ? '20 秒远眺放松进行中' : '20-20-20 科学护眼法则' }}</span>
        </div>

        <div class="text-6xl sm:text-7xl font-bold font-mono tabular-nums tracking-tight">
          {{ store.formattedRemaining }}
        </div>

        <p class="text-xs sm:text-sm text-white/90 max-w-md leading-relaxed m-0">
          每专注屏幕 {{ store.intervalMinutes }} 分钟，抬头远眺 6 米（20 英尺）外景物 20 秒，有效缓解眼部疲劳。
        </p>

        <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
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

        <div class="text-xs text-white/80 font-mono pt-1">
          今日已完成 {{ store.todayBreaks }} 次远眺放松
        </div>
      </section>

      <!-- Right: Full-Height Reminder Interval + Night Shift Controls -->
      <section class="flex flex-col gap-5">
        <div
          class="rounded-3xl p-6 border space-y-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div>
            <div class="text-sm font-semibold text-foreground">提醒间隔周期</div>
            <div class="text-xs text-muted-foreground mt-1">
              开启后在后台倒计时，到期触发柔和休息提示与灵动岛联动
            </div>
          </div>
          <div class="grid grid-cols-4 gap-2">
            <button
              v-for="m in INTERVALS"
              :key="m"
              type="button"
              class="h-9 rounded-full text-xs font-medium transition-all cursor-pointer"
              :class="store.intervalMinutes === m ? 'bg-primary text-primary-foreground font-semibold shadow-xs' : 'bg-foreground/[0.06] text-foreground/85 hover:bg-foreground/[0.11]'"
              @click="store.setIntervalMinutes(m)"
            >
              {{ m }} 分钟
            </button>
          </div>
        </div>

        <div
          class="flex-1 rounded-3xl p-6 border flex flex-col gap-5"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <span class="size-10 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                <SunMoon class="size-5" />
              </span>
              <div class="min-w-0">
                <div class="text-sm font-semibold text-foreground">全局夜览护眼滤镜</div>
                <div class="text-xs text-muted-foreground mt-0.5">
                  柔和降低蓝光刺激，同步联动桌面控制中心
                </div>
              </div>
            </div>
            <Switch :checked="store.nightShiftEnabled" @update:checked="store.toggleNightShift()" />
          </div>

          <div class="space-y-3">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">暖色温强度</span>
              <span class="font-mono font-semibold text-foreground tabular-nums">{{ store.nightShiftWarmth }}%</span>
            </div>
            <Slider v-model="warmthModel" :min="10" :max="45" :step="1" />
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="preset in WARMTH_PRESETS"
                :key="preset.label"
                type="button"
                class="h-8 rounded-full text-[11px] font-medium transition-all cursor-pointer"
                :class="store.nightShiftWarmth === preset.value ? 'bg-foreground text-background font-semibold' : 'bg-foreground/[0.06] text-foreground/85 hover:bg-foreground/[0.11]'"
                @click="store.setNightShiftWarmth(preset.value)"
              >
                {{ preset.label }} {{ preset.value }}%
              </button>
            </div>
            <!-- Warmth Swatch Preview -->
            <div
              class="h-12 rounded-2xl border flex items-center justify-between px-4 text-xs transition-all"
              :style="{
                backgroundColor: `rgba(255, 166, 77, ${(store.nightShiftWarmth / 100) * 0.55})`,
                borderColor: 'var(--zen-glass-border)',
              }"
            >
              <span class="font-medium text-foreground">暖色滤镜效果预览</span>
              <span class="font-mono text-[11px] text-muted-foreground">
                {{ store.nightShiftEnabled ? '已开启' : '未开启' }}
              </span>
            </div>
          </div>

          <div
            class="mt-auto rounded-2xl p-3.5 bg-foreground/[0.035] border text-[11.5px] text-muted-foreground leading-relaxed"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <strong class="text-foreground">护眼建议：</strong>保持屏幕与眼睛距离 50–70cm，屏幕亮度与环境光接近；夜间建议配合 20%–30% 暖色温减轻干涩。
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
