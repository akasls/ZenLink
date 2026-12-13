import { defineComponent, h } from 'vue';
import { Puzzle } from 'lucide-vue-next';
import { pluginsApi, type RemoteCustomPluginMeta } from '@/api';
import { registerPlugin, unregisterPlugin } from './registry';
import SandboxedPluginFrame from '@/components/desktop/SandboxedPluginFrame.vue';
import type { ZenPluginManifest, WidgetSize } from './types';

function createSandboxedComponent(meta: RemoteCustomPluginMeta, mode: 'widget' | 'app') {
  return defineComponent({
    name: `SandboxedPlugin_${meta.id}_${mode}`,
    props: {
      size: { type: String, default: meta.widgetDefaultSize },
      config: { type: Object, default: () => ({}) },
      active: { type: Boolean, default: true },
    },
    emits: ['openApp'],
    setup(props, { emit }) {
      return () =>
        h(SandboxedPluginFrame, {
          pluginId: meta.id,
          mode,
          size: props.size,
          version: `${meta.version}-${meta.updatedAt || ''}`,
          permissions: meta.permissions,
          config: props.config,
          onOpenApp: (viewId: string) => emit('openApp', viewId),
        });
    },
  });
}

export function toSandboxedManifest(meta: RemoteCustomPluginMeta): ZenPluginManifest {
  const sizes: WidgetSize[] =
    Array.isArray(meta.widgetSizes) && meta.widgetSizes.length > 0
      ? meta.widgetSizes
      : ['2x2'];
  const defaultSize: WidgetSize = sizes.includes(meta.widgetDefaultSize)
    ? meta.widgetDefaultSize
    : sizes[0];

  return {
    id: meta.id,
    name: meta.name,
    description: meta.description || '第三方沙箱插件',
    category: meta.category || 'utility',
    version: meta.version || '1.0.0',
    icon: Puzzle,
    accentColor: meta.accentColor || '#6366f1',
    iconBg: meta.iconBg || 'linear-gradient(135deg, #6366f1 0%, #4f46e5 100%)',
    iconText: meta.iconText || meta.name.slice(0, 1),
    author: meta.author || '',
    permissions: meta.permissions || ['storage', 'toast'],
    allowedDomains: meta.allowedDomains || [],
    builtin: false,
    sandboxed: true,
    defaultEnabled: true,
    order: 500,
    capabilities: {
      ...(meta.hasWidget
        ? {
            widget: {
              component: async () => ({ default: createSandboxedComponent(meta, 'widget') }),
              sizes,
              defaultSize,
              defaultConfig: meta.widgetDefaultConfig || {},
              configSchema: meta.widgetConfigSchema || [],
              allowMultiple: false,
            },
          }
        : {}),
      ...(meta.hasApp
        ? {
            app: {
              viewId: meta.id,
              requiresAuth: false,
              component: async () => ({ default: createSandboxedComponent(meta, 'app') }),
            },
          }
        : {}),
    },
  };
}

export function registerRemoteCustomPlugin(meta: RemoteCustomPluginMeta): ZenPluginManifest {
  const manifest = toSandboxedManifest(meta);
  registerPlugin(manifest);
  return manifest;
}

export function removeRemoteCustomPlugin(id: string): void {
  unregisterPlugin(id);
  try {
    window.localStorage.removeItem(`zenlink_sandbox_plugin:${id}`);
  } catch {}
}

let loadedOnce = false;

export function hydrateRemoteCustomPlugins(list: RemoteCustomPluginMeta[]): void {
  loadedOnce = true;
  for (const meta of list || []) {
    registerRemoteCustomPlugin(meta);
  }
}

export async function loadRemoteCustomPlugins(force = false): Promise<RemoteCustomPluginMeta[]> {
  if (loadedOnce && !force) return [];
  loadedOnce = true;
  try {
    const { data } = await pluginsApi.list();
    const list = data?.plugins || [];
    for (const meta of list) {
      registerRemoteCustomPlugin(meta);
    }
    return list;
  } catch {
    loadedOnce = false;
    return [];
  }
}

export function createStarterPluginTemplate(): Record<string, any> {
  return {
    schemaVersion: 1,
    id: 'hello-counter',
    name: '计数小助手',
    description: '示例沙箱插件：演示独立隔离运行、主题自适应与本地隔离存储',
    version: '1.0.0',
    author: 'ZenLink Developer',
    category: 'utility',
    accentColor: '#10b981',
    iconBg: 'linear-gradient(135deg, #34d399 0%, #059669 100%)',
    iconText: '计',
    permissions: ['storage', 'toast'],
    widget: {
      sizes: ['2x1', '2x2'],
      defaultSize: '2x2',
      html: `<div class="wrap">
  <div class="head">
    <span class="title">计数小助手</span>
    <button id="openBtn" class="link">展开</button>
  </div>
  <div id="num" class="num">0</div>
  <div class="ops">
    <button id="subBtn" class="btn">-1</button>
    <button id="addBtn" class="btn primary">+1</button>
  </div>
</div>`,
      css: `.wrap{height:100%;padding:14px;display:flex;flex-direction:column;justify-content:space-between}
.head{display:flex;align-items:center;justify-content:space-between}
.title{font-size:12px;font-weight:600}
.link{border:0;background:transparent;color:var(--zen-primary);font-size:11px;cursor:pointer}
.num{font-size:34px;font-weight:700;text-align:center;font-variant-numeric:tabular-nums}
.ops{display:flex;gap:8px}
.btn{flex:1;height:30px;border-radius:10px;border:1px solid var(--zen-border);background:var(--zen-card);color:var(--zen-fg);font-size:12px;font-weight:600;cursor:pointer}
.btn.primary{background:var(--zen-primary);color:#fff;border-color:transparent}`,
      js: `var count = 0;
var numEl = document.getElementById('num');
function render(){ numEl.textContent = String(count); }
ZenLink.storage.get('count').then(function(v){ if (typeof v === 'number') { count = v; render(); } });
document.getElementById('addBtn').onclick = function(){ count++; render(); ZenLink.storage.set('count', count); };
document.getElementById('subBtn').onclick = function(){ count--; render(); ZenLink.storage.set('count', count); };
document.getElementById('openBtn').onclick = function(){ ZenLink.openApp(); };`,
    },
    app: {
      html: `<div class="app">
  <h2>计数小助手（沙箱运行中）</h2>
  <p class="desc">本插件运行在独立无 Cookie / 无同源权限的浏览器沙箱中，数据仅写入插件专属命名空间。</p>
  <div class="panel">
    <div id="val" class="big">0</div>
    <div class="row">
      <button id="dec" class="btn">减 1</button>
      <button id="inc" class="btn primary">加 1</button>
      <button id="rst" class="btn">归零</button>
    </div>
  </div>
</div>`,
      css: `.app{padding:24px;max-width:480px}
h2{margin:0 0 6px;font-size:16px}
.desc{margin:0 0 20px;font-size:12px;color:var(--zen-muted)}
.panel{padding:24px;border-radius:16px;border:1px solid var(--zen-border);background:var(--zen-card);text-align:center}
.big{font-size:52px;font-weight:700;margin-bottom:18px;font-variant-numeric:tabular-nums}
.row{display:flex;gap:10px;justify-content:center}
.btn{padding:8px 18px;border-radius:10px;border:1px solid var(--zen-border);background:transparent;color:var(--zen-fg);font-size:13px;cursor:pointer}
.btn.primary{background:var(--zen-primary);color:#fff;border-color:transparent}`,
      js: `var val = 0;
var el = document.getElementById('val');
function sync(){ el.textContent = String(val); ZenLink.storage.set('count', val); }
ZenLink.storage.get('count').then(function(v){ if (typeof v === 'number') { val = v; el.textContent = String(val); } });
document.getElementById('inc').onclick = function(){ val++; sync(); };
document.getElementById('dec').onclick = function(){ val--; sync(); };
document.getElementById('rst').onclick = function(){ val = 0; sync(); ZenLink.toast('计数器已归零', 'success'); };`,
    },
  };
}
