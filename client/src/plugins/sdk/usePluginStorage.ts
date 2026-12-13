import { ref, watch, type Ref } from 'vue';

/**
 * Namespaced reactive localStorage persistence helper for ZenLink plugins.
 * All keys are isolated under `zenlink_plugin:<pluginId>:<key>`.
 */
export function usePluginStorage<T>(
  pluginId: string,
  key: string,
  defaultValue: T
): Ref<T> {
  const storageKey = `zenlink_plugin:${pluginId}:${key}`;

  function readInitial(): T {
    if (typeof window === 'undefined') return defaultValue;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw === null) return defaultValue;
      return JSON.parse(raw) as T;
    } catch {
      return defaultValue;
    }
  }

  const state = ref<T>(readInitial()) as Ref<T>;

  watch(
    state,
    (val) => {
      if (typeof window === 'undefined') return;
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(val));
      } catch {
        // Ignore quota exceeded / private mode errors
      }
    },
    { deep: true }
  );

  return state;
}
