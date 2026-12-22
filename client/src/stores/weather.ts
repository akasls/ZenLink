import { defineStore } from 'pinia';
import { ref } from 'vue';
import { settingsApi, type WeatherData } from '@/api';

const CITY_STORAGE_KEY = 'zl_weather_manual_city_v2';
const CACHE_STORAGE_KEY = 'zl_weather_cache_v2';
const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;

interface CachedWeatherRecord {
  queriedCity: string;
  data: WeatherData;
  expiresAt: number;
}

function loadSavedCity(): string {
  try {
    const c = localStorage.getItem(CITY_STORAGE_KEY);
    if (c && c.trim()) return c.trim();
  } catch {}
  return '';
}

function loadCachedRecord(): CachedWeatherRecord | null {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.data && parsed?.expiresAt > Date.now()) {
      return {
        queriedCity: typeof parsed.queriedCity === 'string' ? parsed.queriedCity : String(parsed.data.city || ''),
        data: parsed.data as WeatherData,
        expiresAt: Number(parsed.expiresAt),
      };
    }
  } catch {}
  return null;
}

export const useWeatherStore = defineStore('weather', () => {
  const initialCache = loadCachedRecord();
  const city = ref<string>(loadSavedCity());
  const data = ref<WeatherData | null>(initialCache?.data ?? null);
  const loading = ref(false);
  const error = ref('');

  let cachedQueryKey = initialCache ? initialCache.queriedCity.trim().toLowerCase() : '';
  let cachedExpiresAt = initialCache ? initialCache.expiresAt : 0;
  let reqSeq = 0;
  let inFlightKey = '';
  let inFlightPromise: Promise<WeatherData | null> | null = null;

  async function fetchWeather(targetCity?: string, force = false): Promise<WeatherData | null> {
    const rawCity = (targetCity ?? city.value).trim();
    if (!rawCity) {
      return fetchWeatherByIp(force);
    }
    const queryCity = rawCity;
    const key = queryCity.toLowerCase();
    const now = Date.now();

    if (
      !force &&
      data.value &&
      !error.value &&
      cachedExpiresAt > now &&
      (cachedQueryKey === key || data.value.city.trim().toLowerCase() === key)
    ) {
      return data.value;
    }

    if (!force && inFlightPromise && inFlightKey === key) {
      return inFlightPromise;
    }

    const seq = ++reqSeq;
    loading.value = true;
    error.value = '';
    inFlightKey = key;

    const promise = (async (): Promise<WeatherData | null> => {
      try {
        const res = await settingsApi.getWeather(queryCity, force);
        if (seq !== reqSeq) return data.value;
        if (res.data) {
          const expiresAt = Date.now() + WEATHER_CACHE_TTL_MS;
          data.value = res.data;
          city.value = queryCity;
          cachedQueryKey = key;
          cachedExpiresAt = expiresAt;
          try {
            localStorage.setItem(CITY_STORAGE_KEY, queryCity);
            localStorage.setItem(
              CACHE_STORAGE_KEY,
              JSON.stringify({ queriedCity: queryCity, data: res.data, expiresAt })
            );
          } catch {}
          return res.data;
        }
      } catch (err: any) {
        if (seq === reqSeq) {
          error.value = err?.response?.data?.error || '天气数据加载失败';
        }
      } finally {
        if (seq === reqSeq) {
          loading.value = false;
          inFlightPromise = null;
          inFlightKey = '';
        }
      }
      return null;
    })();

    inFlightPromise = promise;
    return promise;
  }

  async function fetchWeatherByCoords(lat: number, lon: number): Promise<WeatherData | null> {
    const seq = ++reqSeq;
    inFlightPromise = null;
    inFlightKey = '';
    loading.value = true;
    error.value = '';
    try {
      const res = await settingsApi.getWeatherByCoords(lat, lon);
      if (seq !== reqSeq) return data.value;
      if (res.data) {
        const resolvedCity = (res.data.city || '').trim() || city.value;
        const expiresAt = Date.now() + WEATHER_CACHE_TTL_MS;
        data.value = res.data;
        city.value = resolvedCity;
        cachedQueryKey = resolvedCity.toLowerCase();
        cachedExpiresAt = expiresAt;
        try {
          localStorage.setItem(CITY_STORAGE_KEY, resolvedCity);
          localStorage.setItem(
            CACHE_STORAGE_KEY,
            JSON.stringify({ queriedCity: resolvedCity, data: res.data, expiresAt })
          );
        } catch {}
        return res.data;
      }
    } catch (err: any) {
      if (seq === reqSeq) {
        error.value = err?.response?.data?.error || '定位城市天气加载失败';
      }
    } finally {
      if (seq === reqSeq) {
        loading.value = false;
      }
    }
    return null;
  }

  async function fetchWeatherByIp(force = false): Promise<WeatherData | null> {
    const now = Date.now();
    if (!force && data.value && !error.value && cachedExpiresAt > now && cachedQueryKey === '__ip__') {
      return data.value;
    }
    if (!force && inFlightPromise && inFlightKey === '__ip__') {
      return inFlightPromise;
    }
    const seq = ++reqSeq;
    loading.value = true;
    error.value = '';
    inFlightKey = '__ip__';

    const promise = (async (): Promise<WeatherData | null> => {
      try {
        const res = await settingsApi.getWeatherByIp(force);
        if (seq !== reqSeq) return data.value;
        if (res.data) {
          const resolvedCity = (res.data.city || '').trim() || '北京';
          const expiresAt = Date.now() + WEATHER_CACHE_TTL_MS;
          data.value = res.data;
          city.value = resolvedCity;
          cachedQueryKey = '__ip__';
          cachedExpiresAt = expiresAt;
          try {
            // IP 自动定位不锁死为手动城市，保证下次打开仍自动跟随当前 IP 城市
            localStorage.removeItem(CITY_STORAGE_KEY);
            localStorage.setItem(
              CACHE_STORAGE_KEY,
              JSON.stringify({ queriedCity: '__ip__', data: res.data, expiresAt })
            );
          } catch {}
          return res.data;
        }
      } catch (err: any) {
        if (seq === reqSeq) {
          error.value = err?.response?.data?.error || 'IP 自动定位失败';
        }
      } finally {
        if (seq === reqSeq) {
          loading.value = false;
          inFlightPromise = null;
          inFlightKey = '';
        }
      }
      return null;
    })();

    inFlightPromise = promise;
    return promise;
  }

  return {
    city,
    data,
    loading,
    error,
    fetchWeather,
    fetchWeatherByCoords,
    fetchWeatherByIp,
  };
});
