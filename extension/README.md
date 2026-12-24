# ZenLink 浏览器快捷扩展助手 (MV3)

专为 **ZenLink 个人网址导航与知识工作台** 打造的官方配套浏览器扩展（基于 Chrome Manifest V3 规范），支持快速连接任意自建 ZenLink 服务端，集 **网址导航 · AI 对话 · Markdown 云笔记 · 多渠道图床 · 待办订阅提醒 · 多引擎划词翻译** 于一体。

- **📦 一键下载最新扩展包**：[**zenlink-extension-latest.zip**](https://github.com/akasls/ZenLink/releases/latest/download/zenlink-extension-latest.zip)
- **📋 查看历史版本**：[GitHub Releases](https://github.com/akasls/ZenLink/releases)

---

## 🌟 核心特性

- 🔗 **自建服务自由连接**：支持输入任意自建 ZenLink 实例地址（公网域名、内网 IP、Localhost 均可）。
- 📌 **侧边栏 / 浮窗双模式 + 草稿防丢失**：默认在浏览器侧边栏常驻打开（点击网页其他区域不关闭）；浮窗模式下自动保存登录、书签、笔记、AI 与搜索草稿（密码/2FA 仅存内存级 `chrome.storage.session` 不落盘），重新点开自动恢复。
- 🔐 **多模式安全认证**：支持管理员账号密码 + TOTP 两步验证，以及 **Telegram 数字匹配审批免密登录**（适合在临时设备快速安全授权），Token 安全保存在浏览器本地。
- ⚡ **一键收藏与 AI 元数据提炼**：自动读取当前标签页 URL、标题与图标，支持右键菜单快捷收藏及服务端 AI 自动提炼标题与简介。
- 🤖 **内置多模型 AI 工作台**：支持流式输出、模型切换、历史会话管理，并在对话中一句话快速创建待办/订阅提醒。
- 📝 **网页智能剪藏与 Markdown 云笔记**：一键提取当前网页正文并转为 Markdown，支持快捷排版工具条与 AI 生成标题/标签。
- 🖼️ **多渠道极速图床与右键直传**：支持点选、拖拽与 `Ctrl+V` 粘贴上传至多渠道，一键复制同源容灾直链 / Markdown / HTML，支持网页图片右键菜单直传并自动复制链接。
- ⏰ **我的待办与订阅续费**：支持待办/订阅创建与编辑（30 种常用优先币种、快捷日期预设）、一键完成/续费顺延、月均支出统计与 TG/Bark 立即推送。
- 📋 **跨设备云剪贴板**：内置云剪贴板模块，一键收发跨设备文本与临时闪传内容。
- 🌐 **极简自适应多引擎划词翻译**：网页选中文字即刻弹出紧凑浮窗，自动按译文长短适配窗口大小（短词小巧不遮挡，长文平滑滚动），支持 Google / Microsoft / Baidu / ZenLink 自建 AI。
- 🌓 **原生暗黑/明亮主题自适应**：与 ZenLink 主站保持一致的极简 Zinc 炭黑视觉体系。

---

## 🚀 安装步骤（开发者模式加载）

适用于 **Google Chrome**、**Microsoft Edge**、**Brave**、**Arc**、**Vivaldi** 等所有 Chromium 内核浏览器：

1. **获取扩展程序目录（二选一）**：
   - **直接下载（推荐）**：下载 [**zenlink-extension-latest.zip**](https://github.com/akasls/ZenLink/releases/latest/download/zenlink-extension-latest.zip) 并解压到任意固定目录；
   - **源码用户**：直接使用本仓库下的 `extension/` 文件夹。
2. **打开浏览器扩展管理页面**：
   - **Chrome**: 在地址栏输入 `chrome://extensions/` 并按回车。
   - **Edge**: 在地址栏输入 `edge://extensions/` 并按回车。
3. **开启「开发者模式」**：
   - 在扩展管理页面右上角（Edge 为左侧或右上角），打开 **「开发者模式 (Developer mode)」** 开关。
4. **加载已解压的扩展程序**：
   - 点击 **「加载已解压的扩展程序 (Load unpacked)」**，选择解压后的目录（即包含 `manifest.json` 的目录）。
5. **固定到工具栏**：
   - 点击浏览器右上角的扩展拼图图标 🧩，将 **ZenLink 快捷助手** 固定到工具栏，按 `Alt + Z`（macOS 为 `Option + Z`）随时呼出。

---

## 💡 使用指南

### 1. 首次登录与服务器绑定
1. 点击浏览器右上角 ZenLink 图标打开弹窗；
2. 输入您的服务端地址，例如：
   - 本地开发：`http://127.0.0.1:3000`
   - 自建云服务器/NAS：`https://nav.yourdomain.com`
3. 输入您的管理员账号与密码（若启用了两步验证，输入 6 位动态验证码）；
4. 点击 **「连接并登录」**，验证通过后将自动进入主界面并同步分类与书签。

### 2. 收藏当前正在浏览的网页
- **方法一（弹窗确认）**：
  1. 打开任意感兴趣的网页；
  2. 点击右上角 ZenLink 扩展图标；
  3. 顶部的「当前页面」横条会自动显示该网页，点击 **「一键保存」** 或右上角的 **「添加」**；
  4. 检查或修改标题、所属分类与简介（可点击「AI / 自动识别」智能润色）；
  5. 点击 **「保存至导航」** 即可。
- **方法二（右键快捷保存）**：
  - 在网页任意空白处点击鼠标右键，选择 **「添加当前网页至 ZenLink」**；
  - 扩展后台会自动将其提交到服务端，并在屏幕右上角弹出保存成功的系统通知。

### 3. 快捷键唤起
- Windows / Linux：`Alt + Z`
- macOS：`Option + Z`
*(可在浏览器的快捷键管理页面 `chrome://extensions/shortcuts` 自定义)*

---

## 📁 目录结构

```text
extension/
├── manifest.json         # Manifest V3 配置文件（最小权限与可选域名授权）
├── popup.html            # 扩展弹窗 / 侧边栏统一界面布局
├── popup.css             # 界面样式与深浅双色主题规范
├── init-mode.js          # 弹窗/侧边栏/窗口模式初始化脚本 (合规 CSP)
├── popup/                # 模块化核心业务逻辑 (core / nav-notes-ai / media-reminders / workspace-events)
├── background.js         # 后台服务 Worker (右键收藏/传图/闪传/片段、翻译代理与通知)
├── content.js            # 按需注入的页面正文剪藏、页面内收藏框与划词翻译脚本
├── verify-extension.mjs  # 扩展静态与作用域自动化校验脚本
├── icons/                # 扩展图标 (16/32/48/128 像素)
└── README.md             # 使用说明文档
```
