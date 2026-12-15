<div align="center">

<img src="client/public/favicon.svg" width="84" height="84" alt="ZenLink Logo" />

# ZenLink

**极简、高速、单容器自托管的个人工作台 — 网址导航 · AI 对话 · 我的笔记 · 代码片段库 · 我的图床 · 我的网盘 · 待办提醒 · 闪传 · MCP · 浏览器扩展**

[![Build Docker Image](https://img.shields.io/github/actions/workflow/status/akasls/ZenLink/docker-build.yml?style=flat-square&label=Docker%20Build&logo=githubactions&logoColor=white)](https://github.com/akasls/ZenLink/actions/workflows/docker-build.yml)
[![Extension Release](https://img.shields.io/github/v/release/akasls/ZenLink?style=flat-square&label=Extension&logo=googlechrome&logoColor=white&color=18181b)](https://github.com/akasls/ZenLink/releases/latest)
[![GHCR](https://img.shields.io/badge/GHCR-ghcr.io%2Fakasls%2Fzenlink-18181b?style=flat-square&logo=docker&logoColor=white)](https://github.com/akasls/ZenLink/pkgs/container/zenlink)
[![Platform](https://img.shields.io/badge/Arch-amd64%20%7C%20arm64-3f3f46?style=flat-square)](https://github.com/akasls/ZenLink/pkgs/container/zenlink)
[![Node](https://img.shields.io/badge/Node.js-22%2B-18181b?style=flat-square&logo=nodedotjs&logoColor=white)](Dockerfile)
[![License](https://img.shields.io/badge/License-MIT-52525b?style=flat-square)](LICENSE)

[核心特性](#-核心特性) · [开放 API & MCP](#-开放-api-与外部接入) · [Docker 部署](#-docker-快速部署) · [浏览器扩展](#-浏览器扩展chrome--edge) · [获取初始密码](#-首次登录与获取初始密码) · [反向代理](#-反向代理配置) · [本地开发](#-本地源码开发) · [致谢](#-致谢与参考项目) · [更新日志](#-更新日志)

</div>

---

## ✨ 核心特性

| 模块 | 亮点说明 |
| :--- | :--- |
| 🧭 **网址导航** | 二级分类树与拖拽排序、私密书签/分类隔离、AI 智能元数据提取、**可配置保留天数的软删回收站**、定期死链巡检、本地毫秒级搜索与 `⌘K` 全局命令面板、Favicon 本地持久化缓存 |
| 🤖 **AI 对话** | 兼容 OpenAI 协议，多模型独立配置（对话 / 写作 / 书签 / 插件），支持 SSE 流式输出、深度思考、自定义角色、无痕模式、**`@` 挂载我的笔记上下文**与对话内快捷新建待办 |
| 📝 **我的笔记** | 实时双栏编辑、标签/分类归档、批量导入 Markdown、模板新建、知识图谱可视化、本地与 R2 附件存储、**最近 10 版历史快照回滚**、**`[[笔记]]` 站内双链**、**软删回收站**与公开/加密/阅后即焚短链分享 |
| 💻 **代码片段库** | 独立页面化管理命令 / 脚本 / 代码 / Prompt 参数化片段（`{{var:default}}` 一键填参复制）、**AI 生成与优化脚本**、软删回收站，并完整支持 **[Nexterm](https://github.com/gnmyt/Nexterm) Custom Sources 订阅源协议**直接接入 |
| 🖼️ **我的图床** | 支持本机 / Cloudflare R2 / Telegram Bot / 自定义接口，多渠道冗余容灾直链（`/api/imgbed/v/:id`）、WebP 自动压缩与 EXIF 擦除、**公共图床服务**（访客仅可使用白名单外链渠道并禁用本机容灾直链）、分类管理与软删回收站 |
| ☁️ **我的网盘** | **原生多网盘直连挂载**（Google Drive / OneDrive / Dropbox / 阿里云盘 / 百度网盘 / 123云盘 / 夸克网盘 / WebDAV / S3-R2-OSS / 本机目录 / OpenList 实例）、**独立 WebDAV 多账号权限隔离（`/dav/*`）**、图片/音乐/视频/PDF/代码原生极简预览、**文件与文件夹加密分享（`/d/:code`）及无密码直链** |
| ⏰ **待办提醒** | 默认「**近期待办**」聚焦 14 天内待办与续费、30 种币种月均支出统计、订阅一键续费、**iCalendar (`.ics`) 日历订阅**；支持 **Telegram Bot**（一键完成 + 双向随手记）与 **Bark iOS** 快捷回调推送 |
| ⚡ **闪传** | 高密度卡片流（Markdown + 图文/文件混排、AI 智能整理、SSE 跨设备实时同步、自定义到期时间、本地二维码、公开/密码短链分享 `/c/:code` 与软删回收站） |
| 📱 **iOS 桌面与灵动岛** | 桌面级多尺寸毛玻璃组件自由拖拽排版、全局居中灵动岛（统一承接系统提醒、音乐播放、番茄钟与白噪音）、精简控制中心、**主题样式与本地缓存壁纸库**（Bing / Unsplash / Pexels / Picsum 风格筛选与轮换） |
| 🎬 **在线观影与音乐** | **在线观影**（热门电影/剧集推荐、苹果 CMS 多源聚合检索与测速、单屏左右分栏 HLS 播放器、倍速/正倒序选集/断点续播与直连防拦截拉流）；**YouTube Music**（免登录纯音频无广告播放、频道公开歌单批量采集、URL 导入与可选加密 Cookie 登录） |
| 🧰 **效率工具套件** | 内置 19 款高对比度 iOS 风格插件：实时天气、日历与中国节日倒数日、内嵌语音备忘录、内嵌手写画板云笔记、健康与习惯、效率工作台（看板/四象限/日报）、设计与图片工坊、极简记账、开发工具箱、阅读与学习、幸运决策等 |
| 🛡️ **安全、开放 API & MCP** | SQL 参数化、SSRF/DNS Rebinding 防护、严格 CSP/CORS、AES-256-GCM 凭据加密、TOTP 2FA、Passkey、Telegram 数字审批、**细粒度权限开放 API Key（[API 文档](docs/API.md)）**、**内置 MCP Server（`/api/mcp`，供 Cursor / Claude / Windsurf 直连知识库）**与系统日志中心 |
| 🧩 **浏览器扩展 (MV3)** | 配套 Chrome / Edge 扩展（**v1.6.0**），覆盖 **导航 · AI · 笔记 · 代码片段 · 图床 · 网盘 · 待办 · 闪传**，支持右键网页 AI 解析收藏书签、图片直传图床、划词翻译、选中内容一键闪传与多网盘快速浏览 |

---

## 🔌 开放 API 与外部接入

ZenLink 内置细粒度权限控制的开放 RESTful API，可在不暴露管理员登录会话的前提下，将 **书签、云笔记、待办订阅、图床、闪传** 五大模块安全接入 Raycast、iOS 快捷指令、浏览器脚本、CLI 工具与自动化工作流：

- **完整接口文档与多语言示例**：👉 [**阅读 docs/API.md**](docs/API.md) · [**OpenAPI 3.0 规范 (docs/openapi.json)**](docs/openapi.json)
- **快速创建密钥**：登录管理员后台 → **系统设置 → 开放 API** → 点击「生成 API Key」，按最小权限勾选所需模块的 `:read` / `:write` 权限与有效期（明文 `zlk_...` 仅展示一次，服务端仅保存不可逆 SHA-256 哈希）。
- **MCP Server 直连**：支持通过 `/api/mcp`（Streamable HTTP JSON-RPC 2.0）搭配 API Key 将书签、笔记、代码片段、待办与闪传安全接入 Cursor / Claude Desktop / Windsurf 等 AI 客户端。
- **鉴权方式**：通过请求头传递 `Authorization: Bearer zlk_...` 或 `X-API-Key: zlk_...`（严禁 URL Query 传参）。
- **纵深安全边界**：无论 API Key 勾选何种业务权限，均强制阻断访问 `/api/auth/*`、`/api/api-keys*`、`/api/backup/*`、`/api/ai/*`、`/api/storage/*`、`/api/settings*`、`/api/system-logs*`、`/api/reminders/notify-settings*`、`/api/reminders/ics-token*`、`/api/imgbed/profiles*`、`/api/bookmarks/check-settings*` 等管理与凭据接口（统一返回 `403`），并内置单 Key 120 次/分钟与非法探测单 IP 限流保护。

```bash
# 快速示例：通过 API Key 新增书签或发送闪传（更多接口见 docs/API.md）
curl -X POST "https://nav.yourdomain.com/api/clipboard" \
  -H "Authorization: Bearer zlk_你的API密钥" \
  -H "Content-Type: application/json" \
  -d '{"content": "来自脚本的跨设备闪传", "ttlMinutes": 60}'
```

---

## 🧩 浏览器扩展（Chrome / Edge）

ZenLink 提供官方配套 **Manifest V3 浏览器扩展**（适用 Chrome、Edge、Brave、Arc、Vivaldi 等所有 Chromium 内核浏览器），开箱连接你的自建服务：

- **一键下载最新扩展包**：[**下载 zenlink-extension-latest.zip**](https://github.com/akasls/ZenLink/releases/latest/download/zenlink-extension-latest.zip) · [查看全部历史版本 (Releases)](https://github.com/akasls/ZenLink/releases)
- **安装步骤（30 秒完成）**：
  1. 下载上方 ZIP 压缩包并解压到本地固定目录（例如 `D:\ZenLink-Extension` 或 `~/zenlink-extension`）；
  2. 打开浏览器扩展管理页（Chrome 访问 `chrome://extensions/`，Edge 访问 `edge://extensions/`），开启 **开发者模式**；
  3. 点击 **加载已解压的扩展程序**，选择刚才解压出来的目录（内含 `manifest.json`）；
  4. 点击浏览器右上角扩展图标固定 **ZenLink 快捷助手**，填写你的 ZenLink 服务地址与管理员账号即可使用（快捷键 `Alt + Z` / `Option + Z`）。
- **核心能力**：侧边栏/浮窗双模式（支持 **导航 · AI · 笔记 · 图床 · 待办 · 剪贴板**，浮窗模式自动保存草稿防丢失）、支持账号密码 / 2FA 与 **Telegram 数字审批免密登录**、右键网页快速收藏与图片直传图床、网页正文智能剪藏存为云笔记、**极简自适应多引擎划词翻译**（Google / Microsoft / Baidu / 自建 AI）、内置多模型 AI 流式对话与待办订阅提醒管理。更多细节见 [extension/README.md](extension/README.md)。

---

## 🐳 Docker 快速部署

单容器开箱即用，支持 `linux/amd64` 与 `linux/arm64`，所有数据（SQLite 数据库、密钥、Favicon 缓存、上传附件）集中在单一持久化卷 `/app/server/data`。

### 方式一：Docker Compose（推荐）

```bash
mkdir -p /opt/zenlink/data && cd /opt/zenlink
```

创建 `docker-compose.yml`：

```yaml
services:
  zenlink:
    image: ghcr.io/akasls/zenlink:latest
    container_name: zenlink
    restart: unless-stopped
    ports:
      # 配合 Nginx/Caddy 反代建议仅监听本机 127.0.0.1；若无反代直接 IP 访问，改为 "3000:3000"
      - "127.0.0.1:3000:3000"
    environment:
      - TZ=Asia/Shanghai
      # 绑定域名部署时建议配置（用于 CORS 与 Passkey/WebAuthn 精确校验）
      - APP_URL=https://nav.yourdomain.com
      # 可选：首次建库直接指定管理员初始密码；不填则自动生成 16 位随机强密码
      # - ADMIN_PASSWORD=YourStrongPassword123!
    volumes:
      - /opt/zenlink/data:/app/server/data
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
      interval: 30s
      timeout: 5s
      start_period: 10s
      retries: 3
```

启动服务：

```bash
docker compose up -d
```

### 方式二：Docker Run 一行启动

```bash
mkdir -p /opt/zenlink/data

docker run -d \
  --name zenlink \
  --restart unless-stopped \
  -p 3000:3000 \
  -e TZ=Asia/Shanghai \
  -v /opt/zenlink/data:/app/server/data \
  ghcr.io/akasls/zenlink:latest
```

> [!CAUTION]
> **切勿**将 `/app/server/data` 挂载到 Nginx / CloudPanel / 宝塔的网站公开根目录（如 `htdocs/`、`wwwroot/`），该目录包含数据库 `zenlink.db`、JWT 密钥与初始密码文件，应使用独立目录（如 `/opt/zenlink/data`）。

---

## 🔑 首次登录与获取初始密码

- **访问地址**：`http://<服务器IP>:3000`（或你配置的反代域名）
- **默认管理员账号**：`admin`
- **纯净空库初始化**：首次安装仅初始化 `admin` 账号，**不预置任何默认分类或示例书签**，登录后即可按需创建。

> [!IMPORTANT]
> 为杜绝默认弱口令与明文泄露风险：
> - ZenLink **没有固定默认密码**，且**绝不将明文密码写入宿主机挂载数据卷**（即使挂载目录配置不当也不会暴露密码文件）。
> - 以下获取方式均**与宿主机 `-v` 目录映射路径完全无关**，任何部署路径通用：

#### 1. 查看容器日志末尾（最推荐，永远输出在最底部）

```bash
docker logs zenlink --tail 20
```

或直接按关键词过滤：

```bash
docker logs zenlink | grep -A 5 "初始管理员密码"
```

#### 2. 通过容器内隔离临时文件获取（与宿主机挂载路径无关）

```bash
docker exec zenlink cat /tmp/.zenlink_initial_password
```

> 该文件仅存于容器内部 `/tmp`（`0600` 权限，不落盘至挂载卷），**首次登录后修改密码即自动销毁**。

#### 3. 部署时直接通过环境变量自定义（生产环境推荐）

在 `docker run` 或 `docker-compose.yml` 中传入 `-e ADMIN_PASSWORD="YourStrongPassword123!"`，首次建库即生效，不生成临时密码也不打印明文。

<details>
<summary><b>已有旧数据库或忘记密码？一行命令重置（与挂载目录无关）</b>（点击展开）</summary>

1. 直接对运行中的容器执行密码重置（同步关闭旧 2FA 并吊销全部历史登录会话）：

```bash
docker exec -e RESET_ADMIN_PASSWORD="NewStrongPassword123!" zenlink \
  node -e "import('./server/dist/db/index.js').then(async m => { await m.initDatabase(); const s = await import('./server/dist/db/seed.js'); s.seedDatabase(); m.flushAndCloseDatabase(); })" \
  && docker restart zenlink
```

2. 若你是在 `docker-compose.yml` 中临时添加 `RESET_ADMIN_PASSWORD` 重置的，生效后请移除该变量再重启。

</details>

---

## 🌐 反向代理配置

ZenLink 后端默认信任 `127.0.0.1` 及私有内网网段的代理头，反代透传 `X-Forwarded-Proto` 与 `X-Forwarded-For` 即可自动启用 HTTPS `Secure` Cookie 与 HSTS。

<details>
<summary><b>方案 A：Caddy（自动签发与续签 HTTPS 证书，推荐）</b></summary>

```caddyfile
nav.yourdomain.com {
    reverse_proxy 127.0.0.1:3000 {
        flush_interval -1
    }
}
```

</details>

<details>
<summary><b>方案 B：Nginx / 宝塔 / CloudPanel / 1Panel</b></summary>

```nginx
server {
    listen 443 ssl http2;
    server_name nav.yourdomain.com;

    ssl_certificate     /path/to/fullchain.pem;
    ssl_certificate_key /path/to/privkey.pem;

    # 对齐服务端 50MB 附件上传上限
    client_max_body_size 50m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 关闭缓冲以确保 AI 对话 SSE 流式输出实时刷新
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 300s;
    }
}
```

</details>

---

## ⚙️ 环境变量

| 变量名 | 必填 | 默认值 | 说明 |
| :--- | :---: | :--- | :--- |
| `PORT` | 否 | `3000` | 服务监听端口 |
| `APP_URL` | 建议 | — | 对外访问完整域名（如 `https://nav.yourdomain.com`），用于 CORS 与 Passkey 校验 |
| `JWT_SECRET` | 否 | 自动生成 | JWT 签名密钥；不填则自动生成 256 位强密钥并持久化至 `data/.jwt_secret` |
| `ADMIN_PASSWORD` | 否 | 随机生成 | 首次建库指定的管理员初始密码（如数据库已存在也会同步重置密码） |
| `RESET_ADMIN_PASSWORD` | 否 | — | 强制重置既有实例的 `admin` 密码、关闭 2FA 并吊销全部旧会话 |
| `TZ` | 否 | `UTC` | 容器时区，建议设为 `Asia/Shanghai` |

### 日常更新与数据备份

```bash
# 升级到最新版本（数据卷保留，零丢失）
cd /opt/zenlink
docker compose pull && docker compose up -d

# 打包备份全量数据
tar -czf zenlink-backup-$(date +%F).tar.gz -C /opt/zenlink data
```

---

## 💻 本地源码开发

环境要求：**Node.js ≥ 22**

```bash
npm install          # 安装全部 workspace 依赖
npm run dev          # 同时启动前端 (5173) 与后端 (3000)
npm run build        # 构建前端 (vue-tsc + vite) 与后端 (tsc)
npm test             # 运行全量功能测试 (127 项) 与黑盒安全攻防测试 (137 项)
npm run test:smoke   # 运行骨干链路冒烟测试 (17 项)
```

---

## 🙏 致谢与参考项目

ZenLink 在设计与实现过程中受到以下优秀开源项目与标准的启发或兼容接入，特此诚挚致谢：

| 项目 | 致谢说明 |
| :--- | :--- |
| [**OpenList**](https://github.com/OpenListTeam/OpenList) / [**AList**](https://github.com/AlistGo/alist) | 启发了 ZenLink「我的网盘」的多云盘统一虚拟路径挂载、独立 WebDAV 多账号权限隔离架构，并支持直接挂载外部 OpenList / AList v3 实例 |
| [**Nexterm**](https://github.com/gnmyt/Nexterm) | 参考其开源 Custom Sources (`NTINDEX`) 协议，使 ZenLink「代码片段库」的运维脚本与代码片段可直接被 Nexterm 客户端订阅同步 |
| [**Model Context Protocol (MCP)**](https://modelcontextprotocol.io/) | 遵循标准 Streamable HTTP MCP 协议，使外部 AI IDE 与智能体可按最小权限安全读写个人知识库 |
| [**Vue 3**](https://vuejs.org/) · [**Vite**](https://vite.dev/) · [**Fastify**](https://fastify.dev/) | 提供极致轻快的前后端研发体验与高吞吐单容器运行能力 |
| [**Tailwind CSS**](https://tailwindcss.com/) · [**shadcn-vue**](https://www.shadcn-vue.com/) · [**Radix Vue**](https://www.radix-vue.com/) · [**Lucide**](https://lucide.dev/) | 奠定 ZenLink 极简一致的现代交互组件、深浅色主题与矢量图标体系 |
| [**sql.js**](https://sql.js.org/) · [**Marked**](https://marked.js.org/) · [**Highlight.js**](https://highlightjs.org/) · [**SortableJS**](https://sortablejs.github.io/Sortable/) | 支撑零原生编译依赖的嵌入式 SQLite 数据库、高性能 Markdown/代码高亮渲染与拖拽排序 |

---

## 📋 更新日志

### v1.6.0 (2026-12-07)

- **全新「我的网盘」多云盘直连与分享体系（`/drive` & `/d/:code`）**：
  - 无需额外部署第三方程序，原生支持挂载 **Google Drive、Microsoft OneDrive、Dropbox、阿里云盘、百度网盘、123云盘、夸克网盘、WebDAV、S3/R2/OSS、本机目录与 OpenList 实例**（内置一键挂载教程与 OAuth2 令牌换取，凭据全量 AES-256-GCM 静态加密）。
  - 内置类 OpenList 的**独立 WebDAV 多账号服务端（`/dav/*`）**，支持按账号分配可见网盘、起始根目录与读/写/删权限；新增**文件与文件夹分享（`/d/:code`）**，支持提取密码、有效期、文件夹内浏览预览与无密码单文件直链（`/api/openlist/share/:code/raw`）。
  - 极简现代的网盘主界面与预览弹窗（支持图片缩放与切换、音频/视频 Range 流式播放、PDF、Markdown 与代码高亮预览），全端移动端自适应。
- **独立「代码片段库」（`/snippets`）与 Nexterm / MCP 生态打通**：
  - 升级为独立工作台页面，支持 `{{var:default}}` 参数化命令/脚本/代码/Prompt 片段、AI 一键生成/优化脚本、软删回收站与 **Nexterm Custom Sources 订阅源**直连。
  - 新增标准 **MCP Server（`/api/mcp`）** 与 **公共图床服务**（访客仅可使用白名单外链渠道并严格禁用本机容灾直链）；图床 WebP 压缩与 EXIF 擦除迁入系统设置统一管理；新增加密完整备份导出。
- **全站视觉重构、路由持久化与体验打磨**：
  - 系统设置升级为 `/admin/:tab?` 子路由持久化（刷新保持当前设置页），合并「书签管理」与「书签分类」为「书签设置」，侧边栏按高频职能分组并统一全站主/副侧边栏名称、顶栏高度（`3rem`）、页面底色与内容间距，新增全站（除 AI 对话页）下滑超一屏自动显现的「返回顶部」悬浮按钮。
  - 浏览器扩展同步升级至 **v1.6.0**，新增代码片段库、我的网盘浏览与右键网页 AI 智能解析收藏书签。
- **深度安全审计与测试基线**：
  - 强化 WebDAV 同源 XSS 强制附件/沙箱 CSP、pre-scrypt 防爆破频控与异步哈希缓存、本机目录 `realpath` 符号链接防逃逸、RFC 7233 畸形 Range 容错、网盘分享防目录越权/防 XSS 及 Brotli 压缩性能调优。
  - 全量功能测试 **127 项**、全景黑盒安全攻防测试 **137 项**、冒烟测试 **17 项** 100% 通过，`npm audit` **0 漏洞**。

### v1.5.2 (2026-12-05)

- **CI 门禁、健康检查与定时自动全站备份**：
  - GitHub Actions 镜像构建流水线新增前置 `verify` 质量门禁（全量构建 + 功能/黑盒安全/冒烟测试全过后再推 `latest`）；新增极简无泄露健康探活接口 `GET /api/health` 并接入 Dockerfile / Compose 健康检查。
  - 新增「定时自动全站备份」调度器与后台面板：支持按 1~30 天周期自动生成全站完整快照（本机 `data/backups` / Cloudflare R2 `backups/` / 双目标），滚动保留最近 N 份自动淘汰旧档，执行记录写入系统日志并在异常时触发 TG/Bark 告警。
- **开放 API 工具链、Telegram 双向指令与全局搜索闭环**：
  - API Key 生成弹窗新增按实际勾选权限自动生成的 `curl` 验通命令一键复制；提供标准 OpenAPI 3.0 规范文件 [docs/openapi.json](docs/openapi.json) 供 Postman / Apifox / AI Agent 直接导入。
  - Telegram 双向指令统一「闪传」文案，`/clip` 默认永久有效（支持 `/clip 1h|24h|7d <内容>` 自定义时长），并新增 `/sw <链接或名称>` 快速收录软件推荐（含 SSRF 防护）；`⌘K` 全局命令面板补齐图床图片按文件名检索并回车复制容灾直链 `/api/imgbed/v/:id`。
- **书签治理、笔记外链总览、前端拆包与扩展 v1.4.1**：
  - 书签管理新增「重复书签扫描与一键移入回收站」（归一化忽略 `www.`、末尾斜杠、`http/https` 与 `utm_*` 追踪参数）及 Chrome/Edge 标准 Netscape HTML 书签导入（自动保留一/二级目录并过滤危险协议）。
  - 云笔记顶栏新增「公开分享管理」总览弹窗（一键复制或撤销全站生效中的笔记外链，并针对普通分享与阅后即焚分别加固 Cookie 绑定）；将 `AdminPanel` 内 AI 模型配置、自动备份与书签工具进一步按需异步拆包。
  - 浏览器扩展升级至 **v1.4.1**：新增右键菜单「发送选中内容到 ZenLink 闪传」（支持划选文字与链接一键静默同步）。
- **测试与安全基线**：
  - 全量功能测试 **109 项**、全景黑盒安全攻防测试 **127 项**、冒烟测试 **17 项** 100% 通过，`npm audit` **0 漏洞**。

### v1.5.1 (2026-12-05)

- **开放 API 与细粒度权限 API Key 体系（含 [docs/API.md](docs/API.md)）**：
  - 系统管理新增「开放 API」页签，支持生成/编辑/启停/吊销 `zlk_` API Key，仅持久化不可逆 SHA-256 哈希；支持按 6 大模块（书签 / 笔记 / 待办 / 图床 / 闪传 / 软件推荐）精细勾选 `:read` / `:write` 权限。
  - 认证中间件支持 `Authorization: Bearer` 与 `X-API-Key` 请求头（严禁 URL Query 传参），严格阻断 API Key 访问账号安全、密钥管理、全站备份、通知/AI/图床凭据与系统日志等高危管理接口，并内置单 Key 120 次/分钟与非法探测单 IP 限流保护。
- **系统日志中心（推送日志 / 运行日志 / 安全日志）与 Telegram 推送诊断**：
  - 系统管理新增「系统日志」页签，统一查看 **推送日志**（TG/Bark 待办推送、测试推送、登录审批与告警）、**运行日志**（服务启动、定时提醒巡检、书签死链巡检、自动磁盘清理、全站备份还原与 AI 降级）与 **安全日志**，支持级别筛选、搜索、复制详情与清空。
  - 精准翻译 Telegram 常见报错（如 `bot can't initiate conversation with a user` 明确指引先给 Bot 发送 `/start`），并在通知设置页补充操作说明。
- **软件推荐体验、AI 分析与全局搜索补齐**：
  - 软件推荐侧边栏升级为与导航书签一致的一级/二级可展开分类树（移除「全部软件推荐」），默认初始化 **Windows / iOS / 安卓 / 浏览器插件** 一级菜单与对应实用二级分类；优化卡片排版让用户一眼看懂软件用途，并接入 `⌘K` 全局命令面板搜索。
  - 重构软件 AI 分析：支持 GitHub 仓库本名提取、页面正文/H1/OG 摘录、完整父子分类路径优先匹配二级分类、剔除托管平台域名防误判、剥离 `<think>` 与容错 JSON 解析；导航书签页移除私有书签的橙色锁图标；全站备份补全 `extension` 平台及活跃闪传/附件导出与还原。
- **浏览器扩展 v1.4.0 体验升级**：
  - 闪传支持多附件/粘贴截图暂存与文本合并发送、自动 5 秒静默刷新（移除右上角手动刷新按钮）、卡片内图片缩略图预览、编辑修改到期日与公开/密码短链分享；图床移除占位上传卡片改为整页拖拽遮罩上传，并支持点击图片卡片直接修改分类。
  - 书签移除「全部」胶囊默认直达首分类且顶部跨分类全局搜索；主界面支持 `Tab` / `Shift+Tab` 循环切换功能模块；全量原生 `<select>` 升级为与扩展风格统一的自定义下拉组件。
- **深度安全审计与加固**：
  - 强化 API Key 权限解析对 URL 百分号编码与大小写的双重规范化校验，阻断 API Key 访问 `/api/bookmarks/check-settings` 等系统配置接口并确保 `POST /api/auth/logout` 绝不可被 API Key 触发会话吊销。
  - 为系统日志与安全审计日志增加落库前敏感凭据自动脱敏（擦除 Telegram Bot Token、ZenLink API Key、`Bearer`/`sk-` 令牌与 Bark Device Key），杜绝异常堆栈或网络报错回显泄漏密钥。
  - 收紧笔记加密分享附件 Cookie 鉴权：撤销分享或软删笔记后，既有 `share_access` Cookie 立即失效。
- **测试与安全基线**：
  - 全量功能测试 **105 项**、全景黑盒安全攻防测试 **126 项**、冒烟测试 **17 项** 100% 通过，`npm audit` **0 漏洞**。

### v1.5.0 (2026-12-04)

- **全新「软件推荐」工作台（`/software`）**：
  - 支持 **PC / 安卓 / iOS** 一级平台菜单与二级分类树管理（后台「推荐分类」与书签分类统一风格并默认收起），侧边栏内置搜索与新建推荐入口。
  - 支持 **AI 智能生成介绍与自动选择分类**、官网/多下载地址/预览图上传、前台卡片拖拽排序与私有分类媒体严格鉴权隔离。
- **「闪传」全面重构（原云剪贴板）**：
  - 全面更名为**闪传**并采用高密度卡片网格流（无独立二级侧边栏，首张「添加闪传」卡片点击展开宽幅弹窗编辑器），支持 Markdown 与图片/文件混排、**AI 智能整理**、默认永不过期及已有条目自定义到期时间修改、后台自动刷新。
  - 新增**公开/密码短链分享（`/c/:code`）**与右上角**公开分享管理弹窗**（可统一修改分享密码、到期时间或撤回分享）；闪传附件与笔记附件统一遵循系统「附件存储驱动（本机 / Cloudflare R2）」设置（并补充清晰存储归属说明）。
- **全局回收站体系与自动后台磁盘维护**：
  - 图床与闪传同步接入**软删除回收站**，全站四大回收站（书签 / 笔记 / 图床 / 闪传）统一换用专用 `Recycle` 图标并支持在系统常规设置中自定义**回收站保留天数（1~365 天）**。
  - 移除「系统设置 → 磁盘空间统计与孤儿文件瘦身」手动卡片，改为**后台全自动定时调度**（服务启动 2 分钟后首次执行，之后每 6 小时自动巡检，安全清理遗留 `.tmp` 及超过 1 小时未被引用的孤儿附件/图标，自动保护 AI 对话及回收站内引用文件）。
- **认证体验、全局视觉统一与交互细节打磨**：
  - 安全与认证支持配置**优先登录方式**（账号密码 / Passkey / Telegram 审批，登录页与弹窗自动优先呈现）；Telegram 审批按钮精简为纯数字校验按钮。
  - 系统常规设置支持**侧边栏功能模块拖拽排序**；笔记/图床/待办/闪传顶栏全面统一为无分割线 `3rem` 高度、`max-w-[1600px]` 容器与纯图标右上角操作栏，修复导航书签首分类标题高度对齐、闪传页主侧栏展开图标错位、全局搜索关闭图标重叠与移动端图床渠道/闪传编辑弹窗溢出问题。
  - 「我的待办」侧边栏默认视图升级为**近期待办**（仅展示 14 天内未完成待办与待续费订阅，移除图标彩色高亮）；浏览器扩展将数量统计移至左上角标题旁并将同步按钮精简为图标置于设置左侧。
- **发布级安全审计与测试基线**：
  - 闪传公开分享 Cookie 升级为 256 位随机持久化密钥签名（杜绝静态回退密钥），备份导出严格过滤 `internal_*` 内部密钥并在导入时保留，修复软件推荐二级分类在私有父分类下的媒体越权访问边界，并补齐 `.gitignore` / `docker-entrypoint.sh` 数据目录隔离。
  - 全量自动化功能测试 **102 项**、全景黑盒安全攻防测试 **122 项**、冒烟测试 **17 项** 100% 通过，`npm audit` **0 漏洞**，生产构建实机 HTTP 与浏览器端到端验证通过。

### v1.4.0 (2026-12-03)

- **全新安全中心升级（TG 审批免密登录 · 设备踢下线 · 登录告警 · 审计日志）**：
  - 支持 **Telegram 数字匹配审批免密登录**（Web 端 + 浏览器扩展）：在公用/新设备输入用户名即可通过绑定的 Telegram 核对数字一键授权，防用户名枚举、点错即作废、按 IP 限流防轰炸。
  - 新增**临时会话时长配置**、**独立设备会话列表管理**（单设备踢下线 / 一键下线其他设备）、**新设备异地登录告警推送**以及**安全审计日志**（自动保留最近 200 条关键登录、备份、清理与 Bot 写入记录）。
- **效率工作台全面补强**：
  - **跨设备云剪贴板（Web + 扩展）**：支持文本、图片、文件极速闪传，支持 10 分钟 ~ 7 天自动销毁与置顶常驻；严格鉴权隔离，上传 HTML/SVG 强制魔数检测并降级沙箱附件防 XSS。
  - **全局命令面板（`⌘K` / `Ctrl+K`）**：一站式秒搜书签、笔记、待办并快速跳转各工作台、切换主题或锁定会话。
  - **书签 / 笔记 30 天回收站**：软删除留存 30 天（到期自动清理），支持随时恢复、彻底删除与清空；软删笔记立即吊销原外链分享。
  - **笔记历史版本快照 + `[[笔记]]` 站内双链**：修改保存自动留存最近 10 版快照支持对比预览与一键回滚；Markdown 预览自动识别 `[[笔记标题]]` 点击跳转、底部展示反向链接并支持工具栏快捷插入双链。
  - **Telegram Bot 双向随手记 / 随手存**：严格绑定 `tg_chat_id` 与安全中心独立开关，给 Bot 发链接自动存书签（`/bm-p` 私有）、`/note` 记笔记、`/todo` `/sub` 建待办订阅、`/clip` 或发图片/文件同步云剪贴板（含 SSRF 拦截与魔数检测）。
  - **更多高频体验**：待办/订阅 **iCalendar (`.ics`) 系统日历只读订阅**、AI 对话支持 **`@` 挂载我的笔记上下文**、书签定期自动死链巡检与状态筛选、**侧边栏功能模块自定义显隐开关**。
- **工程运维、前端性能与浏览器扩展 v1.3.4 体验优化**：
  - **数据库 `.tmp` 自动清理与磁盘孤儿文件瘦身**：服务启动自动清理历史异常遗留的 `zenlink.db.*.tmp` 临时文件；系统设置新增「磁盘空间统计与孤儿文件瘦身」面板，安全扫描并一键清理未被引用的孤儿附件/图床/剪贴板文件与图标缓存（自动保护有效及回收站内引用文件）。
  - **前端首屏与大组件异步拆包**：拆分 `sortablejs`、`@simplewebauthn/browser` 及 `AdminPanel` 内部多个重型管理子标签为按需懒加载，`AdminPanel` 体积缩减 ~33%，首页首屏剥离 ~46 kB 非必要拖拽依赖。
  - **浏览器扩展 v1.3.4 升级**：同步支持 Telegram 审批免密登录与云剪贴板闪传；重构**网页划词翻译浮窗**为极简自适应尺寸（短词紧凑小巧、长文自动扩展滚动、移除重复原文与冗余底栏）。
- **测试与安全基线**：
  - 全量自动化功能测试扩展至 **95 项**、全景黑盒安全攻防测试 **119 项**、冒烟测试 **17 项** 100% 通过，`npm audit` 保持 **0 漏洞**。

### v1.3.2 (2026-11-30)

- **全新「我的待办」与订阅续费提醒模块（Web + 扩展 v1.3.2）**：
  - 支持待办事项与周期性订阅续费提醒（每周 / 每月 / 每季 / 每年 / 一次性），内建定制日历时间选择器（`DateTimePicker`）、30 种常用优先币种、月均 CNY 支出统计、一键「已续费」周期顺延与 60 秒后台定时巡检。
  - **AI 对话快速创建**：在 AI 对话发送带提醒意图消息（如「提醒我明天上午10点提交周报」「设置 VPS 每月15号 25元续费提醒」）即可自动解析并写入待办/订阅（有外部 LLM Key 时走隐式结构化标签提取，未配置外部模型时走本地确定性自然语言兜底解析）。
  - **Telegram Bot 与 Bark 推送 + 一键完成**：系统设置新增「通知提醒」配置页（Bot Token 与 Bark URL 全量掩码脱敏 + 防跨源窃取 + SSRF 拦截）；TG 推送附带消息底部「已完成待办 / 已完成续费」内联按钮（6 秒回调轮询自动完成并更新按钮状态）；Bark 支持配置「推送一键完成回调地址」后附带 HMAC 签名防重放快捷链接，点击通知即可幂等完成或顺延周期。
- **图床多渠道容灾与交互全面升级**：
  - 将图床渠道配置统一整合至「系统设置 → 图床渠道与分类」，支持按优先级拖拽排序与单图多渠道同步冗余备份；默认复制本域名智能容灾直链 `/api/imgbed/v/:id`，当首选渠道失效时自动顺延回退至下一可用渠道。
  - 主侧边栏顺序调整为 **网址导航 → AI 对话 → 我的笔记 → 我的图床 → 待办提醒**（图床与待办侧栏标题更名为「我的图床」「我的待办」），支持文件多选批量改分类/删除、全站零外层滚动条与移动端防误触缩放锁定。
- **浏览器扩展 v1.3.2 同步升级**：
  - 底部导航同步拓展为 **导航 · AI · 笔记 · 图床 · 待办** 五大工作台，完整支持图床上传/分类/渠道配置/右键直传与待办/订阅全量管理、全币种表单及 AI 对话联动建待办。
- **安全与测试基线升级**：
  - 新增通知配置 SSRF/跨源凭证校验、`public_base_url` 协议校验、`/api/reminders/quick-action/:code` 每 IP 限流与周期签名防重放、链接预览爬虫防误触发防护；全量功能测试 **81 项**、全景黑盒安全攻防测试 **111 项**、冒烟测试 **17 项** 全部通过，`npm audit` **0 漏洞**。

### v1.3.0 (2026-11-30)

- **全新多渠道极速图床（Web + 浏览器扩展 v1.3.0）**：
  - 支持 **本机存储**、**Cloudflare R2**（可一键复用系统存储 R2 或独立配置）、**Telegram Bot**（`sendDocument` 原图上传 + 服务端代理防 Token 暴露）以及 **自定义 HTTP 上传接口**（支持自定义方法/文件字段/请求头/附加表单字段/JSON 嵌套路径如 `attachment.url` 提取与固定前缀拼接）。
  - Web 端接入主侧边栏（快捷键 `⌘4`/`Ctrl+4`）与 `/imgbed` 路由，支持拖拽/点选/`Ctrl+V` 剪贴板粘贴上传常见图片与视频、大图预览与 URL/Markdown/HTML/BBCode 一键复制。
  - 浏览器扩展同步新增「图床」标签页、扩展内四渠道配置管理与**网页图片右键直传图床并自动复制直链**。
  - 严格对齐安全基线：图床配置敏感凭据脱敏与防跨源外发、自定义接口与 TG 端点全量走 `safeFetch` 阻断 SSRF、魔数校验拦截伪装 SVG/HTML 脚本上传、公开路由强制 `nosniff` + `sandbox` CSP。

### v1.2.2 (2026-11-29)

- **浏览器扩展 v1.2.7 与自动发包下载**：新增 GitHub Actions 扩展包自动构建与 Releases 发布流，在 README 顶部及专区提供一键下载直链；修复浮窗失焦关闭后输入内容丢失问题（全视图草稿自动保存与恢复，登录密码/2FA 仅存于内存级 `chrome.storage.session` 不落盘），补充浏览器启动时侧边栏状态同步并修复页面内弹窗拖拽选字误关闭。
- **纯净首次安装与空态引导**：首次建库仅初始化管理员账号，不再预置默认分类与示例书签；主界面新增空导航引导提示与未分类书签独立展示区，页脚版权信息更新为 `Copyright 2026 ZenLink · GitHub`。
- **全量安全审计与纵深加固**：
  - **私有资源与接口隔离**：私有书签 Favicon 物理隔离至 `data/favicons_private/`（`0700` 权限，纳入 `.gitignore` / `.dockerignore`），拦截子串域名绕过与任意 `?icon=` 公网代理；加密分享在验密前隐藏原标题；`/api/settings` 改为严格白名单输出；AI/R2 接口阻断将已保存密钥跨源外发；SPA fallback 仅放行 `GET`/`HEAD`。
  - **认证与防爆破强化**：登录失败按 IP 维度限流（防止分布式登录失败引发全局管理员 DoS）；`POST /api/auth/logout` 服务端递增 `token_version` 即时吊销历史 JWT；分享密码强化最小长度与跨 IP 全局防爆破；修复管理员改名后 `RESET_ADMIN_PASSWORD` 找回失效问题；为 `change-username` 补齐限流与控制字符过滤并定时回收过期 TOTP 临时密钥。
  - **边界校验与客户端/扩展加固**：为书签/笔记 `categoryId` 增加外键存在性 `400` 校验，为 AI 对话与写作接口补齐 Zod 严格入参边界，收紧附件路径分隔符边界与分享码格式校验；前端与浏览器扩展同步拦截非 `http(s)` 危险协议及预览注入风险，清理残留旧文案。
  - **测试基线升级**：自动化功能测试 **71 项**、全景黑盒安全攻防测试扩展至 **105 项**、冒烟测试 **17 项**全部 100% 通过，`npm audit` 保持 **0 漏洞**。

### v1.2.1 (2026-11-29)

- **修复容器健康检查误报**：将 [Dockerfile](Dockerfile) 与 [docker-compose.yml](docker-compose.yml) 的 `HEALTHCHECK` 改为 Node 22 原生 `fetch` 直连 `127.0.0.1`，彻底解决 Alpine BusyBox `wget` 参数不兼容及 IPv6 `localhost` 导致容器显示 `unhealthy` 的问题。
- **强化初始密码防泄露与零路径依赖获取**：初始密码不再写入宿主机挂载数据卷（杜绝误挂 Web 目录导致明文泄露），改由容器启动完毕后输出至标准输出末尾（`docker logs zenlink --tail 20`）并仅在容器隔离 `/tmp` 留存一次性 `0600` 临时文件（改密即毁）；同步收紧 `zenlink.db` 与 `.jwt_secret` 权限至 `0600` 并全面美化 README。
- **浏览器扩展视觉统一 (v1.2.6)**：移除插件弹窗、侧边栏、划词翻译悬浮球与页内收藏模态框中的旧红色主题，全面统一为主站 Shadcn Zinc 极简炭黑/深浅双色体系。

### v1.2.0 (2026-11-28)

- **极简图标重设计**：全新几何双链 `Z` 风格图标，统一覆盖 Web Favicon、PWA（192/512/Apple Touch）与浏览器扩展，收敛主题色为深炭黑 Zinc 体系。
- **控制台与交互修复**：清零 `AdminPanel` 中 `DialogDescription` 未解析告警并为全站弹窗补齐无障碍描述；修复登录表单重复提交、书签删除缺少二次确认与 401 状态不同步问题。
- **全链路性能提速**：后端接入 Brotli/Gzip 压缩、弱 ETag 304 协商缓存、SQL 复合索引与异步防抖落盘；前端拆分重型面板按需懒加载，消除多分类 `O(N²)` 过滤，支持本地毫秒级搜索与 Markdown 渲染 LRU 缓存。
- **全量安全审计与加固**：加密分享附件改用作用域限定 `share_access` HttpOnly Cookie 鉴权；加固 `safeFetch` 跨源重定向头剥离、禁用 AI 上游重定向、全端拦截危险协议 URL；安全黑盒测试扩展至 **93 项**并 100% 通过；基础镜像升级至 `node:22-alpine`。

### v1.1.0

- 全面迁移至 Shadcn 极简视觉体系（Tailwind CSS + Radix Vue + Lucide）。
- 完善在线云笔记（Markdown 编辑、标签归档、R2 附件、安全短链与阅后即焚）与多模型 AI 工作台。
- 新增 Chrome/Edge MV3 浏览器扩展，支持侧边栏/弹窗切换、网页划词翻译与快捷收藏书签。

---

<div align="center">

**[MIT License](LICENSE)** · Crafted with care for self-hosters

</div>
