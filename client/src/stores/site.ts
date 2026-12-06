import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { settingsApi, type PreferredLoginMethod } from '@/api';

// 清理历史残留的动态内联主题颜色变量与缓存，确保全量回归 Shadcn 原生规范
if (typeof document !== 'undefined') {
  const root = document.documentElement;
  root.style.removeProperty('--primary');
  root.style.removeProperty('--ring');
  root.style.removeProperty('--primary-foreground');
  root.style.removeProperty('--zl-primary');
  root.style.removeProperty('--zl-primary-rgb');
  root.style.removeProperty('--zl-primary-hover');
  root.style.removeProperty('--zl-primary-light');
  root.style.removeProperty('--zl-primary-glow');
  root.style.removeProperty('--zl-sidebar-active');
  root.style.removeProperty('--zl-accent');
  root.style.removeProperty('--zl-accent-text');
  try {
    localStorage.removeItem('zl_theme_primary_color');
  } catch {}
}

export interface SearchEngineItem {
  id: string;
  name: string;
  url: string;
}

export const DEFAULT_SEARCH_ENGINES: SearchEngineItem[] = [
  { id: 'google', name: '谷歌', url: 'https://www.google.com/search?q=' },
  { id: 'bing', name: '必应', url: 'https://cn.bing.com/search?q=' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/search?q=' },
];

export function isValidSearchEngineUrl(raw: string): boolean {
  const v = (raw || '').trim();
  if (!v || v.length > 500 || /[\r\n"'<>]/.test(v) || !/^https?:\/\//i.test(v)) return false;
  try {
    const parsed = new URL(v.replace(/\{q\}/g, 'test'));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeSearchEngines(raw: unknown): SearchEngineItem[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {}
  }
  const seen = new Set<string>();
  const out: SearchEngineItem[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id) || seen.has(id)) continue;
    if (!name || name.length > 20 || !isValidSearchEngineUrl(url)) continue;
    seen.add(id);
    out.push({ id, name, url });
    if (out.length >= 10) break;
  }
  return out.length > 0 ? out : DEFAULT_SEARCH_ENGINES.map((e) => ({ ...e }));
}

export type SidebarModuleKey = 'home' | 'ai' | 'notes' | 'imgbed' | 'reminders' | 'clipboard';
export const DEFAULT_SIDEBAR_MODULE_ORDER: SidebarModuleKey[] = [
  'home',
  'ai',
  'notes',
  'imgbed',
  'reminders',
  'clipboard',
];

function normalizeSidebarOrder(raw: unknown): SidebarModuleKey[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {}
  }
  const allowed = new Set<string>(DEFAULT_SIDEBAR_MODULE_ORDER);
  const out: SidebarModuleKey[] = [];
  for (const item of list) {
    if (typeof item === 'string' && allowed.has(item) && !out.includes(item as SidebarModuleKey)) {
      out.push(item as SidebarModuleKey);
    }
  }
  for (const m of DEFAULT_SIDEBAR_MODULE_ORDER) {
    if (!out.includes(m)) out.push(m);
  }
  return out;
}

export const useSiteStore = defineStore('site', () => {
  const siteName = ref(localStorage.getItem('zl_site_name') || 'ZenLink');
  const siteDesc = ref(localStorage.getItem('zl_site_desc') || '简洁高效的个人网址导航与知识工作台');
  const siteLogo = ref(localStorage.getItem('zl_site_logo') || '');
  const defaultEngine = ref(localStorage.getItem('zl_default_engine') || 'google');
  const searchEngines = ref<SearchEngineItem[]>(normalizeSearchEngines(localStorage.getItem('zl_search_engines')));
  const searchBgMode = ref<'dynamic' | 'custom_image'>((localStorage.getItem('zl_search_bg_mode') as any) || 'dynamic');
  const searchBgImage = ref(localStorage.getItem('zl_search_bg_image') || '');
  const enableAi = ref(localStorage.getItem('zl_enable_ai') !== 'false');
  const enableNotes = ref(localStorage.getItem('zl_enable_notes') !== 'false');
  const enableImgbed = ref(localStorage.getItem('zl_enable_imgbed') !== 'false');
  const enableReminders = ref(localStorage.getItem('zl_enable_reminders') !== 'false');
  const enableClipboard = ref(localStorage.getItem('zl_enable_clipboard') !== 'false');
  const sidebarModuleOrder = ref<SidebarModuleKey[]>(
    normalizeSidebarOrder(localStorage.getItem('zl_sidebar_module_order'))
  );
  const trashRetentionDays = ref<number>(
    Math.min(365, Math.max(1, Number(localStorage.getItem('zl_trash_retention_days')) || 30))
  );
  const rawPreferred = localStorage.getItem('zl_preferred_login_method');
  const preferredLoginMethod = ref<PreferredLoginMethod>(
    rawPreferred === 'passkey' || rawPreferred === 'telegram' ? rawPreferred : 'password'
  );

  function setPreferredLoginMethod(method: PreferredLoginMethod) {
    const clean: PreferredLoginMethod = method === 'passkey' || method === 'telegram' ? method : 'password';
    preferredLoginMethod.value = clean;
    localStorage.setItem('zl_preferred_login_method', clean);
  }

  function updateDocumentTitle() {
    if (typeof document === 'undefined') return;
    const name = siteName.value || 'ZenLink';
    const desc = siteDesc.value || '简洁高效的个人网址导航与知识工作台';
    document.title = `${name} · ${desc}`;

    // 同步更新 meta 标签
    const descMeta = document.querySelector('meta[name="description"]');
    if (descMeta) descMeta.setAttribute('content', `${name} - ${desc}`);

    const appNameMeta = document.querySelector('meta[name="application-name"]');
    if (appNameMeta) appNameMeta.setAttribute('content', name);

    const appleTitleMeta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitleMeta) appleTitleMeta.setAttribute('content', name);
  }

  function isSafeLogoUrl(url: string): boolean {
    const u = url.trim();
    if (!u) return false;
    if (/^https?:\/\//i.test(u)) return true;
    if (u.startsWith('/') && !u.startsWith('//')) return true;
    if (/^data:image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon);base64,/i.test(u)) return true;
    return false;
  }

  function updateFavicon() {
    if (typeof document === 'undefined') return;
    const rawLogo = (siteLogo.value || '').trim();
    const effectiveLogo = rawLogo && isSafeLogoUrl(rawLogo) ? rawLogo : '/favicon.svg';
    const isSvg = effectiveLogo.endsWith('.svg') || effectiveLogo.includes('image/svg');

    // 针对所有可能的 icon 与 apple-touch-icon 统一更新（清空自定义 Logo 时自动恢复默认 /favicon.svg）
    const iconLinks = document.querySelectorAll<HTMLLinkElement>(
      "link[rel*='icon'], link[rel*='apple-touch-icon']"
    );

    if (iconLinks.length > 0) {
      iconLinks.forEach((link) => {
        if (link.rel.includes('apple-touch-icon') && effectiveLogo === '/favicon.svg') {
          link.href = '/apple-touch-icon.png';
          link.removeAttribute('type');
          return;
        }
        link.href = effectiveLogo;
        if (isSvg) {
          link.type = 'image/svg+xml';
        } else {
          link.removeAttribute('type');
        }
      });
    } else {
      const link = document.createElement('link');
      link.rel = 'shortcut icon';
      link.href = effectiveLogo;
      document.head.appendChild(link);
    }
  }

  // 构造时立即同步更新 Title、Meta 与 Favicon
  updateDocumentTitle();
  updateFavicon();

  // 响应式联动监听
  watch([siteName, siteDesc], () => updateDocumentTitle());
  watch(siteLogo, () => updateFavicon());

  function setSiteLogo(logoUrl: string) {
    siteLogo.value = logoUrl;
    localStorage.setItem('zl_site_logo', logoUrl);
    updateFavicon();
  }

  async function fetchSettings() {
    try {
      const { data } = await settingsApi.get();
      if (data && data.settings) {
        if (data.settings.site_name) {
          siteName.value = data.settings.site_name;
          localStorage.setItem('zl_site_name', data.settings.site_name);
        }
        if (data.settings.site_desc) {
          siteDesc.value = data.settings.site_desc;
          localStorage.setItem('zl_site_desc', data.settings.site_desc);
        }
        if (data.settings.site_logo !== undefined) {
          setSiteLogo(data.settings.site_logo);
        }
        if (data.settings.default_engine) {
          defaultEngine.value = data.settings.default_engine;
          localStorage.setItem('zl_default_engine', data.settings.default_engine);
        }
        if (data.settings.search_engines !== undefined) {
          searchEngines.value = normalizeSearchEngines(data.settings.search_engines);
          localStorage.setItem('zl_search_engines', JSON.stringify(searchEngines.value));
        }
        if (data.settings.search_bg_mode) {
          searchBgMode.value = data.settings.search_bg_mode as any;
          localStorage.setItem('zl_search_bg_mode', data.settings.search_bg_mode);
        }
        if (data.settings.search_bg_image !== undefined) {
          searchBgImage.value = data.settings.search_bg_image;
          localStorage.setItem('zl_search_bg_image', data.settings.search_bg_image);
        }
        if (data.settings.enable_ai !== undefined) {
          enableAi.value = String(data.settings.enable_ai) !== 'false';
          localStorage.setItem('zl_enable_ai', String(enableAi.value));
        }
        if (data.settings.enable_notes !== undefined) {
          enableNotes.value = String(data.settings.enable_notes) !== 'false';
          localStorage.setItem('zl_enable_notes', String(enableNotes.value));
        }
        if (data.settings.enable_imgbed !== undefined) {
          enableImgbed.value = String(data.settings.enable_imgbed) !== 'false';
          localStorage.setItem('zl_enable_imgbed', String(enableImgbed.value));
        }
        if (data.settings.enable_reminders !== undefined) {
          enableReminders.value = String(data.settings.enable_reminders) !== 'false';
          localStorage.setItem('zl_enable_reminders', String(enableReminders.value));
        }
        if (data.settings.enable_clipboard !== undefined) {
          enableClipboard.value = String(data.settings.enable_clipboard) !== 'false';
          localStorage.setItem('zl_enable_clipboard', String(enableClipboard.value));
        }
        if (data.settings.sidebar_module_order !== undefined) {
          sidebarModuleOrder.value = normalizeSidebarOrder(data.settings.sidebar_module_order);
          localStorage.setItem('zl_sidebar_module_order', JSON.stringify(sidebarModuleOrder.value));
        }
        if (data.settings.trash_retention_days !== undefined) {
          const days = Number(data.settings.trash_retention_days);
          if (Number.isInteger(days) && days >= 1 && days <= 365) {
            trashRetentionDays.value = days;
            localStorage.setItem('zl_trash_retention_days', String(days));
          }
        }
        if (data.settings.preferred_login_method !== undefined) {
          const m = data.settings.preferred_login_method;
          setPreferredLoginMethod(m === 'passkey' || m === 'telegram' ? m : 'password');
        }
        updateDocumentTitle();
      }
    } catch {}
  }

  async function saveSettings(data: {
    site_name: string;
    site_desc: string;
    site_logo?: string;
    default_engine?: string;
    search_engines?: SearchEngineItem[];
    search_bg_mode?: string;
    search_bg_image?: string;
    enable_ai?: boolean;
    enable_notes?: boolean;
    enable_imgbed?: boolean;
    enable_reminders?: boolean;
    enable_clipboard?: boolean;
    sidebar_module_order?: SidebarModuleKey[];
    trash_retention_days?: number;
  }) {
    const engine = data.default_engine || defaultEngine.value || 'google';
    await settingsApi.save({ ...data, default_engine: engine });
    siteName.value = data.site_name;
    siteDesc.value = data.site_desc;
    defaultEngine.value = engine;
    localStorage.setItem('zl_site_name', data.site_name);
    localStorage.setItem('zl_site_desc', data.site_desc);
    localStorage.setItem('zl_default_engine', engine);

    if (data.site_logo !== undefined) {
      setSiteLogo(data.site_logo);
    }
    if (data.search_engines !== undefined) {
      searchEngines.value = normalizeSearchEngines(data.search_engines);
      localStorage.setItem('zl_search_engines', JSON.stringify(searchEngines.value));
    }
    if (data.search_bg_mode) {
      searchBgMode.value = data.search_bg_mode as any;
      localStorage.setItem('zl_search_bg_mode', data.search_bg_mode);
    }
    if (data.search_bg_image !== undefined) {
      searchBgImage.value = data.search_bg_image;
      localStorage.setItem('zl_search_bg_image', data.search_bg_image);
    }
    if (data.enable_ai !== undefined) {
      enableAi.value = data.enable_ai;
      localStorage.setItem('zl_enable_ai', String(data.enable_ai));
    }
    if (data.enable_notes !== undefined) {
      enableNotes.value = data.enable_notes;
      localStorage.setItem('zl_enable_notes', String(data.enable_notes));
    }
    if (data.enable_imgbed !== undefined) {
      enableImgbed.value = data.enable_imgbed;
      localStorage.setItem('zl_enable_imgbed', String(data.enable_imgbed));
    }
    if (data.enable_reminders !== undefined) {
      enableReminders.value = data.enable_reminders;
      localStorage.setItem('zl_enable_reminders', String(data.enable_reminders));
    }
    if (data.enable_clipboard !== undefined) {
      enableClipboard.value = data.enable_clipboard;
      localStorage.setItem('zl_enable_clipboard', String(data.enable_clipboard));
    }
    if (data.sidebar_module_order !== undefined) {
      sidebarModuleOrder.value = normalizeSidebarOrder(data.sidebar_module_order);
      localStorage.setItem('zl_sidebar_module_order', JSON.stringify(sidebarModuleOrder.value));
    }
    if (data.trash_retention_days !== undefined) {
      const days = Math.min(365, Math.max(1, Math.round(data.trash_retention_days)));
      trashRetentionDays.value = days;
      localStorage.setItem('zl_trash_retention_days', String(days));
    }

    updateDocumentTitle();
  }

  return {
    enableAi,
    enableNotes,
    enableImgbed,
    enableReminders,
    enableClipboard,
    sidebarModuleOrder,
    trashRetentionDays,
    preferredLoginMethod,
    setPreferredLoginMethod,
    siteName,
    siteDesc,
    siteLogo,
    defaultEngine,
    searchEngines,
    searchBgMode,
    searchBgImage,
    fetchSettings,
    saveSettings,
    setSiteLogo,
    updateDocumentTitle,
    updateFavicon,
  };
});
