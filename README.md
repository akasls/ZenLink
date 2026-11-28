# ZenLink

[![Build Docker Image](https://github.com/akasls/ZenLink/actions/workflows/docker-build.yml/badge.svg)](https://github.com/akasls/ZenLink/actions)
[![Docker Image](https://img.shields.io/badge/docker-ghcr.io%2Fakasls%2Fzenlink-18181b.svg)](https://github.com/akasls/ZenLink/pkgs/container/zenlink)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

ZenLink 是一款极简、高速、单容器自托管的个人工作台，集成 **网址导航**、**Markdown 云笔记**、**多模型 AI 助手** 与 **浏览器扩展**。

## 项目简介

- **网址导航**：二级分类树与拖拽排序、私密书签/分类隔离、AI 智能元数据提取与简介提炼、Favicon 本地磁盘持久化缓存。
- **在线云笔记**：Markdown 实时编辑与标签/分类归档、本地与 Cloudflare R2 附件存储、安全短链分享（公开、密码保护、阅后即焚）。
- **AI 智能工作台**：支持 OpenAI 兼容接口，对话主模型 / 写作助手 / 导航解析 / 浏览器扩展四轨独立配置，支持流式输出、角色预设与私密无痕模式。
- **生产级安全**：SQL 参数化查询、SSRF 私有网段与 DNS Rebinding 拦截、严格 CSP/CORS 策略、JWT 版本吊销、TOTP 2FA 与 Passkey (WebAuthn) 登录。
- **技术栈**：Vue 3 + TypeScript + Pinia + Tailwind CSS + Radix Vue (Shadcn 风格) + Fastify + sql.js (WASM SQLite)，支持 PWA 安装与 `linux/amd64` / `linux/arm64` 多架构 Docker 部署。

---

## 安装说明

### 1. Docker Run（推荐）

```bash
docker run -d \
  --name zenlink \
  --restart unless-stopped \
  -p 3000:3000 \
  -v $(pwd)/zenlink_data:/app/server/data \
  ghcr.io/akasls/zenlink:latest
```

### 2. Docker Compose

创建 `docker-compose.yml`：

```yaml
services:
  zenlink:
    image: ghcr.io/akasls/zenlink:latest
    container_name: zenlink
    restart: unless-stopped
    ports:
      - "3000:3000"
    volumes:
      - ./zenlink_data:/app/server/data
    healthcheck:
      test: ["CMD", "wget", "--no-verbose", "--tries=1", "--spider", "http://localhost:3000/api/settings"]
      interval: 30s
      timeout: 5s
      retries: 3
```

启动服务：

```bash
docker compose up -d
```

### 首次登录与常用环境变量

- 访问地址：`http://<服务器IP>:3000`
- 管理员账号：`admin`
- 初始密码：首次启动自动生成随机高强度密码并输出到容器日志，也可在宿主机数据卷 `zenlink_data/.initial_admin_password` 中查看，或通过环境变量指定：

| 环境变量 | 说明 | 默认值 |
| --- | --- | --- |
| `PORT` | 服务监听端口 | `3000` |
| `JWT_SECRET` | JWT 签名密钥（不填则自动生成并持久化至数据卷） | 自动生成 |
| `ADMIN_PASSWORD` | 首次建库时指定的管理员初始密码 | 随机生成 |
| `RESET_ADMIN_PASSWORD` | 重置既有实例的管理员密码并强制注销旧会话 | — |

### 3. 本地源码开发（Node.js ≥ 22）

```bash
npm install
npm run dev      # 启动前端 (5173) 与后端 (3000)
npm run build    # 构建前端与后端生产产物
npm test         # 运行全量功能与黑盒安全测试
```

---

## 更新日志

### v1.2.0 (2026-11-28)

- **视觉与图标重构**：全新设计极简几何双链 `Z` 风格项目图标，统一更新 Web Favicon、PWA（192/512/Apple Touch）与浏览器扩展全套图标，同步收敛主题色为深炭黑 Zinc 体系。
- **控制台与交互修复**：修复 `AdminPanel` 中 `DialogDescription` 未解析的 Vue 警告，为全站所有弹窗补齐无障碍 `DialogDescription`；修复登录表单回车重复提交、书签删除缺少二次确认、未登录态与 401 失效同步等交互问题。
- **全链路性能提速**：
  - 后端新增 Brotli/Gzip 响应压缩（`@fastify/compress`）、弱 ETag 条件请求（`304 Not Modified` 毫秒级返回）、关键查询 SQL 复合索引与异步防抖落盘、新增批量分类排序接口 `PUT /api/categories/reorder`。
  - 前端拆分 `AdminPanel` / `NotesPanel` / `AIChatPanel` 及弹窗为按需异步块，消除多分类下 `O(N²)` 重复过滤，书签卡片移除大列表 Tooltip 挂载开销并引入 `content-visibility: auto`，支持本地毫秒级即时搜索与 Markdown 渲染 LRU 缓存。
- **全量安全审计与加固**：
  - 加固分享笔记附件鉴权：加密分享须先通过密码校验并签发作用域限定 HttpOnly Cookie（`share_access`），杜绝未验密直接访问附件。
  - 加固 `safeFetch` 跨源重定向时剥离敏感认证头、禁用 AI 接口 302 跳转、AI SSE 流式响应继承安全头、全端拦截 `javascript:`/`vbscript:` 等危险协议 URL、扩展层加固 DOM 与消息来源校验。
  - 安全黑盒回归测试扩展至 **93 项**并 100% 通过，升级 Docker 基础镜像至 `node:22-alpine`，全量依赖 `npm audit` 0 漏洞。

### v1.1.0

- 全面迁移至 Shadcn 极简视觉体系（Tailwind CSS + Radix Vue + Lucide 图标）。
- 完善在线云笔记（Markdown 编辑、标签、附件存储、安全短链/阅后即焚分享）与多模型 AI 工作台。
- 新增 Chrome/Edge MV3 浏览器扩展，支持侧边栏/弹窗模式切换、网页划词翻译、书签快捷收藏与扩展专属模型配置。

---

## License

[MIT License](LICENSE)
