import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import { isIP } from 'net';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { recordSystemLog } from '../services/system-log-service.js';
import { bumpCacheVersion } from '../utils/cache.js';
import { isSafeUrl, isForbiddenHostname, safeFetch, getBoundedResponseText } from '../services/meta-scraper.js';

const RESERVED_BUILTIN_IDS = new Set([
  'ai',
  'calculator',
  'clipboard',
  'clock-calendar',
  'countdown',
  'desktop-clock',
  'desktop-search',
  'imgbed',
  'notes',
  'openlist',
  'plugin-folder',
  'pomodoro',
  'quick-memo',
  'reminders',
  'settings',
  'snippets',
  'weather',
  'world-clock',
  'home',
  'admin',
  'plugins',
  'wallpapers',
]);

const MAX_PACKAGE_BYTES = 512 * 1024; // 512 KB
const MAX_PLUGIN_COUNT = 50;
const MAX_PLUGIN_STORAGE_BYTES = 256 * 1024; // 256 KB per plugin
const MAX_PROXY_RESPONSE_BYTES = 512 * 1024; // 512 KB

const ALLOWED_SIZES = ['1x1', '2x1', '2x2', '4x2'] as const;
const ALLOWED_CATEGORIES = ['workspace', 'productivity', 'utility', 'media'] as const;
const ALLOWED_PERMISSIONS = ['storage', 'toast', 'network', 'clipboard'] as const;

const SAFE_HEX_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_GRADIENT_RE = /^(?:#[0-9a-fA-F]{6}|linear-gradient\([0-9]{1,3}deg,\s*#[0-9a-fA-F]{6}\s+[0-9]{1,3}%,\s*#[0-9a-fA-F]{6}\s+[0-9]{1,3}%\))$/;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const SAFE_DOMAIN_RE = /^(?=.{3,120}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}$/;

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const STORAGE_KEY_RE = /^[a-zA-Z0-9._:-]{1,64}$/;

function sanitizePluginDefaultConfig(raw: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = Object.create(null);
  const entries = Object.entries(raw || {}).slice(0, 32);
  for (const [k, v] of entries) {
    if (!/^[a-zA-Z0-9_]{1,32}$/.test(k) || FORBIDDEN_PROTO_KEYS.has(k)) continue;
    if (typeof v === 'string') clean[k] = v.slice(0, 2000);
    else if (typeof v === 'number' && Number.isFinite(v)) clean[k] = v;
    else if (typeof v === 'boolean' || v === null) clean[k] = v;
  }
  return clean;
}

const configFieldSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_]{1,32}$/)
    .refine((k) => !FORBIDDEN_PROTO_KEYS.has(k), '配置键名不可使用保留关键字'),
  label: z.string().trim().min(1).max(32),
  type: z.enum(['text', 'textarea', 'number', 'select', 'switch']),
  placeholder: z.string().max(80).optional(),
  options: z
    .array(z.object({ label: z.string().max(32), value: z.string().max(64) }))
    .max(20)
    .optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});

const pluginCodePartSchema = z.object({
  html: z.string().max(200_000).default(''),
  css: z.string().max(64_000).default(''),
  js: z.string().max(200_000).default(''),
});

export const pluginPackageSchema = z
  .object({
    schemaVersion: z.number().int().min(1).max(1).optional().default(1),
    id: z
      .string()
      .trim()
      .regex(PLUGIN_ID_RE, '插件 ID 仅允许小写字母、数字与连字符（2~41 位，且以字母或数字开头）')
      .refine((id) => !RESERVED_BUILTIN_IDS.has(id), '插件 ID 与系统内置插件冲突，请更换'),
    name: z.string().trim().min(1, '请填写插件名称').max(40, '插件名称最多 40 字'),
    description: z.string().trim().max(160, '插件简介最多 160 字').optional().default(''),
    version: z
      .string()
      .trim()
      .regex(/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.]+)?$/, '版本号需符合语义化格式，例如 1.0.0')
      .optional()
      .default('1.0.0'),
    author: z.string().trim().max(40).optional().default(''),
    category: z.enum(ALLOWED_CATEGORIES).optional().default('utility'),
    accentColor: z.string().trim().regex(SAFE_HEX_RE, '主题色必须为 6 位十六进制颜色').optional().default('#6366f1'),
    iconBg: z
      .string()
      .trim()
      .refine((v) => !v || SAFE_GRADIENT_RE.test(v), '图标背景仅允许安全十六进制色或双色 linear-gradient')
      .optional()
      .default(''),
    iconText: z.string().trim().max(4).optional().default(''),
    permissions: z.array(z.enum(ALLOWED_PERMISSIONS)).max(4).optional().default(['storage', 'toast']),
    allowedDomains: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .regex(SAFE_DOMAIN_RE, '白名单域名格式无效，禁止使用 IP 或内网主机名')
          .refine(
            (d) => isIP(d) === 0 && !isForbiddenHostname(d),
            '禁止将 IP 或内网域名加入白名单'
          )
      )
      .max(5, '最多允许声明 5 个外部域名白名单')
      .optional()
      .default([]),
    widget: pluginCodePartSchema
      .extend({
        sizes: z.array(z.enum(ALLOWED_SIZES)).min(1).max(4).optional().default(['2x2']),
        defaultSize: z.enum(ALLOWED_SIZES).optional().default('2x2'),
        defaultConfig: z
          .record(z.string(), z.any())
          .optional()
          .default({})
          .transform((obj) => sanitizePluginDefaultConfig(obj)),
        configSchema: z.array(configFieldSchema).max(12).optional().default([]),
      })
      .optional(),
    app: pluginCodePartSchema.optional(),
  })
  .refine((data) => Boolean(data.widget || data.app), {
    message: '插件包必须至少提供 widget（小组件）或 app（应用窗口）之一',
  });

export function ensureCustomPluginsTable() {
  dbHelper.run(`
    CREATE TABLE IF NOT EXISTS custom_plugins (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      version TEXT NOT NULL DEFAULT '1.0.0',
      category TEXT NOT NULL DEFAULT 'utility',
      accent_color TEXT NOT NULL DEFAULT '#6366f1',
      icon_bg TEXT NOT NULL DEFAULT '',
      icon_text TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT '',
      permissions TEXT NOT NULL DEFAULT '["storage","toast"]',
      manifest_json TEXT NOT NULL,
      widget_html TEXT NOT NULL DEFAULT '',
      widget_css TEXT NOT NULL DEFAULT '',
      widget_js TEXT NOT NULL DEFAULT '',
      app_html TEXT NOT NULL DEFAULT '',
      app_css TEXT NOT NULL DEFAULT '',
      app_js TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  dbHelper.run(`
    CREATE TABLE IF NOT EXISTS custom_plugin_storage (
      plugin_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT 'null',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (plugin_id, key),
      FOREIGN KEY (plugin_id) REFERENCES custom_plugins(id) ON DELETE CASCADE
    )
  `);
}

function escapeInlineTagClose(code: string, tagName: 'script' | 'style'): string {
  const re = new RegExp(`</${tagName}`, 'gi');
  return String(code || '').replace(re, `<\\/${tagName}`);
}

function buildSandboxedPluginHtml(opts: {
  pluginId: string;
  mode: 'widget' | 'app';
  permissions: string[];
  allowedDomains: string[];
  html: string;
  css: string;
  js: string;
}): string {
  const safeCss = escapeInlineTagClose(opts.css, 'style');
  const safeJs = escapeInlineTagClose(opts.js, 'script');
  const safePluginId = JSON.stringify(opts.pluginId);
  const safeMode = JSON.stringify(opts.mode);
  const safePerms = JSON.stringify(opts.permissions);
  const safeDomains = JSON.stringify(opts.allowedDomains);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    background: transparent;
    color: var(--zen-fg, #111827);
    -webkit-font-smoothing: antialiased;
    overflow: auto;
  }
  :root {
    --zen-fg: #111827;
    --zen-muted: #6b7280;
    --zen-border: rgba(15, 23, 42, 0.12);
    --zen-card: rgba(255, 255, 255, 0.78);
    --zen-primary: #3b82f6;
  }
  html.dark {
    --zen-fg: #f3f4f6;
    --zen-muted: #9ca3af;
    --zen-border: rgba(255, 255, 255, 0.14);
    --zen-card: rgba(30, 41, 59, 0.72);
  }
</style>
<style>${safeCss}</style>
</head>
<body>
${opts.html}
<script>
(function () {
  var PLUGIN_ID = ${safePluginId};
  var MODE = ${safeMode};
  var PERMS = ${safePerms};
  var ALLOWED_DOMAINS = ${safeDomains};
  var pending = Object.create(null);
  var reqSeq = 0;
  var themeListeners = [];
  var configListeners = [];
  var sizeListeners = [];
  var currentConfig = {};
  var currentSize = '2x2';

  function postBridge(msg) {
    try {
      window.parent.postMessage(Object.assign({
        __zenPluginBridge: true,
        pluginId: PLUGIN_ID,
        mode: MODE
      }, msg), '*');
    } catch (_) {}
  }

  function callHost(method, payload) {
    return new Promise(function (resolve, reject) {
      var id = PLUGIN_ID + ':' + (++reqSeq);
      pending[id] = { resolve: resolve, reject: reject };
      postBridge({ requestId: id, method: method, payload: payload || {} });
      setTimeout(function () {
        if (pending[id]) {
          delete pending[id];
          reject(new Error('Bridge request timed out'));
        }
      }, 10000);
    });
  }

  window.addEventListener('error', function (ev) {
    postBridge({ method: 'error', payload: { message: String((ev && ev.message) || '脚本执行异常') } });
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev && ev.reason;
    var msg = reason && reason.message ? reason.message : String(reason || '异步任务异常');
    postBridge({ method: 'error', payload: { message: msg } });
  });

  window.addEventListener('message', function (ev) {
    var data = ev && ev.data;
    if (!data || !data.__zenPluginHost) return;
    if (data.type === 'theme') {
      document.documentElement.classList.toggle('dark', Boolean(data.isDark));
      if (data.primaryColor) {
        document.documentElement.style.setProperty('--zen-primary', String(data.primaryColor));
      }
      themeListeners.forEach(function (fn) {
        try { fn({ isDark: Boolean(data.isDark), primaryColor: data.primaryColor }); } catch (_) {}
      });
      return;
    }
    if (data.type === 'config') {
      currentConfig = (data.config && typeof data.config === 'object') ? data.config : {};
      configListeners.forEach(function (fn) {
        try { fn(Object.assign({}, currentConfig)); } catch (_) {}
      });
      return;
    }
    if (data.type === 'size') {
      currentSize = String(data.size || '2x2');
      document.documentElement.dataset.zenSize = currentSize;
      sizeListeners.forEach(function (fn) {
        try { fn(currentSize); } catch (_) {}
      });
      return;
    }
    if (data.type === 'response' && data.requestId && pending[data.requestId]) {
      var h = pending[data.requestId];
      delete pending[data.requestId];
      if (data.ok) h.resolve(data.result);
      else h.reject(new Error(data.error || 'Denied'));
    }
  });

  window.ZenLink = Object.freeze({
    pluginId: PLUGIN_ID,
    mode: MODE,
    permissions: PERMS.slice(),
    allowedDomains: ALLOWED_DOMAINS.slice(),
    toast: function (message, type) {
      return callHost('toast', { message: String(message || ''), type: type || 'info' });
    },
    openApp: function () {
      return callHost('openApp', {});
    },
    getConfig: function () {
      return Object.assign({}, currentConfig);
    },
    onConfigChange: function (cb) {
      if (typeof cb === 'function') configListeners.push(cb);
    },
    getSize: function () {
      return currentSize;
    },
    onSizeChange: function (cb) {
      if (typeof cb === 'function') sizeListeners.push(cb);
    },
    clipboard: Object.freeze({
      copy: function (text) { return callHost('clipboard.copy', { text: String(text || '') }); }
    }),
    fetch: function (url, options) {
      return callHost('fetch', {
        url: String(url || ''),
        method: (options && options.method) || 'GET',
        headers: (options && options.headers) || {},
        body: options && options.body !== undefined ? String(options.body) : undefined
      });
    },
    storage: Object.freeze({
      get: function (key) { return callHost('storage.get', { key: String(key || '') }); },
      set: function (key, value) { return callHost('storage.set', { key: String(key || ''), value: value }); },
      remove: function (key) { return callHost('storage.remove', { key: String(key || '') }); }
    }),
    onThemeChange: function (cb) {
      if (typeof cb === 'function') themeListeners.push(cb);
    }
  });

  postBridge({ method: 'ready' });
})();
</script>
<script>
try {
${safeJs}
} catch (err) {
  console.error('[ZenLink Plugin Error]', err);
  try {
    window.parent.postMessage({
      __zenPluginBridge: true,
      pluginId: ${safePluginId},
      mode: ${safeMode},
      method: 'error',
      payload: { message: err && err.message ? err.message : String(err) }
    }, '*');
  } catch (_) {}
}
</script>
</body>
</html>`;
}

export function serializePluginRow(row: any) {
  let manifest: any = {};
  try {
    manifest = JSON.parse(row.manifest_json || '{}');
  } catch {}
  let permissions: string[] = [];
  try {
    permissions = JSON.parse(row.permissions || '[]');
  } catch {}
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    version: row.version || '1.0.0',
    category: row.category || 'utility',
    accentColor: row.accent_color || '#6366f1',
    iconBg: row.icon_bg || '',
    iconText: row.icon_text || '',
    author: row.author || '',
    permissions,
    allowedDomains: Array.isArray(manifest?.allowedDomains) ? manifest.allowedDomains : [],
    hasWidget: row.has_widget !== undefined ? Boolean(row.has_widget) : Boolean(row.widget_html || row.widget_js),
    hasApp: row.has_app !== undefined ? Boolean(row.has_app) : Boolean(row.app_html || row.app_js),
    widgetSizes: Array.isArray(manifest?.widget?.sizes) ? manifest.widget.sizes : ['2x2'],
    widgetDefaultSize: manifest?.widget?.defaultSize || '2x2',
    widgetDefaultConfig: manifest?.widget?.defaultConfig || {},
    widgetConfigSchema: Array.isArray(manifest?.widget?.configSchema) ? manifest.widget.configSchema : [],
    updatedAt: row.updated_at,
  };
}

let customPluginsTableReady = false;

export function listCustomPluginMetas() {
  if (!customPluginsTableReady) {
    ensureCustomPluginsTable();
    customPluginsTableReady = true;
  }
  const rows = dbHelper.all(
    `SELECT id, name, description, version, category, accent_color, icon_bg, icon_text, author, permissions, manifest_json,
            (LENGTH(COALESCE(widget_html, '')) + LENGTH(COALESCE(widget_js, '')) > 0) AS has_widget,
            (LENGTH(COALESCE(app_html, '')) + LENGTH(COALESCE(app_js, '')) > 0) AS has_app,
            updated_at
       FROM custom_plugins
      ORDER BY updated_at DESC`
  );
  return rows.map(serializePluginRow);
}

// 受控外网代理限流（每 IP+插件 每分钟最多 30 次）与 GET 响应 30 秒微缓存（定时防泄漏清理）
const proxyRateMap = new Map<string, { count: number; resetAt: number }>();
const proxyGetCache = new Map<string, { status: number; ok: boolean; contentType: string; text: string; expiresAt: number }>();
const proxyCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of proxyRateMap.entries()) {
    if (v.resetAt <= now) proxyRateMap.delete(k);
  }
  for (const [k, v] of proxyGetCache.entries()) {
    if (v.expiresAt <= now) proxyGetCache.delete(k);
  }
}, 60_000);
proxyCleanupTimer.unref();

export default async function pluginRoutes(fastify: FastifyInstance) {
  ensureCustomPluginsTable();

  // 公开读取已安装的第三方沙箱插件元信息（仅返回安全清单字段，不含源码）
  fastify.get('/api/plugins', async (_request: FastifyRequest, reply: FastifyReply) => {
    return reply.send({ plugins: listCustomPluginMetas() });
  });

  // 管理员导出完整 .zenplugin.json 插件包
  fastify.get('/api/plugins/:id/export', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as any)?.id || '').trim();
    if (!PLUGIN_ID_RE.test(id)) {
      return reply.status(400).send({ error: '无效的插件 ID' });
    }
    const row = dbHelper.get('SELECT * FROM custom_plugins WHERE id = ?', [id]);
    if (!row) {
      return reply.status(404).send({ error: '插件不存在' });
    }
    const meta = serializePluginRow(row);
    const pkg: Record<string, any> = {
      schemaVersion: 1,
      id: meta.id,
      name: meta.name,
      description: meta.description,
      version: meta.version,
      author: meta.author,
      category: meta.category,
      accentColor: meta.accentColor,
      iconBg: meta.iconBg,
      iconText: meta.iconText,
      permissions: meta.permissions,
      ...(meta.allowedDomains.length > 0 ? { allowedDomains: meta.allowedDomains } : {}),
    };
    if (meta.hasWidget) {
      pkg.widget = {
        sizes: meta.widgetSizes,
        defaultSize: meta.widgetDefaultSize,
        ...(Object.keys(meta.widgetDefaultConfig || {}).length > 0 ? { defaultConfig: meta.widgetDefaultConfig } : {}),
        ...(meta.widgetConfigSchema.length > 0 ? { configSchema: meta.widgetConfigSchema } : {}),
        html: row.widget_html || '',
        css: row.widget_css || '',
        js: row.widget_js || '',
      };
    }
    if (meta.hasApp) {
      pkg.app = {
        html: row.app_html || '',
        css: row.app_css || '',
        js: row.app_js || '',
      };
    }
    return reply.send({ package: pkg });
  });

  // 管理员通过远程 HTTPS URL 拉取并预校验 .zenplugin.json（强制 safeFetch 防 SSRF，不直接落库，交由前端审核确认）
  fastify.post('/api/plugins/fetch-url', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const rawUrl = String((request.body as any)?.url || '').trim();
    if (!rawUrl || !isSafeUrl(rawUrl)) {
      return reply.status(400).send({ error: '插件地址不合法或命中内网 SSRF 安全拦截' });
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return reply.status(400).send({ error: '无效的插件 URL' });
    }
    if (parsedUrl.protocol !== 'https:') {
      return reply.status(400).send({ error: '远程拉取插件仅允许 HTTPS 协议' });
    }
    if (parsedUrl.username || parsedUrl.password) {
      return reply.status(400).send({ error: '远程插件 URL 禁止携带凭据信息' });
    }
    try {
      const resp = await safeFetch(rawUrl, {
        method: 'GET',
        allowedProtocols: ['https:'],
        headers: { Accept: 'application/json, text/plain' },
        signal: AbortSignal.timeout(8000),
      }, 3);
      if (!resp.ok) {
        return reply.status(502).send({ error: `远程插件地址返回状态码 ${resp.status}` });
      }
      const text = await getBoundedResponseText(resp, MAX_PACKAGE_BYTES);
      let jsonObj: unknown;
      try {
        jsonObj = JSON.parse(text);
      } catch {
        return reply.status(400).send({ error: '远程文件不是有效的 JSON 格式' });
      }
      const validated = pluginPackageSchema.safeParse(jsonObj);
      if (!validated.success) {
        return reply.status(400).send({
          error: validated.error.issues[0]?.message || '远程插件包校验未通过',
          details: validated.error.issues,
        });
      }
      return reply.send({ package: validated.data });
    } catch {
      return reply.status(502).send({ error: '拉取远程插件失败，请检查地址连通性' });
    }
  });

  // 管理员上传 / 更新第三方插件包（支持 JSON body 或 multipart .zenplugin.json 文件）
  fastify.post('/api/plugins/upload', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    let rawPayload: unknown = null;

    if (request.isMultipart()) {
      const file = await request.file({ limits: { fileSize: MAX_PACKAGE_BYTES, files: 1 } });
      if (!file) {
        return reply.status(400).send({ error: '请选择要上传的 .zenplugin.json 插件包' });
      }
      const buf = await file.toBuffer();
      if (buf.length > MAX_PACKAGE_BYTES) {
        return reply.status(413).send({ error: '插件包体积超过 512 KB 限制' });
      }
      try {
        rawPayload = JSON.parse(buf.toString('utf-8'));
      } catch {
        return reply.status(400).send({ error: '插件包 JSON 解析失败，请检查文件格式' });
      }
    } else {
      let bodyStr = '';
      try {
        bodyStr = JSON.stringify(request.body ?? {});
      } catch {
        return reply.status(400).send({ error: '插件包 JSON 序列化失败' });
      }
      if (Buffer.byteLength(bodyStr, 'utf-8') > MAX_PACKAGE_BYTES) {
        return reply.status(413).send({ error: '插件包体积超过 512 KB 限制' });
      }
      rawPayload = request.body;
    }

    const parsed = pluginPackageSchema.safeParse(rawPayload);
    if (!parsed.success) {
      return reply.status(400).send({
        error: parsed.error.issues[0]?.message || '插件包校验失败',
        details: parsed.error.issues,
      });
    }

    const pkg = parsed.data;
    const existing = dbHelper.get('SELECT id FROM custom_plugins WHERE id = ?', [pkg.id]);
    if (!existing) {
      const countRow = dbHelper.get('SELECT COUNT(*) as cnt FROM custom_plugins');
      if (Number(countRow?.cnt || 0) >= MAX_PLUGIN_COUNT) {
        return reply.status(400).send({ error: `最多允许安装 ${MAX_PLUGIN_COUNT} 个自定义插件` });
      }
    }

    const widgetSizes = pkg.widget?.sizes?.length ? pkg.widget.sizes : ['2x2'];
    const widgetDefaultSize = pkg.widget
      ? (widgetSizes.includes(pkg.widget.defaultSize) ? pkg.widget.defaultSize : widgetSizes[0])
      : '2x2';

    const manifestMeta = {
      schemaVersion: pkg.schemaVersion,
      id: pkg.id,
      name: pkg.name,
      version: pkg.version,
      category: pkg.category,
      permissions: pkg.permissions,
      allowedDomains: pkg.allowedDomains,
      widget: pkg.widget
        ? {
            sizes: widgetSizes,
            defaultSize: widgetDefaultSize,
            defaultConfig: pkg.widget.defaultConfig || {},
            configSchema: pkg.widget.configSchema || [],
          }
        : undefined,
      hasApp: Boolean(pkg.app),
    };

    const now = new Date().toISOString();
    if (existing) {
      dbHelper.run(
        `UPDATE custom_plugins
         SET name = ?, description = ?, version = ?, category = ?, accent_color = ?, icon_bg = ?, icon_text = ?, author = ?,
             permissions = ?, manifest_json = ?, widget_html = ?, widget_css = ?, widget_js = ?, app_html = ?, app_css = ?, app_js = ?, updated_at = ?
         WHERE id = ?`,
        [
          pkg.name,
          pkg.description,
          pkg.version,
          pkg.category,
          pkg.accentColor,
          pkg.iconBg,
          pkg.iconText,
          pkg.author,
          JSON.stringify(pkg.permissions),
          JSON.stringify(manifestMeta),
          pkg.widget?.html || '',
          pkg.widget?.css || '',
          pkg.widget?.js || '',
          pkg.app?.html || '',
          pkg.app?.css || '',
          pkg.app?.js || '',
          now,
          pkg.id,
        ]
      );
    } else {
      dbHelper.run(
        `INSERT INTO custom_plugins
         (id, name, description, version, category, accent_color, icon_bg, icon_text, author, permissions, manifest_json, widget_html, widget_css, widget_js, app_html, app_css, app_js, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          pkg.id,
          pkg.name,
          pkg.description,
          pkg.version,
          pkg.category,
          pkg.accentColor,
          pkg.iconBg,
          pkg.iconText,
          pkg.author,
          JSON.stringify(pkg.permissions),
          JSON.stringify(manifestMeta),
          pkg.widget?.html || '',
          pkg.widget?.css || '',
          pkg.widget?.js || '',
          pkg.app?.html || '',
          pkg.app?.css || '',
          pkg.app?.js || '',
          now,
          now,
        ]
      );
    }
    saveDatabase();
    bumpCacheVersion('plugins');

    recordSystemLog({
      action: existing ? 'plugin.update' : 'plugin.install',
      category: 'runtime',
      title: `${existing ? '更新' : '安装'}沙箱插件: ${pkg.id}`,
      detail: `${existing ? '更新' : '安装'}沙箱插件 ${pkg.name} v${pkg.version} (IP: ${request.ip})`,
      level: 'info',
    });

    const savedRow = dbHelper.get('SELECT * FROM custom_plugins WHERE id = ?', [pkg.id]);
    return reply.status(existing ? 200 : 201).send({
      plugin: serializePluginRow(savedRow),
    });
  });

  // 管理员卸载第三方插件
  fastify.delete('/api/plugins/:id', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as any)?.id || '').trim();
    if (!PLUGIN_ID_RE.test(id)) {
      return reply.status(400).send({ error: '无效的插件 ID' });
    }
    const existing = dbHelper.get('SELECT id, name FROM custom_plugins WHERE id = ?', [id]);
    if (!existing) {
      return reply.status(404).send({ error: '插件不存在' });
    }
    dbHelper.run('DELETE FROM custom_plugin_storage WHERE plugin_id = ?', [id]);
    dbHelper.run('DELETE FROM custom_plugins WHERE id = ?', [id]);
    saveDatabase();
    bumpCacheVersion('plugins');

    recordSystemLog({
      action: 'plugin.uninstall',
      category: 'runtime',
      title: `卸载沙箱插件: ${id}`,
      detail: `卸载沙箱插件 ${existing.name} (IP: ${request.ip})`,
      level: 'info',
    });

    return reply.send({ success: true });
  });

  // 插件云端隔离存储（仅管理员登录态可同步，单插件上限 256 KB，按 plugin_id 强隔离）
  fastify.get('/api/plugins/:id/storage', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as any)?.id || '').trim();
    if (!PLUGIN_ID_RE.test(id)) return reply.status(400).send({ error: '无效的插件 ID' });
    const rows = dbHelper.all('SELECT key, value FROM custom_plugin_storage WHERE plugin_id = ?', [id]);
    const data: Record<string, unknown> = Object.create(null);
    for (const r of rows) {
      if (FORBIDDEN_PROTO_KEYS.has(String(r.key))) continue;
      try {
        data[r.key] = JSON.parse(r.value);
      } catch {
        data[r.key] = null;
      }
    }
    return reply.send({ data });
  });

  fastify.put('/api/plugins/:id/storage', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as any)?.id || '').trim();
    if (!PLUGIN_ID_RE.test(id)) return reply.status(400).send({ error: '无效的插件 ID' });
    const plugin = dbHelper.get('SELECT id, permissions FROM custom_plugins WHERE id = ?', [id]);
    if (!plugin) return reply.status(404).send({ error: '插件不存在' });
    let perms: string[] = [];
    try { perms = JSON.parse(plugin.permissions || '[]'); } catch {}
    if (!perms.includes('storage')) return reply.status(403).send({ error: '该插件未声明 storage 权限' });

    const body = (request.body || {}) as { key?: string; value?: unknown };
    const key = String(body.key || '').trim();
    if (!key || !STORAGE_KEY_RE.test(key) || FORBIDDEN_PROTO_KEYS.has(key)) {
      return reply.status(400).send({ error: '存储键名无效（1~64 位字母/数字/._:-，且禁止保留关键字）' });
    }
    const serialized = JSON.stringify(body.value ?? null);
    if (Buffer.byteLength(serialized, 'utf-8') > MAX_PLUGIN_STORAGE_BYTES) {
      return reply.status(413).send({ error: '单条数据超过 256 KB 配额' });
    }

    const existingRows = dbHelper.all('SELECT key, value FROM custom_plugin_storage WHERE plugin_id = ? AND key != ?', [id, key]);
    let usedBytes = Buffer.byteLength(serialized, 'utf-8');
    for (const r of existingRows) usedBytes += Buffer.byteLength(String(r.value || ''), 'utf-8');
    if (usedBytes > MAX_PLUGIN_STORAGE_BYTES) {
      return reply.status(413).send({ error: '插件云端存储总配额 (256 KB) 已满' });
    }

    dbHelper.run(
      `INSERT INTO custom_plugin_storage (plugin_id, key, value, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
      [id, key, serialized]
    );
    saveDatabase();
    return reply.send({ ok: true });
  });

  fastify.delete('/api/plugins/:id/storage/:key', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as any)?.id || '').trim();
    const key = String((request.params as any)?.key || '').trim();
    if (!PLUGIN_ID_RE.test(id) || !key || !STORAGE_KEY_RE.test(key) || FORBIDDEN_PROTO_KEYS.has(key)) {
      return reply.status(400).send({ error: '无效参数' });
    }
    dbHelper.run('DELETE FROM custom_plugin_storage WHERE plugin_id = ? AND key = ?', [id, key]);
    saveDatabase();
    return reply.send({ ok: true });
  });

  // 受控外部 HTTP 代理（强制管理员鉴权 + 校验 network 权限 + 插件声明的 allowedDomains 白名单 + safeFetch 防 SSRF）
  fastify.post('/api/plugins/:id/proxy', { preHandler: [requireAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as any)?.id || '').trim();
    if (!PLUGIN_ID_RE.test(id)) return reply.status(400).send({ error: '无效的插件 ID' });

    const rlKey = `${String(request.ip || 'unknown').slice(0, 64)}:${id}`;
    const now = Date.now();
    if (proxyRateMap.size >= 5000 && !proxyRateMap.has(rlKey)) {
      for (const [k, v] of proxyRateMap.entries()) {
        if (v.resetAt <= now) proxyRateMap.delete(k);
      }
      while (proxyRateMap.size >= 5000) {
        const oldestKey = proxyRateMap.keys().next().value;
        if (oldestKey === undefined) break;
        proxyRateMap.delete(oldestKey);
      }
    }
    const rec = proxyRateMap.get(rlKey);
    if (!rec || rec.resetAt <= now) {
      proxyRateMap.set(rlKey, { count: 1, resetAt: now + 60_000 });
    } else if (rec.count >= 30) {
      return reply.status(429).send({ error: '插件网络代理请求过于频繁，请稍后再试' });
    } else {
      rec.count++;
    }

    const row = dbHelper.get('SELECT id, permissions, manifest_json FROM custom_plugins WHERE id = ?', [id]);
    if (!row) return reply.status(404).send({ error: '插件不存在' });

    let perms: string[] = [];
    let manifest: any = {};
    try { perms = JSON.parse(row.permissions || '[]'); } catch {}
    try { manifest = JSON.parse(row.manifest_json || '{}'); } catch {}

    if (!perms.includes('network')) {
      return reply.status(403).send({ error: '该插件未声明 network 权限，禁止发起外部请求' });
    }
    const allowedDomains: string[] = Array.isArray(manifest?.allowedDomains) ? manifest.allowedDomains : [];
    if (allowedDomains.length === 0) {
      return reply.status(403).send({ error: '该插件未配置白名单域名，禁止发起外部请求' });
    }

    const body = (request.body || {}) as { url?: string; method?: string; headers?: Record<string, string>; body?: string };
    const targetUrl = String(body.url || '').trim();
    const method = String(body.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') {
      return reply.status(400).send({ error: '代理仅允许 GET / POST 请求' });
    }
    if (!isSafeUrl(targetUrl)) {
      return reply.status(400).send({ error: '目标 URL 不合法或命中内网地址安全拦截' });
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(targetUrl);
    } catch {
      return reply.status(400).send({ error: '无效的 URL' });
    }
    if (parsedUrl.protocol !== 'https:') {
      return reply.status(400).send({ error: '插件外部代理仅允许 HTTPS 协议' });
    }
    if (parsedUrl.username || parsedUrl.password) {
      return reply.status(400).send({ error: '插件代理 URL 禁止携带凭据信息' });
    }
    if (parsedUrl.port && parsedUrl.port !== '443') {
      return reply.status(400).send({ error: '插件外部代理仅允许标准 HTTPS 443 端口' });
    }
    const host = parsedUrl.hostname.toLowerCase().replace(/\.+$/, '');
    const domainAllowed = allowedDomains.some((d) => host === d || host.endsWith(`.${d}`));
    if (!domainAllowed) {
      return reply.status(403).send({ error: `域名 ${host} 不在该插件声明的 allowedDomains 白名单内` });
    }

    const safeHeaders: Record<string, string> = { accept: 'application/json, text/plain, */*' };
    if (body.headers && typeof body.headers === 'object' && !Array.isArray(body.headers)) {
      for (const [k, v] of Object.entries(body.headers)) {
        const lk = k.toLowerCase();
        if (lk === 'accept' || lk === 'content-type' || lk === 'accept-language') {
          const valStr = String(v || '').slice(0, 128);
          if (/[\x00-\x1f\x7f]/.test(valStr)) {
            return reply.status(400).send({ error: '请求头包含非法控制字符' });
          }
          safeHeaders[lk] = valStr;
        }
      }
    }

    const cacheKey = method === 'GET' ? `${id}:${targetUrl}` : '';
    if (cacheKey) {
      const cached = proxyGetCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return reply.send({
          status: cached.status,
          ok: cached.ok,
          contentType: cached.contentType,
          text: cached.text,
          cached: true,
        });
      }
    }

    try {
      // maxRedirects = 0：严禁通过白名单域名上的开放重定向绕过 allowedDomains 隔离
      const resp = await safeFetch(
        targetUrl,
        {
          method,
          headers: safeHeaders,
          body: method === 'POST' && typeof body.body === 'string' ? body.body.slice(0, 64_000) : undefined,
          signal: AbortSignal.timeout(8000),
        },
        0
      );
      const text = await getBoundedResponseText(resp, MAX_PROXY_RESPONSE_BYTES);
      const payloadOut = {
        status: resp.status,
        ok: resp.ok,
        contentType: resp.headers.get('content-type') || 'text/plain',
        text,
      };
      if (cacheKey && resp.ok) {
        if (proxyGetCache.size >= 200) {
          const oldest = proxyGetCache.keys().next().value;
          if (oldest) proxyGetCache.delete(oldest);
        }
        proxyGetCache.set(cacheKey, { ...payloadOut, expiresAt: now + 30_000 });
      }
      return reply.send(payloadOut);
    } catch {
      return reply.status(502).send({ error: '外部请求失败或超时' });
    }
  });

  // 独立沙箱文档端点：自带强隔离 CSP（sandbox allow-scripts; connect-src 'none'），与主程序彻底隔绝
  fastify.get('/api/plugins/:id/frame', async (request: FastifyRequest, reply: FastifyReply) => {
    const id = String((request.params as any)?.id || '').trim();
    const modeRaw = String((request.query as any)?.mode || 'widget').trim();
    const mode: 'widget' | 'app' = modeRaw === 'app' ? 'app' : 'widget';

    if (!PLUGIN_ID_RE.test(id)) {
      return reply.status(400).send({ error: '无效的插件 ID' });
    }

    const row = dbHelper.get('SELECT * FROM custom_plugins WHERE id = ?', [id]);
    if (!row) {
      return reply.status(404).send({ error: '插件不存在' });
    }

    let permissions: string[] = [];
    let manifest: any = {};
    try { permissions = JSON.parse(row.permissions || '[]'); } catch {}
    try { manifest = JSON.parse(row.manifest_json || '{}'); } catch {}

    const html = mode === 'app' ? (row.app_html || row.widget_html || '') : (row.widget_html || '');
    const css = mode === 'app' ? (row.app_css || row.widget_css || '') : (row.widget_css || '');
    const js = mode === 'app' ? (row.app_js || row.widget_js || '') : (row.widget_js || '');

    const etag = `W/"${crypto.createHash('sha1').update(`${row.id}:${mode}:${row.updated_at || ''}`).digest('hex').slice(0, 16)}"`;
    reply.header('ETag', etag);
    reply.header(
      'Content-Security-Policy',
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';"
    );
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, no-cache');
    if (request.headers['if-none-match'] === etag) {
      return reply.status(304).send();
    }

    const doc = buildSandboxedPluginHtml({
      pluginId: row.id,
      mode,
      permissions,
      allowedDomains: Array.isArray(manifest?.allowedDomains) ? manifest.allowedDomains : [],
      html,
      css,
      js,
    });

    return reply.type('text/html; charset=utf-8').send(doc);
  });
}
