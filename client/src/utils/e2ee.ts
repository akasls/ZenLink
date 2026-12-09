/**
 * ZenLink 前端零知识端到端加密（E2EE）与本地 TOTP 2FA 工具
 * - 纯浏览器原生 Web Crypto API（PBKDF2-SHA256 210,000 次迭代 + AES-256-GCM）
 * - 主口令与派生密钥仅短暂驻留内存，15 分钟无操作或退出登录自动销毁
 * - 服务端永远只接触 `$zlk_e2ee$v1$<iv>$<cipher>` 密文
 */

export const E2EE_PREFIX = '$zlk_e2ee$v1$';
export const VAULT_VERIFIER_PLAINTEXT = 'ZENLINK_ZERO_KNOWLEDGE_VAULT_OK_V1';
export const DEFAULT_PBKDF2_ITERATIONS = 210_000;
const AUTO_LOCK_MS = 15 * 60 * 1000;

let unlockedKey: CryptoKey | null = null;
let autoLockTimer: ReturnType<typeof setTimeout> | null = null;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function notifyVaultLockChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zenlink:vault-lock-change', { detail: { unlocked: unlockedKey !== null } }));
  }
}

function resetAutoLockTimer() {
  if (autoLockTimer) {
    clearTimeout(autoLockTimer);
    autoLockTimer = null;
  }
  if (unlockedKey) {
    autoLockTimer = setTimeout(() => {
      lockVault();
    }, AUTO_LOCK_MS);
  }
}

if (typeof window !== 'undefined' && !(window as any).__zlE2eeUnauthBound) {
  (window as any).__zlE2eeUnauthBound = true;
  window.addEventListener('zenlink:unauthorized', () => {
    lockVault();
  });
}

export function isVaultUnlocked(): boolean {
  return unlockedKey !== null;
}

export function getUnlockedVaultKey(): CryptoKey | null {
  if (unlockedKey) {
    resetAutoLockTimer();
  }
  return unlockedKey;
}

export function setUnlockedVaultKey(key: CryptoKey): void {
  unlockedKey = key;
  resetAutoLockTimer();
  notifyVaultLockChanged();
}

export function lockVault(): void {
  unlockedKey = null;
  if (autoLockTimer) {
    clearTimeout(autoLockTimer);
    autoLockTimer = null;
  }
  notifyVaultLockChanged();
}

export function isE2EECiphertext(val: unknown): boolean {
  return typeof val === 'string' && val.startsWith(E2EE_PREFIX);
}

export function generateSaltBase64(length = 16): string {
  const salt = new Uint8Array(length);
  crypto.getRandomValues(salt);
  return bytesToBase64(salt);
}

export async function deriveVaultKey(
  passphrase: string,
  saltBase64: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  if (!crypto?.subtle) {
    throw new Error('当前浏览器环境不支持 Web Crypto（请使用 HTTPS 或 localhost 访问）');
  }
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const salt = base64ToBytes(saltBase64);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptTextE2EE(plaintext: string, key: CryptoKey): Promise<string> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const enc = new TextEncoder();
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
  return `${E2EE_PREFIX}${bytesToBase64(iv)}$${bytesToBase64(new Uint8Array(cipherBuf))}`;
}

export async function decryptTextE2EE(ciphertext: string, key: CryptoKey): Promise<string> {
  if (!isE2EECiphertext(ciphertext)) return ciphertext;
  const body = ciphertext.slice(E2EE_PREFIX.length);
  const idx = body.indexOf('$');
  if (idx <= 0) throw new Error('密文格式损坏');
  const iv = base64ToBytes(body.slice(0, idx));
  const data = base64ToBytes(body.slice(idx + 1));
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    data.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(plainBuf);
}

// ==================== 纯前端 Web Crypto TOTP 2FA 验证器 ====================

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(raw: string): Uint8Array {
  const clean = raw.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(output);
}

export function parseTotpInput(raw: string): {
  secret: string;
  period: number;
  digits: number;
  issuer?: string;
  account?: string;
} {
  const trimmed = String(raw || '').trim();
  if (/^otpauth:\/\/totp\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      const secret = (u.searchParams.get('secret') || '').replace(/\s+/g, '').toUpperCase();
      const period = Math.min(120, Math.max(15, Number(u.searchParams.get('period')) || 30));
      const digits = Number(u.searchParams.get('digits')) === 8 ? 8 : 6;
      const label = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
      const [labelIssuer, labelAccount] = label.includes(':') ? label.split(':', 2) : ['', label];
      const issuer = u.searchParams.get('issuer') || labelIssuer || undefined;
      return { secret, period, digits, issuer, account: labelAccount || undefined };
    } catch {}
  }
  return {
    secret: trimmed.replace(/[\s-]+/g, '').toUpperCase(),
    period: 30,
    digits: 6,
  };
}

export async function generateTotpCode(
  rawSecretOrUri: string,
  nowMs = Date.now()
): Promise<{ code: string; remaining: number; period: number }> {
  const { secret, period, digits } = parseTotpInput(rawSecretOrUri);
  const keyBytes = decodeBase32(secret);
  if (keyBytes.length === 0) {
    throw new Error('无效的 TOTP Base32 密钥');
  }
  const epochSec = Math.floor(nowMs / 1000);
  const counter = Math.floor(epochSec / period);
  const remaining = period - (epochSec % period);

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  view.setUint32(4, counter >>> 0, false);

  const hmacKey = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, counterBuf));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  const mod = 10 ** digits;
  const code = String(binCode % mod).padStart(digits, '0');
  return { code, remaining, period };
}
