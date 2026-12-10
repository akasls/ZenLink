<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import {
  CloudSun,
  MapPin,
  LocateFixed,
  Search,
  Wind,
  Droplets,
  Leaf,
  Loader2,
  RefreshCw,
  X,
  Copy,
  Check,
} from 'lucide-vue-next';
import { useWeatherStore } from '@/stores/weather';
import { toast } from '@/components/ui/sonner';
import { getWeatherIcon, getSkyGradient } from './weather-ui';

const weatherStore = useWeatherStore();
const cityInput = ref('');
const locating = ref(false);
const hourlyTab = ref<'temp' | 'precip' | 'wind'>('temp');
const selectedDayIdx = ref(0);
const copiedWeather = ref(false);

const QUICK_CITIES = ['北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉'];

const weekTempBounds = computed(() => {
  const list = w.value?.daily || [];
  if (list.length === 0) return { min: 0, max: 30 };
  let min = Infinity;
  let max = -Infinity;
  for (const d of list) {
    if (d.tempMin < min) min = d.tempMin;
    if (d.tempMax > max) max = d.tempMax;
  }
  return { min, max: Math.max(min + 1, max) };
});

function dayBarStyle(minT: number, maxT: number) {
  const { min, max } = weekTempBounds.value;
  const span = Math.max(1, max - min);
  const left = ((minT - min) / span) * 100;
  const width = Math.max(14, ((maxT - minT) / span) * 100);
  return { left: `${left}%`, width: `${Math.min(100 - left, width)}%` };
}

async function copyWeatherSummary() {
  if (!w.value) return;
  const c = w.value.current;
  const summary = `${locationLabel.value} · ${c.text} ${c.temp}° (${c.tempMin}°~${c.tempMax}°) · 湿度 ${c.humidity}% · ${c.windDir} ${c.windScale}`;
  try {
    await navigator.clipboard.writeText(summary);
    copiedWeather.value = true;
    setTimeout(() => { copiedWeather.value = false; }, 1400);
    toast.success('已复制天气实况');
  } catch {
    toast.error('复制失败');
  }
}

function handleWeatherKeydown(e: KeyboardEvent) {
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key.toLowerCase() === 'r' && !weatherStore.loading) {
    e.preventDefault();
    weatherStore.fetchWeather(weatherStore.city, true);
  }
}

onMounted(() => {
  weatherStore.fetchWeather(weatherStore.city, false);
  window.addEventListener('keydown', handleWeatherKeydown);
});
onUnmounted(() => {
  window.removeEventListener('keydown', handleWeatherKeydown);
});

const w = computed(() => weatherStore.data);
const skyGradient = computed(() => getSkyGradient(w.value?.current, 'app'));

const locationLabel = computed(() => {
  const data = w.value;
  if (!data) return weatherStore.city;
  const city = (data.city || '').trim();
  const region = (data.region || '').trim();
  if (!region) return city || weatherStore.city;
  const parts = region
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean);
  const hasCity = city && parts.some((p) => p === city || p.startsWith(city) || city.startsWith(p));
  return hasCity ? parts.join(' · ') : [...parts, city].filter(Boolean).join(' · ');
});

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function dayTitle(dateStr: string, idx: number): string {
  if (idx === 0) return '今天';
  if (idx === 1) return '明天';
  const d = new Date(`${dateStr}T00:00:00`);
  return Number.isNaN(d.getTime()) ? dateStr : WEEKDAY_NAMES[d.getDay()];
}

// Compute SVG hourly curve points
const HOURLY_COL_W = 58;
const hourlyPoints = computed(() => {
  const list = w.value?.hourly || [];
  if (list.length === 0) return { width: 600, polyline: '', points: [] as Array<{ x: number; y: number; label: string }> };
  const vals = list.map((h) =>
    hourlyTab.value === 'temp' ? h.temp : hourlyTab.value === 'precip' ? h.precipProb : h.windSpeed
  );
  const maxV = Math.max(...vals, hourlyTab.value === 'temp' ? vals[0] + 2 : 10);
  const minV = Math.min(...vals, hourlyTab.value === 'temp' ? vals[0] - 2 : 0);
  const span = Math.max(1, maxV - minV);
  const topY = 26;
  const botY = 66;
  const pts = list.map((h, idx) => {
    const v = vals[idx];
    const x = idx * HOURLY_COL_W + HOURLY_COL_W / 2;
    const y = botY - ((v - minV) / span) * (botY - topY);
    const label =
      hourlyTab.value === 'temp' ? `${h.temp}°` : hourlyTab.value === 'precip' ? `${h.precipProb}%` : `${h.windSpeed}`;
    return { x, y, label };
  });
  return {
    width: list.length * HOURLY_COL_W,
    polyline: pts.map((p) => `${p.x},${p.y}`).join(' '),
    points: pts,
  };
});

async function handleCitySearch() {
  const c = cityInput.value.trim();
  if (!c || weatherStore.loading) return;
  const res = await weatherStore.fetchWeather(c, true);
  if (res) {
    cityInput.value = '';
    selectedDayIdx.value = 0;
    toast.success(`已切换城市为 ${res.city}`);
  } else if (weatherStore.error) {
    toast.error(weatherStore.error);
  }
}

async function pickCity(c: string) {
  if (weatherStore.loading) return;
  const res = await weatherStore.fetchWeather(c, true);
  if (res) {
    selectedDayIdx.value = 0;
  }
}

async function handleAutoLocate() {
  if (locating.value || weatherStore.loading) return;
  locating.value = true;
  try {
    const res = await weatherStore.fetchWeatherByIp(true);
    if (res) {
      selectedDayIdx.value = 0;
      toast.success(`已通过 IP 定位到 ${res.city}`);
    } else {
      toast.warning(weatherStore.error || 'IP 定位暂不可用，请手动输入或点选下方快捷城市');
    }
  } finally {
    locating.value = false;
  }
}
</script>

<template>
  <div
    class="relative flex-1 min-h-0 h-full overflow-y-auto text-white select-none px-5 sm:px-7 pt-3.5 pb-6 flex flex-col gap-5"
    :style="{ background: skyGradient }"
  >
    <!-- Soft Atmospheric Cloud Glow -->
    <div
      class="pointer-events-none absolute -top-20 -right-12 w-80 h-60 rounded-full opacity-35 blur-3xl"
      style="background: radial-gradient(circle, rgba(255,255,255,0.65) 0%, transparent 70%)"
    />

    <!-- Top Location + City Search Row (Vertically aligned with floating top-right maximize/close controls) -->
    <div class="relative z-10 min-h-7 flex items-center justify-between gap-3 flex-wrap pr-16 sm:pr-[4.5rem]">
      <div class="flex items-center gap-2.5 text-xs sm:text-sm text-white/90">
        <span class="inline-flex items-center gap-1 font-semibold">
          <MapPin class="size-3.5" />
          <span>{{ locationLabel }}</span>
        </span>
        <span v-if="w?.current.text" class="opacity-85">{{ w.current.text }}</span>
        <span v-if="w?.updatedAt" class="text-xs text-white/70 hidden sm:inline">
          发布于 {{ w.updatedAt }}
        </span>
        <button
          type="button"
          class="size-6 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          title="刷新天气 (R)"
          aria-label="刷新天气"
          :disabled="weatherStore.loading"
          @click="weatherStore.fetchWeather(weatherStore.city, true)"
        >
          <RefreshCw class="size-3" :class="{ 'animate-spin': weatherStore.loading }" />
        </button>
        <button
          v-if="w"
          type="button"
          class="size-6 rounded-full hover:bg-white/15 active:scale-95 flex items-center justify-center transition-all cursor-pointer"
          title="复制当前天气实况"
          aria-label="复制当前天气实况"
          @click="copyWeatherSummary"
        >
          <Check v-if="copiedWeather" class="size-3 text-emerald-300" />
          <Copy v-else class="size-3" />
        </button>
      </div>

      <!-- City Search Bar + Auto-Locate -->
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          :disabled="locating || weatherStore.loading"
          class="size-7 rounded-full bg-white/20 hover:bg-white/30 active:scale-95 text-white/90 hover:text-white backdrop-blur-md flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
          title="自动定位当前城市"
          aria-label="自动定位当前城市"
          @click="handleAutoLocate"
        >
          <Loader2 v-if="locating" class="size-3.5 animate-spin" />
          <LocateFixed v-else class="size-3.5" />
        </button>

        <form class="flex items-center gap-1.5" @submit.prevent="handleCitySearch">
          <div class="relative">
            <input
              v-model="cityInput"
              type="text"
              placeholder="输入城市名切换..."
              aria-label="输入城市名切换"
              :disabled="weatherStore.loading"
              class="h-7 w-36 sm:w-44 pl-3 pr-11 rounded-full bg-white/20 hover:bg-white/25 focus:bg-white/30 text-xs text-white placeholder:text-white/70 outline-none backdrop-blur-md transition-colors disabled:opacity-60"
              @keydown.esc.stop="cityInput ? (cityInput = '') : ($event.target as HTMLInputElement).blur()"
            />
            <button
              v-if="cityInput"
              type="button"
              aria-label="清空输入"
              class="absolute right-6 top-1/2 -translate-y-1/2 size-4 rounded-full bg-white/15 hover:bg-white/30 flex items-center justify-center text-white/85 hover:text-white transition-colors cursor-pointer"
              @click="cityInput = ''"
            >
              <X class="size-2.5" />
            </button>
            <button
              type="submit"
              :disabled="weatherStore.loading || !cityInput.trim()"
              class="absolute right-1.5 top-1/2 -translate-y-1/2 size-5 rounded-full flex items-center justify-center text-white/85 hover:text-white active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              title="查询城市天气"
              aria-label="查询城市天气"
            >
              <Loader2 v-if="weatherStore.loading" class="size-3 animate-spin" />
              <Search v-else class="size-3" />
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- Loading / Error Fallback -->
    <div v-if="weatherStore.loading && !w" class="flex-1 flex flex-col items-center justify-center gap-3 py-16">
      <Loader2 class="size-7 animate-spin text-white/85" />
      <span class="text-xs text-white/80">正在获取 {{ weatherStore.city }} 实况气象...</span>
    </div>

    <div v-else-if="weatherStore.error && !w" class="flex-1 flex flex-col items-center justify-center gap-3 py-16 text-center">
      <p class="text-sm text-white/90 m-0">{{ weatherStore.error }}</p>
      <div class="flex items-center gap-1.5 flex-wrap justify-center">
        <button
          v-for="c in QUICK_CITIES.slice(0, 6)"
          :key="c"
          type="button"
          class="px-2.5 py-1 rounded-full bg-white/20 hover:bg-white/30 text-xs cursor-pointer"
          @click="pickCity(c)"
        >
          {{ c }}
        </button>
      </div>
    </div>

    <!-- Main Weather Dashboard (Matching Reference Screenshot 2) -->
    <template v-else-if="w">
      <!-- Hero Temperature & Metrics -->
      <div class="relative z-10 space-y-3">
        <div class="flex items-center gap-5 flex-wrap">
          <span class="text-6xl sm:text-7xl font-light tracking-tighter tabular-nums leading-none">
            {{ w.current.temp }}°
          </span>
          <div class="space-y-1.5">
            <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/15 backdrop-blur-sm text-xs font-medium">
              <Leaf class="size-3 text-emerald-300" />
              <span>{{ w.current.aqiLevel }} / {{ w.current.aqi }}</span>
            </div>
            <div class="flex items-center gap-2 text-sm text-white/90">
              <component :is="getWeatherIcon(w.current.icon)" class="size-4" />
              <span>{{ w.current.text }}</span>
              <span>{{ w.current.windDir }} {{ w.current.windScale }}</span>
            </div>
          </div>
        </div>

        <p class="text-xs sm:text-sm text-white/85 m-0">
          {{ w.current.advice }}
        </p>

        <div class="flex items-center gap-x-5 gap-y-1.5 flex-wrap text-xs text-white/80 tabular-nums">
          <span>温度 {{ w.current.tempMin }}°~{{ w.current.tempMax }}°</span>
          <span>体感 {{ w.current.feelsLike }}°</span>
          <span>湿度 {{ w.current.humidity }}%</span>
          <span>气压 {{ w.current.pressure }}hPa</span>
          <span>降水 {{ w.current.precipitation }}mm</span>
          <span>日出 {{ w.current.sunrise }}</span>
          <span>日落 {{ w.current.sunset }}</span>
        </div>

        <!-- Quick City Switch Pills -->
        <div class="flex items-center gap-1.5 flex-wrap pt-0.5">
          <button
            v-for="c in QUICK_CITIES"
            :key="c"
            type="button"
            :disabled="weatherStore.loading"
            class="px-2.5 py-0.5 rounded-full text-[11px] transition-all active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            :class="w.city.includes(c) ? 'bg-white text-[#2560a8] font-semibold shadow-xs' : 'bg-white/15 hover:bg-white/25 text-white/90'"
            @click="pickCity(c)"
          >
            {{ c }}
          </button>
        </div>
      </div>

      <!-- 24-Hour Weather Curve Card -->
      <section class="relative z-10 rounded-2xl bg-black/15 backdrop-blur-md border border-white/15 p-4 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-white/95">24 小时天气趋势</span>
          <div class="inline-flex items-center rounded-full bg-white/15 p-0.5">
            <button
              type="button"
              class="px-2.5 py-0.5 rounded-full text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
              :class="hourlyTab === 'temp' ? 'bg-white text-[#2560a8] font-semibold' : 'text-white/85 hover:text-white'"
              @click="hourlyTab = 'temp'"
            >
              <CloudSun class="size-3" />
              <span>温度</span>
            </button>
            <button
              type="button"
              class="px-2.5 py-0.5 rounded-full text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
              :class="hourlyTab === 'precip' ? 'bg-white text-[#2560a8] font-semibold' : 'text-white/85 hover:text-white'"
              @click="hourlyTab = 'precip'"
            >
              <Droplets class="size-3" />
              <span>降水</span>
            </button>
            <button
              type="button"
              class="px-2.5 py-0.5 rounded-full text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer"
              :class="hourlyTab === 'wind' ? 'bg-white text-[#2560a8] font-semibold' : 'text-white/85 hover:text-white'"
              @click="hourlyTab = 'wind'"
            >
              <Wind class="size-3" />
              <span>风速</span>
            </button>
          </div>
        </div>

        <div class="overflow-x-auto pb-1">
          <div :style="{ width: `${hourlyPoints.width}px` }">
            <!-- Time & Icon Row -->
            <div class="flex items-center">
              <div
                v-for="(h, idx) in w.hourly"
                :key="idx"
                class="flex flex-col items-center gap-1.5 shrink-0"
                :style="{ width: `${HOURLY_COL_W}px` }"
              >
                <span class="text-[11px] text-white/80 tabular-nums">{{ idx === 0 ? '现在' : h.time }}</span>
                <component :is="getWeatherIcon(h.icon)" class="size-4 text-white/95" />
              </div>
            </div>

            <!-- SVG Trend Polyline -->
            <svg :width="hourlyPoints.width" height="82" class="block overflow-visible mt-1">
              <polyline
                fill="none"
                stroke="rgba(255,255,255,0.78)"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                :points="hourlyPoints.polyline"
              />
              <g v-for="(pt, idx) in hourlyPoints.points" :key="idx">
                <circle :cx="pt.x" :cy="pt.y" r="3.2" fill="#ffffff" />
                <text
                  :x="pt.x"
                  :y="pt.y - 9"
                  text-anchor="middle"
                  fill="rgba(255,255,255,0.95)"
                  font-size="11"
                  font-weight="500"
                >
                  {{ pt.label }}
                </text>
              </g>
            </svg>
          </div>
        </div>
      </section>

      <!-- 7-Day Forecast Card -->
      <section class="relative z-10 rounded-2xl bg-black/15 backdrop-blur-md border border-white/15 p-4 space-y-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <span class="text-xs font-semibold text-white/95">7 日天气预报</span>
          <span v-if="w.daily[selectedDayIdx]" class="text-[11px] text-white/80 tabular-nums">
            {{ dayTitle(w.daily[selectedDayIdx].date, selectedDayIdx) }} ({{ w.daily[selectedDayIdx].label }}) · {{ w.daily[selectedDayIdx].text }} · {{ w.daily[selectedDayIdx].tempMin }}° ~ {{ w.daily[selectedDayIdx].tempMax }}°
          </span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-7 gap-2">
          <button
            v-for="(d, idx) in w.daily"
            :key="d.date"
            type="button"
            class="rounded-xl p-2.5 flex flex-col items-center gap-1.5 text-center transition-all active:scale-[0.98] cursor-pointer"
            :class="selectedDayIdx === idx ? 'bg-white/25 ring-1 ring-white/40 shadow-sm' : 'bg-white/[0.06] hover:bg-white/15'"
            @click="selectedDayIdx = idx"
          >
            <span class="text-xs font-semibold">{{ dayTitle(d.date, idx) }}</span>
            <span class="text-[10px] text-white/70 tabular-nums">{{ d.label }}</span>
            <component :is="getWeatherIcon(d.icon)" class="size-5 my-0.5 text-white" />
            <span class="text-[11px] text-white/90 truncate max-w-full">{{ d.text }}</span>
            <span class="text-xs font-semibold tabular-nums mt-0.5">
              {{ d.tempMin }}° / {{ d.tempMax }}°
            </span>
            <div class="w-full h-1 rounded-full bg-white/15 relative overflow-hidden mt-0.5">
              <span
                class="absolute inset-y-0 rounded-full bg-gradient-to-r from-sky-300 via-amber-200 to-orange-300"
                :style="dayBarStyle(d.tempMin, d.tempMax)"
              />
            </div>
          </button>
        </div>
      </section>
    </template>
  </div>
</template>
