<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Sparkles, ChevronUp, Flame, CloudSun, Volume2, Pause, Play, Moon, Sun, Palette } from 'lucide-vue-next';
import { useClockTick } from '@/composables/useClockTick';
import { getLunarInfo } from '@/utils/lunar';
import { useWeatherStore } from '@/stores/weather';
import { useHabitsStore } from '@/stores/habits';
import { useAmbienceStore } from '@/stores/ambience';
import { usePomodoroStore } from '@/stores/pomodoro';

type StandByStyle = 'classic' | 'night' | 'aurora';

const props = defineProps<{
  open: boolean;
  quote?: string;
}>();

const emit = defineEmits<{
  unlock: [];
}>();

const weatherStore = useWeatherStore();
const habitsStore = useHabitsStore();
const ambienceStore = useAmbienceStore();
const pomodoroStore = usePomodoroStore();

// Only tick per-second when StandBy overlay is actually open
const { now } = useClockTick(computed(() => props.open));

const standbyStyle = ref<StandByStyle>('classic');

const STYLES: Array<{ id: StandByStyle; label: string; icon: any }> = [
  { id: 'classic', label: '经典', icon: Sun },
  { id: 'night', label: '夜间红', icon: Moon },
  { id: 'aurora', label: '极光', icon: Palette },
];

const timeStr = computed(() => {
  const h = String(now.value.getHours()).padStart(2, '0');
  const m = String(now.value.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
});

const secStr = computed(() => String(now.value.getSeconds()).padStart(2, '0'));

const dateHeader = computed(() => {
  const d = now.value;
  const lunar = getLunarInfo(d);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${lunar.weekday}${lunar.fullText ? ` · 农历${lunar.fullText}` : ''}`;
});

const weatherGlance = computed(() => {
  const w = weatherStore.data;
  if (!w?.current) return null;
  return {
    city: w.city || '本地',
    temp: Math.round(w.current.temp),
    text: w.current.text || '',
  };
});

const hasAmbienceTracks = computed(() => ambienceStore.activeTracks.length > 0);

const habitGlance = computed(() => {
  const total = habitsStore.habits.length;
  if (total === 0) return null;
  return {
    done: habitsStore.todayCompletedCount,
    total,
  };
});

let touchStartY = 0;

function onTouchStart(e: TouchEvent) {
  touchStartY = e.touches[0]?.clientY ?? 0;
}

function onTouchEnd(e: TouchEvent) {
  const endY = e.changedTouches[0]?.clientY ?? 0;
  if (touchStartY - endY > 36) {
    emit('unlock');
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (!props.open) return;
  if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    emit('unlock');
  }
}

onMounted(() => window.addEventListener('keydown', onKeyDown));
onUnmounted(() => window.removeEventListener('keydown', onKeyDown));
</script>

<template>
  <Teleport to="body">
    <Transition name="ios-standby">
      <div
        v-if="open"
        class="fixed inset-0 z-[95] flex flex-col items-center justify-between px-6 py-10 sm:py-14 select-none cursor-pointer transition-colors duration-150"
        :class="
          standbyStyle === 'night'
            ? 'text-[#FF453A]'
            : standbyStyle === 'aurora'
              ? 'backdrop-blur-2xl text-white'
              : 'backdrop-blur-xl text-white'
        "
        :style="{
          backgroundColor:
            standbyStyle === 'night'
              ? '#000000'
              : standbyStyle === 'aurora'
                ? 'rgba(2, 6, 23, 0.80)'
                : 'rgba(0, 0, 0, 0.52)',
        }"
        @click="emit('unlock')"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
      >
        <!-- Top Bar: Style Switcher + Date/Lunar -->
        <div class="w-full max-w-2xl flex flex-col items-center gap-3 mt-2 sm:mt-4">
          <div
            class="inline-flex items-center gap-1 p-1 rounded-full border backdrop-blur-md"
            :class="
              standbyStyle === 'night'
                ? 'bg-[#FF453A]/10 border-[#FF453A]/25'
                : 'bg-white/10 border-white/15'
            "
            @click.stop
          >
            <button
              v-for="s in STYLES"
              :key="s.id"
              type="button"
              class="px-2.5 py-1 rounded-full text-[11px] font-medium inline-flex items-center gap-1 transition-all cursor-pointer"
              :class="
                standbyStyle === s.id
                  ? standbyStyle === 'night'
                    ? 'bg-[#FF453A] text-black shadow-xs'
                    : 'bg-white text-zinc-900 shadow-xs'
                  : standbyStyle === 'night'
                    ? 'text-[#FF453A]/75 hover:text-[#FF453A]'
                    : 'text-white/75 hover:text-white'
              "
              @click="standbyStyle = s.id"
            >
              <component :is="s.icon" class="size-3" />
              <span>{{ s.label }}</span>
            </button>
          </div>

          <div
            class="text-sm sm:text-base font-medium tracking-wider"
            :class="
              standbyStyle === 'night'
                ? 'text-[#FF453A]/80'
                : 'text-white/85 [text-shadow:0_2px_12px_rgba(0,0,0,0.45)]'
            "
          >
            {{ dateHeader }}
          </div>
        </div>

        <!-- Center Giant iOS StandBy Clock & Glance Pills -->
        <div class="flex flex-col items-center -mt-4">
          <div class="flex items-baseline gap-2.5 tabular-nums">
            <span
              class="text-[84px] sm:text-[132px] md:text-[156px] font-extralight leading-none tracking-[-0.04em]"
              :class="
                standbyStyle === 'night'
                  ? 'text-[#FF453A] [text-shadow:0_0_40px_rgba(255,69,58,0.35)]'
                  : standbyStyle === 'aurora'
                    ? 'bg-gradient-to-br from-sky-200 via-white to-violet-300 bg-clip-text text-transparent drop-shadow-[0_8px_32px_rgba(56,189,248,0.28)]'
                    : 'text-white [text-shadow:0_8px_36px_rgba(0,0,0,0.38)]'
              "
            >
              {{ timeStr }}
            </span>
            <span
              class="text-2xl sm:text-3xl font-light tabular-nums"
              :class="standbyStyle === 'night' ? 'text-[#FF453A]/60' : 'text-white/65'"
            >
              {{ secStr }}
            </span>
          </div>

          <!-- iOS Lock Screen Live Glance Widgets -->
          <div
            v-if="weatherGlance || habitGlance || hasAmbienceTracks || pomodoroStore.running"
            class="mt-6 flex flex-wrap items-center justify-center gap-2.5"
            @click.stop
          >
            <button
              v-if="pomodoroStore.running"
              type="button"
              class="px-3.5 py-1.5 rounded-full border backdrop-blur-md inline-flex items-center gap-1.5 text-xs font-medium tabular-nums transition-colors cursor-pointer"
              :class="
                standbyStyle === 'night'
                  ? 'bg-[#FF453A]/18 border-[#FF453A]/40 text-[#FF453A] hover:bg-[#FF453A]/28'
                  : 'bg-rose-500/25 border-rose-400/40 text-white hover:bg-rose-500/35'
              "
              @click="pomodoroStore.toggleRun()"
            >
              <Flame class="size-3.5 shrink-0" />
              <span>专注 {{ pomodoroStore.formattedTime }}</span>
              <Pause class="size-3 shrink-0" />
            </button>
            <div
              v-if="weatherGlance"
              class="px-3.5 py-1.5 rounded-full border backdrop-blur-md inline-flex items-center gap-1.5 text-xs font-medium tabular-nums"
              :class="
                standbyStyle === 'night'
                  ? 'bg-[#FF453A]/10 border-[#FF453A]/25 text-[#FF453A]'
                  : 'bg-white/10 border-white/15 text-white/90'
              "
            >
              <CloudSun class="size-3.5 shrink-0 opacity-85" />
              <span>{{ weatherGlance.city }}</span>
              <span class="font-bold">{{ weatherGlance.temp }}°</span>
              <span v-if="weatherGlance.text" class="opacity-75">{{ weatherGlance.text }}</span>
            </div>

            <div
              v-if="habitGlance"
              class="px-3.5 py-1.5 rounded-full border backdrop-blur-md inline-flex items-center gap-1.5 text-xs font-medium tabular-nums"
              :class="
                standbyStyle === 'night'
                  ? 'bg-[#FF453A]/10 border-[#FF453A]/25 text-[#FF453A]'
                  : 'bg-white/10 border-white/15 text-white/90'
              "
            >
              <Flame class="size-3.5 shrink-0 opacity-85" />
              <span>今日习惯 {{ habitGlance.done }}/{{ habitGlance.total }}</span>
            </div>

            <button
              v-if="hasAmbienceTracks"
              type="button"
              class="px-3.5 py-1.5 rounded-full border backdrop-blur-md inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer"
              :class="
                standbyStyle === 'night'
                  ? 'bg-[#FF453A]/15 border-[#FF453A]/35 text-[#FF453A] hover:bg-[#FF453A]/25'
                  : 'bg-white/14 border-white/20 text-white hover:bg-white/22'
              "
              @click="ambienceStore.togglePlay()"
            >
              <Volume2 class="size-3.5 shrink-0" />
              <span>{{ ambienceStore.playing ? '白噪音播放中' : '白噪音已暂停' }}</span>
              <Pause v-if="ambienceStore.playing" class="size-3 shrink-0" />
              <Play v-else class="size-3 shrink-0" />
            </button>
          </div>

          <div
            v-if="quote"
            class="mt-6 max-w-lg px-4 py-2 rounded-full border backdrop-blur-md inline-flex items-center gap-2 text-xs sm:text-sm"
            :class="
              standbyStyle === 'night'
                ? 'bg-[#FF453A]/[0.08] border-[#FF453A]/20 text-[#FF453A]/80'
                : 'bg-white/[0.1] border-white/[0.14] text-white/85'
            "
          >
            <Sparkles class="size-3.5 shrink-0 opacity-75" />
            <span class="truncate">{{ quote }}</span>
          </div>
        </div>

        <!-- Bottom iOS Home Indicator -->
        <div class="flex flex-col items-center gap-2.5 mb-1">
          <div
            class="inline-flex items-center gap-1 text-[11px] tracking-wide animate-pulse"
            :class="standbyStyle === 'night' ? 'text-[#FF453A]/55' : 'text-white/60'"
          >
            <ChevronUp class="size-3.5" />
            <span>轻触空白处或按任意键返回桌面</span>
          </div>
          <div
            class="w-32 h-1.5 rounded-full"
            :class="standbyStyle === 'night' ? 'bg-[#FF453A]/45' : 'bg-white/55'"
          />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ios-standby-enter-active,
.ios-standby-leave-active {
  transition:
    opacity 0.36s cubic-bezier(0.32, 0.72, 0, 1),
    transform 0.36s cubic-bezier(0.32, 0.72, 0, 1);
}
.ios-standby-enter-from,
.ios-standby-leave-to {
  opacity: 0;
  transform: scale(1.03);
}
</style>
