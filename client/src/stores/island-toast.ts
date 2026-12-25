import { computed, ref } from 'vue';

export type IslandToastType = 'success' | 'error' | 'warning' | 'info' | 'loading';

export interface IslandToastAction {
  label: string;
  onClick: () => void;
}

export interface IslandToastItem {
  id: number;
  type: IslandToastType;
  message: string;
  description?: string;
  action?: IslandToastAction;
  persistent?: boolean;
}

export const activeIslandToast = ref<IslandToastItem | null>(null);
export const isNetworkOffline = ref<boolean>(typeof navigator !== 'undefined' ? !navigator.onLine : false);
export const pwaUpdateAvailable = ref<boolean>(false);

const liveActivityFlags = ref<Record<string, boolean>>({});
export const liveActivityEverActivated = ref(false);
export const hasDynamicIslandLiveActivity = computed(() =>
  Object.values(liveActivityFlags.value).some(Boolean)
);

export function setDynamicIslandLiveActivity(key: string, active: boolean): void {
  const next = Boolean(active);
  if (liveActivityFlags.value[key] === next) return;
  liveActivityFlags.value = { ...liveActivityFlags.value, [key]: next };
  if (next) liveActivityEverActivated.value = true;
}

let pwaUpdateRunner: ((reloadPage?: boolean) => Promise<void>) | null = null;
let systemListenersBound = false;

export function setPwaUpdateAvailable(runner: (reloadPage?: boolean) => Promise<void>) {
  pwaUpdateRunner = runner;
  pwaUpdateAvailable.value = true;
}

export function dismissPwaUpdate() {
  pwaUpdateAvailable.value = false;
}

export async function applyPwaUpdate() {
  const runner = pwaUpdateRunner;
  pwaUpdateAvailable.value = false;
  if (runner) {
    try {
      await runner(true);
      return;
    } catch {
      // Fallback to direct reload if SW activation fails
    }
  }
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

export function initSystemStatusListeners() {
  if (systemListenersBound || typeof window === 'undefined') return;
  systemListenersBound = true;
  isNetworkOffline.value = !navigator.onLine;
  window.addEventListener('offline', () => {
    isNetworkOffline.value = true;
  });
  window.addEventListener('online', () => {
    const wasOffline = isNetworkOffline.value;
    isNetworkOffline.value = false;
    if (wasOffline) {
      pushIslandToast('success', '网络已恢复连接', { duration: 2400 });
    }
  });
}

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
  options?: { description?: string; duration?: number; action?: IslandToastAction; persistent?: boolean }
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
    action: options?.action,
    persistent: Boolean(options?.persistent),
  };

  if (type !== 'loading' && !options?.persistent) {
    const defaultDuration = options?.action ? 5000 : type === 'error' ? 3600 : 2400;
    const duration = Math.max(1200, Math.min(10000, options?.duration ?? defaultDuration));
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
