# ZenLink 开放 API 接入文档

ZenLink 提供基于细粒度权限控制的开放 RESTful API 与标准 **MCP Server (`/api/mcp`)**，支持使用独立 **API Key** 对 **书签、云笔记、代码片段库、待办订阅、图床、闪传** 等模块执行安全读取与写入，适用于 Cursor / Claude / Windsurf、Raycast、iOS 快捷指令、浏览器脚本与自动化工作流集成。

> **OpenAPI 3.0 规范文件**：可直接导入 Postman / Apifox / Insomnia 或 AI Agent 工具调用 → [`docs/openapi.json`](./openapi.json)

---

## 1. 生成与管理 API Key

1. 使用管理员账号登录 ZenLink Web 端；
2. 进入左侧底部 **系统设置 → 开放 API**；
3. 点击 **「生成 API Key」**，填写密钥名称、有效期，按最小权限原则勾选所需模块的 **读取 (`:read`) / 写入 (`:write`)** 权限；
4. 创建成功后页面将**仅此一次**展示完整明文密钥（格式：`zlk_<48位十六进制>`），请立即复制保存。服务端仅持久化其不可逆 SHA-256 哈希。

---

## 2. 认证方式

支持以下两种请求头传递 API Key（二选一）：

```http
Authorization: Bearer zlk_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

或：

```http
X-API-Key: zlk_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

> **安全约定**
> - **严禁**通过 URL 查询参数（如 `?token=...` 或 `?api_key=...`）传递密钥，服务端不会接受 query 鉴权。
> - API Key **严格禁止访问高危管理与凭据接口**：包括 `/api/auth/*`、`/api/api-keys*`、`/api/backup/*`、`/api/ai/*`、`/api/storage/*`、`/api/settings*`、`/api/system-logs*`、`/api/reminders/notify-settings*`、`/api/reminders/ics-token*`、`/api/imgbed/profiles*`、`/api/imgbed/public-settings*`、`/api/openlist*`、`/api/snippets/nexterm-settings*`、`/api/snippets/nexterm/import`、`/api/bookmarks/check-settings*`，无论勾选何种权限均返回 `403 Forbidden`。

---

## 3. 权限 Scope 矩阵

| 权限标识 | 允许的 HTTP 方法 | 覆盖接口范围 |
| :--- | :--- | :--- |
| `bookmarks:read` | `GET` / `HEAD` | `/api/bookmarks*`、`/api/categories*`、`/api/favicon*` |
| `bookmarks:write` | `POST` / `PUT` / `PATCH` / `DELETE` | `/api/bookmarks*`、`/api/categories*` |
| `notes:read` | `GET` / `HEAD` | `/api/notes*`、`/api/note-categories*`、`/api/shares*` |
| `notes:write` | `POST` / `PUT` / `PATCH` / `DELETE` | `/api/notes*`、`/api/note-categories*`、`/api/shares*` |
| `reminders:read` | `GET` / `HEAD` | `/api/reminders*`（不含通知渠道密钥与 ICS 令牌） |
| `reminders:write` | `POST` / `PUT` / `PATCH` / `DELETE` | `/api/reminders*`（不含通知渠道密钥与 ICS 令牌） |
| `imgbed:read` | `GET` / `HEAD` | `/api/imgbed/items*`、`/api/imgbed/categories*`、`/api/imgbed/trash` |
| `imgbed:write` | `POST` / `PUT` / `PATCH` / `DELETE` | `/api/imgbed/upload`、`/api/imgbed/transfer-url`、`/api/imgbed/items*`、`/api/imgbed/categories*`、`/api/imgbed/trash` |
| `clipboard:read` | `GET` / `HEAD` | `/api/clipboard`、`/api/clipboard/events`、`/api/clipboard/trash`、`/api/clipboard/file/:id`、`/api/clipboard/asset/:key` |
| `clipboard:write` | `POST` / `PUT` / `PATCH` / `DELETE` | `/api/clipboard*`（发送、上传附件、二维码生成、编辑、分享、删除） |

---

## 4. 通用状态码

| HTTP 状态码 | 含义 |
| :---: | :--- |
| `200` / `201` | 请求成功 / 资源创建成功 |
| `400` | 请求参数校验失败（返回 `{ "error": "..." }`） |
| `401` | 未携带密钥，或 API Key 无效、已禁用、已过期 |
| `403` | API Key 缺少对应模块权限（`{ "error": "当前 API Key 缺少所需权限：..." }`）或访问了受保护管理接口 |
| `404` | 目标资源不存在 |
| `413` | 上传文件超过大小上限 |
| `429` | 请求过于频繁（单个 API Key 上限 120 次/分钟；非法密钥单 IP 连续探测将触发 1 分钟限流） |

---

## 5. 五大模块接口速查与示例

下文示例均以环境变量表示：

```bash
export ZENLINK_URL="https://nav.example.com"
export ZENLINK_KEY="zlk_你的API密钥"
```

### 5.1 书签与分类 (`bookmarks:read` / `bookmarks:write`)

| 操作 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 读取书签列表 | `GET /api/bookmarks?categoryId=&search=` | 携带 `bookmarks:read` 可返回含私有书签在内的全部书签 |
| 读取分类列表 | `GET /api/categories` | 返回一级与二级分类树 |
| 新增书签 | `POST /api/bookmarks` | JSON: `{ title, url, description?, categoryId?, backupUrl?, favicon?, isPrivate? }` |
| 修改书签 | `PUT /api/bookmarks/:id` | JSON 字段同上（可选局部更新） |
| 软删除书签 | `DELETE /api/bookmarks/:id` | 移入回收站 |

```bash
# 读取全部书签
curl -H "Authorization: Bearer $ZENLINK_KEY" \
  "$ZENLINK_URL/api/bookmarks"

# 添加一条书签
curl -X POST "$ZENLINK_URL/api/bookmarks" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "GitHub",
    "url": "https://github.com",
    "description": "全球最大的代码托管与开源协作平台",
    "categoryId": 1,
    "isPrivate": false
  }'

# 修改书签
curl -X PUT "$ZENLINK_URL/api/bookmarks/12" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -H "Content-Type: application/json" \
  -d '{"title": "GitHub 官网", "description": "开源代码仓库"}'
```

---

### 5.2 云笔记 (`notes:read` / `notes:write`)

| 操作 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 读取笔记列表 | `GET /api/notes?categoryId=&tag=&search=` | 支持按分类、标签与关键词过滤 |
| 读取笔记分类 | `GET /api/note-categories` | 返回全部笔记分类 |
| 新建笔记 | `POST /api/notes` | JSON: `{ title, content, categoryId?, tags?, isPinned? }` |
| 批量导入 Markdown | `POST /api/notes/import-markdown` | JSON: `{ categoryId?, files: [{ filename, content }] }`（自动解析 Frontmatter 标题与标签，单次最多 100 篇） |
| 修改笔记 | `PUT /api/notes/:id` | 自动保留最近 10 版历史快照；支持 `isEncrypted: true` 标记前端 E2EE 密文笔记 |
| 软删除笔记 | `DELETE /api/notes/:id` | 移入回收站并吊销外链分享 |
| 参数化片段库 | `GET / POST / PUT / DELETE /api/snippets` | 管理 `{{var}}` / `{{var:default}}` 代码、命令与 Prompt 片段，支持 `nexterm_type` (`auto`/`snippet`/`script`/`none`) 与 `os_filter`；`DELETE` 为软删除移入回收站 |
| 片段库回收站 | `GET /api/snippets/trash`、`POST /api/snippets/:id/restore`、`DELETE /api/snippets/:id/permanent`、`DELETE /api/snippets/trash` | 查看回收站、一键恢复、彻底删除或清空片段回收站（按系统回收站保留天数自动清理） |
| 片段库 AI 脚本助手 | `POST /api/snippets/ai-assist` | 仅管理员会话可用：JSON `{ mode: "generate"\|"optimize"\|"nexterm", prompt?, content?, title?, category?, language? }`，复用系统 AI 配置生成或优化脚本 |
| Nexterm 订阅源（供 Nexterm 接入） | `GET /api/snippets/nexterm/:token/NTINDEX` & `/:folder/:filename`、`GET / POST /api/snippets/nexterm-settings` | 完整实现 [gnmyt/Nexterm](https://github.com/gnmyt/Nexterm) Custom Sources 协议（仅管理员开关与重置令牌），在 Nexterm「Settings → Sources」填入 `https://<域名>/api/snippets/nexterm/<token>` 即可同步 |
| MCP Server 协议端点 | `POST /api/mcp` | Streamable HTTP JSON-RPC 2.0，按 API Key 权限开放标准工具供外部 AI 直连（端到端加密笔记永不暴露） |

```bash
# 新建 Markdown 笔记
curl -X POST "$ZENLINK_URL/api/notes" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "每日工作记录",
    "content": "## 今日待办\n- 完成接口联调\n- 整理发布清单",
    "tags": ["工作", "日志"],
    "isPinned": false
  }'
```

---

### 5.3 待办与订阅提醒 (`reminders:read` / `reminders:write`)

| 操作 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 读取待办列表 | `GET /api/reminders?filter=upcoming\|todo\|subscription\|completed&search=` | 返回 `reminders` 与多币种账单统计 `stats` |
| 新建待办/订阅 | `POST /api/reminders` | JSON: `{ type: "todo"\|"subscription", title, notes?, priority?, due_at?, advance_days?, billing_cycle?, price?, currency?, auto_renew?, notify_channels? }` |
| 自然语言快捷新建 | `POST /api/reminders/quick` | JSON: `{ text, type?: "todo"\|"subscription" }`，自动识别时间与费用 |
| 读取/覆盖/刷新汇率 | `GET` / `PUT /api/reminders/fx-rates`、`POST /api/reminders/fx-rates/refresh` | 管理多币种订阅折算 CNY 的自定义汇率与参考汇率同步 |
| 修改待办/订阅 | `PUT /api/reminders/:id` | 支持修改标题、时间、状态 (`pending` / `completed`) 等 |
| 删除待办/订阅 | `DELETE /api/reminders/:id` | 永久删除 |

```bash
# 添加一条待办
curl -X POST "$ZENLINK_URL/api/reminders" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "todo",
    "title": "提交月度服务器续费审批",
    "priority": "high",
    "due_at": "2026-12-10T10:00:00+08:00",
    "notify_channels": ["telegram", "bark"]
  }'
```

---

### 5.4 我的图床 (`imgbed:read` / `imgbed:write`)

| 操作 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 读取图片列表 | `GET /api/imgbed/items?categoryId=&search=&limit=50&offset=0` | 返回 `items` 与 `total` |
| 读取图片分类 | `GET /api/imgbed/categories` | 返回分类及计数 |
| 上传图片/视频 | `POST /api/imgbed/upload` | `multipart/form-data`，字段 `file`（可选 `categoryId`） |
| 公共图床开放渠道 | `GET /api/imgbed/public/channels` | 无需登录：返回管理员开放的独立外链渠道白名单与单图上限（绝不暴露密钥） |
| 公共图床访客上传 | `POST /api/imgbed/public/upload` | 无需登录：`multipart/form-data`（`file` + 可选 `profileId`），**仅返回目标渠道直链 URL，严格禁止返回或访问本机容灾 `/api/imgbed/v/:id`** |
| 公共图床策略配置 | `GET / POST /api/imgbed/public-settings` | 仅管理员会话可用：配置启用状态、白名单直链渠道、体积上限与单 IP 每小时频控 |
| 批量外链安全转存 | `POST /api/imgbed/transfer-url` | JSON: `{ urls: string[], referer?, profileId?, categoryId? }`，内置 SSRF 隔离与图片魔数校验（单次最多 20 张） |
| 修改图片分类 | `PUT /api/imgbed/items/:id` | JSON: `{ categoryId: number \| null }` |
| 软删除图片 | `DELETE /api/imgbed/items/:id` | 移入图床回收站 |

```bash
# 上传一张图片并自动同步至已启用渠道
curl -X POST "$ZENLINK_URL/api/imgbed/upload" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -F "file=@./screenshot.png"

# 修改图片所属分类
curl -X PUT "$ZENLINK_URL/api/imgbed/items/<ITEM_UUID>" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -H "Content-Type: application/json" \
  -d '{"categoryId": 2}'
```

---

### 5.5 跨设备闪传 (`clipboard:read` / `clipboard:write`)

| 操作 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 读取闪传列表 | `GET /api/clipboard?search=` | 返回未过期的全部活跃闪传 |
| 实时同步事件流 (SSE) | `GET /api/clipboard/events` | `text/event-stream`，跨设备新增/修改/删除闪传时秒级推送 `change` 事件 |
| 生成本地二维码 | `POST /api/clipboard/qr` | JSON: `{ text }`（1~1500 字符），返回 PNG base64 `{ dataUrl }` |
| 发送文本/图文混排 | `POST /api/clipboard` | JSON: `{ content, ttlMinutes?, isPinned?, attachments? }`（`ttlMinutes=0` 为永久） |
| 上传混排附件 | `POST /api/clipboard/upload-asset` | `multipart/form-data` 字段 `file`，返回 `asset` 对象可传入 `POST /api/clipboard` 的 `attachments` |
| 编辑闪传/修改到期日 | `PUT /api/clipboard/:id` | JSON: `{ content?, isPinned?, ttlMinutes?, expiresAt?, attachments? }` |
| 开启/修改公开分享 | `POST /api/clipboard/:id/share` | JSON: `{ password? }`（留空免密，设置需 ≥ 4 位），返回 `{ shareCode, hasPassword }` |
| 取消公开分享 | `DELETE /api/clipboard/:id/share` | 立即失效 `/c/:shareCode` |
| 软删除闪传 | `DELETE /api/clipboard/:id` | 移入闪传回收站 |

```bash
# 发送一条 24 小时后自动销毁的闪传
curl -X POST "$ZENLINK_URL/api/clipboard" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -H "Content-Type: application/json" \
  -d '{"content": "临时配置片段：https://example.com", "ttlMinutes": 1440}'

# 修改到期时间为永久有效
curl -X PUT "$ZENLINK_URL/api/clipboard/<CLIP_UUID>" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -H "Content-Type: application/json" \
  -d '{"expiresAt": null}'
```

---

### 5.6 多网盘直连挂载（Google Drive / OneDrive / Dropbox / 阿里云盘 / 百度网盘 / 123云盘 / 夸克网盘 / WebDAV / S3 / Local / OpenList）

> 挂载配置、OAuth2 令牌换取与写操作接口仅限管理员登录会话调用（禁止 API Key 调用）；读接口支持管理员会话或在管理员开启「访客只读」后免登访问标记了「访客可见」的挂载点。

| 操作 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 挂载点 CRUD | `GET / POST /api/openlist/mounts`、`PUT / DELETE /api/openlist/mounts/:id` | 支持 `google_drive` / `onedrive` / `dropbox` / `aliyundrive` / `baidu_netdisk` / `pan123` / `quark` / `webdav`（Basic & Bearer）/ `s3` / `local` / `openlist` 共 11 种驱动，支持自定义名称、备注 `remark`、访客可见/下载/上传细粒度开关，凭据 AES-256-GCM 静态加密 |
| 可见网盘列表 | `GET /api/openlist/drives` | 返回当前登录态可见的已挂载网盘列表（名称、备注、驱动类型、访客读写权限，零密钥） |
| 独立 WebDAV 账号管理 | `GET / POST /api/openlist/webdav-accounts`、`PUT / DELETE /api/openlist/webdav-accounts/:id` | 仅管理员会话可用：创建独立 WebDAV 账号（`scrypt` 加盐哈希密码），按账号限定 `root_path`、允许网盘白名单 `allowed_mount_ids` 与 `can_read` / `can_write` / `can_delete` 权限 |
| WebDAV 服务端协议 | `OPTIONS / PROPFIND / GET / HEAD / PUT / MKCOL / MOVE / DELETE /dav/*` | HTTP Basic Auth 鉴权，直接接入 Windows / macOS Finder / Infuse / nPlayer / RaiDrive / Rclone 等客户端 |
| 测试挂载连通性 | `POST /api/openlist/mounts/:id/test` | 实时校验目标云盘凭据与目录读取能力 |
| OAuth2 授权码换取令牌 | `POST /api/openlist/oauth/exchange` | 辅助 Google Drive / Microsoft OneDrive / Dropbox 授权回调 `code` 一键换取 `refresh_token` |
| 列出目录 / 获取详情 / 搜索 | `POST /api/openlist/list`、`/api/openlist/get`、`/api/openlist/search` | 统一虚拟根 `/` 聚合所有启用挂载点 |
| 文本预览与安全文件流 | `POST /api/openlist/preview-text`、`GET /api/openlist/stream?path=&dl=` | 支持图片、音乐、视频 Range 拖拽播放、512KB 文本预览与 HTML/SVG 强制附件下载防 XSS |
| 文件管理与上传 | `POST /api/openlist/mkdir`、`/rename`、`/remove`、`/upload` | 管理员全权操作；`/upload` 另支持在开启公开模式且网盘开启 `public_upload` 时允许访客上传（单 IP 频控 + 最大 50MB） |
| 分享管理（管理员） | `GET / POST /api/openlist/shares`、`DELETE /api/openlist/shares/:id` | 创建/查看/撤销文件或文件夹分享；`POST` 入参 `{ path, password?, expires_in_hours? }`，返回分享页 `/d/:code` 与单文件无密码直链 `direct_path` |
| 公开分享访问与密码解锁 | `GET /api/openlist/share/:code`、`POST /api/openlist/share/:code/verify` | 获取公开分享元信息（未解锁加密分享不泄露内容）；验密成功签发绑定密码哈希的 HttpOnly Cookie（含单 IP/单分享码防爆破频控） |
| 公开文件夹浏览与文本预览 | `POST /api/openlist/share/:code/list`、`POST /api/openlist/share/:code/preview-text` | 文件夹分享内路径严格限定于分享根沙箱，阻断 `..` 路径逃逸 |
| 公开文件直链与流式下载 | `GET /api/openlist/share/:code/raw?subpath=&download=1` | 无密码单文件分享可直接作为永久外链直链使用；支持 Range 流媒体拖拽播放，HTML/SVG 等高危后缀强制 `attachment` 与 `CSP: sandbox` 防 XSS |

```bash
# 管理员创建无密码文件分享并获取公开直链（使用管理员 JWT Cookie / Bearer）
curl -X POST "$ZENLINK_URL/api/openlist/shares" \
  -H "Authorization: Bearer <管理员JWT>" \
  -H "Content-Type: application/json" \
  -d '{"path": "/媒体素材/设计稿/banner.png", "password": "", "expires_in_hours": 0}'

# 匿名直接下载/引用无密码单文件直链
curl -L "$ZENLINK_URL/api/openlist/share/<SHARE_CODE>/raw" -o banner.png
```

---

## 6. 多语言接入代码参考

### JavaScript / Node.js (`fetch`)

```javascript
const ZENLINK_URL = 'https://nav.example.com';
const ZENLINK_KEY = 'zlk_你的API密钥';

async function addBookmark(title, url, categoryId = null) {
  const res = await fetch(`${ZENLINK_URL}/api/bookmarks`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${ZENLINK_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title, url, categoryId }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
```

### Python (`requests`)

```python
import requests

ZENLINK_URL = "https://nav.example.com"
HEADERS = {"X-API-Key": "zlk_你的API密钥"}

# 发送一条闪传
r = requests.post(
    f"{ZENLINK_URL}/api/clipboard",
    headers=HEADERS,
    json={"content": "来自 Python 脚本的同步消息", "ttlMinutes": 60},
    timeout=10,
)
r.raise_for_status()
print(r.json()["item"]["id"])
```
