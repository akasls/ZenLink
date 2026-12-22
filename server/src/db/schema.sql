-- ZenLink 数据库 Schema
-- SQLite 建表语句

-- 用户表
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 1,
  -- TOTP 2FA
  totp_secret TEXT,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  -- WebAuthn
  webauthn_enabled INTEGER NOT NULL DEFAULT 0,
  -- 强制改密标记（用于默认初始密码或弱口令安全防范）
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- WebAuthn 凭证表（一个用户可以有多个 Passkey）
CREATE TABLE IF NOT EXISTS webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  device_type TEXT,
  backed_up INTEGER NOT NULL DEFAULT 0,
  transports TEXT, -- JSON array
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 分类表
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT DEFAULT 'pi pi-folder',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_private INTEGER NOT NULL DEFAULT 0,
  parent_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE SET NULL
);

-- 书签表
CREATE TABLE IF NOT EXISTS bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  url TEXT NOT NULL,
  backup_url TEXT,
  favicon TEXT,
  category_id INTEGER,
  is_private INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- 连通性检测
  status TEXT DEFAULT 'unknown', -- 'online' | 'offline' | 'unknown'
  last_check_at TEXT,
  deleted_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_bookmarks_category ON bookmarks(category_id);
CREATE INDEX IF NOT EXISTS idx_bookmarks_private ON bookmarks(is_private);
CREATE INDEX IF NOT EXISTS idx_bookmarks_perf_query ON bookmarks(is_private, category_id, sort_order ASC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookmarks_active_perf ON bookmarks(deleted_at, is_private, category_id, sort_order ASC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_webauthn_user ON webauthn_credentials(user_id);

-- 在线笔记：分类表
CREATE TABLE IF NOT EXISTS note_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT DEFAULT 'pi pi-folder',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 在线笔记：笔记表
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL DEFAULT '未命名笔记',
  content TEXT DEFAULT '',
  category_id INTEGER,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  tags TEXT DEFAULT '[]',
  is_encrypted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_id) REFERENCES note_categories(id) ON DELETE SET NULL
);

-- 在线笔记：公开分享表
CREATE TABLE IF NOT EXISTS note_shares (
  id TEXT PRIMARY KEY,
  note_id INTEGER NOT NULL,
  password TEXT,
  expires_at TEXT,
  burn_after_reading INTEGER NOT NULL DEFAULT 0,
  views_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notes_category ON notes(category_id);
CREATE INDEX IF NOT EXISTS idx_note_shares_nid ON note_shares(note_id);

-- AI 对话：会话表
CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '新对话',
  model TEXT DEFAULT '',
  role_id TEXT DEFAULT 'default',
  icon TEXT DEFAULT '',
  is_pinned INTEGER DEFAULT 0,
  is_archived INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- AI 对话：消息记录表
CREATE TABLE IF NOT EXISTS ai_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL, -- 'user' | 'assistant' | 'system'
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
);

-- AI 配置表（API Key, Base URL, 默认模型, 写作模型, 导航解析模型, 系统提示词）
CREATE TABLE IF NOT EXISTS ai_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conv ON ai_messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conv_created ON ai_messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_notes_perf_list ON notes(is_pinned DESC, sort_order ASC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_active_list ON notes(deleted_at, is_pinned DESC, sort_order ASC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_cat_perf ON notes(category_id, is_pinned DESC, sort_order ASC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_note_categories_sort ON note_categories(sort_order ASC, id ASC);

-- 存储配置表 (本地存储 / Cloudflare R2 对象存储)
CREATE TABLE IF NOT EXISTS storage_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 系统全局基础配置表 (站点名称, 副标题, Logo, 默认搜索引擎, 主题色, 背景图等)
CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 图床上传渠道配置表 (本机 / Cloudflare R2 / Telegram / 自定义接口)
CREATE TABLE IF NOT EXISTS image_host_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  config TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 图床图片分类表
CREATE TABLE IF NOT EXISTS image_host_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 图床已上传图片历史记录表
CREATE TABLE IF NOT EXISTS image_host_items (
  id TEXT PRIMARY KEY,
  profile_id TEXT,
  provider TEXT NOT NULL,
  category_id INTEGER,
  filename TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  url TEXT NOT NULL,
  replicas TEXT NOT NULL DEFAULT '[]',
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (category_id) REFERENCES image_host_categories(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_imgbed_items_created ON image_host_items(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_imgbed_active_created ON image_host_items(deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_imgbed_items_provider ON image_host_items(provider, created_at DESC);

-- 待办事项与订阅续费提醒表
CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'todo',
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  priority TEXT NOT NULL DEFAULT 'medium',
  due_at TEXT,
  remind_at TEXT,
  advance_days INTEGER NOT NULL DEFAULT 0,
  billing_cycle TEXT DEFAULT 'monthly',
  price REAL,
  currency TEXT DEFAULT 'CNY',
  auto_renew INTEGER NOT NULL DEFAULT 1,
  notify_channels TEXT NOT NULL DEFAULT '["telegram","bark"]',
  last_notified_at TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_reminders_status_due ON reminders(status, due_at ASC);
CREATE INDEX IF NOT EXISTS idx_reminders_type_status ON reminders(type, status);

-- 待办与订阅通知渠道配置表 (Telegram / Bark)
CREATE TABLE IF NOT EXISTS reminder_notify_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 独立设备会话管理表（支持临时会话与单设备踢下线）
CREATE TABLE IF NOT EXISTS user_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  login_method TEXT NOT NULL DEFAULT 'password',
  is_temporary INTEGER NOT NULL DEFAULT 0,
  device_name TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_active_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked_at, expires_at);

-- 跨设备云剪贴板 / 临时闪传表
CREATE TABLE IF NOT EXISTS clipboard_items (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'text',
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL DEFAULT '',
  storage_key TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  deleted_at TEXT DEFAULT NULL,
  share_code TEXT DEFAULT NULL,
  share_password TEXT DEFAULT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_clipboard_created ON clipboard_items(is_pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_clipboard_active_created ON clipboard_items(deleted_at, is_pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_clipboard_expires ON clipboard_items(expires_at) WHERE expires_at IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_clipboard_share_code ON clipboard_items(share_code) WHERE share_code IS NOT NULL;

-- 安全审计日志表（保留最近 200 条敏感操作与登录记录）
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'success',
  actor TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  device_name TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(id DESC);

-- 系统日志表（推送日志 push / 运行日志 runtime，每类自动保留最近 300 条）
CREATE TABLE IF NOT EXISTS system_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL DEFAULT 'runtime',
  level TEXT NOT NULL DEFAULT 'info',
  action TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_system_logs_cat_id ON system_logs(category, id DESC);

-- 笔记历史版本快照表（每篇笔记自动保留最近 10 个快照）
CREATE TABLE IF NOT EXISTS note_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_note_revisions_note ON note_revisions(note_id, id DESC);

-- 开放 API Key 密钥表（仅存 SHA-256 哈希，支持细粒度模块读写权限）
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT DEFAULT NULL,
  last_used_at TEXT DEFAULT NULL,
  last_used_ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);

-- 零知识端到端加密私密保险箱元数据（仅存盐值与校验密文，服务端永不触碰主口令与明文）
CREATE TABLE IF NOT EXISTS vault_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 零知识端到端加密私密保险箱条目（全字段密文存储，支持凭据与内置 TOTP 2FA）
CREATE TABLE IF NOT EXISTS vault_items (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'general',
  title_cipher TEXT NOT NULL,
  payload_cipher TEXT NOT NULL,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_vault_items_updated ON vault_items(is_pinned DESC, updated_at DESC);

-- 参数化代码 / 命令 / Prompt 片段库（支持 {{var}} 与 {{var:default}} 占位变量）
CREATE TABLE IF NOT EXISTS snippets (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'command',
  language TEXT NOT NULL DEFAULT 'bash',
  description TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  is_pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_snippets_updated ON snippets(is_pinned DESC, updated_at DESC);

-- 第三方 / 用户上传沙箱插件包（严格隔离运行，与主程序解耦）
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
);

-- 第三方沙箱插件云端隔离存储（按 plugin_id 强隔离，单插件上限 256 KB）
CREATE TABLE IF NOT EXISTS custom_plugin_storage (
  plugin_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT 'null',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (plugin_id, key),
  FOREIGN KEY (plugin_id) REFERENCES custom_plugins(id) ON DELETE CASCADE
);

-- 补齐高频查询复合索引（与 db/index.ts 运行时迁移保持一致）
CREATE INDEX IF NOT EXISTS idx_bookmarks_active_sort ON bookmarks(deleted_at, sort_order ASC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookmarks_deleted_status ON bookmarks(deleted_at, status);
CREATE INDEX IF NOT EXISTS idx_reminders_status_remind ON reminders(status, remind_at);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_imgbed_items_del_cat ON image_host_items(deleted_at, category_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookmarks_deleted_at ON bookmarks(deleted_at DESC) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notes_deleted_at ON notes(deleted_at DESC) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clipboard_deleted_at ON clipboard_items(deleted_at DESC) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_note_shares_created ON note_shares(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_note_shares_expires ON note_shares(expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reminders_pending_due ON reminders(status, due_at ASC, created_at DESC);




