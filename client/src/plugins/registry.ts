import { shallowReactive, defineAsyncComponent, h, type Component } from 'vue';
import type { ZenPluginManifest } from './types';

const pluginMap = shallowReactive(new Map<string, ZenPluginManifest>());
const dynamicAppComponentCache = new Map<string, Component>();

/**
 * Register a plugin into the ZenLink runtime registry.
 * Future features can register statically via `client/src/plugins/builtin/<id>/index.ts`,
 * drop-in third-party plugins via `client/src/plugins/custom/<id>/index.ts`,
 * or dynamically at runtime via `registerPlugin()`.
 */
export function registerPlugin(manifest: ZenPluginManifest): void {
  if (!manifest?.id) return;
  pluginMap.set(manifest.id, manifest);
  const viewId = manifest.capabilities.app?.viewId;
  if (viewId && dynamicAppComponentCache.has(viewId)) {
    dynamicAppComponentCache.delete(viewId);
  }
}

export function unregisterPlugin(id: string): void {
  const existing = pluginMap.get(id);
  if (!existing) return;
  const viewId = existing.capabilities.app?.viewId;
  if (viewId) dynamicAppComponentCache.delete(viewId);
  pluginMap.delete(id);
}

// Auto-discover all built-in plugins under ./builtin/*/index.ts
const builtinModules = import.meta.glob<{ default?: ZenPluginManifest }>('./builtin/*/index.ts', {
  eager: true,
});

for (const mod of Object.values(builtinModules)) {
  if (mod?.default?.id) {
    registerPlugin(mod.default);
  }
}

// Auto-discover drop-in custom/third-party plugins under ./custom/*/index.ts
const customModules = import.meta.glob<{ default?: ZenPluginManifest }>('./custom/*/index.ts', {
  eager: true,
});

for (const mod of Object.values(customModules)) {
  if (mod?.default?.id) {
    registerPlugin({ builtin: false, ...mod.default });
  }
}

export function getAllPlugins(): ZenPluginManifest[] {
  return Array.from(pluginMap.values()).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function getPluginById(id: string): ZenPluginManifest | undefined {
  return pluginMap.get(id);
}

export function getWidgetPlugins(): ZenPluginManifest[] {
  return getAllPlugins().filter((p) => Boolean(p.capabilities.widget));
}

export function getAppPlugins(): ZenPluginManifest[] {
  return getAllPlugins().filter((p) => Boolean(p.capabilities.app));
}

export function getAppPluginByViewId(viewId: string): ZenPluginManifest | undefined {
  return getAppPlugins().find((p) => p.capabilities.app?.viewId === viewId);
}

/**
 * Plugins that declare their own `capabilities.app.component` loader and can be
 * mounted dynamically inside `PluginAppWindow` without modifying MainLayout.
 */
export function getDynamicAppPlugins(): ZenPluginManifest[] {
  return getAppPlugins().filter((p) => typeof p.capabilities.app?.component === 'function');
}

const AppLoadingFallback = {
  render: () =>
    h(
      'div',
      { class: 'flex-1 h-full w-full flex items-center justify-center p-8 text-xs text-muted-foreground animate-pulse' },
      '正在加载应用...'
    ),
};

const AppErrorFallback = {
  render: () =>
    h(
      'div',
      { class: 'flex-1 h-full w-full flex items-center justify-center p-8 text-xs text-destructive' },
      '应用加载失败，请刷新重试'
    ),
};

export function resolvePluginAppComponent(viewId: string): Component | null {
  const cached = dynamicAppComponentCache.get(viewId);
  if (cached) return cached;
  const loader = getAppPluginByViewId(viewId)?.capabilities.app?.component;
  if (!loader) return null;
  const asyncComp = defineAsyncComponent({
    loader,
    loadingComponent: AppLoadingFallback,
    errorComponent: AppErrorFallback,
    delay: 120,
  });
  dynamicAppComponentCache.set(viewId, asyncComp);
  return asyncComp;
}
