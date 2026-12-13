import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from './auth';

const AUTH_NIGHT_SHIFT_KEY = 'zl_night_shift_v1';
const GUEST_NIGHT_SHIFT_KEY = 'zl_night_shift_guest_v1';

interface NightShiftSaved {
  enabled: boolean;
  warmth: number; // 10..45
}

function loadNightShift(isAuth: boolean): NightShiftSaved {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_NIGHT_SHIFT_KEY : GUEST_NIGHT_SHIFT_KEY);
    if (!raw) return { enabled: false, warmth: 24 };
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed?.enabled),
      warmth: Math.max(10, Math.min(45, Number(parsed?.warmth) || 24)),
    };
  } catch {
    return { enabled: false, warmth: 24 };
  }
}

export const useEyeCareStore = defineStore('eyecare', () => {
  const authStore = useAuthStore();
  const initial = loadNightShift(authStore.isLoggedIn);
  const nightShiftEnabled = ref(initial.enabled);
  const nightShiftWarmth = ref(initial.warmth);

  watch(
    () => authStore.isLoggedIn,
    (isAuth) => {
      const next = loadNightShift(isAuth);
      nightShiftEnabled.value = next.enabled;
      nightShiftWarmth.value = next.warmth;
    }
  );

  // 20-20-20 timer
  const reminderActive = ref(false);
  const intervalMinutes = ref(20);
  const remainingSec = ref(20 * 60);
  const resting = ref(false);
  const restSec = ref(20);
  const todayBreaks = ref(0);

  let timerHandle: ReturnType<typeof setInterval> | null = null;

  function persistNightShift() {
    try {
      localStorage.setItem(
        authStore.isLoggedIn ? AUTH_NIGHT_SHIFT_KEY : GUEST_NIGHT_SHIFT_KEY,
        JSON.stringify({
          enabled: nightShiftEnabled.value,
          warmth: nightShiftWarmth.value,
        })
      );
    } catch {}
  }

  function toggleNightShift() {
    nightShiftEnabled.value = !nightShiftEnabled.value;
    persistNightShift();
  }

  function setNightShiftWarmth(val: number) {
    nightShiftWarmth.value = Math.max(10, Math.min(45, Math.round(val)));
    persistNightShift();
  }

  const formattedRemaining = computed(() => {
    const s = resting.value ? restSec.value : remainingSec.value;
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  });

  function clearTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function startRestNow() {
    resting.value = true;
    restSec.value = 20;
    if (!reminderActive.value) {
      reminderActive.value = true;
      startTicking();
    }
  }

  function startTicking() {
    clearTimer();
    timerHandle = setInterval(() => {
      if (resting.value) {
        restSec.value -= 1;
        if (restSec.value <= 0) {
          resting.value = false;
          todayBreaks.value += 1;
          remainingSec.value = intervalMinutes.value * 60;
          toast.success('20 秒远眺完成，眼睛放松了不少！');
        }
      } else {
        remainingSec.value -= 1;
        if (remainingSec.value <= 0) {
          resting.value = true;
          restSec.value = 20;
          toast.info('护眼提醒：请向 6 米外远眺 20 秒');
        }
      }
    }, 1000);
  }

  function toggleReminder() {
    if (reminderActive.value) {
      reminderActive.value = false;
      resting.value = false;
      clearTimer();
    } else {
      reminderActive.value = true;
      if (remainingSec.value <= 0) remainingSec.value = intervalMinutes.value * 60;
      startTicking();
    }
  }

  function setIntervalMinutes(mins: number) {
    intervalMinutes.value = Math.max(5, Math.min(60, mins));
    if (!resting.value) {
      remainingSec.value = intervalMinutes.value * 60;
    }
  }

  return {
    nightShiftEnabled,
    nightShiftWarmth,
    reminderActive,
    intervalMinutes,
    remainingSec,
    resting,
    restSec,
    todayBreaks,
    formattedRemaining,
    toggleNightShift,
    setNightShiftWarmth,
    toggleReminder,
    startRestNow,
    setIntervalMinutes,
  };
});
