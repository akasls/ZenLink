import { ref, watch, onMounted, onUnmounted, unref, type MaybeRef } from 'vue';

/**
 * Visibility-aware, boundary-aligned reactive clock tick.
 * - When `perSecond` is false, aligns precisely to the next minute boundary (zero per-second renders).
 * - Automatically pauses while the browser tab is hidden and resyncs immediately when visible.
 */
export function useClockTick(perSecond: MaybeRef<boolean> = false) {
  const now = ref(new Date());
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleNext() {
    clearTimer();
    if (typeof document !== 'undefined' && document.hidden) return;
    const d = new Date();
    now.value = d;
    const delay = unref(perSecond)
      ? Math.max(100, 1000 - d.getMilliseconds() + 16)
      : Math.max(250, (60 - d.getSeconds()) * 1000 - d.getMilliseconds() + 50);
    timer = setTimeout(scheduleNext, delay);
  }

  function onVisibilityChange() {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      clearTimer();
    } else {
      scheduleNext();
    }
  }

  watch(
    () => unref(perSecond),
    () => {
      scheduleNext();
    }
  );

  onMounted(() => {
    scheduleNext();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
  });

  onUnmounted(() => {
    clearTimer();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  });

  return { now };
}
