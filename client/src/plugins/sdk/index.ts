/**
 * ZenLink Plugin Development SDK
 *
 * Single entry point for building both built-in and third-party ZenLink plugins.
 * Import from `@/plugins/sdk` inside `client/src/plugins/custom/<your-plugin>/`.
 */

export {
  definePlugin,
  type WidgetSize,
  type PluginCategory,
  type PluginConfigOption,
  type PluginConfigField,
  type PluginWidgetCapability,
  type PluginAppCapability,
  type ZenPluginManifest,
  type DesktopWidgetInstance,
} from '../types';

export {
  registerPlugin,
  getAllPlugins,
  getPluginById,
  getWidgetPlugins,
  getAppPlugins,
  getAppPluginByViewId,
} from '../registry';

export { usePluginStorage } from './usePluginStorage';
export { useCopyFeedback } from './useCopyFeedback';
export { default as PluginAppShell, type PluginSidebarNavItem } from './PluginAppShell.vue';
export { default as PluginSuiteShell, type SuiteToolItem } from './PluginSuiteShell.vue';
export { default as PluginSubViewHeader } from './PluginSubViewHeader.vue';
export { default as PluginEmptyState } from './PluginEmptyState.vue';

export { toast } from '@/components/ui/sonner';
export { confirmBox } from '@/utils/confirm';
