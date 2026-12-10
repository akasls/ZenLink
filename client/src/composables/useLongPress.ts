import { onUnmounted } from 'vue';

export interface UseLongPressOptions<T> {
  delay?: number;
  moveThreshold?: number;
  shouldIgnore?: (e: TouchEvent) => boolean;
  onLongPress: (clientX: number, clientY: number, payload: T) => void;
}

/**
 * 移动端触摸长按手势 Composable：支持位移容差取消、轻震动反馈与卸载自动清理。
 */
export function useLongPress<T = void>(options: UseLongPressOptions<T>) {
  const delay = options.delay ?? 480;
  const moveThreshold = options.moveThreshold ?? 8;
  const thresholdSq = moveThreshold * moveThreshold;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let startX = 0;
  let startY = 0;

  function cancel() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function onTouchStart(e: TouchEvent, payload: T) {
    if (e.touches.length !== 1) {
      cancel();
      return;
    }
    if (options.shouldIgnore?.(e)) return;
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    cancel();
    timer = setTimeout(() => {
      timer = null;
      try {
        navigator.vibrate?.(12);
      } catch {}
      options.onLongPress(startX, startY, payload);
    }, delay);
  }

  function onTouchMove(e: TouchEvent) {
    if (!timer) return;
    if (e.touches.length !== 1) {
      cancel();
      return;
    }
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (dx * dx + dy * dy > thresholdSq) {
      cancel();
    }
  }

  onUnmounted(cancel);

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd: cancel,
    cancel,
  };
}
