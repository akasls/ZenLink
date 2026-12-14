import { ref } from 'vue';

export type IslandToastType = 'success' | 'error' | 'warning' | 'info' | 'loading';

export interface IslandToastItem {
  id: number;
  type: IslandToastType;
  message: string;
  description?: string;
}

export const activeIslandToast = ref<IslandToastItem | null>(null);

let nextId = 1;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

function clearDismissTimer() {
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
}

export function pushIslandToast(
  type: IslandToastType,
  message: string,
  options?: { description?: string; duration?: number }
): number {
  const id = nextId++;
  const text = String(message || '').trim();
  if (!text) return id;

  clearDismissTimer();
  activeIslandToast.value = {
    id,
    type,
    message: text,
    description: options?.description ? String(options.description) : undefined,
  };

  if (type !== 'loading') {
    const duration = Math.max(1200, Math.min(8000, options?.duration ?? (type === 'error' ? 3600 : 2400)));
    dismissTimer = setTimeout(() => {
      if (activeIslandToast.value?.id === id) {
        activeIslandToast.value = null;
      }
      dismissTimer = null;
    }, duration);
  }
  return id;
}

export function dismissIslandToast(id?: number | string) {
  if (id === undefined || activeIslandToast.value?.id === Number(id)) {
    clearDismissTimer();
    activeIslandToast.value = null;
  }
}
