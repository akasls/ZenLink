import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { useAuthStore } from './auth';
import { getLunarInfo } from '@/utils/lunar';

export type CountdownCategory = 'anniversary' | 'holiday' | 'life' | 'work' | 'goal' | 'other';
export type CountdownRepeat = 'none' | 'yearly' | 'monthly';
export type CountdownCoverId = 'moonlight' | 'aurora' | 'sunset' | 'ocean' | 'rose';

export interface CountdownEvent {
  id: string;
  title: string;
  targetDate: string; // YYYY-MM-DD
  category: CountdownCategory;
  repeat: CountdownRepeat;
  pinned: boolean;
  coverId: CountdownCoverId;
  note?: string;
}

export const COUNTDOWN_CATEGORIES: Array<{
  id: CountdownCategory;
  label: string;
  color: string;
  bg: string;
}> = [
  { id: 'anniversary', label: '纪念日', color: '#f43f5e', bg: 'rgba(244, 63, 94, 0.12)' },
  { id: 'holiday', label: '节日', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.12)' },
  { id: 'life', label: '生活', color: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.12)' },
  { id: 'work', label: '工作', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.12)' },
  { id: 'goal', label: '目标', color: '#10b981', bg: 'rgba(16, 185, 129, 0.12)' },
  { id: 'other', label: '其他', color: '#64748b', bg: 'rgba(100, 116, 139, 0.12)' },
];

export const COUNTDOWN_COVERS: Record<CountdownCoverId, { label: string; background: string }> = {
  moonlight: {
    label: '静谧月夜',
    background:
      'radial-gradient(circle at 62% 38%, rgba(148, 180, 224, 0.42) 0%, rgba(45, 68, 102, 0.28) 28%, rgba(11, 18, 32, 0.96) 72%), linear-gradient(145deg, #0b1322 0%, #162338 52%, #090f1a 100%)',
  },
  aurora: {
    label: '极光星幕',
    background:
      'radial-gradient(circle at 25% 20%, rgba(45, 212, 191, 0.35) 0%, transparent 55%), radial-gradient(circle at 80% 75%, rgba(99, 102, 241, 0.4) 0%, transparent 55%), linear-gradient(145deg, #09131c 0%, #122335 100%)',
  },
  sunset: {
    label: '暮色晚霞',
    background:
      'radial-gradient(circle at 75% 25%, rgba(251, 146, 60, 0.45) 0%, transparent 55%), linear-gradient(145deg, #27121b 0%, #4c1d32 52%, #1d1528 100%)',
  },
  ocean: {
    label: '深海微光',
    background:
      'radial-gradient(circle at 70% 30%, rgba(56, 189, 248, 0.38) 0%, transparent 56%), linear-gradient(145deg, #08182b 0%, #0f2c4c 55%, #071321 100%)',
  },
  rose: {
    label: '绯红星河',
    background:
      'radial-gradient(circle at 68% 35%, rgba(244, 63, 94, 0.42) 0%, transparent 56%), linear-gradient(145deg, #1f0e1a 0%, #3a142a 55%, #160a14 100%)',
  },
};

const AUTH_STORAGE_KEY = 'zl_countdown_events_v1';
const GUEST_STORAGE_KEY = 'zl_countdown_events_guest_v1';
const CN_HOLIDAYS_SEEDED_KEY = 'zl_countdown_cn_holidays_v1';
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function findNextLunarHolidayDate(targetMonth: string, targetDay: string): string | null {
  const today = getTodayStart();
  for (let offset = 0; offset <= 385; offset++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    const info = getLunarInfo(d);
    if (info.monthText === targetMonth && info.dayText === targetDay) {
      return toYmd(d);
    }
  }
  return null;
}

function buildChineseHolidayEvents(): CountdownEvent[] {
  const today = getTodayStart();
  const year = today.getFullYear();

  const solar: Array<{ id: string; title: string; month: number; day: number; coverId: CountdownCoverId }> = [
    { id: 'cd-cn-newyear', title: '元旦', month: 1, day: 1, coverId: 'moonlight' },
    { id: 'cd-cn-qingming', title: '清明节', month: 4, day: 5, coverId: 'aurora' },
    { id: 'cd-cn-labor', title: '劳动节', month: 5, day: 1, coverId: 'ocean' },
    { id: 'cd-cn-national', title: '国庆节', month: 10, day: 1, coverId: 'sunset' },
  ];

  const lunar: Array<{ id: string; title: string; lunarMonth: string; lunarDay: string; coverId: CountdownCoverId; note: string }> = [
    { id: 'cd-cn-spring', title: '春节', lunarMonth: '正月', lunarDay: '初一', coverId: 'rose', note: '农历正月初一' },
    { id: 'cd-cn-lantern', title: '元宵节', lunarMonth: '正月', lunarDay: '十五', coverId: 'sunset', note: '农历正月十五' },
    { id: 'cd-cn-dragonboat', title: '端午节', lunarMonth: '五月', lunarDay: '初五', coverId: 'aurora', note: '农历五月初五' },
    { id: 'cd-cn-qixi', title: '七夕节', lunarMonth: '七月', lunarDay: '初七', coverId: 'rose', note: '农历七月初七' },
    { id: 'cd-cn-midautumn', title: '中秋节', lunarMonth: '八月', lunarDay: '十五', coverId: 'moonlight', note: '农历八月十五' },
    { id: 'cd-cn-chongyang', title: '重阳节', lunarMonth: '九月', lunarDay: '初九', coverId: 'sunset', note: '农历九月初九' },
  ];

  const out: CountdownEvent[] = [];
  for (const s of solar) {
    const mm = String(s.month).padStart(2, '0');
    const dd = String(s.day).padStart(2, '0');
    out.push({
      id: s.id,
      title: s.title,
      targetDate: `${year}-${mm}-${dd}`,
      category: 'holiday',
      repeat: 'yearly',
      pinned: false,
      coverId: s.coverId,
      note: '中国法定节假日',
    });
  }
  for (const l of lunar) {
    const nextDate = findNextLunarHolidayDate(l.lunarMonth, l.lunarDay);
    if (nextDate) {
      out.push({
        id: l.id,
        title: l.title,
        targetDate: nextDate,
        category: 'holiday',
        repeat: 'none',
        pinned: false,
        coverId: l.coverId,
        note: l.note,
      });
    }
  }
  return out;
}

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseYmd(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1);
}

function getTodayStart(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function daysInMonth(year: number, monthZero: number): number {
  return new Date(year, monthZero + 1, 0).getDate();
}

function makeClampedDate(year: number, monthZero: number, day: number): Date {
  const maxDay = daysInMonth(year, monthZero);
  return new Date(year, monthZero, Math.min(day, maxDay));
}

export function computeCountdownMetrics(ev: CountdownEvent) {
  const today = getTodayStart();
  let target = parseYmd(ev.targetDate);
  const origMonth = target.getMonth();
  const origDay = target.getDate();

  if (ev.repeat === 'yearly') {
    const candidate = makeClampedDate(today.getFullYear(), origMonth, origDay);
    target = candidate.getTime() < today.getTime()
      ? makeClampedDate(today.getFullYear() + 1, origMonth, origDay)
      : candidate;
  } else if (ev.repeat === 'monthly') {
    const candidate = makeClampedDate(today.getFullYear(), today.getMonth(), origDay);
    target = candidate.getTime() < today.getTime()
      ? makeClampedDate(today.getFullYear(), today.getMonth() + 1, origDay)
      : candidate;
  }

  const diffDays = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  const absDays = Math.abs(diffDays);
  const isPast = diffDays < 0;
  const isToday = diffDays === 0;
  const weekday = WEEKDAYS[target.getDay()] || '';
  const displayDate = `${toYmd(target)} ${weekday}`;

  return {
    diffDays,
    absDays,
    isPast,
    isToday,
    displayDate,
    effectiveDate: toYmd(target),
    statusLabel: isToday ? '就在今天' : isPast ? '已经' : '还有',
  };
}

function buildDefaultEvents(): CountdownEvent[] {
  const now = new Date();
  const plus5 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 5);
  const plus45 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 45);
  const holidays = buildChineseHolidayEvents();
  if (holidays.length > 0) {
    // 置顶距离最近的一个中国节日
    let nearestIdx = 0;
    let nearestDays = Infinity;
    holidays.forEach((h, i) => {
      const m = computeCountdownMetrics(h);
      if (!m.isPast && m.absDays < nearestDays) {
        nearestDays = m.absDays;
        nearestIdx = i;
      }
    });
    holidays[nearestIdx].pinned = true;
  }
  return [
    ...holidays,
    {
      id: 'cd-anniversary',
      title: '重要纪念日',
      targetDate: toYmd(plus5),
      category: 'anniversary',
      repeat: 'none',
      pinned: false,
      coverId: 'rose',
    },
    {
      id: 'cd-goal',
      title: '阶段性目标截止',
      targetDate: toYmd(plus45),
      category: 'goal',
      repeat: 'none',
      pinned: false,
      coverId: 'aurora',
    },
  ];
}

function mergeChineseHolidaysIfNeeded(list: CountdownEvent[], isAuth: boolean): CountdownEvent[] {
  const flagKey = `${CN_HOLIDAYS_SEEDED_KEY}_${isAuth ? 'auth' : 'guest'}`;
  const todayStr = toYmd(getTodayStart());
  let isSeeded = false;
  try {
    isSeeded = Boolean(localStorage.getItem(flagKey));
  } catch {}
  const hasExpiredLunarHoliday = list.some(
    (ev) => ev.id.startsWith('cd-cn-') && ev.repeat === 'none' && ev.targetDate < todayStr
  );
  // 首屏零开销快路径：已初始化且无过期农历节日时直接返回，避免主线程同步计算 2000+ 次农历转换
  if (isSeeded && !hasExpiredLunarHoliday) {
    return list;
  }

  const holidays = buildChineseHolidayEvents();
  const holidayById = new Map(holidays.map((h) => [h.id, h]));

  // 自动将已过期的农历节日顺延到下一年的农历日期
  let changed = false;
  const refreshed = list.map((ev) => {
    const fresh = holidayById.get(ev.id);
    if (fresh && ev.repeat === 'none' && ev.targetDate < todayStr) {
      changed = true;
      return { ...ev, targetDate: fresh.targetDate };
    }
    return ev;
  });

  try {
    if (!isSeeded) {
      const existingTitles = new Set(refreshed.map((e) => e.title.trim()));
      const existingIds = new Set(refreshed.map((e) => e.id));
      for (const h of holidays) {
        if (!existingIds.has(h.id) && !existingTitles.has(h.title)) {
          refreshed.push(h);
          changed = true;
        }
      }
      localStorage.setItem(flagKey, '1');
    }
    if (changed) {
      localStorage.setItem(isAuth ? AUTH_STORAGE_KEY : GUEST_STORAGE_KEY, JSON.stringify(refreshed));
    }
  } catch {}

  return refreshed;
}

function loadFromStorage(isAuth: boolean): CountdownEvent[] {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_STORAGE_KEY : GUEST_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const validCovers = new Set(Object.keys(COUNTDOWN_COVERS));
        const normalized = parsed
          .filter((e) => e && typeof e.id === 'string' && typeof e.title === 'string' && typeof e.targetDate === 'string')
          .map((e) => ({
            ...e,
            coverId: validCovers.has(e.coverId) ? e.coverId : 'moonlight',
          }));
        return mergeChineseHolidaysIfNeeded(normalized, isAuth);
      }
    }
  } catch {}
  try {
    localStorage.setItem(`${CN_HOLIDAYS_SEEDED_KEY}_${isAuth ? 'auth' : 'guest'}`, '1');
  } catch {}
  return buildDefaultEvents();
}

export const useCountdownStore = defineStore('countdown', () => {
  const authStore = useAuthStore();
  const events = ref<CountdownEvent[]>(loadFromStorage(authStore.isLoggedIn));
  const selectedId = ref<string>(events.value[0]?.id || '');

  function persist() {
    try {
      localStorage.setItem(
        authStore.isLoggedIn ? AUTH_STORAGE_KEY : GUEST_STORAGE_KEY,
        JSON.stringify(events.value)
      );
    } catch {}
  }

  watch(
    () => authStore.isLoggedIn,
    (logged) => {
      events.value = loadFromStorage(logged);
      selectedId.value = events.value[0]?.id || '';
    }
  );

  // Reactive calendar date tick so overnight sessions recalculate countdowns accurately
  const todayStamp = ref(toYmd(getTodayStart()));
  function refreshTodayStamp() {
    const cur = toYmd(getTodayStart());
    if (cur !== todayStamp.value) {
      todayStamp.value = cur;
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshTodayStamp();
    });
  }

  const sortedEvents = computed(() => {
    void todayStamp.value;
    const metricsMap = new Map<string, ReturnType<typeof computeCountdownMetrics>>();
    for (const ev of events.value) {
      metricsMap.set(ev.id, computeCountdownMetrics(ev));
    }
    return [...events.value].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const ma = metricsMap.get(a.id)!;
      const mb = metricsMap.get(b.id)!;
      if (ma.isPast !== mb.isPast) return ma.isPast ? 1 : -1;
      return ma.absDays - mb.absDays;
    });
  });

  function selectEvent(id: string) {
    if (events.value.some((e) => e.id === id)) {
      selectedId.value = id;
    }
  }

  function createEvent(payload: Omit<CountdownEvent, 'id'>): CountdownEvent {
    const item: CountdownEvent = {
      ...payload,
      id: `cd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
    if (item.pinned) {
      events.value.forEach((e) => (e.pinned = false));
    }
    events.value.unshift(item);
    selectedId.value = item.id;
    persist();
    return item;
  }

  function updateEvent(id: string, patch: Partial<Omit<CountdownEvent, 'id'>>) {
    const idx = events.value.findIndex((e) => e.id === id);
    if (idx === -1) return;
    if (patch.pinned) {
      events.value.forEach((e) => {
        if (e.id !== id) e.pinned = false;
      });
    }
    events.value[idx] = { ...events.value[idx], ...patch };
    persist();
  }

  function togglePin(id: string) {
    const target = events.value.find((e) => e.id === id);
    if (!target) return;
    const nextPinned = !target.pinned;
    events.value.forEach((e) => {
      e.pinned = e.id === id ? nextPinned : false;
    });
    persist();
  }

  function deleteEvent(id: string) {
    const idx = events.value.findIndex((e) => e.id === id);
    if (idx === -1) return;
    events.value.splice(idx, 1);
    if (selectedId.value === id) {
      selectedId.value = sortedEvents.value[0]?.id || '';
    }
    persist();
  }

  return {
    events,
    selectedId,
    sortedEvents,
    selectEvent,
    createEvent,
    updateEvent,
    togglePin,
    deleteEvent,
  };
});
