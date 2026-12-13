import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { settingsApi } from '@/api';
import { useAuthStore } from './auth';
import { useSiteStore } from './site';
import {
  getAllPlugins,
  getPluginById,
  getAppPlugins,
  getWidgetPlugins,
} from '@/plugins/registry';
import type { DesktopWidgetInstance, WidgetSize, ZenPluginManifest } from '@/plugins/types';

const AUTH_LAYOUT_KEY = 'zl_desktop_layout_v6';
const AUTH_ENABLED_KEY = 'zl_enabled_plugins_v1';
const GUEST_LAYOUT_KEY = 'zl_desktop_layout_guest_v6';
const GUEST_ENABLED_KEY = 'zl_enabled_plugins_guest_v1';

function hasAuthToken(): boolean {
  try {
    return Boolean(localStorage.getItem('zenlink_token'));
  } catch {
    return false;
  }
}

function hasGuestLayoutOverride(): boolean {
  try {
    return localStorage.getItem(GUEST_LAYOUT_KEY) !== null;
  } catch {
    return false;
  }
}

function hasGuestEnabledOverride(): boolean {
  try {
    return localStorage.getItem(GUEST_ENABLED_KEY) !== null;
  } catch {
    return false;
  }
}

export const DEFAULT_DESKTOP_WIDGETS: DesktopWidgetInstance[] = [
  {
    id: 'w-clock',
    pluginId: 'desktop-clock',
    size: 'full',
    config: {
      clockStyle: 'classic',
      clockSize: 'md',
      clock24h: true,
      clockShowSeconds: false,
      clockShowDate: true,
      borderless: true,
    },
  },
  {
    id: 'w-search',
    pluginId: 'desktop-search',
    size: 'full',
    config: {
      searchStyle: 'pill',
      searchWidth: 'normal',
      borderless: true,
    },
  },
  {
    id: 'w-weather',
    pluginId: 'weather',
    size: '2x2',
    config: {},
  },
  {
    id: 'w-calendar',
    pluginId: 'clock-calendar',
    size: '4x2',
    config: {
      title: '日历待办',
    },
  },
  {
    id: 'w-memo',
    pluginId: 'quick-memo',
    size: '2x2',
    config: {
      title: '备忘录',
    },
  },
  {
    id: 'w-countdown',
    pluginId: 'countdown',
    size: '2x2',
    config: {
      title: '倒数日',
    },
  },
  {
    id: 'w-notes',
    pluginId: 'notes',
    size: '1x1',
    config: {},
  },
  {
    id: 'w-ai',
    pluginId: 'ai',
    size: '1x1',
    config: {},
  },
  {
    id: 'w-openlist',
    pluginId: 'openlist',
    size: '1x1',
    config: {},
  },
  {
    id: 'w-imgbed',
    pluginId: 'imgbed',
    size: '1x1',
    config: {},
  },
  {
    id: 'w-clipboard',
    pluginId: 'clipboard',
    size: '1x1',
    config: {},
  },
  {
    id: 'w-snippets',
    pluginId: 'snippets',
    size: '1x1',
    config: {},
  },
  {
    id: 'w-pomodoro',
    pluginId: 'pomodoro',
    size: '2x1',
    config: {
      focusMinutes: 25,
      breakMinutes: 5,
    },
  },
  {
    id: 'w-calculator',
    pluginId: 'calculator',
    size: '1x1',
    config: {},
  },
  {
    id: 'w-settings',
    pluginId: 'settings',
    size: '1x1',
    config: {},
  },
];

function normalizeLayout(raw: unknown): DesktopWidgetInstance[] | null {
  let list: unknown[] | null = null;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return null;
    }
  } else if (Array.isArray(raw)) {
    list = raw;
  }
  if (!list) return null;

  const allowedSizes = new Set<WidgetSize>(['1x1', '2x1', '4x1', '6x1', '8x1', '2x2', '4x2', 'full']);
  const seen = new Set<string>();
  const result: DesktopWidgetInstance[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, any>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const pluginId = typeof obj.pluginId === 'string' ? obj.pluginId.trim() : '';
    if (!id || !pluginId || seen.has(id)) continue;
    const plugin = getPluginById(pluginId);
    if (!plugin?.capabilities.widget) continue;
    const pluginSizes = plugin.capabilities.widget.sizes;
    const size: WidgetSize =
      allowedSizes.has(obj.size) && pluginSizes.includes(obj.size)
        ? obj.size
        : plugin.capabilities.widget.defaultSize;
    seen.add(id);
    result.push({
      id,
      pluginId,
      size,
      config: {
        ...(plugin.capabilities.widget.defaultConfig || {}),
        ...(obj.config && typeof obj.config === 'object' ? obj.config : {}),
      },
    });
  }
  return result;
}

function loadLocalLayout(forAuth = hasAuthToken()): DesktopWidgetInstance[] {
  try {
    const raw = localStorage.getItem(forAuth ? AUTH_LAYOUT_KEY : GUEST_LAYOUT_KEY);
    if (raw !== null) {
      const parsed = normalizeLayout(raw);
      if (parsed !== null) return parsed;
    }
  } catch {}
  return DEFAULT_DESKTOP_WIDGETS.map((w) => ({ ...w, config: { ...w.config } }));
}

function loadLocalEnabledMap(forAuth = hasAuthToken()): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(forAuth ? AUTH_ENABLED_KEY : GUEST_ENABLED_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return {};
}

export const usePluginStore = defineStore('plugins', () => {
  const siteStore = useSiteStore();
  const authStore = useAuthStore();
  const widgets = ref<DesktopWidgetInstance[]>(loadLocalLayout(authStore.isLoggedIn));
  const enabledOverrides = ref<Record<string, boolean>>(loadLocalEnabledMap(authStore.isLoggedIn));
  let lastRemoteWidgets: DesktopWidgetInstance[] | null = null;
  let lastRemoteEnabled: Record<string, boolean> | null = null;
  let syncTimer: ReturnType<typeof setTimeout> | null = null;

  const allPlugins = computed<ZenPluginManifest[]>(() => getAllPlugins());
  const widgetPlugins = computed<ZenPluginManifest[]>(() => getWidgetPlugins());
  const appPlugins = computed<ZenPluginManifest[]>(() => getAppPlugins());

  function isPluginEnabled(pluginId: string): boolean {
    const plugin = getPluginById(pluginId);
    if (!plugin) return false;
    const settingKey = plugin.capabilities.app?.enableSettingKey;
    if (settingKey && siteStore[settingKey] === false) {
      return false;
    }
    if (Object.prototype.hasOwnProperty.call(enabledOverrides.value, pluginId)) {
      return Boolean(enabledOverrides.value[pluginId]);
    }
    return plugin.defaultEnabled !== false;
  }

  const enabledAppPlugins = computed<ZenPluginManifest[]>(() => {
    const order = siteStore.sidebarModuleOrder || [];
    return appPlugins.value
      .filter((p) => isPluginEnabled(p.id))
      .sort((a, b) => {
        const ai = order.indexOf(a.capabilities.app?.viewId as any);
        const bi = order.indexOf(b.capabilities.app?.viewId as any);
        if (ai !== -1 && bi !== -1) return ai - bi;
        if (ai !== -1) return -1;
        if (bi !== -1) return 1;
        return (a.order ?? 100) - (b.order ?? 100);
      });
  });

  const activeWidgets = computed<DesktopWidgetInstance[]>(() =>
    widgets.value.filter((w) => isPluginEnabled(w.pluginId))
  );

  function persistLocal() {
    try {
      const isAuth = authStore.isLoggedIn;
      localStorage.setItem(isAuth ? AUTH_LAYOUT_KEY : GUEST_LAYOUT_KEY, JSON.stringify(widgets.value));
      localStorage.setItem(isAuth ? AUTH_ENABLED_KEY : GUEST_ENABLED_KEY, JSON.stringify(enabledOverrides.value));
    } catch {}
  }

  function cancelPendingSync() {
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
  }

  function scheduleRemoteSync() {
    if (!authStore.isLoggedIn) return;
    cancelPendingSync();
    syncTimer = setTimeout(() => {
      syncTimer = null;
      if (!authStore.isLoggedIn) return;
      settingsApi
        .save({
          desktop_layout: widgets.value,
          enabled_plugins: enabledOverrides.value,
        })
        .catch(() => {});
    }, 350);
  }

  watch(
    () => authStore.isLoggedIn,
    (logged) => {
      // 登录/退出切换时立即取消未发出同步并切换作用域缓存，彻底隔离访客本地布局与管理员云端布局
      cancelPendingSync();
      editMode.value = false;
      if (logged) {
        widgets.value = loadLocalLayout(true);
        enabledOverrides.value = loadLocalEnabledMap(true);
      } else {
        widgets.value = hasGuestLayoutOverride()
          ? loadLocalLayout(false)
          : lastRemoteWidgets
            ? lastRemoteWidgets.map((w) => ({ ...w, config: { ...w.config } }))
            : DEFAULT_DESKTOP_WIDGETS.map((w) => ({ ...w, config: { ...w.config } }));
        enabledOverrides.value = hasGuestEnabledOverride()
          ? loadLocalEnabledMap(false)
          : lastRemoteEnabled
            ? { ...lastRemoteEnabled }
            : {};
      }
    }
  );

  function setPluginEnabled(pluginId: string, enabled: boolean) {
    enabledOverrides.value = { ...enabledOverrides.value, [pluginId]: enabled };
    const plugin = getPluginById(pluginId);
    const siteStore = useSiteStore();
    const authStore = useAuthStore();
    const settingKey = plugin?.capabilities.app?.enableSettingKey;
    if (settingKey && authStore.isLoggedIn) {
      const apiKeyMap: Record<string, string> = {
        enableAi: 'enable_ai',
        enableNotes: 'enable_notes',
        enableSnippets: 'enable_snippets',
        enableImgbed: 'enable_imgbed',
        enableOpenlist: 'enable_openlist',
        enableReminders: 'enable_reminders',
        enableClipboard: 'enable_clipboard',
      };
      (siteStore as any)[settingKey] = enabled;
      try {
        localStorage.setItem(`zl_${apiKeyMap[settingKey]}`, String(enabled));
      } catch {}
      settingsApi.save({ [apiKeyMap[settingKey]]: enabled }).catch(() => {});
    }
    persistLocal();
    scheduleRemoteSync();
  }

  function addWidget(pluginId: string, size?: WidgetSize, config?: Record<string, any>): DesktopWidgetInstance | null {
    const plugin = getPluginById(pluginId);
    if (!plugin?.capabilities.widget) return null;
    if (!isPluginEnabled(pluginId)) {
      setPluginEnabled(pluginId, true);
    }
    if (!plugin.capabilities.widget.allowMultiple) {
      const existing = widgets.value.find((w) => w.pluginId === pluginId);
      if (existing) return existing;
    }
    const instance: DesktopWidgetInstance = {
      id: `w-${pluginId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      pluginId,
      size: size || plugin.capabilities.widget.defaultSize,
      config: {
        ...(plugin.capabilities.widget.defaultConfig || {}),
        ...(config || {}),
      },
    };
    widgets.value = [...widgets.value, instance];
    persistLocal();
    scheduleRemoteSync();
    return instance;
  }

  function removeWidget(instanceId: string) {
    widgets.value = widgets.value.filter((w) => w.id !== instanceId);
    persistLocal();
    scheduleRemoteSync();
  }

  function resizeWidget(instanceId: string, size: WidgetSize) {
    widgets.value = widgets.value.map((w) => (w.id === instanceId ? { ...w, size } : w));
    persistLocal();
    scheduleRemoteSync();
  }

  function updateWidgetConfig(instanceId: string, patch: Record<string, any>) {
    widgets.value = widgets.value.map((w) =>
      w.id === instanceId ? { ...w, config: { ...w.config, ...patch } } : w
    );
    persistLocal();
    scheduleRemoteSync();
  }

  function reorderWidgets(nextList: DesktopWidgetInstance[]) {
    widgets.value = nextList;
    persistLocal();
    scheduleRemoteSync();
  }

  function resetDefaultLayout() {
    widgets.value = DEFAULT_DESKTOP_WIDGETS.map((w) => ({ ...w, config: { ...w.config } }));
    persistLocal();
    scheduleRemoteSync();
  }

  function applyRemotePayload(settings: Record<string, any> | null | undefined) {
    if (!settings) return;
    let parsedWidgets: DesktopWidgetInstance[] | null = null;
    let parsedEnabled: Record<string, boolean> | null = null;
    if (typeof settings.desktop_layout === 'string' && settings.desktop_layout.trim()) {
      parsedWidgets = normalizeLayout(settings.desktop_layout);
      if (parsedWidgets !== null) lastRemoteWidgets = parsedWidgets;
    }
    if (typeof settings.enabled_plugins === 'string' && settings.enabled_plugins.trim()) {
      try {
        const parsed = JSON.parse(settings.enabled_plugins);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedEnabled = parsed;
          lastRemoteEnabled = parsed;
        }
      } catch {}
    }

    if (authStore.isLoggedIn) {
      // 登录用户：云端布局为权威来源
      cancelPendingSync();
      if (parsedWidgets !== null) widgets.value = parsedWidgets;
      if (parsedEnabled !== null) enabledOverrides.value = parsedEnabled;
      persistLocal();
      return;
    }

    // 未登录访客：仅在访客尚未本地自定义时借用站点初始布局，已自定义则绝不覆盖
    if (parsedWidgets !== null && !hasGuestLayoutOverride()) {
      widgets.value = parsedWidgets;
    }
    if (parsedEnabled !== null && !hasGuestEnabledOverride()) {
      enabledOverrides.value = parsedEnabled;
    }
  }

  function autoArrangeWidgets() {
    const sizeRank: Record<string, number> = {
      full: 0,
      '8x1': 1,
      '6x1': 2,
      '4x1': 3,
      '4x2': 4,
      '2x2': 5,
      '2x1': 6,
      '1x1': 7,
    };
    const isTopBar = (pid: string) => pid === 'desktop-clock' || pid === 'desktop-search';
    const topItems = widgets.value.filter((w) => isTopBar(w.pluginId));
    const restItems = widgets.value
      .filter((w) => !isTopBar(w.pluginId))
      .sort((a, b) => (sizeRank[a.size] ?? 9) - (sizeRank[b.size] ?? 9));
    reorderWidgets([...topItems, ...restItems]);
  }

  const editMode = ref(false);
  function setEditMode(val: boolean) {
    editMode.value = val;
  }
  function toggleEditMode() {
    editMode.value = !editMode.value;
  }

  return {
    editMode,
    setEditMode,
    toggleEditMode,
    widgets,
    activeWidgets,
    enabledOverrides,
    allPlugins,
    widgetPlugins,
    appPlugins,
    enabledAppPlugins,
    isPluginEnabled,
    setPluginEnabled,
    addWidget,
    removeWidget,
    resizeWidget,
    updateWidgetConfig,
    reorderWidgets,
    autoArrangeWidgets,
    resetDefaultLayout,
    applyRemotePayload,
  };
});
