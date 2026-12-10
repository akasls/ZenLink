import dbHelper, { saveDatabase } from '../db/index.js';

const MAX_AUDIT_LOGS = 200;

/**
 * 敏感凭据脱敏：在日志落库前彻底擦除 Telegram Bot Token、ZenLink API Key、Bearer/sk- 令牌与 Bark Device Key
 */
export function redactSensitiveSecrets(input: string): string {
  return String(input || '')
    .replace(/(\b|\/)bot\d+:[A-Za-z0-9_-]{10,}/gi, '$1bot[REDACTED]')
    .replace(/\bzlk_[a-f0-9]{16,}\b/gi, 'zlk_[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, 'sk-[REDACTED]')
    .replace(/(https?:\/\/api\.day\.app\/)([^/\s?#]{6,})/gi, '$1[REDACTED]');
}

export type AuditStatus = 'success' | 'failed' | 'blocked';

export interface AuditLogInput {
  action: string;
  status?: AuditStatus;
  actor?: string;
  ip?: string;
  deviceName?: string;
  detail?: string;
}

export interface AuditLogRow {
  id: number;
  action: string;
  status: AuditStatus;
  actor: string;
  ip_address: string;
  device_name: string;
  detail: string;
  created_at: string;
}

let auditInsertCounter = 0;

export function recordAuditLog(input: AuditLogInput): void {
  try {
    dbHelper.run(
      `INSERT INTO audit_logs (action, status, actor, ip_address, device_name, detail)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        String(input.action || 'unknown').slice(0, 64),
        input.status === 'failed' || input.status === 'blocked' ? input.status : 'success',
        String(input.actor || '').slice(0, 64),
        String(input.ip || '').slice(0, 64),
        String(input.deviceName || '').slice(0, 80),
        redactSensitiveSecrets(input.detail || '').slice(0, 300),
      ]
    );

    // 每写入 20 条裁剪一次（保留最近 200 条），减少每次审计写入的 SQL 开销
    auditInsertCounter++;
    if (auditInsertCounter >= 20) {
      auditInsertCounter = 0;
      dbHelper.run(
        `DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT ?)`,
        [MAX_AUDIT_LOGS]
      );
    }
    saveDatabase();
  } catch {}
}

export function listAuditLogs(limit = 100): AuditLogRow[] {
  const safeLimit = Math.min(MAX_AUDIT_LOGS, Math.max(1, Math.round(limit)));
  return dbHelper.all(
    `SELECT id, action, status, actor, ip_address, device_name, detail, created_at
     FROM audit_logs
     ORDER BY id DESC
     LIMIT ?`,
    [safeLimit]
  ) as AuditLogRow[];
}

export function clearAuditLogs(): void {
  dbHelper.run('DELETE FROM audit_logs');
  saveDatabase();
}
