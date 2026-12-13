# ZenLink 插件开发指南

ZenLink 坚持**「主程序是主程序，插件是插件」**的强隔离设计：
- **第三方 / 用户上传插件（推荐）**：通过 `.zenplugin.json` 单文件包在插件中心一键上传安装，运行在**无 Cookie、无同源权限、无外部网络权限的独立浏览器沙箱**中，彻底无法窃取主程序登录态、数据或 DOM。
- **源码级内置插件**：适用于自托管二次开发，放置于 `client/src/plugins/custom/<plugin-id>/` 并使用 `@/plugins/sdk`。

---

## 一、安全隔离架构（为什么第三方插件不会影响主程序安全）

所有用户上传的插件均由后端 `/api/plugins/:id/frame` 独立下发，并同时施加**双重强隔离**：

1. **不透明源沙箱（Opaque Origin）**：
   - 前端 `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">`（严禁 `allow-same-origin`、`allow-top-navigation`、`allow-forms`、`allow-popups`）。
   - 后端响应头同步下发 `Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';`。
   - 插件**无法访问主程序 DOM、Cookie、`localStorage`、JWT 凭据，也无法发起任何 `fetch`/`XHR`/`WebSocket` 外传数据**。
2. **白名单 `postMessage` Bridge**：
   - 主程序严格校验 `event.source === iframe.contentWindow` 与 `pluginId`。
   - 仅放行显式声明的受限能力：`storage`（单插件 256 KB 独立命名空间，绝不触碰主程序键）、`toast`（限流 + 120 字截断）、`openApp`（仅允许打开插件自身窗口）。
3. **服务端入库校验**：
   - 禁止覆盖内置插件 ID，强制校验 ID 正则、体积上限（512 KB）、颜色/渐变白名单，并安全转义 `</script>` / `</style>` 标签闭合。

---

## 二、快速开发一个可上传的沙箱插件（`.zenplugin.json`）

> 提示：你也可以直接在「插件中心 → 示例模板」一键下载 `hello-counter.zenplugin.json`，修改后直接点击「上传插件包」安装体验。

### 插件包完整格式

```json
{
  "schemaVersion": 1,
  "id": "my-tool",
  "name": "我的工具",
  "description": "一句话描述插件功能",
  "version": "1.0.0",
  "author": "Your Name",
  "category": "utility",
  "accentColor": "#10b981",
  "iconBg": "linear-gradient(135deg, #34d399 0%, #059669 100%)",
  "iconText": "工",
  "permissions": ["storage", "toast"],
  "widget": {
    "sizes": ["2x1", "2x2"],
    "defaultSize": "2x2",
    "html": "<div class=\"box\"><button id=\"btn\">点我</button></div>",
    "css": ".box{height:100%;display:flex;align-items:center;justify-content:center}",
    "js": "document.getElementById('btn').onclick = () => ZenLink.toast('Hello ZenLink!', 'success');"
  },
  "app": {
    "html": "<div style=\"padding:24px\"><h2>我的工具全屏窗口</h2></div>",
    "css": "",
    "js": ""
  }
}
```

### 字段说明

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 唯一标识，2~41 位小写字母/数字/连字符（`^[a-z0-9][a-z0-9-]{1,40}$`），不可与内置插件重名 |
| `name` | 是 | 插件名称（1~40 字） |
| `description` | 否 | 插件简介（最多 160 字） |
| `version` | 否 | 语义化版本号，默认 `1.0.0` |
| `category` | 否 | `workspace` \| `productivity` \| `utility` \| `media` |
| `accentColor` | 否 | 6 位十六进制主题色，例如 `#6366f1` |
| `iconBg` | 否 | 图标背景（支持 `#rrggbb` 或双色 `linear-gradient(135deg, #aaa 0%, #bbb 100%)`） |
| `iconText` | 否 | 1~4 字图标简称或 Emoji |
| `permissions` | 否 | 权限白名单数组，支持 `storage`、`toast`、`network`、`clipboard` |
| `allowedDomains` | 否 | 声明 `network` 权限时必填，最多 5 个公开 HTTPS 域名（禁止 IP/内网域名） |
| `widget` / `app` | 至少其一 | 各自包含 `html`、`css`、`js`；`widget` 还可配置 `sizes`、`defaultSize`、`defaultConfig` 与 `configSchema` |

---

## 三、沙箱内 `window.ZenLink` Bridge API

沙箱会自动注入 `window.ZenLink` 对象及主题 CSS 变量（`--zen-fg`、`--zen-muted`、`--zen-border`、`--zen-card`、`--zen-primary`），并自动同步主程序的浅色 / 深色模式（`html.dark`）与网格尺寸（`html[data-zen-size]`）：

```js
// 1. 弹出主程序轻提示（需声明 "toast" 权限）
await ZenLink.toast('操作成功', 'success'); // 'info' | 'success' | 'warning' | 'error'

// 2. 插件专属隔离存储（需声明 "storage" 权限，单插件上限 256 KB；管理员登录后自动云端跨设备同步）
await ZenLink.storage.set('count', 42);
const val = await ZenLink.storage.get('count');
await ZenLink.storage.remove('count');

// 3. 单向写入剪贴板（需声明 "clipboard" 权限，仅可写、不可读）
await ZenLink.clipboard.copy('hello-zenlink');

// 4. 受控白名单 HTTPS 代理请求（需声明 "network" 权限及 allowedDomains，经服务端 safeFetch 防 SSRF，GET 带 30s 缓存）
const res = await ZenLink.fetch('https://api.github.com/zen');
console.log(res.status, res.text);

// 5. 读取与监听右键「编辑插件」自定义配置及网格尺寸变化
const cfg = ZenLink.getConfig();
ZenLink.onConfigChange((nextCfg) => console.log(nextCfg));
const size = ZenLink.getSize(); // '2x1' | '2x2' | '4x2'
ZenLink.onSizeChange((nextSize) => console.log(nextSize));

// 6. 从桌面小组件展开当前插件的完整应用窗口
await ZenLink.openApp();

// 7. 监听主程序主题切换
ZenLink.onThemeChange(({ isDark, primaryColor }) => {
  console.log('theme:', isDark, primaryColor);
});
```

---

## 四、源码级插件开发（`@/plugins/sdk`）

如果你是自托管二次开发者，希望使用 Vue 3 + TypeScript 编写与主程序同源编译的插件，可在 `client/src/plugins/custom/<plugin-id>/` 下创建 `index.ts`、`Widget.vue`、`App.vue`，通过 `@/plugins/sdk` 导入：

- `definePlugin` / `registerPlugin`
- `PluginAppShell`（统一双栏玻璃侧边栏 + 移动端抽屉）
- `PluginSubViewHeader`（统一无图标纯文字子视图页头）
- `PluginEmptyState`（统一空状态与加载态）
- `usePluginStorage`（命名空间隔离的响应式存储）

### 视觉与交互统一规范

1. **禁止二次弹窗**：侧边栏底部子视图一律在右侧主内容区内嵌渲染。
2. **禁止返回按钮**：内嵌子视图左上角不放返回按钮，点击左侧任意导航项即可切换。
3. **纯文字子视图标题**：统一使用 `PluginSubViewHeader`，标题左侧不放图标。
4. **新建入口唯一**：桌面端新建按钮统一收拢在左侧栏搜索框右侧。
