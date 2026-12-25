import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { useAuthStore } from './auth';
import { setDynamicIslandLiveActivity } from './island-toast';
import { toast } from '@/components/ui/sonner';

export type PomoPhase = 'focus' | 'short' | 'long';

export interface FocusSession {
  id: string;
  task: string;
  minutes: number;
  finishedAt: string;
  dateKey: string;
}

export function getPomoTodayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const AUTH_KEY = 'zl_pomo_sessions_v1';
const GUEST_KEY = 'zl_pomo_sessions_guest_v1';

function loadSessions(isAuth: boolean): FocusSession[] {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_KEY : GUEST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 120) : [];
  } catch {
    return [];
  }
}

function playPomoChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = ctx.currentTime + i * 0.14;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.14, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 1200);
  } catch {}
}

export const usePomodoroStore = defineStore('pomodoro', () => {
  const authStore = useAuthStore();
  const sessions = ref<FocusSession[]>(loadSessions(authStore.isLoggedIn));
  const phase = ref<PomoPhase>('focus');
  const focusMin = ref(25);
  const shortMin = ref(5);
  const longMin = ref(15);
  const taskLabel = ref('');
  const running = ref(false);
  const remainingSec = ref(25 * 60);

  watch(
    running,
    (active) => setDynamicIslandLiveActivity('pomodoro', active),
    { immediate: true }
  );

  let timer: ReturnType<typeof setInterval> | null = null;
  let endsAt = 0;

  let hydratingAuth = false;
  watch(
    () => authStore.isLoggedIn,
    (isAuth) => {
      hydratingAuth = true;
      sessions.value = loadSessions(isAuth);
      queueMicrotask(() => {
        hydratingAuth = false;
      });
    },
    { flush: 'sync' }
  );

  const todayStamp = ref(getPomoTodayKey());

  watch(
    sessions,
    (list) => {
      if (hydratingAuth) return;
      try {
        localStorage.setItem(authStore.isLoggedIn ? AUTH_KEY : GUEST_KEY, JSON.stringify(list.slice(0, 120)));
      } catch {}
    },
    { deep: true }
  );

  const totalSec = computed(() => {
    if (phase.value === 'focus') return focusMin.value * 60;
    if (phase.value === 'short') return shortMin.value * 60;
    return longMin.value * 60;
  });

  const progress = computed(() => {
    const total = Math.max(1, totalSec.value);
    return Math.max(0, Math.min(1, 1 - remainingSec.value / total));
  });

  const formattedTime = computed(() => {
    const m = Math.floor(remainingSec.value / 60);
    const s = remainingSec.value % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  });

  const todaySessions = computed(() => {
    const key = todayStamp.value;
    return sessions.value.filter((s) => s.dateKey === key);
  });

  const todayTotalMinutes = computed(() => todaySessions.value.reduce((acc, s) => acc + s.minutes, 0));

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    running.value = false;
  }

  function selectPhase(next: PomoPhase) {
    stopTimer();
    phase.value = next;
    remainingSec.value = totalSec.value;
  }

  function applyFocusPreset(min: number) {
    focusMin.value = min;
    if (phase.value === 'focus') {
      stopTimer();
      remainingSec.value = min * 60;
    }
  }

  function notifyCompletion(title: string, body: string) {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'granted' && document.hidden) {
      try {
        new Notification(title, { body, tag: 'zenlink-pomodoro' });
      } catch {}
    }
  }

  function finishPhase() {
    stopTimer();
    playPomoChime();
    if (phase.value === 'focus') {
      const d = new Date();
      const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      sessions.value.unshift({
        id: `pomo-${Date.now()}`,
        task: taskLabel.value.trim() || '专注时段',
        minutes: focusMin.value,
        finishedAt: hm,
        dateKey: getPomoTodayKey(),
      });
      const msg = `完成 ${focusMin.value} 分钟专注，休息一下吧！`;
      toast.success(msg);
      notifyCompletion('番茄专注完成', msg);
      selectPhase('short');
    } else {
      const msg = '休息结束，准备好开启下一轮专注！';
      toast.success(msg);
      notifyCompletion('休息结束', msg);
      selectPhase('focus');
    }
  }

  function tickCountdown() {
    if (!running.value) return;
    const left = Math.ceil((endsAt - Date.now()) / 1000);
    if (left > 0) {
      if (left !== remainingSec.value) remainingSec.value = left;
    } else {
      remainingSec.value = 0;
      finishPhase();
    }
  }

  let visibilityBound = false;
  function onVisibilityChange() {
    if (!document.hidden) {
      const cur = getPomoTodayKey();
      if (cur !== todayStamp.value) todayStamp.value = cur;
      if (running.value) tickCountdown();
    }
  }

  if (typeof document !== 'undefined' && !visibilityBound) {
    visibilityBound = true;
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function dispose() {
    stopTimer();
    setDynamicIslandLiveActivity('pomodoro', false);
    if (typeof document !== 'undefined' && visibilityBound) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
  }

  function toggleRun() {
    if (running.value) {
      tickCountdown();
      stopTimer();
      return;
    }
    if (remainingSec.value <= 0) {
      remainingSec.value = totalSec.value;
    }
    // 用户主动开始专注时，按需静默请求通知权限（仅 default 状态）
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    running.value = true;
    endsAt = Date.now() + remainingSec.value * 1000;
    timer = setInterval(tickCountdown, 250);
  }

  function resetCurrent() {
    stopTimer();
    remainingSec.value = totalSec.value;
  }

  function removeSession(id: string) {
    sessions.value = sessions.value.filter((s) => s.id !== id);
  }

  return {
    sessions,
    phase,
    focusMin,
    shortMin,
    longMin,
    taskLabel,
    running,
    remainingSec,
    totalSec,
    progress,
    formattedTime,
    todaySessions,
    todayTotalMinutes,
    stopTimer,
    selectPhase,
    applyFocusPreset,
    toggleRun,
    resetCurrent,
    removeSession,
    dispose,
  };
});
