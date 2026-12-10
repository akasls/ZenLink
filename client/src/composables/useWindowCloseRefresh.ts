import { onMounted, onUnmounted } from 'vue';

/**
 * Subscribe a desktop widget to silently refresh when its corresponding
 * full app window closes, keeping desktop cards always in sync without polling.
 */
export function useWindowCloseRefresh(viewIds: string | string[], onRefresh: () => void): void {
  const targets = new Set(Array.isArray(viewIds) ? viewIds : [viewIds]);

  function handler(e: Event) {
    const viewId = (e as CustomEvent<{ viewId?: string }>)?.detail?.viewId;
    if (viewId && targets.has(viewId)) {
      onRefresh();
    }
  }

  onMounted(() => {
    window.addEventListener('zenlink:window-closed', handler);
  });

  onUnmounted(() => {
    window.removeEventListener('zenlink:window-closed', handler);
  });
}
