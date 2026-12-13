import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { useAuthStore } from './auth';

export interface OffworkConfig {
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  payday: number; // 1..31
  monthlySalary: number;
  workDaysPerMonth: number;
  hideSalary: boolean;
}

const DEFAULT_CONFIG: OffworkConfig = {
  startTime: '09:00',
  endTime: '18:00',
  payday: 15,
  monthlySalary: 12000,
  workDaysPerMonth: 21.75,
  hideSalary: false,
};

const AUTH_KEY = 'zl_offwork_cfg_v1';
const GUEST_KEY = 'zl_offwork_cfg_guest_v1';

function loadConfig(isAuth: boolean): OffworkConfig {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_KEY : GUEST_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const p = JSON.parse(raw);
    return {
      startTime: typeof p?.startTime === 'string' && /^\d{2}:\d{2}$/.test(p.startTime) ? p.startTime : DEFAULT_CONFIG.startTime,
      endTime: typeof p?.endTime === 'string' && /^\d{2}:\d{2}$/.test(p.endTime) ? p.endTime : DEFAULT_CONFIG.endTime,
      payday: Math.max(1, Math.min(31, Number(p?.payday) || DEFAULT_CONFIG.payday)),
      monthlySalary: Math.max(0, Number(p?.monthlySalary) || 0),
      workDaysPerMonth: Math.max(1, Math.min(31, Number(p?.workDaysPerMonth) || DEFAULT_CONFIG.workDaysPerMonth)),
      hideSalary: Boolean(p?.hideSalary),
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function parseTimeToSec(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return ((h || 0) * 60 + (m || 0)) * 60;
}

export function computeOffworkStats(now: Date, cfg: OffworkConfig) {
  const curSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const startSec = parseTimeToSec(cfg.startTime);
  const endSec = Math.max(startSec + 60, parseTimeToSec(cfg.endTime));
  const totalWorkSec = endSec - startSec;

  const dayOfWeek = now.getDay(); // 0 Sun, 6 Sat
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

  let status: 'before' | 'working' | 'after' | 'weekend' = 'working';
  let remainSec = 0;
  let progress = 0;

  if (isWeekend) {
    status = 'weekend';
    progress = 100;
  } else if (curSec < startSec) {
    status = 'before';
    remainSec = startSec - curSec;
    progress = 0;
  } else if (curSec >= endSec) {
    status = 'after';
    remainSec = 0;
    progress = 100;
  } else {
    status = 'working';
    remainSec = endSec - curSec;
    progress = Math.min(100, Math.max(0, ((curSec - startSec) / totalWorkSec) * 100));
  }

  const h = Math.floor(remainSec / 3600);
  const m = Math.floor((remainSec % 3600) / 60);
  const s = remainSec % 60;
  const countdownText = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

  // Days until Friday (0 if Fri, Sat, Sun -> weekend)
  const daysToFriday = dayOfWeek === 0 || dayOfWeek === 6 ? 0 : Math.max(0, 5 - dayOfWeek);

  // Days until payday
  const year = now.getFullYear();
  const month = now.getMonth();
  const todayDate = now.getDate();
  const daysInThisMonth = new Date(year, month + 1, 0).getDate();
  const targetThisMonth = Math.min(cfg.payday, daysInThisMonth);
  let daysToPayday = 0;
  if (todayDate <= targetThisMonth) {
    daysToPayday = targetThisMonth - todayDate;
  } else {
    const daysInNextMonth = new Date(year, month + 2, 0).getDate();
    const targetNextMonth = Math.min(cfg.payday, daysInNextMonth);
    const nextPayDate = new Date(year, month + 1, targetNextMonth);
    const todayStart = new Date(year, month, todayDate);
    daysToPayday = Math.round((nextPayDate.getTime() - todayStart.getTime()) / 86400000);
  }

  // Daily earnings calculation
  const dailyWage = cfg.monthlySalary / Math.max(1, cfg.workDaysPerMonth);
  const earnedRatio = isWeekend ? 0 : curSec <= startSec ? 0 : curSec >= endSec ? 1 : (curSec - startSec) / totalWorkSec;
  const earnedToday = dailyWage * earnedRatio;

  return {
    status,
    countdownText,
    progress,
    daysToFriday,
    daysToPayday,
    dailyWage,
    earnedToday,
  };
}

export const useOffworkStore = defineStore('offwork', () => {
  const authStore = useAuthStore();
  const config = ref<OffworkConfig>(loadConfig(authStore.isLoggedIn));

  watch(() => authStore.isLoggedIn, (isAuth) => {
    config.value = loadConfig(isAuth);
  });

  function updateConfig(patch: Partial<OffworkConfig>) {
    config.value = { ...config.value, ...patch };
    try {
      localStorage.setItem(authStore.isLoggedIn ? AUTH_KEY : GUEST_KEY, JSON.stringify(config.value));
    } catch {}
  }

  return {
    config,
    updateConfig,
  };
});
