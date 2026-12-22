import crypto from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'fs';
import { join } from 'path';
import { promisify } from 'util';
import dbHelper, { DATA_DIR, saveDatabase } from '../db/index.js';

const pbkdf2Async = promisify(crypto.pbkdf2);

export const AT_REST_PREFIX = '$zlk_enc$v1$';
const BACKUP_PBKDF2_ITERS = 210_000;

let cachedMasterKey: Buffer | null = null;

function resolveMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;

  const envKey = (process.env.ENCRYPTION_KEY || '').trim();
  if (envKey) {
    cachedMasterKey = crypto.createHash('sha256').update(`zenlink-at-rest:${envKey}`, 'utf8').digest();
    return cachedMasterKey;
  }

  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
  const keyFile = join(DATA_DIR, '.enc_key');
  if (existsSync(keyFile)) {
    const raw = readFileSync(keyFile, 'utf-8').trim();
    try {
      chmodSync(keyFile, 0o600);
    } catch {}
    if (/^[0-9a-f]{64}$/i.test(raw)) {
      cachedMasterKey = Buffer.from(raw, 'hex');
      return cachedMasterKey;
    }
    if (raw.length > 0) {
      cachedMasterKey = crypto.createHash('sha256').update(raw, 'utf8').digest();
      return cachedMasterKey;
    }
  }

  const generated = crypto.randomBytes(32);
  writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
  try {
    chmodSync(keyFile, 0o600);
  } catch {}
  cachedMasterKey = generated;
  return cachedMasterKey;
}

export function isEncryptedAtRest(val: string | null | undefined): boolean {
  return typeof val === 'string' && val.startsWith(AT_REST_PREFIX);
}

/**
 * 使用服务端独立主密钥（AES-256-GCM）加密数据库中的高敏第三方凭据
 */
export function encryptAtRest(plain: string | null | undefined): string {
  if (!plain) return '';
  const str = String(plain);
  if (!str) return '';
  if (isEncryptedAtRest(str)) return str;

  const key = resolveMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${AT_REST_PREFIX}${iv.toString('hex')}$${tag.toString('hex')}$${encrypted.toString('hex')}`;
}

const HEX_12_BYTES_RE = /^[0-9a-f]{24}$/i;
const HEX_16_BYTES_RE = /^[0-9a-f]{32}$/i;
const HEX_NON_EMPTY_EVEN_RE = /^(?:[0-9a-f]{2})+$/i;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+=*$/;

/**
 * 解密静态落盘密文；兼容历史明文直接透传，保证无损平滑升级
 */
export function decryptAtRest(stored: string | null | undefined): string {
  if (!stored) return '';
  const str = String(stored);
  if (!isEncryptedAtRest(str)) return str;

  const rest = str.slice(AT_REST_PREFIX.length);
  const parts = rest.split('$');
  if (parts.length !== 3) return '';
  const [ivHex, tagHex, cipherHex] = parts;
  if (!HEX_12_BYTES_RE.test(ivHex) || !HEX_16_BYTES_RE.test(tagHex) || !HEX_NON_EMPTY_EVEN_RE.test(cipherHex)) {
    return '';
  }
  try {
    const key = resolveMasterKey();
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const cipherBuf = Buffer.from(cipherHex, 'hex');
    if (iv.length !== 12 || tag.length !== 16 || cipherBuf.length === 0) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(cipherBuf), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    return '';
  }
}

/**
 * 启动时静默将数据库中遗留的明文第三方密钥升级为 AES-256-GCM 静态密文
 */
export function migratePlaintextSecretsAtRest(): number {
  let migrated = 0;

  const upgradeKv = (table: string, key: string) => {
    try {
      const row = dbHelper.get(`SELECT value FROM ${table} WHERE key = ?`, [key]) as { value?: string } | undefined;
      if (row?.value && !isEncryptedAtRest(row.value)) {
        const enc = encryptAtRest(row.value);
        if (table === 'reminder_notify_settings') {
          dbHelper.run(`UPDATE ${table} SET value = ?, updated_at = datetime('now') WHERE key = ?`, [enc, key]);
        } else {
          dbHelper.run(`UPDATE ${table} SET value = ? WHERE key = ?`, [enc, key]);
        }
        migrated++;
      }
    } catch {}
  };

  upgradeKv('ai_settings', 'api_key');
  upgradeKv('storage_settings', 'r2_secret_access_key');
  upgradeKv('reminder_notify_settings', 'tg_bot_token');
  upgradeKv('reminder_notify_settings', 'bark_url');
  upgradeKv('system_settings', 'auto_backup_webdav_password');
  upgradeKv('system_settings', 'auto_backup_encrypt_password');
  upgradeKv('system_settings', 'openlist_token');
  upgradeKv('system_settings', 'openlist_password');

  try {
    const users = dbHelper.all('SELECT id, totp_secret FROM users WHERE totp_secret IS NOT NULL AND totp_secret != ""') as Array<{
      id: number;
      totp_secret: string;
    }>;
    for (const u of users) {
      if (u.totp_secret && !isEncryptedAtRest(u.totp_secret)) {
        dbHelper.run('UPDATE users SET totp_secret = ? WHERE id = ?', [encryptAtRest(u.totp_secret), u.id]);
        migrated++;
      }
    }
  } catch {}

  if (migrated > 0) {
    saveDatabase();
  }
  return migrated;
}

export interface EncryptedBackupEnvelope {
  format: 'zenlink-encrypted-backup';
  version: 1;
  kdf: 'pbkdf2-sha256';
  iterations: number;
  cipher: 'aes-256-gcm';
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
  exportedAt: string;
}

/**
 * 使用用户主口令对全站备份 JSON 进行端到端 AES-256-GCM 加密封包（PBKDF2 异步派生不阻塞事件循环）
 */
export async function encryptBackupPayload(plainJson: string, password: string): Promise<EncryptedBackupEnvelope> {
  const pwd = String(password || '');
  if (pwd.length < 6) {
    throw new Error('备份加密口令长度至少 6 位');
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const derivedKey = await pbkdf2Async(pwd, salt, BACKUP_PBKDF2_ITERS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(plainJson, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    format: 'zenlink-encrypted-backup',
    version: 1,
    kdf: 'pbkdf2-sha256',
    iterations: BACKUP_PBKDF2_ITERS,
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    exportedAt: new Date().toISOString(),
  };
}

/**
 * 解密加密备份封包；口令错误或密文被篡改时抛出错误
 */
export async function decryptBackupPayload(envelope: EncryptedBackupEnvelope, password: string): Promise<string> {
  const pwd = String(password || '');
  if (!pwd) {
    throw new Error('该备份已端到端加密，请输入解密口令');
  }
  if (!envelope || typeof envelope !== 'object') {
    throw new Error('加密备份结构损坏');
  }
  if (
    envelope.format !== 'zenlink-encrypted-backup' ||
    envelope.version !== 1 ||
    envelope.kdf !== 'pbkdf2-sha256' ||
    envelope.cipher !== 'aes-256-gcm'
  ) {
    throw new Error('加密备份格式不支持或参数不合法');
  }
  const iters = Number(envelope.iterations);
  if (!Number.isInteger(iters) || iters < 10_000 || iters > 1_000_000) {
    throw new Error('加密备份参数不合法');
  }
  const saltB64 = String(envelope.salt || '');
  const ivB64 = String(envelope.iv || '');
  const tagB64 = String(envelope.tag || '');
  const cipherB64 = String(envelope.ciphertext || '');
  if (
    !STRICT_BASE64_RE.test(saltB64) ||
    !STRICT_BASE64_RE.test(ivB64) ||
    !STRICT_BASE64_RE.test(tagB64) ||
    !STRICT_BASE64_RE.test(cipherB64)
  ) {
    throw new Error('加密备份结构损坏');
  }
  const salt = Buffer.from(saltB64, 'base64');
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(cipherB64, 'base64');
  if (salt.length < 8 || salt.length > 64 || iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error('加密备份结构损坏');
  }

  const derivedKey = await pbkdf2Async(pwd, salt, iters, 32, 'sha256');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    throw new Error('备份解密口令错误或文件已被篡改');
  }
}
