import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { setDynamicIslandLiveActivity } from './island-toast';
import { toast } from '@/components/ui/sonner';

export interface MultiTimerItem {
  id: string;
  label: string;
  totalSec: number;
  remainingSec: number;
  running: boolean;
}

export const useStopwatchStore = defineStore('stopwatch', () => {
  // Stopwatch
  const swRunning = ref(false);
  const swElapsedMs = ref(0);
  const swLaps = ref<Array<{ idx: number; splitMs: number; totalMs: number }>>([]);
  let swStartMs = 0;
  let swBaseMs = 0;
  let swRaf: number | null = null;

  let swHidden = typeof document !== 'undefined' ? document.hidden : false;

  function swTick() {
    if (!swRunning.value) return;
    swElapsedMs.value = swBaseMs + (performance.now() - swStartMs);
    if (!swHidden) {
      swRaf = requestAnimationFrame(swTick);
    } else {
      swRaf = null;
    }
  }

  function toggleStopwatch() {
    if (swRunning.value) {
      swElapsedMs.value = swBaseMs + (performance.now() - swStartMs);
      swRunning.value = false;
      swBaseMs = swElapsedMs.value;
      if (swRaf) cancelAnimationFrame(swRaf);
      swRaf = null;
    } else {
      swRunning.value = true;
      swStartMs = performance.now();
      swHidden = typeof document !== 'undefined' ? document.hidden : false;
      if (!swHidden) {
        swRaf = requestAnimationFrame(swTick);
      }
    }
  }

  function lapStopwatch() {
    if (!swRunning.value && swElapsedMs.value === 0) return;
    const prevTotal = swLaps.value[0]?.totalMs ?? 0;
    const total = swElapsedMs.value;
    swLaps.value.unshift({
      idx: swLaps.value.length + 1,
      splitMs: Math.max(0, total - prevTotal),
      totalMs: total,
    });
  }

  function resetStopwatch() {
    swRunning.value = false;
    if (swRaf) cancelAnimationFrame(swRaf);
    swRaf = null;
    swElapsedMs.value = 0;
    swBaseMs = 0;
    swLaps.value = [];
  }

  // Multi Timers
  const timers = ref<MultiTimerItem[]>([
    { id: 't-tea', label: '泡茶计时', totalSec: 180, remainingSec: 180, running: false },
    { id: 't-nap', label: '午休小憩', totalSec: 900, remainingSec: 900, running: false },
  ]);

  let multiInterval: ReturnType<typeof setInterval> | null = null;
  const timerEndsAt = new Map<string, number>();

  watch(
    () => swRunning.value || timers.value.some((t) => t.running),
    (active) => setDynamicIslandLiveActivity('stopwatch', active),
    { immediate: true }
  );

  function playBell() {
    try {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      [0, 0.22, 0.44].forEach((delay, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = i === 2 ? 880 : 660;
        gain.gain.setValueAtTime(0.08, ctx.currentTime + delay);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + delay);
        osc.stop(ctx.currentTime + delay + 0.38);
      });
      setTimeout(() => {
        ctx.close().catch(() => {});
      }, 1200);
    } catch {}
  }

  function tickMultiTimers() {
    const now = Date.now();
    let stillAny = false;
    for (const t of timers.value) {
      if (!t.running) continue;
      let target = timerEndsAt.get(t.id);
      if (!target) {
        target = now + t.remainingSec * 1000;
        timerEndsAt.set(t.id, target);
      }
      const left = Math.ceil((target - now) / 1000);
      if (left <= 0) {
        t.remainingSec = 0;
        t.running = false;
        timerEndsAt.delete(t.id);
        playBell();
        toast.success(`倒计时「${t.label}」时间到！`);
      } else {
        if (left !== t.remainingSec) t.remainingSec = left;
        stillAny = true;
      }
    }
    if (!stillAny && multiInterval) {
      clearInterval(multiInterval);
      multiInterval = null;
    }
  }

  function ensureMultiLoop() {
    const anyRunning = timers.value.some((t) => t.running);
    if (!anyRunning && multiInterval) {
      clearInterval(multiInterval);
      multiInterval = null;
      return;
    }
    if (anyRunning && !multiInterval) {
      multiInterval = setInterval(tickMultiTimers, 250);
    }
  }

  let visibilityBound = false;
  function onVisibilityChange() {
    swHidden = document.hidden;
    if (swHidden) {
      if (swRaf) {
        cancelAnimationFrame(swRaf);
        swRaf = null;
      }
      return;
    }
    if (swRunning.value && !swRaf) {
      swRaf = requestAnimationFrame(swTick);
    }
    if (multiInterval) tickMultiTimers();
  }

  if (typeof document !== 'undefined' && !visibilityBound) {
    visibilityBound = true;
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function dispose() {
    setDynamicIslandLiveActivity('stopwatch', false);
    if (swRaf) {
      cancelAnimationFrame(swRaf);
      swRaf = null;
    }
    if (multiInterval) {
      clearInterval(multiInterval);
      multiInterval = null;
    }
    if (typeof document !== 'undefined' && visibilityBound) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      visibilityBound = false;
    }
  }

  function addTimer(label: string, totalSec: number) {
    const cleanSec = Math.max(5, Math.min(86400, Math.round(totalSec)));
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    timerEndsAt.set(id, Date.now() + cleanSec * 1000);
    timers.value.unshift({
      id,
      label: label.trim() || '自定义倒计时',
      totalSec: cleanSec,
      remainingSec: cleanSec,
      running: true,
    });
    ensureMultiLoop();
  }

  function toggleTimer(id: string) {
    const t = timers.value.find((item) => item.id === id);
    if (!t) return;
    if (t.running) {
      const target = timerEndsAt.get(id);
      if (target) {
        t.remainingSec = Math.max(0, Math.ceil((target - Date.now()) / 1000));
        timerEndsAt.delete(id);
      }
      t.running = false;
    } else {
      if (t.remainingSec <= 0) t.remainingSec = t.totalSec;
      timerEndsAt.set(id, Date.now() + t.remainingSec * 1000);
      t.running = true;
    }
    ensureMultiLoop();
  }

  function resetTimer(id: string) {
    const t = timers.value.find((item) => item.id === id);
    if (!t) return;
    t.running = false;
    t.remainingSec = t.totalSec;
    timerEndsAt.delete(id);
    ensureMultiLoop();
  }

  function deleteTimer(id: string) {
    timers.value = timers.value.filter((item) => item.id !== id);
    timerEndsAt.delete(id);
    ensureMultiLoop();
  }

  return {
    swRunning,
    swElapsedMs,
    swLaps,
    toggleStopwatch,
    lapStopwatch,
    resetStopwatch,
    timers,
    addTimer,
    toggleTimer,
    resetTimer,
    deleteTimer,
    dispose,
  };
});

export function formatStopwatchMs(ms: number): string {
  const totalCs = Math.floor(ms / 10);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const mins = Math.floor(totalSec / 60);
  return `${String(mins).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function formatTimerSec(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
