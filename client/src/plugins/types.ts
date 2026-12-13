import type { Component } from 'vue';

export type WidgetSize = '1x1' | '2x1' | '4x1' | '6x1' | '8x1' | '2x2' | '4x2' | 'full';

export type PluginCategory = 'workspace' | 'productivity' | 'utility' | 'media';

export interface PluginConfigOption {
  label: string;
  value: string;
}

export interface PluginConfigField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'date' | 'number' | 'select' | 'switch';
  placeholder?: string;
  options?: PluginConfigOption[];
  min?: number;
  max?: number;
}

export interface PluginWidgetCapability {
  /** Lazy component loader for the homepage bento widget */
  component: () => Promise<any>;
  /** Supported grid sizes */
  sizes: WidgetSize[];
  defaultSize: WidgetSize;
  /** Default configuration for newly added instances */
  defaultConfig?: Record<string, any>;
  /** Auto-rendered configuration fields in widget settings dialog */
  configSchema?: PluginConfigField[];
  /** Allow placing multiple instances of this widget on the desktop */
  allowMultiple?: boolean;
  /** Whether the widget shows meaningful data only when logged in (still renders a clean prompt for guests) */
  requiresAuth?: boolean;
}

export interface PluginAppCapability {
  /** App view identifier used by MainLayout & router */
  viewId: string;
  /** URL route path, e.g. '/notes' (optional for drop-in custom plugins) */
  route?: string;
  /** Lazy component loader for drop-in plugin app windows (auto-mounted by MainLayout) */
  component?: () => Promise<any>;
  /** Keyboard shortcut digit (Cmd/Ctrl + N) */
  shortcut?: string;
  /** Maps to legacy siteStore boolean flag for backward compatibility */
  enableSettingKey?:
    | 'enableAi'
    | 'enableNotes'
    | 'enableSnippets'
    | 'enableImgbed'
    | 'enableOpenlist'
    | 'enableReminders'
    | 'enableClipboard';
  requiresAuth?: boolean;
  canGuestAccess?: (siteStore: any) => boolean;
}

export interface ZenPluginManifest {
  id: string;
  name: string;
  description: string;
  category: PluginCategory;
  version: string;
  icon: Component;
  /** Restrained accent color */
  accentColor: string;
  /** Rich iOS-style squircle background gradient for 1x1 icons & plugin headers */
  iconBg?: string;
  /** Optional short label / emoji rendered inside squircle icon for uploaded sandbox plugins */
  iconText?: string;
  /** Author display name for third-party plugins */
  author?: string;
  /** Declared sandbox permissions (e.g. 'storage', 'toast', 'network', 'clipboard') */
  permissions?: Array<'storage' | 'toast' | 'network' | 'clipboard'>;
  /** Whitelisted HTTPS domains when 'network' permission is declared */
  allowedDomains?: string[];
  /** Marks plugins running inside isolated iframe sandboxes */
  sandboxed?: boolean;
  order?: number;
  builtin?: boolean;
  defaultEnabled?: boolean;
  capabilities: {
    widget?: PluginWidgetCapability;
    app?: PluginAppCapability;
  };
}

export interface DesktopWidgetInstance {
  id: string;
  pluginId: string;
  size: WidgetSize;
  config: Record<string, any>;
}

export function definePlugin(manifest: ZenPluginManifest): ZenPluginManifest {
  return {
    builtin: true,
    defaultEnabled: true,
    order: 100,
    ...manifest,
  };
}
