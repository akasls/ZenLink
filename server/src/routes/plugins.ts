import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { recordSystemLog } from '../services/system-log-service.js';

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

const ALLOWED_SIZES = ['1x1', '2x1', '2x2', '4x2'] as const;
const ALLOWED_CATEGORIES = ['workspace', 'productivity', 'utility', 'media'] as const;
const ALLOWED_PERMISSIONS = ['storage', 'toast'] as const;

const SAFE_HEX_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_GRADIENT_RE = /^(?:#[0-9a-fA-F]{6}|linear-gradient\([0-9]{1,3}deg,\s*#[0-9a-fA-F]{6}\s+[0-9]{1,3}%,\s*#[0-9a-fA-F]{6}\s+[0-9]{1,3}%\))$/;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

const pluginCodePartSchema = z.object({
  html: z.string().max(200_000).default(''),
  css: z.string().max(64_000).default(''),
  js: z.string().max(200_000).default(''),
});

const pluginPackageSchema = z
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
    widget: pluginCodePartSchema
      .extend({
        sizes: z.array(z.enum(ALLOWED_SIZES)).min(1).max(4).optional().default(['2x2']),
        defaultSize: z.enum(ALLOWED_SIZES).optional().default('2x2'),
      })
      .optional(),
    app: pluginCodePartSchema.optional(),
  })
  .refine((data) => Boolean(data.widget || data.app), {
    message: '插件包必须至少提供 widget（小组件）或 app（应用窗口）之一',
  });

function ensureCustomPluginsTable() {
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
}

function escapeInlineTagClose(code: string, tagName: 'script' | 'style'): string {
  const re = new RegExp(`</${tagName}`, 'gi');
  return String(code || '').replace(re, `<\\/${tagName}`);
}

function buildSandboxedPluginHtml(opts: {
  pluginId: string;
  mode: 'widget' | 'app';
  permissions: string[];
  html: string;
  css: string;
  js: string;
}): string {
  const safeCss = escapeInlineTagClose(opts.css, 'style');
  const safeJs = escapeInlineTagClose(opts.js, 'script');
  const safePluginId = JSON.stringify(opts.pluginId);
  const safeMode = JSON.stringify(opts.mode);
  const safePerms = JSON.stringify(opts.permissions);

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
  var pending = Object.create(null);
  var reqSeq = 0;
  var themeListeners = [];

  function callHost(method, payload) {
    return new Promise(function (resolve, reject) {
      var id = PLUGIN_ID + ':' + (++reqSeq);
      pending[id] = { resolve: resolve, reject: reject };
      try {
        window.parent.postMessage({
          __zenPluginBridge: true,
          pluginId: PLUGIN_ID,
          mode: MODE,
          requestId: id,
          method: method,
          payload: payload || {}
        }, '*');
      } catch (err) {
        delete pending[id];
        reject(err);
      }
      setTimeout(function () {
        if (pending[id]) {
          delete pending[id];
          reject(new Error('Bridge request timed out'));
        }
      }, 5000);
    });
  }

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
    toast: function (message, type) {
      return callHost('toast', { message: String(message || ''), type: type || 'info' });
    },
    openApp: function () {
      return callHost('openApp', {});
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

  try {
    window.parent.postMessage({ __zenPluginBridge: true, pluginId: PLUGIN_ID, mode: MODE, method: 'ready' }, '*');
  } catch (_) {}
})();
</script>
<script>
try {
${safeJs}
} catch (err) {
  console.error('[ZenLink Plugin Error]', err);
}
</script>
</body>
</html>`;
}

function serializePluginRow(row: any) {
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
    hasWidget: Boolean(row.widget_html || row.widget_js),
    hasApp: Boolean(row.app_html || row.app_js),
    widgetSizes: Array.isArray(manifest?.widget?.sizes) ? manifest.widget.sizes : ['2x2'],
    widgetDefaultSize: manifest?.widget?.defaultSize || '2x2',
    updatedAt: row.updated_at,
  };
}

export default async function pluginRoutes(fastify: FastifyInstance) {
  ensureCustomPluginsTable();

  // 公开读取已安装的第三方沙箱插件元信息（仅返回安全清单字段，不含源码）
  fastify.get('/api/plugins', async (_request: FastifyRequest, reply: FastifyReply) => {
    const rows = dbHelper.all(
      'SELECT id, name, description, version, category, accent_color, icon_bg, icon_text, author, permissions, manifest_json, widget_html, widget_js, app_html, app_js, updated_at FROM custom_plugins ORDER BY updated_at DESC'
    );
    return reply.send({
      plugins: rows.map(serializePluginRow),
    });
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
      const bodyStr = JSON.stringify(request.body ?? {});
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
      widget: pkg.widget ? { sizes: widgetSizes, defaultSize: widgetDefaultSize } : undefined,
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
    dbHelper.run('DELETE FROM custom_plugins WHERE id = ?', [id]);
    saveDatabase();

    recordSystemLog({
      action: 'plugin.uninstall',
      category: 'runtime',
      title: `卸载沙箱插件: ${id}`,
      detail: `卸载沙箱插件 ${existing.name} (IP: ${request.ip})`,
      level: 'info',
    });

    return reply.send({ success: true });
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
    try {
      permissions = JSON.parse(row.permissions || '[]');
    } catch {}

    const html = mode === 'app' ? (row.app_html || row.widget_html || '') : (row.widget_html || '');
    const css = mode === 'app' ? (row.app_css || row.widget_css || '') : (row.widget_css || '');
    const js = mode === 'app' ? (row.app_js || row.widget_js || '') : (row.widget_js || '');

    const doc = buildSandboxedPluginHtml({
      pluginId: row.id,
      mode,
      permissions,
      html,
      css,
      js,
    });

    return reply
      .type('text/html; charset=utf-8')
      .header(
        'Content-Security-Policy',
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';"
      )
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'no-store')
      .send(doc);
  });
}
