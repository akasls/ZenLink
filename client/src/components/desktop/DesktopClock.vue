<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useWallpaperStore } from '@/stores/wallpaper';

const wallpaperStore = useWallpaperStore();

const now = ref(new Date());
let timer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  timer = setInterval(() => {
    now.value = new Date();
  }, 1000);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const hoursStr = computed(() => {
  let h = now.value.getHours();
  if (!wallpaperStore.config.clock24h) h = h % 12 || 12;
  return String(h).padStart(2, '0');
});

const minutesStr = computed(() => String(now.value.getMinutes()).padStart(2, '0'));
const secondsStr = computed(() => String(now.value.getSeconds()).padStart(2, '0'));

const periodLabel = computed(() => {
  if (wallpaperStore.config.clock24h) return '';
  return now.value.getHours() >= 12 ? 'PM' : 'AM';
});

const dateOnly = computed(() => `${now.value.getMonth() + 1}月${now.value.getDate()}日`);
const weekdayOnly = computed(() => WEEKDAYS[now.value.getDay()]);

const isLight = computed(() => wallpaperStore.isLightWallpaper);
const style = computed(() => wallpaperStore.config.clockStyle);

const sizeClass = computed(() => {
  if (wallpaperStore.cleanMode) return 'text-6xl sm:text-8xl';
  switch (wallpaperStore.config.clockSize) {
    case 'sm':
      return 'text-4xl sm:text-[3.25rem]';
    case 'lg':
      return 'text-6xl sm:text-[5.25rem]';
    case 'md':
    default:
      return 'text-5xl sm:text-[4.25rem]';
  }
});

const typographyClass = computed(() => {
  switch (style.value) {
    case 'editorial':
      return 'font-semibold tracking-[-0.05em]';
    case 'mono':
      return 'font-mono font-medium tracking-tight';
    case 'split':
      return 'font-light tracking-[-0.03em]';
    case 'classic':
    default:
      return 'font-light tracking-[-0.04em]';
  }
});

const primaryTextClass = computed(() =>
  isLight.value
    ? 'text-zinc-900/90'
    : 'text-white/95 drop-shadow-[0_2px_18px_rgba(0,0,0,0.32)]'
);

const secondaryTextClass = computed(() =>
  isLight.value
    ? 'text-zinc-700/85'
    : 'text-white/80 drop-shadow-[0_1px_8px_rgba(0,0,0,0.28)]'
);
</script>

<template>
  <div
    v-if="wallpaperStore.config.clockEnabled"
    class="select-none cursor-pointer group"
    :class="style === 'split' ? 'flex items-center justify-center gap-4 sm:gap-5' : 'flex flex-col items-center'"
    :title="wallpaperStore.cleanMode ? '点击退出极简模式' : '点击切换极简壁纸模式'"
    @click="wallpaperStore.toggleCleanMode()"
  >
    <!-- Time Numerals -->
    <div class="flex items-baseline gap-1.5">
      <time
        class="tabular-nums leading-none transition-transform duration-300 group-hover:scale-[1.015] flex items-baseline"
        :class="[sizeClass, typographyClass, primaryTextClass]"
      >
        <span>{{ hoursStr }}</span>
        <span :class="style === 'mono' ? 'animate-pulse opacity-85 mx-0.5' : 'opacity-90'">:</span>
        <span>{{ minutesStr }}</span>
        <template v-if="wallpaperStore.config.clockShowSeconds">
          <span class="opacity-70 text-[0.65em] ml-0.5">:{{ secondsStr }}</span>
        </template>
      </time>
      <span
        v-if="periodLabel"
        class="text-xs sm:text-sm font-medium tracking-wider opacity-75"
        :class="isLight ? 'text-zinc-700' : 'text-white/85'"
      >
        {{ periodLabel }}
      </span>
    </div>

    <!-- Split Style Vertical Divider + Stacked Date -->
    <template v-if="style === 'split' && wallpaperStore.config.clockShowDate">
      <div
        class="w-px h-9 sm:h-11 shrink-0"
        :class="isLight ? 'bg-zinc-900/20' : 'bg-white/25'"
      />
      <div class="flex flex-col justify-center text-left leading-snug" :class="secondaryTextClass">
        <span class="text-sm sm:text-base font-medium">{{ dateOnly }}</span>
        <span class="text-xs opacity-80">
          {{ weekdayOnly }}<template v-if="wallpaperStore.cleanMode"> · 恢复</template>
        </span>
      </div>
    </template>

    <!-- Standard Stacked Date -->
    <div
      v-else-if="wallpaperStore.config.clockShowDate"
      class="mt-2 flex items-center gap-2 text-xs sm:text-[0.8125rem] tracking-wide font-normal"
      :class="secondaryTextClass"
    >
      <span>{{ dateOnly }} · {{ weekdayOnly }}</span>
      <span v-if="wallpaperStore.cleanMode" class="opacity-65">· 点击恢复桌面</span>
    </div>
  </div>
</template>
