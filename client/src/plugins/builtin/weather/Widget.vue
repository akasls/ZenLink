<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { MapPin, RefreshCw, Droplets, Thermometer } from 'lucide-vue-next';
import { useWeatherStore } from '@/stores/weather';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';
import { getWeatherIcon, getSkyGradient } from './weather-ui';

const props = defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string, payload?: Record<string, any>];
  updateConfig: [patch: Record<string, any>];
}>();

const weatherStore = useWeatherStore();
const IP_MIGRATION_KEY = 'zl_weather_ip_migrated_v1';

onMounted(() => {
  let cfgCity = typeof props.config?.city === 'string' ? props.config.city.trim() : '';
  // Migrate legacy hardcoded '北京' widget default so IP geolocation takes effect automatically
  if (cfgCity === '北京') {
    let migrated = false;
    try {
      migrated = localStorage.getItem(IP_MIGRATION_KEY) === '1';
    } catch {}
    if (!migrated) {
      try {
        localStorage.setItem(IP_MIGRATION_KEY, '1');
        localStorage.removeItem('zl_weather_manual_city_v2');
      } catch {}
      cfgCity = '';
      emit('updateConfig', { city: '' });
      weatherStore.fetchWeatherByIp(true);
      return;
    }
  }
  weatherStore.fetchWeather(cfgCity || weatherStore.city, false);
});

watch(
  () => props.config?.city,
  (nextCity, prevCity) => {
    if (nextCity !== prevCity && typeof nextCity === 'string' && nextCity.trim()) {
      weatherStore.fetchWeather(nextCity.trim(), false);
    }
  }
);

const w = computed(() => weatherStore.data);
const cardSkyBg = computed(() => getSkyGradient(w.value?.current, 'card'));
const refreshing = ref(false);

async function handleRefresh() {
  if (refreshing.value) return;
  refreshing.value = true;
  const startedAt = Date.now();
  try {
    const cfgCity = typeof props.config?.city === 'string' ? props.config.city.trim() : '';
    const res = await weatherStore.fetchWeather(cfgCity || weatherStore.city, true);
    if (res) {
      toast.success(`${res.city}天气实况已更新`);
    } else {
      toast.error(weatherStore.error || '刷新天气失败');
    }
  } finally {
    const elapsed = Date.now() - startedAt;
    if (elapsed < 350) {
      await new Promise((r) => setTimeout(r, 350 - elapsed));
    }
    refreshing.value = false;
  }
}
</script>

<template>
  <!-- 2x1 宽条天气 -->
  <button
    v-if="size === '2x1'"
    type="button"
    class="absolute inset-0 p-3 sm:p-3.5 text-white flex items-center justify-between gap-2.5 cursor-pointer border-0 text-left select-none"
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
      <div class="flex items-center gap-1">
        <component :is="getWeatherIcon(w?.current.icon)" class="size-4 text-white" />
        <span class="text-xs font-medium text-white/95">{{ w?.current.text || '加载中' }}</span>
      </div>
      <span v-if="w" class="text-[10px] text-white/75 tabular-nums">
        {{ w.current.tempMin }}° ~ {{ w.current.tempMax }}°
      </span>
    </div>
  </button>

  <!-- 2x2 / 4x2 天空氛围天气卡片 -->
  <div
    v-else
    class="group absolute inset-0 p-3.5 sm:p-4 text-white flex flex-col justify-between cursor-pointer text-left select-none"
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

      <!-- 天气图标与晴/多云状态居中对齐置于右上角 -->
      <div class="flex flex-col items-center gap-1 shrink-0 min-w-[2.25rem]">
        <component :is="getWeatherIcon(w?.current.icon)" class="size-7 text-white/95 drop-shadow-sm" />
        <span class="text-xs font-medium text-white/95 leading-none text-center">
          {{ w?.current.text || '...' }}
        </span>
      </div>
    </div>

    <!-- 2x2 体感温度 + 湿度微信息胶囊 + 悬停显现刷新按钮（平时零干扰，贴近 Apple Weather） -->
    <div v-if="size === '2x2' && w" class="flex items-center justify-between gap-1 text-[10px] text-white/85 tabular-nums">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-white/12 shrink-0">
          <Thermometer class="size-2.5 opacity-80" />
          体感 {{ w.current.feelsLike }}°
        </span>
        <span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-white/12 shrink-0">
          <Droplets class="size-2.5 opacity-80" />
          {{ w.current.humidity }}%
        </span>
      </div>
      <button
        type="button"
        class="size-5 rounded-full bg-white/15 hover:bg-white/25 text-white/90 flex items-center justify-center transition-opacity cursor-pointer shrink-0"
        :class="refreshing || weatherStore.loading ? 'opacity-100' : 'opacity-0 group-hover:opacity-90'"
        title="刷新天气实况"
        aria-label="刷新天气实况"
        @click.stop="handleRefresh"
      >
        <RefreshCw class="size-2.5" :class="refreshing || weatherStore.loading ? 'animate-spin' : ''" />
      </button>
    </div>

    <!-- 4x2 附带未来 4 日天气预报（含天气文字） -->
    <div v-if="size === '4x2' && w?.daily?.length" class="grid grid-cols-4 gap-2 my-1 w-full">
      <div
        v-for="(d, idx) in w.daily.slice(0, 4)"
        :key="d.date"
        class="rounded-lg bg-white/10 px-1.5 py-1.5 flex flex-col items-center gap-0.5 text-center min-w-0"
      >
        <span class="text-[10px] text-white/80 leading-tight">{{ idx === 0 ? '今天' : d.label }}</span>
        <div class="flex items-center justify-center gap-1 min-w-0 max-w-full">
          <component :is="getWeatherIcon(d.icon)" class="size-3.5 text-white shrink-0" />
          <span class="text-[10px] text-white/95 font-medium truncate">{{ d.text }}</span>
        </div>
        <span class="text-[10px] tabular-nums font-medium text-white/90 leading-tight">{{ d.tempMin }}°/{{ d.tempMax }}°</span>
      </div>
    </div>

    <div class="w-full flex items-center justify-between gap-1.5 text-[11px] text-white/80">
      <span v-if="w" class="tabular-nums whitespace-nowrap shrink-0">
        {{ w.current.tempMin }}° ~ {{ w.current.tempMax }}°
      </span>
      <span v-else class="truncate">获取实况中...</span>
      <span v-if="w" class="px-1.5 py-0.5 rounded bg-white/15 text-[10px] text-white/95 truncate min-w-0">
        AQI {{ w.current.aqi }}
      </span>
    </div>
  </div>
</template>
