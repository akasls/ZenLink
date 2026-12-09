<script setup lang="ts">
import { computed, onMounted } from 'vue';
import {
  Sun,
  CloudSun,
  Cloud,
  CloudRain,
  CloudDrizzle,
  CloudLightning,
  CloudSnow,
  CloudFog,
  MapPin,
} from 'lucide-vue-next';
import { useWeatherStore } from '@/stores/weather';
import type { WidgetSize } from '../../types';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
}>();

const weatherStore = useWeatherStore();

onMounted(() => {
  const cfgCity = props.config?.city;
  weatherStore.fetchWeather(cfgCity || weatherStore.city, false);
});

const w = computed(() => weatherStore.data);

function iconFor(key?: string) {
  switch (key) {
    case 'sun':
      return Sun;
    case 'partly-cloudy':
      return CloudSun;
    case 'cloudy':
      return Cloud;
    case 'drizzle':
      return CloudDrizzle;
    case 'rain':
    case 'heavy-rain':
      return CloudRain;
    case 'snow':
      return CloudSnow;
    case 'storm':
      return CloudLightning;
    case 'fog':
      return CloudFog;
    default:
      return CloudSun;
  }
}

const cardSkyBg = computed(() => {
  const cur = w.value?.current;
  if (!cur) return 'linear-gradient(155deg, rgba(43, 117, 201, 0.82) 0%, rgba(30, 82, 152, 0.88) 100%)';
  if (!cur.isDay) return 'linear-gradient(155deg, rgba(22, 34, 56, 0.86) 0%, rgba(31, 51, 84, 0.90) 100%)';
  if (cur.icon === 'rain' || cur.icon === 'heavy-rain' || cur.icon === 'storm') {
    return 'linear-gradient(155deg, rgba(51, 78, 111, 0.86) 0%, rgba(43, 66, 94, 0.90) 100%)';
  }
  return 'linear-gradient(155deg, rgba(45, 116, 198, 0.84) 0%, rgba(35, 92, 166, 0.90) 100%)';
});
</script>

<template>
  <!-- 2x1 宽条天气 -->
  <button
    v-if="size === '2x1'"
    type="button"
    class="absolute inset-0 p-3 sm:p-3.5 rounded-2xl text-white flex items-center justify-between gap-3 cursor-pointer border-0 text-left select-none"
    :style="{ background: cardSkyBg }"
    @click="emit('openApp', 'weather')"
  >
    <div class="min-w-0">
      <div class="flex items-center gap-1 text-xs font-medium text-white/90">
        <MapPin class="size-3 shrink-0" />
        <span class="truncate">{{ w?.city || weatherStore.city }}</span>
      </div>
      <div class="text-2xl font-light tabular-nums leading-tight mt-0.5">
        {{ w ? `${w.current.temp}°` : '--°' }}
      </div>
    </div>
    <div class="flex flex-col items-end justify-center gap-0.5 shrink-0">
      <component :is="iconFor(w?.current.icon)" class="size-5 text-white" />
      <span class="text-[11px] text-white/85">{{ w?.current.text || '加载中' }}</span>
      <span v-if="w" class="text-[10px] text-white/75 tabular-nums">
        {{ w.current.tempMin }}° ~ {{ w.current.tempMax }}°
      </span>
    </div>
  </button>

  <!-- 2x2 / 4x2 天空氛围天气卡片（呼应参考图 2 左侧桌面天气小组件） -->
  <button
    v-else
    type="button"
    class="absolute inset-0 p-3.5 sm:p-4 rounded-2xl text-white flex flex-col justify-between cursor-pointer border-0 text-left select-none overflow-hidden"
    :style="{ background: cardSkyBg }"
    @click="emit('openApp', 'weather')"
  >
    <div class="flex items-start justify-between gap-2 w-full">
      <div class="min-w-0">
        <div class="flex items-center gap-1 text-xs font-medium text-white/90">
          <span class="truncate">{{ w?.city || weatherStore.city }}</span>
          <MapPin class="size-3 shrink-0 opacity-85" />
        </div>
        <div class="text-4xl font-light tracking-tight tabular-nums leading-none mt-1.5">
          {{ w ? `${w.current.temp}°` : '--°' }}
        </div>
      </div>

      <component :is="iconFor(w?.current.icon)" class="size-8 text-white/95 shrink-0 drop-shadow-sm" />
    </div>

    <!-- 4x2 附带未来 4 日天气预报 -->
    <div v-if="size === '4x2' && w?.daily?.length" class="grid grid-cols-4 gap-2 my-1 w-full">
      <div
        v-for="(d, idx) in w.daily.slice(0, 4)"
        :key="d.date"
        class="rounded-xl bg-white/10 px-2 py-1.5 flex flex-col items-center gap-0.5 text-center"
      >
        <span class="text-[10px] text-white/80">{{ idx === 0 ? '今天' : d.label }}</span>
        <component :is="iconFor(d.icon)" class="size-3.5 text-white" />
        <span class="text-[10px] tabular-nums font-medium">{{ d.tempMin }}°/{{ d.tempMax }}°</span>
      </div>
    </div>

    <div class="w-full space-y-0.5 text-[11px] text-white/85">
      <div class="flex items-center justify-between gap-2">
        <span>{{ w?.current.text || '获取实况中...' }}</span>
        <span v-if="w" class="px-1.5 py-0.5 rounded bg-white/15 text-[10px]">
          AQI {{ w.current.aqiLevel }}/{{ w.current.aqi }}
        </span>
      </div>
      <div v-if="w" class="text-[11px] text-white/75 tabular-nums">
        最高 {{ w.current.tempMax }}° · 最低 {{ w.current.tempMin }}°
      </div>
    </div>
  </button>
</template>
