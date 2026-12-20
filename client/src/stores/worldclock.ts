import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { useAuthStore } from './auth';

export interface WorldCityDef {
  tz: string;
  city: string;
  country: string;
}

export const WORLD_CITY_DIRECTORY: WorldCityDef[] = [
  { tz: 'Asia/Shanghai', city: '北京 / 上海', country: '中国' },
  { tz: 'Asia/Hong_Kong', city: '香港', country: '中国' },
  { tz: 'Asia/Taipei', city: '台北', country: '中国' },
  { tz: 'Asia/Tokyo', city: '东京', country: '日本' },
  { tz: 'Asia/Seoul', city: '首尔', country: '韩国' },
  { tz: 'Asia/Singapore', city: '新加坡', country: '新加坡' },
  { tz: 'Asia/Bangkok', city: '曼谷', country: '泰国' },
  { tz: 'Asia/Kolkata', city: '孟买', country: '印度' },
  { tz: 'Asia/Dubai', city: '迪拜', country: '阿联酋' },
  { tz: 'Europe/Moscow', city: '莫斯科', country: '俄罗斯' },
  { tz: 'Europe/Istanbul', city: '伊斯坦布尔', country: '土耳其' },
  { tz: 'Europe/Berlin', city: '柏林', country: '德国' },
  { tz: 'Europe/Paris', city: '巴黎', country: '法国' },
  { tz: 'Europe/Zurich', city: '苏黎世', country: '瑞士' },
  { tz: 'Europe/London', city: '伦敦', country: '英国' },
  { tz: 'America/Sao_Paulo', city: '圣保罗', country: '巴西' },
  { tz: 'America/New_York', city: '纽约', country: '美国' },
  { tz: 'America/Toronto', city: '多伦多', country: '加拿大' },
  { tz: 'America/Chicago', city: '芝加哥', country: '美国' },
  { tz: 'America/Denver', city: '丹佛', country: '美国' },
  { tz: 'America/Los_Angeles', city: '旧金山 / 洛杉矶', country: '美国' },
  { tz: 'Pacific/Honolulu', city: '檀香山', country: '美国' },
  { tz: 'Australia/Sydney', city: '悉尼', country: '澳大利亚' },
  { tz: 'Pacific/Auckland', city: '奥克兰', country: '新西兰' },
];

export const DEFAULT_WORLD_ZONES = [
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
];

const AUTH_KEY = 'zl_world_clock_cities_v1';
const GUEST_KEY = 'zl_world_clock_cities_guest_v1';

function loadZones(isAuth: boolean): string[] {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_KEY : GUEST_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((z): z is string => typeof z === 'string');
      }
    }
  } catch {}
  return [...DEFAULT_WORLD_ZONES];
}

export const useWorldClockStore = defineStore('world-clock', () => {
  const authStore = useAuthStore();
  const pinnedZones = ref<string[]>(loadZones(authStore.isLoggedIn));

  let hydratingAuth = false;
  watch(
    () => authStore.isLoggedIn,
    (isAuth) => {
      hydratingAuth = true;
      pinnedZones.value = loadZones(isAuth);
      queueMicrotask(() => {
        hydratingAuth = false;
      });
    },
    { flush: 'sync' }
  );

  watch(
    pinnedZones,
    (list) => {
      if (hydratingAuth) return;
      try {
        localStorage.setItem(authStore.isLoggedIn ? AUTH_KEY : GUEST_KEY, JSON.stringify(list));
      } catch {}
    },
    { deep: true }
  );

  function toggleZone(tz: string) {
    const idx = pinnedZones.value.indexOf(tz);
    if (idx >= 0) {
      if (pinnedZones.value.length > 1) pinnedZones.value.splice(idx, 1);
    } else {
      pinnedZones.value.push(tz);
    }
  }

  function resetZones() {
    pinnedZones.value = [...DEFAULT_WORLD_ZONES];
  }

  return {
    pinnedZones,
    toggleZone,
    resetZones,
  };
});
