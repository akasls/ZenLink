import { defineStore } from 'pinia';
import { ref } from 'vue';
import { settingsApi, type WeatherData } from '@/api';

const CITY_STORAGE_KEY = 'zl_weather_city_v1';
const CACHE_STORAGE_KEY = 'zl_weather_cache_v1';

function loadSavedCity(): string {
  try {
    const c = localStorage.getItem(CITY_STORAGE_KEY);
    if (c && c.trim()) return c.trim();
  } catch {}
  return '北京';
}

function loadCachedData(): WeatherData | null {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.data && parsed?.expiresAt > Date.now()) {
      return parsed.data as WeatherData;
    }
  } catch {}
  return null;
}

export const useWeatherStore = defineStore('weather', () => {
  const city = ref<string>(loadSavedCity());
  const data = ref<WeatherData | null>(loadCachedData());
  const loading = ref(false);
  const error = ref('');

  async function fetchWeather(targetCity?: string, force = false) {
    const queryCity = (targetCity ?? city.value).trim() || '北京';
    if (!force && data.value && data.value.city === queryCity && !error.value) {
      return data.value;
    }
    loading.value = true;
    error.value = '';
    try {
      const res = await settingsApi.getWeather(queryCity);
      if (res.data) {
        data.value = res.data;
        city.value = queryCity;
        try {
          localStorage.setItem(CITY_STORAGE_KEY, queryCity);
          localStorage.setItem(
            CACHE_STORAGE_KEY,
            JSON.stringify({ data: res.data, expiresAt: Date.now() + 15 * 60 * 1000 })
          );
        } catch {}
        return res.data;
      }
    } catch (err: any) {
      error.value = err?.response?.data?.error || '天气数据加载失败';
    } finally {
      loading.value = false;
    }
    return null;
  }

  return {
    city,
    data,
    loading,
    error,
    fetchWeather,
  };
});
