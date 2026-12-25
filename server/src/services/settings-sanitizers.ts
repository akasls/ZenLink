const DANGEROUS_SVG_PATTERNS = [
  /<\s*script\b/i,
  /<\s*foreignobject\b/i,
  /<\s*iframe\b/i,
  /<\s*object\b/i,
  /<\s*embed\b/i,
  /<\s*applet\b/i,
  /<\s*meta\b/i,
  /<\s*link\b/i,
  /<\s*base\b/i,
  /<\s*animate\b/i,
  /<\s*set\b/i,
  /<!\s*(?:entity|doctype)\b/i,
  /\bon[a-z0-9_-]+\s*=/i,
  /(?:javascript|vbscript)\s*:/i,
  /data\s*:\s*(?:text\/html|image\/svg\+xml)/i,
];

export function isSafeSvgDataUrl(val: string): boolean {
  const m = val.match(/^data:image\/svg\+xml;base64,([a-z0-9+/=]+)$/i);
  if (!m) return false;
  const b64 = m[1];
  if (b64.length === 0 || b64.length > 256 * 1024 || b64.length % 4 !== 0) return false;
  let decoded = '';
  try {
    decoded = Buffer.from(b64, 'base64').toString('utf8');
  } catch {
    return false;
  }
  if (!decoded || decoded.includes('\0') || !/<\s*svg[\s>]/i.test(decoded)) return false;
  for (const re of DANGEROUS_SVG_PATTERNS) {
    if (re.test(decoded)) return false;
  }
  return true;
}

export function isSafeImageSettingUrl(val: string): boolean {
  const v = val.trim();
  if (!v) return true;
  if (/[\x00-\x1f\x7f"'<>\\)]/.test(v)) return false;
  if (v.startsWith('/') && !v.startsWith('//')) return true;
  if (/^https?:\/\//i.test(v)) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=]+$/i.test(v)) {
    return true;
  }
  if (/^data:image\/svg\+xml;base64,/i.test(v)) {
    return isSafeSvgDataUrl(v);
  }
  return false;
}

export const ALLOWED_SIDEBAR_MODULES = [
  'home',
  'ai',
  'notes',
  'snippets',
  'imgbed',
  'openlist',
  'reminders',
  'clipboard',
] as const;
export const DEFAULT_SIDEBAR_ORDER = JSON.stringify(ALLOWED_SIDEBAR_MODULES);

export const DEFAULT_SEARCH_ENGINES = [
  { id: 'google', name: '谷歌', url: 'https://www.google.com/search?q=' },
  { id: 'bing', name: '必应', url: 'https://cn.bing.com/search?q=' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/search?q=' },
];
export const DEFAULT_SEARCH_ENGINES_JSON = JSON.stringify(DEFAULT_SEARCH_ENGINES);

export function isValidSearchEngineUrl(raw: string): boolean {
  const v = raw.trim();
  if (!v || v.length > 500 || /[\x00-\x1f\x7f"'<>\\]/.test(v) || !/^https?:\/\//i.test(v)) return false;
  try {
    const parsed = new URL(v.replace(/\{q\}/g, 'test'));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizeSearchEngines(raw: unknown): string | null {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
      else return null;
    } catch {
      return null;
    }
  } else {
    return null;
  }
  if (list.length === 0 || list.length > 10) return null;
  const seen = new Set<string>();
  const clean: Array<{ id: string; name: string; url: string }> = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') return null;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const url = typeof obj.url === 'string' ? obj.url.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id) || seen.has(id)) return null;
    if (!name || name.length > 20) return null;
    if (!isValidSearchEngineUrl(url)) return null;
    seen.add(id);
    clean.push({ id, name, url });
  }
  return clean.length > 0 ? JSON.stringify(clean) : null;
}

export function sanitizeSidebarModuleOrder(raw: unknown): string | null {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
      else return null;
    } catch {
      return null;
    }
  } else {
    return null;
  }
  const allowedSet = new Set<string>(ALLOWED_SIDEBAR_MODULES);
  const deduped: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && allowedSet.has(item) && !deduped.includes(item)) {
      deduped.push(item);
    }
  }
  for (const m of ALLOWED_SIDEBAR_MODULES) {
    if (!deduped.includes(m)) deduped.push(m);
  }
  return JSON.stringify(deduped);
}

export const DEFAULT_WALLPAPER_CONFIG = {
  mode: 'preset',
  presetId: 'alpine-dawn',
  bingIndex: 0,
  customUrl: '',
  solidColor: '#111318',
  blur: 0,
  overlayOpacity: 16,
  rotationMode: 'fixed',
  rotationIntervalMinutes: 30,
  rotationSource: 'all',
  adaptiveColor: false,
  appearanceMode: 'auto',
  accentColor: '#3b82f6',
  widgetRadius: 'standard',
  glassOpacity: 94,
  fontScale: 'md',
  iconStyle: 'squircle',
  widgetTheme: 'glass',
  clockEnabled: true,
  clockShowSeconds: false,
  clock24h: true,
  clockShowDate: true,
  clockStyle: 'classic',
  clockSize: 'md',
  searchStyle: 'rounded',
  searchWidth: 'normal',
  homeBookmarkStyle: 'icons',
  showWidgets: true,
};
export const DEFAULT_WALLPAPER_CONFIG_JSON = JSON.stringify(DEFAULT_WALLPAPER_CONFIG);

export function sanitizeWallpaperConfig(raw: unknown): string | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    if (raw.length > 8192) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;

  const mode = ['preset', 'bing', 'custom_url', 'uploaded', 'solid'].includes(String(obj.mode || ''))
    ? String(obj.mode)
    : DEFAULT_WALLPAPER_CONFIG.mode;
  const presetId = typeof obj.presetId === 'string' && /^[a-z0-9_-]{1,40}$/i.test(obj.presetId)
    ? obj.presetId
    : DEFAULT_WALLPAPER_CONFIG.presetId;
  const bingIdxNum = Number(obj.bingIndex);
  const bingIndex = Number.isInteger(bingIdxNum) && bingIdxNum >= 0 && bingIdxNum <= 7 ? bingIdxNum : 0;
  const customUrlRaw = typeof obj.customUrl === 'string' ? obj.customUrl.trim() : '';
  if (customUrlRaw && (customUrlRaw.length > 2048 || !isSafeImageSettingUrl(customUrlRaw))) {
    return null;
  }
  const solidColorRaw = typeof obj.solidColor === 'string' ? obj.solidColor.trim() : DEFAULT_WALLPAPER_CONFIG.solidColor;
  const solidColor = /^#[0-9a-fA-F]{3,8}$/.test(solidColorRaw) ? solidColorRaw : DEFAULT_WALLPAPER_CONFIG.solidColor;
  const blurNum = Number(obj.blur);
  const blur = Number.isFinite(blurNum) ? Math.min(32, Math.max(0, Math.round(blurNum))) : DEFAULT_WALLPAPER_CONFIG.blur;
  const opacityNum = Number(obj.overlayOpacity);
  const overlayOpacity = Number.isFinite(opacityNum) ? Math.min(85, Math.max(0, Math.round(opacityNum))) : DEFAULT_WALLPAPER_CONFIG.overlayOpacity;
  const rotationMode = ['fixed', 'random_on_load', 'interval'].includes(String(obj.rotationMode || ''))
    ? String(obj.rotationMode)
    : DEFAULT_WALLPAPER_CONFIG.rotationMode;
  const rotIntervalNum = Number(obj.rotationIntervalMinutes);
  const rotationIntervalMinutes = [5, 15, 30, 60, 1440].includes(rotIntervalNum)
    ? rotIntervalNum
    : DEFAULT_WALLPAPER_CONFIG.rotationIntervalMinutes;
  const rotationSource = ['all', 'bing', 'presets'].includes(String(obj.rotationSource || ''))
    ? String(obj.rotationSource)
    : DEFAULT_WALLPAPER_CONFIG.rotationSource;
  const clockStyle = ['classic', 'editorial', 'mono', 'split'].includes(String(obj.clockStyle || ''))
    ? String(obj.clockStyle)
    : DEFAULT_WALLPAPER_CONFIG.clockStyle;
  const clockSize = ['sm', 'md', 'lg'].includes(String(obj.clockSize || ''))
    ? String(obj.clockSize)
    : DEFAULT_WALLPAPER_CONFIG.clockSize;
  const searchStyle = ['pill', 'rounded', 'minimal'].includes(String(obj.searchStyle || ''))
    ? String(obj.searchStyle)
    : DEFAULT_WALLPAPER_CONFIG.searchStyle;
  const searchWidth = ['compact', 'normal', 'wide'].includes(String(obj.searchWidth || ''))
    ? String(obj.searchWidth)
    : DEFAULT_WALLPAPER_CONFIG.searchWidth;
  const homeBookmarkStyle = ['icons', 'cards', 'compact', 'list'].includes(String(obj.homeBookmarkStyle || ''))
    ? String(obj.homeBookmarkStyle)
    : DEFAULT_WALLPAPER_CONFIG.homeBookmarkStyle;
  const appearanceMode = ['auto', 'light', 'dark'].includes(String(obj.appearanceMode || ''))
    ? String(obj.appearanceMode)
    : DEFAULT_WALLPAPER_CONFIG.appearanceMode;
  const accentColorRaw = typeof obj.accentColor === 'string' ? obj.accentColor.trim() : '';
  const accentColor = /^#[0-9a-fA-F]{6}$/.test(accentColorRaw)
    ? accentColorRaw
    : DEFAULT_WALLPAPER_CONFIG.accentColor;
  const widgetRadius = ['compact', 'standard', 'soft'].includes(String(obj.widgetRadius || ''))
    ? String(obj.widgetRadius)
    : DEFAULT_WALLPAPER_CONFIG.widgetRadius;
  const glassOpacityNum = Number(obj.glassOpacity);
  const glassOpacity = Number.isFinite(glassOpacityNum)
    ? Math.min(100, Math.max(60, Math.round(glassOpacityNum)))
    : DEFAULT_WALLPAPER_CONFIG.glassOpacity;
  const fontScale = ['sm', 'md', 'lg'].includes(String(obj.fontScale || ''))
    ? String(obj.fontScale)
    : DEFAULT_WALLPAPER_CONFIG.fontScale;
  const iconStyle = ['squircle', 'rounded', 'circle', 'glass'].includes(String(obj.iconStyle || ''))
    ? String(obj.iconStyle)
    : DEFAULT_WALLPAPER_CONFIG.iconStyle;
  const widgetTheme = ['glass', 'solid', 'outline', 'translucent'].includes(String(obj.widgetTheme || ''))
    ? String(obj.widgetTheme)
    : DEFAULT_WALLPAPER_CONFIG.widgetTheme;

  return JSON.stringify({
    mode,
    presetId,
    bingIndex,
    customUrl: customUrlRaw,
    solidColor,
    blur,
    overlayOpacity,
    rotationMode,
    rotationIntervalMinutes,
    rotationSource,
    adaptiveColor: Boolean(obj.adaptiveColor),
    appearanceMode,
    accentColor,
    widgetRadius,
    glassOpacity,
    fontScale,
    iconStyle,
    widgetTheme,
    clockEnabled: obj.clockEnabled !== false,
    clockShowSeconds: Boolean(obj.clockShowSeconds),
    clock24h: obj.clock24h !== false,
    clockShowDate: obj.clockShowDate !== false,
    clockStyle,
    clockSize,
    searchStyle,
    searchWidth,
    homeBookmarkStyle,
    showWidgets: obj.showWidgets !== false,
  });
}

export function sanitizeDesktopLayout(raw: unknown): string | null {
  let list: unknown[] | null = null;
  if (typeof raw === 'string') {
    if (raw.length > 32768) return null;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return null;
    }
  } else if (Array.isArray(raw)) {
    list = raw;
  }
  if (!list || list.length > 36) return null;

  const allowedSizes = new Set(['1x1', '2x1', '4x1', '2x2', '4x2', 'full']);
  const seenIds = new Set<string>();
  const clean: Array<{ id: string; pluginId: string; size: string; config: Record<string, unknown> }> = [];

  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const pluginId = typeof obj.pluginId === 'string' ? obj.pluginId.trim() : '';
    const size = typeof obj.size === 'string' && allowedSizes.has(obj.size) ? obj.size : '2x2';
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(id) || seenIds.has(id)) continue;
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(pluginId)) continue;
    seenIds.add(id);

    const safeConfig: Record<string, unknown> = {};
    if (obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)) {
      const entries = Object.entries(obj.config as Record<string, unknown>).slice(0, 20);
      for (const [k, v] of entries) {
        if (!/^[a-zA-Z0-9_-]{1,32}$/.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (typeof v === 'string') safeConfig[k] = v.slice(0, 8000);
        else if (typeof v === 'number' && Number.isFinite(v)) safeConfig[k] = v;
        else if (typeof v === 'boolean') safeConfig[k] = v;
        else if (Array.isArray(v)) {
          safeConfig[k] = v
            .slice(0, 16)
            .filter((x) => typeof x === 'string' || typeof x === 'number')
            .map((x) => (typeof x === 'string' ? x.slice(0, 120) : x));
        }
      }
    }
    clean.push({ id, pluginId, size, config: safeConfig });
  }
  return JSON.stringify(clean);
}

export function sanitizeEnabledPlugins(raw: unknown): string | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    if (raw.length > 4096) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;

  const clean: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(obj).slice(0, 64)) {
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    clean[k] = Boolean(v);
  }
  return JSON.stringify(clean);
}

/** 公开下发给前端（/api/settings 与 /api/bootstrap 共用）的系统配置白名单 */
export const PUBLIC_SETTING_KEYS = new Set([
  'site_name',
  'site_desc',
  'site_logo',
  'default_engine',
  'search_engines',
  'search_bg_mode',
  'search_bg_image',
  'theme_primary_color',
  'enable_ai',
  'enable_notes',
  'enable_snippets',
  'enable_imgbed',
  'enable_openlist',
  'enable_reminders',
  'enable_clipboard',
  'public_imgbed_enabled',
  'openlist_public_enabled',
  'ytmusic_public_enabled',
  'cinema_public_enabled',
  'sidebar_module_order',
  'trash_retention_days',
  'bookmark_view_mode',
  'imgbed_webp_enabled',
  'imgbed_webp_quality',
  'imgbed_webp_max_dimension',
  'preferred_login_method',
  'wallpaper_config',
  'desktop_layout',
  'enabled_plugins',
]);

/** 统一组装公开配置对象，确保 /api/settings 与 /api/bootstrap 零漂移 */
export function buildPublicSettingsMap(
  rows: Array<{ key: string; value: string }>
): Record<string, string> {
  const settings: Record<string, string> = {
    site_name: 'ZenLink',
    site_desc: '简洁高效的个人网址导航与知识工作台',
    site_logo: '',
    default_engine: 'google',
    search_engines: DEFAULT_SEARCH_ENGINES_JSON,
    search_bg_mode: 'dynamic',
    search_bg_image: '',
    theme_primary_color: '#18181b',
    enable_ai: 'true',
    enable_notes: 'true',
    enable_snippets: 'true',
    enable_imgbed: 'true',
    enable_openlist: 'true',
    enable_reminders: 'true',
    enable_clipboard: 'true',
    public_imgbed_enabled: 'false',
    openlist_public_enabled: 'false',
    ytmusic_public_enabled: 'true',
    cinema_public_enabled: 'true',
    sidebar_module_order: DEFAULT_SIDEBAR_ORDER,
    trash_retention_days: '30',
    bookmark_view_mode: 'comfortable',
    imgbed_webp_enabled: 'true',
    imgbed_webp_quality: '0.85',
    imgbed_webp_max_dimension: '2048',
    preferred_login_method: 'password',
    wallpaper_config: DEFAULT_WALLPAPER_CONFIG_JSON,
    desktop_layout: '',
    enabled_plugins: '{}',
  };
  let tgLoginEnabled = false;
  for (const row of rows) {
    if (row.key === 'tg_login_enabled' && row.value === 'true') {
      tgLoginEnabled = true;
    }
    if (PUBLIC_SETTING_KEYS.has(row.key)) {
      settings[row.key] = row.value;
    }
  }
  settings.sidebar_module_order =
    sanitizeSidebarModuleOrder(settings.sidebar_module_order) || DEFAULT_SIDEBAR_ORDER;
  if (settings.preferred_login_method === 'telegram' && !tgLoginEnabled) {
    settings.preferred_login_method = 'password';
  }
  return settings;
}
