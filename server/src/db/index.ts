import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  chmodSync,
  readdirSync,
  statSync,
  unlinkSync,
  promises as fsPromises,
} from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { bumpCacheVersion } from '../utils/cache.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// 数据库文件存储在 server/data/ 目录下，方便单文件备份
export const DATA_DIR = process.env.ZENLINK_DATA_DIR || join(__dirname, '../../data');
if (!existsSync(DATA_DIR)) {
  mkdirSync(DATA_DIR, { recursive: true });
}

export const DB_PATH = join(DATA_DIR, 'zenlink.db');

/**
 * 清理异常退出或并发写盘遗留的 zenlink.db.*.tmp 临时文件
 * @param minAgeMs 仅清理超过该毫秒数的临时文件（启动时传 0 全部清理，运行时传 5000 避开正在落盘的文件）
 */
export function cleanupStaleDbTmpFiles(minAgeMs = 5000): { removedCount: number; freedBytes: number } {
  let removedCount = 0;
  let freedBytes = 0;
  if (!existsSync(DATA_DIR)) return { removedCount, freedBytes };
  const now = Date.now();
  try {
    for (const entry of readdirSync(DATA_DIR)) {
      if (!entry.startsWith('zenlink.db.') || !entry.endsWith('.tmp')) continue;
      const fullPath = join(DATA_DIR, entry);
      try {
        const st = statSync(fullPath);
        if (!st.isFile()) continue;
        if (minAgeMs > 0 && now - st.mtimeMs < minAgeMs) continue;
        unlinkSync(fullPath);
        removedCount++;
        freedBytes += st.size;
      } catch {
        // 忽略并发占用的单文件
      }
    }
  } catch {
    // 忽略目录扫描异常
  }
  return { removedCount, freedBytes };
}

let db: SqlJsDatabase;

/**
 * 初始化数据库（异步，需要加载 WASM）
 */
export async function initDatabase(): Promise<void> {
  const SQL = await initSqlJs();

  // 如果数据库文件已存在，加载它
  if (existsSync(DB_PATH)) {
    const buffer = readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }

  // 启用外键约束与内存临时表，兼顾数据一致性与复杂排序/聚合速度
  db.run('PRAGMA foreign_keys = ON;');
  db.run('PRAGMA temp_store = MEMORY;');

  // 执行建表 SQL
  const schemaPath = existsSync(join(__dirname, 'schema.sql'))
    ? join(__dirname, 'schema.sql')
    : join(__dirname, '../../src/db/schema.sql');
  if (existsSync(schemaPath)) {
    const schema = readFileSync(schemaPath, 'utf-8');
    db.run(schema);
  }

  // 扩展表字段与配置
  try { db.run("ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 1;"); } catch {}
  try { db.run("ALTER TABLE users ADD COLUMN must_change_password INTEGER DEFAULT 0;"); } catch {}
  try { db.run("ALTER TABLE ai_conversations ADD COLUMN role_id TEXT DEFAULT 'default';"); } catch {}
  try { db.run("ALTER TABLE ai_conversations ADD COLUMN icon TEXT DEFAULT '';"); } catch {}
  try { db.run("ALTER TABLE notes ADD COLUMN tags TEXT DEFAULT '[]';"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS ai_projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT DEFAULT 'pi pi-folder', description TEXT DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);"); } catch {}
  try { db.run("ALTER TABLE ai_conversations ADD COLUMN project_id TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE ai_conversations ADD COLUMN is_pinned INTEGER DEFAULT 0;"); } catch {}
  try { db.run("ALTER TABLE ai_conversations ADD COLUMN is_archived INTEGER DEFAULT 0;"); } catch {}
  // 性能索引加速
  try { db.run("CREATE INDEX IF NOT EXISTS idx_bookmarks_sort ON bookmarks(sort_order);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_categories_sort ON categories(sort_order);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_categories_priv_sort ON categories(is_private, sort_order ASC, created_at ASC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_bookmarks_perf_query ON bookmarks(is_private, category_id, sort_order ASC, created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_ai_conversations_updated ON ai_conversations(updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_ai_conversations_status ON ai_conversations(is_archived, is_pinned DESC, updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_ai_conversations_proj ON ai_conversations(project_id);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_ai_messages_conv_created ON ai_messages(conversation_id, created_at ASC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_note_shares_nid ON note_shares(note_id);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_notes_pinned_updated ON notes(is_pinned DESC, updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_notes_perf_list ON notes(is_pinned DESC, sort_order ASC, updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_notes_cat_perf ON notes(category_id, is_pinned DESC, sort_order ASC, updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_note_categories_sort ON note_categories(sort_order ASC, id ASC);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS image_host_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0, config TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("ALTER TABLE image_host_profiles ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;"); } catch {}
  try { db.run("ALTER TABLE image_host_profiles ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS image_host_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS image_host_items (id TEXT PRIMARY KEY, profile_id TEXT, provider TEXT NOT NULL, category_id INTEGER, filename TEXT NOT NULL, storage_key TEXT NOT NULL, url TEXT NOT NULL, replicas TEXT NOT NULL DEFAULT '[]', mime_type TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), FOREIGN KEY (category_id) REFERENCES image_host_categories(id) ON DELETE SET NULL);"); } catch {}
  try { db.run("ALTER TABLE image_host_items ADD COLUMN category_id INTEGER;"); } catch {}
  try { db.run("ALTER TABLE image_host_items ADD COLUMN replicas TEXT NOT NULL DEFAULT '[]';"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_imgbed_items_created ON image_host_items(created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_imgbed_items_provider ON image_host_items(provider, created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_imgbed_items_category ON image_host_items(category_id, created_at DESC);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS reminders (id TEXT PRIMARY KEY, type TEXT NOT NULL DEFAULT 'todo', title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', priority TEXT NOT NULL DEFAULT 'medium', due_at TEXT, remind_at TEXT, advance_days INTEGER NOT NULL DEFAULT 0, billing_cycle TEXT DEFAULT 'monthly', price REAL, currency TEXT DEFAULT 'CNY', auto_renew INTEGER NOT NULL DEFAULT 1, notify_channels TEXT NOT NULL DEFAULT '[\"telegram\",\"bark\"]', last_notified_at TEXT, source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_reminders_status_due ON reminders(status, due_at ASC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_reminders_type_status ON reminders(type, status);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS reminder_notify_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS user_sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, login_method TEXT NOT NULL DEFAULT 'password', is_temporary INTEGER NOT NULL DEFAULT 0, device_name TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', ip_address TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')), last_active_at TEXT NOT NULL DEFAULT (datetime('now')), expires_at TEXT NOT NULL, revoked_at TEXT, FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked_at, expires_at);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS clipboard_items (id TEXT PRIMARY KEY, type TEXT NOT NULL DEFAULT 'text', title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', filename TEXT NOT NULL DEFAULT '', storage_key TEXT NOT NULL DEFAULT '', mime_type TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, is_pinned INTEGER NOT NULL DEFAULT 0, expires_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_clipboard_created ON clipboard_items(is_pinned DESC, created_at DESC);"); } catch {}
  try { db.run("ALTER TABLE bookmarks ADD COLUMN deleted_at TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE notes ADD COLUMN deleted_at TEXT DEFAULT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_bookmarks_deleted ON bookmarks(deleted_at);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_notes_deleted ON notes(deleted_at);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, action TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'success', actor TEXT NOT NULL DEFAULT '', ip_address TEXT NOT NULL DEFAULT '', device_name TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(id DESC);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS note_revisions (id INTEGER PRIMARY KEY AUTOINCREMENT, note_id INTEGER NOT NULL, title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')), FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_note_revisions_note ON note_revisions(note_id, id DESC);"); } catch {}
  try { db.run("ALTER TABLE image_host_items ADD COLUMN deleted_at TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE image_host_items ADD COLUMN is_public_upload INTEGER NOT NULL DEFAULT 0;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_imgbed_items_deleted ON image_host_items(deleted_at);"); } catch {}
  try { db.run("ALTER TABLE clipboard_items ADD COLUMN deleted_at TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE clipboard_items ADD COLUMN share_code TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE clipboard_items ADD COLUMN share_password TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE clipboard_items ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_clipboard_deleted ON clipboard_items(deleted_at);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_clipboard_active_created ON clipboard_items(deleted_at, is_pinned DESC, created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_clipboard_expires ON clipboard_items(expires_at) WHERE expires_at IS NOT NULL;"); } catch {}
  try { db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_clipboard_share_code ON clipboard_items(share_code) WHERE share_code IS NOT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_bookmarks_active_perf ON bookmarks(deleted_at, is_private, category_id, sort_order ASC, created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_notes_active_list ON notes(deleted_at, is_pinned DESC, sort_order ASC, updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_imgbed_active_created ON image_host_items(deleted_at, created_at DESC);"); } catch {}
  try { db.run("ALTER TABLE notes ADD COLUMN is_encrypted INTEGER NOT NULL DEFAULT 0;"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS snippets (id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'command', language TEXT NOT NULL DEFAULT 'bash', description TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', is_pinned INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("ALTER TABLE snippets ADD COLUMN nexterm_type TEXT NOT NULL DEFAULT 'auto';"); } catch {}
  try { db.run("ALTER TABLE snippets ADD COLUMN os_filter TEXT NOT NULL DEFAULT '';"); } catch {}
  try { db.run("ALTER TABLE snippets ADD COLUMN source_url TEXT NOT NULL DEFAULT '';"); } catch {}
  try { db.run("ALTER TABLE snippets ADD COLUMN deleted_at TEXT DEFAULT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_snippets_deleted ON snippets(deleted_at);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_snippets_updated ON snippets(is_pinned DESC, updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_snippets_active_list ON snippets(deleted_at, is_pinned DESC, updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_categories_parent_sort ON categories(parent_id, is_private, sort_order ASC, created_at ASC);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS drive_mounts (id TEXT PRIMARY KEY, mount_path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, driver TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0, public_visible INTEGER NOT NULL DEFAULT 0, config TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("ALTER TABLE drive_mounts ADD COLUMN remark TEXT NOT NULL DEFAULT '';"); } catch {}
  try { db.run("ALTER TABLE drive_mounts ADD COLUMN public_download INTEGER NOT NULL DEFAULT 1;"); } catch {}
  try { db.run("ALTER TABLE drive_mounts ADD COLUMN public_upload INTEGER NOT NULL DEFAULT 0;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_drive_mounts_sort ON drive_mounts(enabled, sort_order ASC, created_at ASC);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS drive_webdav_accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, remark TEXT NOT NULL DEFAULT '', root_path TEXT NOT NULL DEFAULT '/', allowed_mount_ids TEXT NOT NULL DEFAULT '[]', can_read INTEGER NOT NULL DEFAULT 1, can_write INTEGER NOT NULL DEFAULT 0, can_delete INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_drive_webdav_username ON drive_webdav_accounts(username);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS drive_shares (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, target_path TEXT NOT NULL, is_dir INTEGER NOT NULL DEFAULT 0, target_name TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL DEFAULT '', expires_at TEXT DEFAULT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_drive_shares_code ON drive_shares(code);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_drive_shares_created ON drive_shares(created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_drive_shares_expires ON drive_shares(expires_at) WHERE expires_at IS NOT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_ai_conv_proj_status ON ai_conversations(project_id, is_archived, is_pinned DESC, updated_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_bookmarks_active_sort ON bookmarks(deleted_at, sort_order ASC, created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_bookmarks_deleted_status ON bookmarks(deleted_at, status);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_reminders_status_remind ON reminders(status, remind_at);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_imgbed_items_del_cat ON image_host_items(deleted_at, category_id, created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_bookmarks_deleted_at ON bookmarks(deleted_at DESC) WHERE deleted_at IS NOT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_notes_deleted_at ON notes(deleted_at DESC) WHERE deleted_at IS NOT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_clipboard_deleted_at ON clipboard_items(deleted_at DESC) WHERE deleted_at IS NOT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_note_shares_created ON note_shares(created_at DESC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_note_shares_expires ON note_shares(expires_at) WHERE expires_at IS NOT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_reminders_pending_due ON reminders(status, due_at ASC, created_at DESC);"); } catch {}

  // 多用户子账号、公开个人主页与自动化中心迁移（向后兼容现有单管理员数据）
  try { db.run("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'admin';"); } catch {}
  try { db.run("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT '';"); } catch {}
  try { db.run("ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;"); } catch {}
  try { db.run("ALTER TABLE categories ADD COLUMN owner_id INTEGER DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE bookmarks ADD COLUMN owner_id INTEGER DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE notes ADD COLUMN owner_id INTEGER DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE note_categories ADD COLUMN owner_id INTEGER DEFAULT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_categories_owner ON categories(owner_id);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_bookmarks_owner ON bookmarks(owner_id);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_notes_owner ON notes(owner_id);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_note_categories_owner ON note_categories(owner_id);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS user_preferences (user_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (user_id, key), FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS public_profiles (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE, slug TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 0, display_name TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', avatar_url TEXT NOT NULL DEFAULT '', theme TEXT NOT NULL DEFAULT 'glass', social_links TEXT NOT NULL DEFAULT '[]', featured_category_ids TEXT NOT NULL DEFAULT '[]', show_public_bookmarks INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL DEFAULT (datetime('now')), FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE);"); } catch {}
  try { db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_public_profiles_slug ON public_profiles(slug);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS automations (id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, trigger_type TEXT NOT NULL DEFAULT 'schedule', schedule_time TEXT NOT NULL DEFAULT '08:30', schedule_days TEXT NOT NULL DEFAULT 'daily', webhook_token TEXT UNIQUE DEFAULT NULL, action_type TEXT NOT NULL DEFAULT 'daily_briefing', action_config TEXT NOT NULL DEFAULT '{}', last_run_at TEXT DEFAULT NULL, last_status TEXT DEFAULT NULL, last_message TEXT NOT NULL DEFAULT '', run_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));"); } catch {}

  // 启动时自动清理历史异常遗留的数据库临时文件
  const cleanedTmp = cleanupStaleDbTmpFiles(0);
  if (cleanedTmp.removedCount > 0) {
    console.log(
      `🧹 启动清理了 ${cleanedTmp.removedCount} 个遗留数据库临时文件（释放 ${(cleanedTmp.freedBytes / 1024).toFixed(1)} KB）`
    );
  }

  // 所有迁移与索引完成后再一次性落盘
  saveDatabase(true);

  console.log('✅ 数据库初始化完成与高性能索引生效:', DB_PATH);
}

let saveTimer: NodeJS.Timeout | null = null;
let isSaving = false;
let hasPendingSave = false;
let isShuttingDown = false;
let saveSeq = 0;
let exportGen = 0;
let latestWrittenGen = 0;

async function executeSave(): Promise<void> {
  if (isShuttingDown) return;
  if (isSaving) {
    hasPendingSave = true;
    return;
  }
  isSaving = true;
  hasPendingSave = false;

  const seq = ++saveSeq;
  const gen = ++exportGen;
  const tempPath = `${DB_PATH}.${process.pid}.${seq}.tmp`;
  try {
    const data = db.export();
    if (isShuttingDown || gen < latestWrittenGen) return;
    await fsPromises.writeFile(tempPath, Buffer.from(data), { mode: 0o600 });
    if (isShuttingDown || gen < latestWrittenGen) {
      await fsPromises.unlink(tempPath).catch(() => {});
      return;
    }
    await fsPromises.rename(tempPath, DB_PATH);
    latestWrittenGen = gen;
    await fsPromises.chmod(DB_PATH, 0o600).catch(() => {});
  } catch (e) {
    await fsPromises.unlink(tempPath).catch(() => {});
    console.error('❌ 异步持久化数据库失败:', e);
  } finally {
    isSaving = false;
    if (hasPendingSave && !isShuttingDown) {
      hasPendingSave = false;
      executeSave();
    }
  }
}

/**
 * 将内存中的数据库安全、原子化、防抖持久化到文件
 * @param immediate 若为 true 则立即同步原子持久化（用于服务关闭退出等关键时刻）
 */
export function saveDatabase(immediate = false): void {
  if (immediate) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    hasPendingSave = false;
    const seq = ++saveSeq;
    const gen = ++exportGen;
    const tempPath = `${DB_PATH}.${process.pid}.sync.${seq}.tmp`;
    try {
      const data = db.export();
      writeFileSync(tempPath, Buffer.from(data), { mode: 0o600 });
      renameSync(tempPath, DB_PATH);
      latestWrittenGen = gen;
      try { chmodSync(DB_PATH, 0o600); } catch {}
    } catch (e) {
      try { unlinkSync(tempPath); } catch {}
      console.error('❌ 同步写入数据库失败:', e);
    }
    return;
  }

  if (isShuttingDown || saveTimer) {
    return;
  }

  saveTimer = setTimeout(() => {
    saveTimer = null;
    executeSave();
  }, 1000);
}

/**
 * 标记停机状态并立即同步落盘，杜绝异步写盘覆盖最终快照
 */
export function flushAndCloseDatabase(): void {
  isShuttingDown = true;
  saveDatabase(true);
}

/**
 * 获取数据库实例
 */
export function getDb(): SqlJsDatabase {
  return db;
}

/**
 * 读取系统常规设置中的回收站保留天数（1~365，默认 30 天），供书签/笔记/图床/剪贴板统一使用
 */
export function getTrashRetentionDays(): number {
  try {
    const row = dbHelper.get("SELECT value FROM system_settings WHERE key = 'trash_retention_days'") as
      | { value?: string }
      | undefined;
    const n = Number(row?.value);
    if (Number.isInteger(n) && n >= 1 && n <= 365) return n;
  } catch {}
  return 30;
}

function autoInvalidateCacheForSql(sql: string): void {
  if (!/^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql)) return;
  if (/\b(notes|note_categories|note_shares)\b/i.test(sql)) bumpCacheVersion('notes');
  if (/\bsnippets\b/i.test(sql)) bumpCacheVersion('snippets');
  if (/\breminders\b/i.test(sql)) bumpCacheVersion('reminders');
  if (/\bbookmarks\b/i.test(sql)) bumpCacheVersion('bookmarks');
  if (/\bcategories\b/i.test(sql)) bumpCacheVersion('categories');
  if (/\b(system_settings|user_preferences)\b/i.test(sql)) bumpCacheVersion('settings');
  if (/\bclipboard_items\b/i.test(sql)) bumpCacheVersion('clipboard');
  if (/\b(image_host_items|image_host_categories|image_host_profiles)\b/i.test(sql)) bumpCacheVersion('imgbed');
  if (/\b(ai_conversations|ai_projects|ai_messages)\b/i.test(sql)) bumpCacheVersion('ai');
  if (/\b(custom_plugins|custom_plugin_storage)\b/i.test(sql)) bumpCacheVersion('plugins');
  if (/\b(users|public_profiles)\b/i.test(sql)) bumpCacheVersion('users');
}

let txDepth = 0;

/**
 * 封装常用操作，模拟 better-sqlite3 的同步 API 风格
 */
export const dbHelper = {
  /** 执行查询，返回所有行 */
  all(sql: string, params: any[] = []): any[] {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      const results: any[] = [];
      while (stmt.step()) {
        results.push(stmt.getAsObject());
      }
      return results;
    } finally {
      stmt.free();
    }
  },

  /** 执行查询，返回第一行 */
  get(sql: string, params: any[] = []): any | undefined {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params);
      return stmt.step() ? stmt.getAsObject() : undefined;
    } finally {
      stmt.free();
    }
  },

  /** 执行写操作（INSERT/UPDATE/DELETE），返回 changes 和 lastInsertRowid */
  run(sql: string, params: any[] = []): { changes: number; lastInsertRowid: number } {
    db.run(sql, params);
    const changes = db.getRowsModified();
    if (changes > 0) {
      autoInvalidateCacheForSql(sql);
    }
    let lastInsertRowid = 0;
    if (/^\s*INSERT\b/i.test(sql)) {
      const lastRow = dbHelper.get('SELECT last_insert_rowid() as id');
      lastInsertRowid = lastRow?.id || 0;
    }
    return { changes, lastInsertRowid };
  },

  /** 事务包裹批量写操作，支持基于 SAVEPOINT 的嵌套事务并确保原子性 */
  transaction<T>(fn: () => T): T {
    if (txDepth > 0) {
      const spName = `sp_${txDepth}`;
      db.run(`SAVEPOINT ${spName}`);
      txDepth++;
      try {
        const result = fn();
        db.run(`RELEASE SAVEPOINT ${spName}`);
        return result;
      } catch (err) {
        try { db.run(`ROLLBACK TO SAVEPOINT ${spName}`); } catch {}
        try { db.run(`RELEASE SAVEPOINT ${spName}`); } catch {}
        throw err;
      } finally {
        txDepth--;
      }
    }
    db.run('BEGIN TRANSACTION');
    txDepth++;
    try {
      const result = fn();
      db.run('COMMIT');
      return result;
    } catch (err) {
      try { db.run('ROLLBACK'); } catch {}
      throw err;
    } finally {
      txDepth--;
    }
  },

  /** 执行原始 SQL（无参数） */
  exec(sql: string): void {
    db.run(sql);
  },
};

const DB_STATS_TABLE_ALLOWLIST = [
  'bookmarks',
  'categories',
  'notes',
  'note_revisions',
  'note_shares',
  'snippets',
  'reminders',
  'clipboard_items',
  'image_host_items',
  'ai_conversations',
  'ai_messages',
  'audit_logs',
  'system_logs',
  'user_sessions',
  'custom_plugins',
] as const;

export interface DatabaseTableStat {
  table: string;
  rows: number;
}

/** 统计核心业务表行数（固定白名单表名，零注入风险，按行数降序） */
export function getDatabaseTableStats(): DatabaseTableStat[] {
  const stats: DatabaseTableStat[] = [];
  for (const table of DB_STATS_TABLE_ALLOWLIST) {
    try {
      const row = dbHelper.get(`SELECT COUNT(*) AS cnt FROM ${table}`) as { cnt?: number } | undefined;
      stats.push({ table, rows: Number(row?.cnt || 0) });
    } catch {
      // 旧库尚未迁移该表时跳过
    }
  }
  stats.sort((a, b) => b.rows - a.rows || a.table.localeCompare(b.table));
  return stats;
}

/** 清理已过期/已吊销超过 7 天的会话与过期笔记分享外链，控制长期运行膨胀 */
export function pruneExpiredMaintenanceRecords(): { expiredSessions: number; expiredNoteShares: number } {
  let expiredSessions = 0;
  let expiredNoteShares = 0;
  try {
    expiredSessions = dbHelper.run(
      `DELETE FROM user_sessions
        WHERE (revoked_at IS NOT NULL AND revoked_at < datetime('now', '-7 days'))
           OR expires_at < datetime('now', '-7 days')`
    ).changes;
  } catch {}
  try {
    expiredNoteShares = dbHelper.run(
      `DELETE FROM note_shares
        WHERE expires_at IS NOT NULL AND expires_at < datetime('now')`
    ).changes;
  } catch {}
  if (expiredSessions > 0 || expiredNoteShares > 0) {
    saveDatabase(false);
  }
  return { expiredSessions, expiredNoteShares };
}

/** 对 sql.js 内存库执行 VACUUM 碎片整理并原子落盘，返回前后文件字节变化 */
export function vacuumDatabase(): { beforeBytes: number; afterBytes: number; freedBytes: number } {
  let beforeBytes = 0;
  try {
    if (existsSync(DB_PATH)) beforeBytes = statSync(DB_PATH).size;
  } catch {}
  db.run('VACUUM;');
  saveDatabase(true);
  let afterBytes = 0;
  try {
    if (existsSync(DB_PATH)) afterBytes = statSync(DB_PATH).size;
  } catch {}
  return {
    beforeBytes,
    afterBytes,
    freedBytes: Math.max(0, beforeBytes - afterBytes),
  };
}

export default dbHelper;
