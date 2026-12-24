import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { useAuthStore } from './auth';

export interface HabitItem {
  id: string;
  name: string;
  note: string;
  color: string;
  createdAt: number;
  /** YYYY-MM-DD local date strings */
  records: string[];
}

export const HABIT_COLORS = [
  { id: 'emerald', hex: '#10b981', label: '翠绿' },
  { id: 'sky', hex: '#0ea5e9', label: '晴蓝' },
  { id: 'amber', hex: '#f59e0b', label: '暖橙' },
  { id: 'rose', hex: '#f43f5e', label: '莓红' },
  { id: 'violet', hex: '#8b5cf6', label: '紫罗兰' },
  { id: 'teal', hex: '#14b8a6', label: '青碧' },
];

const AUTH_KEY = 'zl_habits_v1';
const GUEST_KEY = 'zl_habits_guest_v1';

export function formatDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTodayKey(): string {
  return formatDateKey(new Date());
}

export function getRecentDateKeys(days: number): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push(formatDateKey(d));
  }
  return out;
}

export function computeHabitStreak(records: string[]): number {
  const set = new Set(records);
  const now = new Date();
  let streak = 0;
  // Start from today; if today not checked yet, allow counting from yesterday
  let offset = set.has(formatDateKey(now)) ? 0 : 1;
  while (true) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    if (set.has(formatDateKey(d))) {
      streak++;
      offset++;
    } else {
      break;
    }
  }
  return streak;
}

function defaultHabits(): HabitItem[] {
  const now = Date.now();
  return [
    {
      id: 'habit-water',
      name: '喝足 8 杯水',
      note: '保持水分与清醒状态',
      color: '#0ea5e9',
      createdAt: now - 3000,
      records: [],
    },
    {
      id: 'habit-read',
      name: '专注阅读 20 分钟',
      note: '每天静心吸收一点新知识',
      color: '#10b981',
      createdAt: now - 2000,
      records: [],
    },
    {
      id: 'habit-stretch',
      name: '运动拉伸 15 分钟',
      note: '放松肩颈，激活身体能量',
      color: '#f59e0b',
      createdAt: now - 1000,
      records: [],
    },
  ];
}

function loadHabits(isAuth: boolean): HabitItem[] {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_KEY : GUEST_KEY);
    if (!raw) return defaultHabits();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaultHabits();
    return parsed
      .filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string')
      .map((x) => ({
        id: x.id,
        name: x.name,
        note: typeof x.note === 'string' ? x.note : '',
        color: typeof x.color === 'string' ? x.color : '#10b981',
        createdAt: typeof x.createdAt === 'number' ? x.createdAt : Date.now(),
        records: Array.isArray(x.records) ? Array.from(new Set(x.records.filter((r: unknown) => typeof r === 'string'))) : [],
      }));
  } catch {
    return defaultHabits();
  }
}

export const useHabitsStore = defineStore('habits', () => {
  const authStore = useAuthStore();
  const habits = ref<HabitItem[]>(loadHabits(authStore.isLoggedIn));

  function persist() {
    try {
      localStorage.setItem(authStore.isLoggedIn ? AUTH_KEY : GUEST_KEY, JSON.stringify(habits.value));
    } catch {}
  }

  watch(
    () => authStore.isLoggedIn,
    (logged) => {
      habits.value = loadHabits(logged);
    }
  );

  const todayStamp = ref(getTodayKey());
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        const cur = getTodayKey();
        if (cur !== todayStamp.value) todayStamp.value = cur;
      }
    });
  }

  const todayKey = computed(() => todayStamp.value);

  const todayCompletedCount = computed(() => {
    const k = todayKey.value;
    return habits.value.filter((h) => h.records.includes(k)).length;
  });

  const todayProgress = computed(() => {
    if (habits.value.length === 0) return 0;
    return Math.round((todayCompletedCount.value / habits.value.length) * 100);
  });

  function isChecked(habitId: string, dateKey = getTodayKey()): boolean {
    const h = habits.value.find((item) => item.id === habitId);
    return Boolean(h?.records.includes(dateKey));
  }

  function toggleCheck(habitId: string, dateKey = getTodayKey()): boolean {
    const h = habits.value.find((item) => item.id === habitId);
    if (!h) return false;
    const idx = h.records.indexOf(dateKey);
    if (idx >= 0) {
      h.records.splice(idx, 1);
      persist();
      return false;
    }
    h.records.push(dateKey);
    persist();
    return true;
  }

  function addHabit(payload: { name: string; note?: string; color?: string }): HabitItem {
    const item: HabitItem = {
      id: `habit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: payload.name.trim() || '新习惯',
      note: (payload.note || '').trim(),
      color: payload.color || '#10b981',
      createdAt: Date.now(),
      records: [],
    };
    habits.value.unshift(item);
    persist();
    return item;
  }

  function updateHabit(id: string, patch: Partial<Pick<HabitItem, 'name' | 'note' | 'color'>>) {
    const h = habits.value.find((item) => item.id === id);
    if (!h) return;
    if (patch.name !== undefined) h.name = patch.name.trim() || h.name;
    if (patch.note !== undefined) h.note = patch.note.trim();
    if (patch.color !== undefined) h.color = patch.color;
    persist();
  }

  function deleteHabit(id: string) {
    habits.value = habits.value.filter((item) => item.id !== id);
    persist();
  }

  return {
    habits,
    todayKey,
    todayCompletedCount,
    todayProgress,
    isChecked,
    toggleCheck,
    addHabit,
    updateHabit,
    deleteHabit,
  };
});
