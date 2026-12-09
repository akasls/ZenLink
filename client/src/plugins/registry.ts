import { shallowReactive } from 'vue';
import type { ZenPluginManifest } from './types';

const pluginMap = shallowReactive(new Map<string, ZenPluginManifest>());

/**
 * Register a plugin into the ZenLink runtime registry.
 * Future features can register statically via `client/src/plugins/builtin/<id>/index.ts`
 * or dynamically at runtime via `registerPlugin()`.
 */
export function registerPlugin(manifest: ZenPluginManifest): void {
  if (!manifest?.id) return;
  pluginMap.set(manifest.id, manifest);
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
