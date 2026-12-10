import dbHelper, { saveDatabase } from '../db/index.js';
import { listAuditLogs, clearAuditLogs, redactSensitiveSecrets } from './audit-service.js';

export { redactSensitiveSecrets };

export type SystemLogCategory = 'push' | 'runtime' | 'security';
export type SystemLogLevel = 'info' | 'warn' | 'error';

const MAX_LOGS_PER_CATEGORY = 300;

export interface RecordSystemLogInput {
  category: 'push' | 'runtime';
  level?: SystemLogLevel;
  action: string;
  title: string;
  detail?: string;
}

export interface UnifiedLogEntry {
  id: number;
  category: SystemLogCategory;
  level: SystemLogLevel;
  action: string;
  title: string;
  detail: string;
  actor?: string;
  ip_address?: string;
  device_name?: string;
  status?: string;
  created_at: string;
}

const logInsertCounter: Record<'push' | 'runtime', number> = { push: 0, runtime: 0 };

export function recordSystemLog(input: RecordSystemLogInput): void {
  try {
    const category = input.category === 'push' ? 'push' : 'runtime';
    const level: SystemLogLevel =
      input.level === 'error' || input.level === 'warn' ? input.level : 'info';
    dbHelper.run(
      `INSERT INTO system_logs (category, level, action, title, detail)
       VALUES (?, ?, ?, ?, ?)`,
      [
        category,
        level,
        String(input.action || 'event').slice(0, 64),
        redactSensitiveSecrets(input.title || '').slice(0, 160),
        redactSensitiveSecrets(input.detail || '').slice(0, 1000),
      ]
    );

    // 每写入 20 条裁剪一次（每类最多保留最近 300 条），避免每次写入都执行子查询 DELETE
    logInsertCounter[category] = (logInsertCounter[category] || 0) + 1;
    if (logInsertCounter[category] >= 20) {
      logInsertCounter[category] = 0;
      dbHelper.run(
        `DELETE FROM system_logs
          WHERE category = ?
            AND id NOT IN (SELECT id FROM system_logs WHERE category = ? ORDER BY id DESC LIMIT ?)`,
        [category, category, MAX_LOGS_PER_CATEGORY]
      );
    }
    saveDatabase();
  } catch {
    // 日志落库失败绝不阻塞主业务流程
  }
}

export function listSystemLogs(options: {
  category: SystemLogCategory;
  level?: 'all' | SystemLogLevel;
  q?: string;
  limit?: number;
}): {
  logs: UnifiedLogEntry[];
  counts: { push: number; runtime: number; security: number };
} {
  const safeLimit = Math.min(300, Math.max(1, Math.round(options.limit || 100)));
  const kw = String(options.q || '').trim().toLowerCase();
  const levelFilter = options.level || 'all';

  const sysCountsRow = dbHelper.get(
    `SELECT SUM(CASE WHEN category = 'push' THEN 1 ELSE 0 END) AS push_cnt,
            SUM(CASE WHEN category = 'runtime' THEN 1 ELSE 0 END) AS runtime_cnt
       FROM system_logs`
  ) as { push_cnt?: number; runtime_cnt?: number } | undefined;
  const securityCountRow = dbHelper.get(`SELECT COUNT(*) AS cnt FROM audit_logs`) as
    | { cnt?: number }
    | undefined;

  const counts = {
    push: Number(sysCountsRow?.push_cnt || 0),
    runtime: Number(sysCountsRow?.runtime_cnt || 0),
    security: Number(securityCountRow?.cnt || 0),
  };

  if (options.category === 'security') {
    const raw = listAuditLogs(Math.min(200, safeLimit));
    let mapped: UnifiedLogEntry[] = raw.map((r) => ({
      id: r.id,
      category: 'security',
      level: r.status === 'blocked' ? 'error' : r.status === 'failed' ? 'warn' : 'info',
      action: r.action,
      title: `${r.action}${r.actor ? ` · ${r.actor}` : ''}`,
      detail: r.detail || '',
      actor: r.actor,
      ip_address: r.ip_address,
      device_name: r.device_name,
      status: r.status,
      created_at: r.created_at,
    }));
    if (levelFilter !== 'all') {
      mapped = mapped.filter((m) => m.level === levelFilter);
    }
    if (kw) {
      mapped = mapped.filter((m) =>
        `${m.action} ${m.title} ${m.detail} ${m.actor || ''} ${m.ip_address || ''} ${m.device_name || ''}`
          .toLowerCase()
          .includes(kw)
      );
    }
    return { logs: mapped.slice(0, safeLimit), counts };
  }

  const cat = options.category === 'push' ? 'push' : 'runtime';
  const rows = dbHelper.all(
    `SELECT id, category, level, action, title, detail, created_at
       FROM system_logs
      WHERE category = ?
      ORDER BY id DESC
      LIMIT ?`,
    [cat, MAX_LOGS_PER_CATEGORY]
  ) as Array<{
    id: number;
    category: 'push' | 'runtime';
    level: SystemLogLevel;
    action: string;
    title: string;
    detail: string;
    created_at: string;
  }>;

  let logs: UnifiedLogEntry[] = rows.map((r) => ({
    id: Number(r.id),
    category: r.category,
    level: r.level === 'error' || r.level === 'warn' ? r.level : 'info',
    action: String(r.action || ''),
    title: String(r.title || ''),
    detail: String(r.detail || ''),
    created_at: String(r.created_at || ''),
  }));

  if (levelFilter !== 'all') {
    logs = logs.filter((l) => l.level === levelFilter);
  }
  if (kw) {
    logs = logs.filter((l) =>
      `${l.action} ${l.title} ${l.detail}`.toLowerCase().includes(kw)
    );
  }

  return { logs: logs.slice(0, safeLimit), counts };
}

export function clearSystemLogs(category: SystemLogCategory): void {
  if (category === 'security') {
    clearAuditLogs();
    return;
  }
  const cat = category === 'push' ? 'push' : 'runtime';
  dbHelper.run('DELETE FROM system_logs WHERE category = ?', [cat]);
  saveDatabase();
}
