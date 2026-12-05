# ZenLink 开放 API 接入文档

ZenLink 提供基于细粒度权限控制的开放 RESTful API，支持使用独立 **API Key** 对 **书签、云笔记、待办订阅、图床、闪传、软件推荐** 六大模块执行读取、新增、修改与删除操作，适用于 Raycast、iOS 快捷指令、浏览器脚本、CLI 工具与自动化工作流集成。

> **OpenAPI 3.0 规范文件**：可直接导入 Postman / Apifox / Insomnia 或 AI Agent 工具调用 → [`docs/openapi.json`](./openapi.json)

---

## 1. 生成与管理 API Key

1. 使用管理员账号登录 ZenLink Web 端；
2. 进入左侧底部 **系统管理 → 开放 API**；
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
> - API Key **严格禁止访问高危管理与凭据接口**：包括 `/api/auth/*`、`/api/api-keys*`、`/api/backup/*`、`/api/ai/*`、`/api/storage/*`、`/api/settings*`、`/api/system-logs*`、`/api/reminders/notify-settings*`、`/api/reminders/ics-token*`、`/api/imgbed/profiles*`、`/api/bookmarks/check-settings*`，无论勾选何种权限均返回 `403 Forbidden`。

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
| `imgbed:write` | `POST` / `PUT` / `PATCH` / `DELETE` | `/api/imgbed/upload`、`/api/imgbed/items*`、`/api/imgbed/categories*`、`/api/imgbed/trash` |
| `clipboard:read` | `GET` / `HEAD` | `/api/clipboard`、`/api/clipboard/trash`、`/api/clipboard/file/:id`、`/api/clipboard/asset/:key` |
| `clipboard:write` | `POST` / `PUT` / `PATCH` / `DELETE` | `/api/clipboard*`（发送、上传附件、编辑、分享、删除） |
| `software:read` | `GET` / `HEAD` | `/api/software`、`/api/software/:id`、`/api/software/categories`、`/api/software/media/:file` |
| `software:write` | `POST` / `PUT` / `PATCH` / `DELETE` | `/api/software*`（增删改、分类、图片上传、AI 生成介绍） |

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

## 5. 六大模块接口速查与示例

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
| 修改笔记 | `PUT /api/notes/:id` | 自动保留最近 10 版历史快照 |
| 软删除笔记 | `DELETE /api/notes/:id` | 移入回收站并吊销外链分享 |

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
| 读取待办列表 | `GET /api/reminders?filter=upcoming\|todo\|subscription\|completed&search=` | 返回 `items` 与统计 `stats` |
| 新建待办/订阅 | `POST /api/reminders` | JSON: `{ type: "todo"\|"subscription", title, notes?, priority?, due_at?, advance_days?, billing_cycle?, price?, currency?, auto_renew?, notify_channels? }` |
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

### 5.6 软件推荐 (`software:read` / `software:write`)

| 操作 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| 读取软件推荐列表 | `GET /api/software?platform=&categoryId=&q=` | `platform` 可选 `pc` / `ios` / `android` / `extension` |
| 读取推荐分类树 | `GET /api/software/categories` | 返回一级与二级分类 |
| AI 智能分析软件 | `POST /api/software/ai-analyze` | JSON: `{ name?, url? }`，自动生成介绍、标签并匹配分类 |
| 添加软件推荐 | `POST /api/software` | JSON: `{ name, summary?, description?, platforms, categoryId?, url?, icon?, links?, images?, tags?, isPrivate? }` |
| 修改软件推荐 | `PUT /api/software/:id` | JSON 局部更新 |
| 删除软件推荐 | `DELETE /api/software/:id` | 删除条目 |

```bash
# 新增一条软件推荐
curl -X POST "$ZENLINK_URL/api/software" \
  -H "Authorization: Bearer $ZENLINK_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Everything",
    "summary": "Windows 下极速本地文件搜索引擎，毫秒级实时检索全盘文件",
    "platforms": ["pc"],
    "url": "https://www.voidtools.com/",
    "tags": ["免费", "效率", "搜索"]
  }'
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
