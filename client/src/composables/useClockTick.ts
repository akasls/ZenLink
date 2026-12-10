import { ref, watch, onMounted, onUnmounted, unref, type MaybeRef, type Ref } from 'vue';

/**
 * Shared visibility-aware, boundary-aligned singleton clock tickers.
 * Eliminates duplicate timers & visibilitychange listeners across desktop clock,
 * calendar widget, iOS live calendar icon, and reminders.
 */
interface SharedTicker {
  now: Ref<Date>;
  subscribers: number;
  timer: ReturnType<typeof setTimeout> | null;
  perSecond: boolean;
  visibilityBound: boolean;
}

function createSharedTicker(perSecond: boolean): SharedTicker {
  const state: SharedTicker = {
    now: ref(new Date()),
    subscribers: 0,
    timer: null,
    perSecond,
    visibilityBound: false,
  };
  return state;
}

const secondTicker = createSharedTicker(true);
const minuteTicker = createSharedTicker(false);

function clearTickerTimer(t: SharedTicker) {
  if (t.timer !== null) {
    clearTimeout(t.timer);
    t.timer = null;
  }
}

function scheduleTicker(t: SharedTicker) {
  clearTickerTimer(t);
  if (t.subscribers <= 0) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  const d = new Date();
  t.now.value = d;
  const delay = t.perSecond
    ? Math.max(100, 1000 - d.getMilliseconds() + 16)
    : Math.max(250, (60 - d.getSeconds()) * 1000 - d.getMilliseconds() + 50);
  t.timer = setTimeout(() => scheduleTicker(t), delay);
}

function handleGlobalVisibility() {
  if (typeof document === 'undefined') return;
  if (document.hidden) {
    clearTickerTimer(secondTicker);
    clearTickerTimer(minuteTicker);
  } else {
    if (secondTicker.subscribers > 0) scheduleTicker(secondTicker);
    if (minuteTicker.subscribers > 0) scheduleTicker(minuteTicker);
  }
}

let globalVisibilityAttached = false;
function syncGlobalVisibilityListener() {
  if (typeof document === 'undefined') return;
  const total = secondTicker.subscribers + minuteTicker.subscribers;
  if (total > 0 && !globalVisibilityAttached) {
    document.addEventListener('visibilitychange', handleGlobalVisibility);
    globalVisibilityAttached = true;
  } else if (total === 0 && globalVisibilityAttached) {
    document.removeEventListener('visibilitychange', handleGlobalVisibility);
    globalVisibilityAttached = false;
  }
}

function subscribeTicker(t: SharedTicker) {
  t.subscribers++;
  if (t.subscribers === 1) {
    scheduleTicker(t);
  }
  syncGlobalVisibilityListener();
}

function unsubscribeTicker(t: SharedTicker) {
  t.subscribers = Math.max(0, t.subscribers - 1);
  if (t.subscribers === 0) {
    clearTickerTimer(t);
  }
  syncGlobalVisibilityListener();
}

export function useClockTick(perSecond: MaybeRef<boolean> = false) {
  const now = ref(new Date());
  let currentTicker: SharedTicker | null = null;
  let stopMirror: (() => void) | null = null;

  function attach(sec: boolean) {
    if (stopMirror) {
      stopMirror();
      stopMirror = null;
    }
    if (currentTicker) {
      unsubscribeTicker(currentTicker);
      currentTicker = null;
    }
    const next = sec ? secondTicker : minuteTicker;
    currentTicker = next;
    subscribeTicker(next);
    now.value = next.now.value;
    stopMirror = watch(next.now, (val) => {
      now.value = val;
    });
  }

  watch(
    () => unref(perSecond),
    (sec) => {
      if (currentTicker) attach(Boolean(sec));
    }
  );

  onMounted(() => {
    attach(Boolean(unref(perSecond)));
  });

  onUnmounted(() => {
    if (stopMirror) {
      stopMirror();
      stopMirror = null;
    }
    if (currentTicker) {
      unsubscribeTicker(currentTicker);
      currentTicker = null;
    }
  });

  return { now };
}
