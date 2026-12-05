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

  // 启用外键约束，保证 ON DELETE CASCADE / SET NULL 生效
  db.run('PRAGMA foreign_keys = ON;');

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
  try { db.run("CREATE TABLE IF NOT EXISTS software_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'AppWindow', sort_order INTEGER NOT NULL DEFAULT 0, is_private INTEGER NOT NULL DEFAULT 0, parent_id INTEGER DEFAULT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), FOREIGN KEY (parent_id) REFERENCES software_categories(id) ON DELETE SET NULL);"); } catch {}
  try { db.run("ALTER TABLE software_categories ADD COLUMN parent_id INTEGER DEFAULT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_software_categories_sort ON software_categories(is_private, sort_order ASC, id ASC);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_software_categories_parent ON software_categories(parent_id);"); } catch {}
  try { db.run("CREATE TABLE IF NOT EXISTS software_items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', platforms TEXT NOT NULL DEFAULT '[\"pc\"]', category_id INTEGER, icon TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', links TEXT NOT NULL DEFAULT '[]', images TEXT NOT NULL DEFAULT '[]', tags TEXT NOT NULL DEFAULT '[]', is_private INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), FOREIGN KEY (category_id) REFERENCES software_categories(id) ON DELETE SET NULL);"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_software_items_query ON software_items(is_private, category_id, sort_order ASC, created_at DESC);"); } catch {}
  try { db.run("ALTER TABLE image_host_items ADD COLUMN deleted_at TEXT DEFAULT NULL;"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_imgbed_items_deleted ON image_host_items(deleted_at);"); } catch {}
  try { db.run("ALTER TABLE clipboard_items ADD COLUMN deleted_at TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE clipboard_items ADD COLUMN share_code TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE clipboard_items ADD COLUMN share_password TEXT DEFAULT NULL;"); } catch {}
  try { db.run("ALTER TABLE clipboard_items ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';"); } catch {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_clipboard_deleted ON clipboard_items(deleted_at);"); } catch {}
  try { db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_clipboard_share_code ON clipboard_items(share_code) WHERE share_code IS NOT NULL;"); } catch {}

  // 首次初始化默认软件推荐分类（一级：Windows / iOS / 安卓 / 浏览器插件 + 对应实用二级分类；仅执行一次，用户修改/删除后不会重复重建）
  try {
    const flagV2Res = db.exec("SELECT value FROM system_settings WHERE key = 'software_categories_seeded_v2'");
    const alreadySeededV2 =
      flagV2Res.length > 0 && flagV2Res[0].values.length > 0 && flagV2Res[0].values[0][0] === 'true';

    if (!alreadySeededV2) {
      const catRowsRes = db.exec('SELECT id, name, parent_id FROM software_categories');
      const catRows = catRowsRes.length > 0 ? catRowsRes[0].values : [];
      const itemCountRes = db.exec('SELECT COUNT(*) FROM software_items');
      const itemCount = itemCountRes.length > 0 ? Number(itemCountRes[0].values[0][0] || 0) : 0;

      const legacyDefaultNames = new Set([
        '效率办公',
        '系统工具',
        '开发编程',
        '影音娱乐',
        '网络工具',
        '设计创意',
        '安全隐私',
        '其他精选',
      ]);
      const isUntouchedLegacyDefaults =
        catRows.length > 0 &&
        itemCount === 0 &&
        catRows.every((r) => r[2] === null && legacyDefaultNames.has(String(r[1] || '')));

      if (catRows.length === 0 || isUntouchedLegacyDefaults) {
        if (isUntouchedLegacyDefaults) {
          db.run('DELETE FROM software_categories');
        }
        const defaultSoftwareTree: Array<{
          name: string;
          icon: string;
          children: Array<[string, string]>;
        }> = [
          {
            name: 'Windows',
            icon: 'Monitor',
            children: [
              ['效率办公', 'Briefcase'],
              ['系统工具', 'Wrench'],
              ['影音娱乐', 'PlayCircle'],
              ['开发编程', 'Code'],
              ['网络代理', 'Globe'],
              ['设计创意', 'Palette'],
            ],
          },
          {
            name: 'iOS',
            icon: 'Tablet',
            children: [
              ['效率工具', 'Sparkles'],
              ['影音阅读', 'PlayCircle'],
              ['网络代理', 'Globe'],
              ['实用精选', 'Star'],
            ],
          },
          {
            name: '安卓',
            icon: 'Smartphone',
            children: [
              ['效率工具', 'Sparkles'],
              ['影音阅读', 'PlayCircle'],
              ['网络代理', 'Globe'],
              ['系统增强', 'Wrench'],
            ],
          },
          {
            name: '浏览器插件',
            icon: 'Puzzle',
            children: [
              ['效率增强', 'Zap'],
              ['开发调试', 'Code'],
              ['隐私安全', 'ShieldCheck'],
              ['视觉阅读', 'BookOpen'],
            ],
          },
        ];

        defaultSoftwareTree.forEach((top, topIdx) => {
          db.run(
            'INSERT INTO software_categories (name, icon, sort_order, is_private, parent_id) VALUES (?, ?, ?, 0, NULL)',
            [top.name, top.icon, topIdx + 1]
          );
          const idRes = db.exec('SELECT last_insert_rowid()');
          const parentId = idRes.length > 0 ? Number(idRes[0].values[0][0]) : 0;
          if (parentId > 0) {
            top.children.forEach(([subName, subIcon], subIdx) => {
              db.run(
                'INSERT INTO software_categories (name, icon, sort_order, is_private, parent_id) VALUES (?, ?, ?, 0, ?)',
                [subName, subIcon, subIdx + 1, parentId]
              );
            });
          }
        });
      }

      db.run(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('software_categories_seeded', 'true')"
      );
      db.run(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('software_categories_seeded_v2', 'true')"
      );
    }
  } catch {}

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

async function executeSave(): Promise<void> {
  if (isShuttingDown) return;
  if (isSaving) {
    hasPendingSave = true;
    return;
  }
  isSaving = true;
  hasPendingSave = false;

  const seq = ++saveSeq;
  const tempPath = `${DB_PATH}.${process.pid}.${seq}.tmp`;
  try {
    const data = db.export();
    if (isShuttingDown) return;
    await fsPromises.writeFile(tempPath, Buffer.from(data), { mode: 0o600 });
    if (isShuttingDown) {
      await fsPromises.unlink(tempPath).catch(() => {});
      return;
    }
    await fsPromises.rename(tempPath, DB_PATH);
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
    const tempPath = `${DB_PATH}.${process.pid}.sync.${seq}.tmp`;
    try {
      const data = db.export();
      writeFileSync(tempPath, Buffer.from(data), { mode: 0o600 });
      renameSync(tempPath, DB_PATH);
      try { chmodSync(DB_PATH, 0o600); } catch {}
    } catch (e) {
      try { unlinkSync(tempPath); } catch {}
      console.error('❌ 同步写入数据库失败:', e);
    }
    return;
  }

  if (saveTimer) {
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
    let lastInsertRowid = 0;
    if (/^\s*INSERT\b/i.test(sql)) {
      const lastRow = dbHelper.get('SELECT last_insert_rowid() as id');
      lastInsertRowid = lastRow?.id || 0;
    }
    return { changes, lastInsertRowid };
  },

  /** 事务包裹批量写操作，大幅提升批量排序/更新速度并确保原子性 */
  transaction<T>(fn: () => T): T {
    db.run('BEGIN TRANSACTION');
    try {
      const result = fn();
      db.run('COMMIT');
      return result;
    } catch (err) {
      try { db.run('ROLLBACK'); } catch {}
      throw err;
    }
  },

  /** 执行原始 SQL（无参数） */
  exec(sql: string): void {
    db.run(sql);
  },
};

export default dbHelper;
