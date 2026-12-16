import { defineStore } from 'pinia';
import { ref } from 'vue';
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

  function swTick() {
    if (!swRunning.value) return;
    swElapsedMs.value = swBaseMs + (performance.now() - swStartMs);
    swRaf = requestAnimationFrame(swTick);
  }

  function toggleStopwatch() {
    if (swRunning.value) {
      swRunning.value = false;
      swBaseMs = swElapsedMs.value;
      if (swRaf) cancelAnimationFrame(swRaf);
      swRaf = null;
    } else {
      swRunning.value = true;
      swStartMs = performance.now();
      swRaf = requestAnimationFrame(swTick);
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

  function ensureMultiLoop() {
    const anyRunning = timers.value.some((t) => t.running);
    if (!anyRunning && multiInterval) {
      clearInterval(multiInterval);
      multiInterval = null;
      return;
    }
    if (anyRunning && !multiInterval) {
      multiInterval = setInterval(() => {
        let stillAny = false;
        for (const t of timers.value) {
          if (!t.running) continue;
          t.remainingSec -= 1;
          if (t.remainingSec <= 0) {
            t.remainingSec = 0;
            t.running = false;
            playBell();
            toast.success(`倒计时「${t.label}」时间到！`);
          } else {
            stillAny = true;
          }
        }
        if (!stillAny && multiInterval) {
          clearInterval(multiInterval);
          multiInterval = null;
        }
      }, 1000);
    }
  }

  function addTimer(label: string, totalSec: number) {
    const cleanSec = Math.max(5, Math.min(86400, Math.round(totalSec)));
    timers.value.unshift({
      id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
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
    if (t.remainingSec <= 0) t.remainingSec = t.totalSec;
    t.running = !t.running;
    ensureMultiLoop();
  }

  function resetTimer(id: string) {
    const t = timers.value.find((item) => item.id === id);
    if (!t) return;
    t.running = false;
    t.remainingSec = t.totalSec;
    ensureMultiLoop();
  }

  function deleteTimer(id: string) {
    timers.value = timers.value.filter((item) => item.id !== id);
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
