<script setup lang="ts">
import { computed } from 'vue';
import { useWallpaperStore, type ClockStyle, type ClockSize } from '@/stores/wallpaper';
import { useClockTick } from '@/composables/useClockTick';
import { getLunarInfo } from '@/utils/lunar';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const wallpaperStore = useWallpaperStore();

const styleMode = computed<ClockStyle>(() => {
  const c = props.config?.clockStyle;
  return ['classic', 'editorial', 'mono', 'split'].includes(c) ? c : wallpaperStore.config.clockStyle;
});

const sizeMode = computed<ClockSize>(() => {
  const s = props.config?.clockSize;
  return ['sm', 'md', 'lg'].includes(s) ? s : wallpaperStore.config.clockSize;
});

const use24h = computed(() =>
  props.config?.clock24h !== undefined ? Boolean(props.config.clock24h) : wallpaperStore.config.clock24h
);
const showSeconds = computed(() =>
  props.config?.clockShowSeconds !== undefined
    ? Boolean(props.config.clockShowSeconds)
    : wallpaperStore.config.clockShowSeconds
);
const showDate = computed(() =>
  props.config?.clockShowDate !== undefined ? Boolean(props.config.clockShowDate) : wallpaperStore.config.clockShowDate
);

const { now } = useClockTick(showSeconds);

const isLight = computed(() => wallpaperStore.isLightWallpaper);
const isBorderless = computed(() => props.size === 'full' || props.config?.borderless !== false);
const isFullBanner = computed(() => props.size === 'full');

const timeText = computed(() => {
  const d = now.value;
  let hours = d.getHours();
  if (!use24h.value) hours = hours % 12 || 12;
  const hh = String(hours).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (showSeconds.value) {
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }
  return `${hh}:${mm}`;
});

const periodText = computed(() => {
  if (use24h.value) return '';
  return now.value.getHours() >= 12 ? 'PM' : 'AM';
});

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const dateKey = computed(() => `${now.value.getFullYear()}-${now.value.getMonth()}-${now.value.getDate()}`);
const dateText = computed(() => {
  void dateKey.value;
  const d = now.value;
  const lunar = getLunarInfo(d);
  return `${d.getMonth() + 1}月${d.getDate()}日 · ${WEEKDAYS[d.getDay()]}${lunar.fullText ? ` · ${lunar.fullText}` : ''}`;
});

const digitClasses = computed(() => {
  const fontClass =
    styleMode.value === 'editorial'
      ? 'font-bold tracking-[-0.045em]'
      : styleMode.value === 'mono'
        ? 'font-mono font-medium tracking-tight'
        : styleMode.value === 'split'
          ? 'font-semibold tracking-tight'
          : 'font-extralight tracking-[-0.03em]';

  let sizeClass = 'text-3xl sm:text-4xl';
  if (wallpaperStore.cleanMode) {
    sizeClass = 'text-6xl sm:text-8xl';
  } else if (isFullBanner.value) {
    if (sizeMode.value === 'sm') sizeClass = 'text-5xl sm:text-[3.75rem]';
    else if (sizeMode.value === 'lg') sizeClass = 'text-7xl sm:text-[5.5rem]';
    else sizeClass = 'text-6xl sm:text-[4.5rem]';
  } else if (props.size === '4x2') {
    sizeClass = sizeMode.value === 'lg' ? 'text-6xl sm:text-7xl' : 'text-5xl sm:text-6xl';
  } else if (props.size === '4x1') {
    sizeClass = sizeMode.value === 'sm' ? 'text-3xl' : sizeMode.value === 'lg' ? 'text-4xl sm:text-[3.1rem]' : 'text-4xl sm:text-[2.75rem]';
  } else if (props.size === '2x2') {
    sizeClass = sizeMode.value === 'sm' ? 'text-3xl' : 'text-4xl sm:text-5xl';
  } else {
    sizeClass = 'text-3xl';
  }
  return `${fontClass} ${sizeClass}`;
});
</script>

<template>
  <div
    class="h-full flex select-none cursor-pointer transition-all pointer-events-auto"
    :class="[
      isFullBanner ? 'w-fit mx-auto' : 'w-full',
      styleMode === 'split'
        ? 'flex-row items-center justify-center gap-4'
        : 'flex-col items-center justify-center text-center',
      isFullBanner ? 'py-1' : '',
    ]"
    :title="wallpaperStore.cleanMode ? '点击恢复完整桌面' : '点击进入纯净壁纸模式（右键可切换样式与尺寸）'"
    @click="wallpaperStore.toggleCleanMode()"
  >
    <div class="inline-flex items-baseline gap-1.5">
      <span
        class="tabular-nums leading-none transition-all duration-200"
        :class="[
          digitClasses,
          isBorderless
            ? isLight
              ? 'text-zinc-900'
              : 'text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.42)]'
            : 'text-foreground',
        ]"
      >
        {{ timeText }}
      </span>
      <span
        v-if="periodText"
        class="text-xs sm:text-sm font-medium tracking-wider"
        :class="isBorderless ? (isLight ? 'text-zinc-700' : 'text-white/80') : 'text-muted-foreground'"
      >
        {{ periodText }}
      </span>
    </div>

    <div
      v-if="showDate && styleMode === 'split'"
      class="flex flex-col text-left pl-3.5 border-l"
      :class="isBorderless ? (isLight ? 'border-zinc-900/20' : 'border-white/25') : 'border-foreground/15'"
    >
      <span
        class="text-xs sm:text-sm font-medium"
        :class="isBorderless ? (isLight ? 'text-zinc-800' : 'text-white/90') : 'text-foreground/90'"
      >
        {{ now.getMonth() + 1 }}月{{ now.getDate() }}日
      </span>
      <span
        class="text-[11px]"
        :class="isBorderless ? (isLight ? 'text-zinc-600' : 'text-white/70') : 'text-muted-foreground'"
      >
        {{ WEEKDAYS[now.getDay()] }}<template v-if="wallpaperStore.cleanMode"> · 点击恢复</template>
      </span>
    </div>

    <div
      v-else-if="showDate"
      class="mt-1 text-xs sm:text-[0.82rem] tracking-[0.03em] font-normal truncate max-w-full"
      :class="
        isBorderless
          ? isLight
            ? 'text-zinc-700/85'
            : 'text-white/80 drop-shadow-[0_2px_10px_rgba(0,0,0,0.4)]'
          : 'text-muted-foreground'
      "
    >
      {{ dateText }}<span v-if="wallpaperStore.cleanMode" class="opacity-70"> · 点击恢复桌面</span>
    </div>
  </div>
</template>
