import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
// 配置 TOTP 验证时间窗口容错 (允许前后各 1 个步长，即 ±30s 漂移，解决手机与服务端时钟偏差导致验证失败)
authenticator.options = { window: 1 };
import QRCode from 'qrcode';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type {
  RegistrationResponseJSON,
  AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import { z } from 'zod';
import dbHelper, { saveDatabase } from '../db/index.js';
import { removeInitialPasswordFile } from '../db/seed.js';
import { requireAuth, requireAdmin, verifyToken } from '../middleware/auth.js';
import { revokeClipboardSseConnections } from './clipboard.js';
import { encryptAtRest, decryptAtRest } from '../utils/crypto-at-rest.js';
import {
  parseDeviceName,
  getAuthSecuritySettings,
  saveAuthSecuritySettings,
  createTelegramLoginRequest,
  pollTelegramLoginRequest,
  cancelTelegramLoginRequest,
  handleTelegramLoginCallback,
  dispatchNewDeviceLoginAlert,
  MIN_TEMP_SESSION_MINUTES,
  MAX_TEMP_SESSION_MINUTES,
} from '../services/tg-auth-service.js';
import {
  pollTelegramCallbacksOnce,
  registerTelegramLoginCallbackHandler,
  registerTelegramInboundMessageHandler,
} from '../services/reminder-service.js';
import { handleTelegramInboundMessage } from '../services/tg-bot-commands.js';
import { recordAuditLog, listAuditLogs, clearAuditLogs } from '../services/audit-service.js';

// WebAuthn 配置
const RP_NAME = 'ZenLink';
const RP_ID = process.env.RP_ID || 'localhost';
const ORIGIN = process.env.ORIGIN || 'http://localhost:5173';

// 临时存储 WebAuthn challenge（带 TTL 过期保护与容量上限，防止 OOM DoS）
interface StoredChallenge {
  challenge: string;
  expiresAt: number;
}
const MAX_LOGIN_CHALLENGES = 5000;
const regChallengeStore = new Map<number, StoredChallenge>();
const loginChallengeStore = new Map<string, number>();

// 已使用的 TOTP 验证码防重放缓存（95s TTL，覆盖 ±1 窗口）
const usedTotpCodes = new Map<string, number>();
// 临时存储未完成验证的 TOTP setup secret（带 10 分钟 TTL），防止未确认前覆盖生效密钥
const pendingTotpSecrets = new Map<number, { secret: string; expiresAt: number }>();

// 登录防爆破滑动限制器：
// - 按来源 IP 连续 5 次失败锁定该 IP 15 分钟（阻断单源爆破且不会锁死合法管理员）
// - TOTP 验证失败独立按 (IP + userId) 计次，避免与密码错误混桶
// - 按用户名仅统计分布式失败压力用于退避延迟，不再全局硬锁定账号（消除未认证账号锁定 DoS）
interface AttemptRecord {
  count: number;
  lockedUntil: number;
  lastAttempt: number;
}
const loginAttempts = new Map<string, AttemptRecord>();
const totpLoginAttempts = new Map<string, AttemptRecord>();
const usernameFailureWindow = new Map<string, { count: number; windowStart: number; lastAttempt: number }>();
const sensitiveActionAttempts = new Map<string, AttemptRecord>();
const webauthnRateLimits = new Map<string, { count: number; resetAt: number }>();
const DUMMY_BCRYPT_HASH = bcrypt.hashSync('zenlink-dummy-timing-guard-key', 12);

const AUTH_MAP_MAX_ENTRIES = 5000;

function evictAuthMapIfFull<K, V>(store: Map<K, V>, maxEntries: number, isExpired: (v: V) => boolean): void {
  if (store.size < maxEntries) return;
  for (const [k, v] of store.entries()) {
    if (isExpired(v)) store.delete(k);
  }
  while (store.size >= maxEntries) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

function recordAttemptFailure(store: Map<string, AttemptRecord>, key: string, maxAttempts = 5, lockMs = 15 * 60 * 1000) {
  const now = Date.now();
  if (store.size >= AUTH_MAP_MAX_ENTRIES && !store.has(key)) {
    for (const [k, v] of store.entries()) {
      if (v.lockedUntil < now && now - v.lastAttempt > 15 * 60 * 1000) store.delete(k);
    }
    if (store.size >= AUTH_MAP_MAX_ENTRIES) {
      const oldest = store.keys().next().value;
      if (oldest) store.delete(oldest);
    }
  }
  const rec = store.get(key) || { count: 0, lockedUntil: 0, lastAttempt: now };
  rec.count += 1;
  rec.lastAttempt = now;
  if (rec.count >= maxAttempts) rec.lockedUntil = now + lockMs;
  store.set(key, rec);
}

function recordUsernameFailure(usernameKey: string): number {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  if (usernameFailureWindow.size >= AUTH_MAP_MAX_ENTRIES && !usernameFailureWindow.has(usernameKey)) {
    for (const [k, v] of usernameFailureWindow.entries()) {
      if (now - v.windowStart > windowMs) usernameFailureWindow.delete(k);
    }
    if (usernameFailureWindow.size >= AUTH_MAP_MAX_ENTRIES) {
      const oldest = usernameFailureWindow.keys().next().value;
      if (oldest) usernameFailureWindow.delete(oldest);
    }
  }
  const rec = usernameFailureWindow.get(usernameKey);
  if (!rec || now - rec.windowStart > windowMs) {
    usernameFailureWindow.set(usernameKey, { count: 1, windowStart: now, lastAttempt: now });
    return 1;
  }
  rec.count += 1;
  rec.lastAttempt = now;
  return rec.count;
}

function checkWebAuthnRateLimit(ip: string, limit = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  if (webauthnRateLimits.size >= AUTH_MAP_MAX_ENTRIES && !webauthnRateLimits.has(ip)) {
    for (const [k, v] of webauthnRateLimits.entries()) {
      if (v.resetAt <= now) webauthnRateLimits.delete(k);
    }
    if (webauthnRateLimits.size >= AUTH_MAP_MAX_ENTRIES) {
      const oldest = webauthnRateLimits.keys().next().value;
      if (oldest) webauthnRateLimits.delete(oldest);
    }
  }
  const rec = webauthnRateLimits.get(ip);
  if (rec && rec.resetAt > now) {
    if (rec.count >= limit) return false;
    rec.count += 1;
    return true;
  }
  webauthnRateLimits.set(ip, { count: 1, resetAt: now + windowMs });
  return true;
}

// 定期清理过期 challenge 与过期防爆破记录，防止内存泄漏
const authCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [uid, item] of regChallengeStore.entries()) {
    if (item.expiresAt < now) regChallengeStore.delete(uid);
  }
  for (const [challenge, exp] of loginChallengeStore.entries()) {
    if (exp < now) loginChallengeStore.delete(challenge);
  }
  for (const [k, exp] of usedTotpCodes.entries()) {
    if (exp < now) usedTotpCodes.delete(k);
  }
  for (const [uid, item] of pendingTotpSecrets.entries()) {
    if (item.expiresAt < now) pendingTotpSecrets.delete(uid);
  }
  for (const [ip, attempt] of loginAttempts.entries()) {
    if (attempt.lockedUntil < now && now - attempt.lastAttempt > 15 * 60 * 1000) {
      loginAttempts.delete(ip);
    }
  }
  for (const [key, attempt] of totpLoginAttempts.entries()) {
    if (attempt.lockedUntil < now && now - attempt.lastAttempt > 15 * 60 * 1000) {
      totpLoginAttempts.delete(key);
    }
  }
  for (const [uname, rec] of usernameFailureWindow.entries()) {
    if (now - rec.lastAttempt > 15 * 60 * 1000) {
      usernameFailureWindow.delete(uname);
    }
  }
  for (const [key, attempt] of sensitiveActionAttempts.entries()) {
    if (attempt.lockedUntil < now && now - attempt.lastAttempt > 15 * 60 * 1000) {
      sensitiveActionAttempts.delete(key);
    }
  }
  for (const [ip, rec] of webauthnRateLimits.entries()) {
    if (rec.resetAt < now) webauthnRateLimits.delete(ip);
  }
}, 60000);
authCleanupTimer.unref();

export default async function authRoutes(fastify: FastifyInstance): Promise<void> {
  // 注册 Telegram 登录审批回调与双向随手记消息处理器
  registerTelegramLoginCallbackHandler(handleTelegramLoginCallback);
  registerTelegramInboundMessageHandler(handleTelegramInboundMessage);

  function issueAuthSession(
    request: FastifyRequest,
    reply: FastifyReply,
    user: {
      id: number;
      username: string;
      role?: string;
      display_name?: string;
      token_version?: number;
      must_change_password?: number;
      totp_enabled?: number;
      webauthn_enabled?: number;
    },
    loginMethod: 'password' | 'passkey' | 'telegram',
    temporary = false
  ) {
    const sid = crypto.randomUUID();
    const secSettings = getAuthSecuritySettings();
    const ttlSeconds = temporary ? secSettings.temp_session_minutes * 60 : 7 * 24 * 3600;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const ua = String(request.headers['user-agent'] || '').slice(0, 240);
    const deviceName = parseDeviceName(ua);
    const ipAddress = String(request.ip || 'unknown').slice(0, 64);

    // 清理过久历史失效会话并写入新会话（事务原子化）
    dbHelper.transaction(() => {
      try {
        const staleCutoff = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString();
        dbHelper.run(
          'DELETE FROM user_sessions WHERE user_id = ? AND (revoked_at IS NOT NULL OR expires_at < ?)',
          [user.id, staleCutoff]
        );
      } catch {}

      dbHelper.run(
        `INSERT INTO user_sessions (id, user_id, login_method, is_temporary, device_name, user_agent, ip_address, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [sid, user.id, loginMethod, temporary ? 1 : 0, deviceName, ua, ipAddress, expiresAt]
      );
    });
    saveDatabase();

    const userRole: 'admin' | 'member' = user.role === 'member' ? 'member' : 'admin';
    const token = fastify.jwt.sign(
      {
        userId: user.id,
        username: user.username,
        role: userRole,
        tokenVersion: user.token_version || 1,
        sid,
        isTemporary: Boolean(temporary),
      },
      { expiresIn: ttlSeconds }
    );

    // 写入安全 HttpOnly Cookie 供静态资源/附件渲染自动附带凭据
    reply.setCookie('token', token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: request.protocol === 'https',
      maxAge: ttlSeconds,
    });

    // 异步发送新设备登录告警（不阻塞登录响应，支持 TG / Bark）
    if (secSettings.login_alert_enabled) {
      dispatchNewDeviceLoginAlert({
        username: user.username,
        deviceName,
        ipAddress,
        loginMethod,
        isTemporary: Boolean(temporary),
        tempMinutes: secSettings.temp_session_minutes,
      }).catch(() => {});
    }

    recordAuditLog({
      action: `login_${loginMethod}`,
      status: 'success',
      actor: user.username,
      ip: ipAddress,
      deviceName,
      detail: temporary ? `临时会话 (${secSettings.temp_session_minutes} 分钟)` : '标准会话 (7 天)',
    });

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        role: userRole,
        display_name: String(user.display_name || ''),
        totp_enabled: !!user.totp_enabled,
        webauthn_enabled: !!user.webauthn_enabled,
        must_change_password: !!user.must_change_password,
        mustChangePassword: !!user.must_change_password,
      },
      session: {
        id: sid,
        loginMethod,
        isTemporary: Boolean(temporary),
        expiresAt,
      },
    };
  }

  // ==================== 密码登录 ====================

  const loginSchema = z.object({
    username: z.string().min(1),
    password: z.string().min(1),
    totpCode: z.string().optional(),
    temporary: z.boolean().optional().default(false),
  });

  fastify.post('/api/auth/login', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const clientIp = String(request.ip || 'unknown').slice(0, 64);
    const now = Date.now();
    const attempt = loginAttempts.get(clientIp);

    if (attempt && attempt.lockedUntil > now) {
      const waitMin = Math.ceil((attempt.lockedUntil - now) / 60000);
      return reply.status(429).send({ error: `尝试次数过多，请 ${waitMin} 分钟后再试` });
    }

    let body;
    try {
      body = loginSchema.parse(request.body);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return reply.status(400).send({ error: '参数验证失败', details: error.issues });
      }
      throw error;
    }

    const userAttemptKey = body.username.toLowerCase();

    const user = dbHelper.get('SELECT * FROM users WHERE username = ?', [body.username]);
    if (!user) {
      // 异步恒定耗时比对，防止通过响应时间差枚举用户名且不阻塞事件循环
      await bcrypt.compare(body.password, DUMMY_BCRYPT_HASH);
      recordAttemptFailure(loginAttempts, clientIp);
      recordUsernameFailure(userAttemptKey);
      recordAuditLog({
        action: 'login_failed',
        status: 'failed',
        actor: body.username,
        ip: clientIp,
        deviceName: parseDeviceName(String(request.headers['user-agent'] || '')),
        detail: '用户名或密码错误',
      });
      return reply.status(401).send({ error: '用户名或密码错误' });
    }

    const validPassword = await bcrypt.compare(body.password, user.password_hash);
    if (!validPassword) {
      recordAttemptFailure(loginAttempts, clientIp);
      const failCount = recordUsernameFailure(userAttemptKey);
      recordAuditLog({
        action: 'login_failed',
        status: 'failed',
        actor: user.username,
        ip: clientIp,
        deviceName: parseDeviceName(String(request.headers['user-agent'] || '')),
        detail: '密码校验失败',
      });
      // 分布式爆破时仅对失败请求施加温和退避延迟（非测试环境），不锁死正常 IP 管理员登录
      if (process.env.NODE_ENV !== 'test' && failCount >= 20) {
        await new Promise((r) => setTimeout(r, Math.min(2000, (failCount - 19) * 200)));
      }
      return reply.status(401).send({ error: '用户名或密码错误' });
    }

    if (Number(user.disabled) === 1) {
      return reply.status(403).send({ error: '该账号已被禁用，请联系管理员' });
    }

    // 检查是否启用了 2FA（TOTP 失败单独按 IP+userId 限流，不与密码失败桶混用）
    if (user.totp_enabled) {
      const totpRateKey = `${clientIp}:${user.id}`;
      const totpAttempt = totpLoginAttempts.get(totpRateKey);
      if (totpAttempt && totpAttempt.lockedUntil > Date.now()) {
        const waitMin = Math.ceil((totpAttempt.lockedUntil - Date.now()) / 60000);
        return reply.status(429).send({ error: `动态验证码错误次数过多，请 ${waitMin} 分钟后再试` });
      }
      const cleanTotp = body.totpCode ? String(body.totpCode).replace(/\D/g, '') : '';
      if (!cleanTotp) {
        return reply.status(200).send({ requireTotp: true, message: '请输入动态验证码' });
      }
      if (!/^\d{6}$/.test(cleanTotp)) {
        recordAttemptFailure(totpLoginAttempts, totpRateKey);
        return reply.status(401).send({ error: '动态验证码格式无效，请输入 6 位数字' });
      }
      const totpReplayKey = `${user.id}:${cleanTotp}`;
      const usedUntil = usedTotpCodes.get(totpReplayKey);
      if (usedUntil && usedUntil > Date.now()) {
        recordAttemptFailure(totpLoginAttempts, totpRateKey);
        return reply.status(401).send({ error: '该动态验证码已使用，请等待下一个周期重试' });
      }
      const isValid = authenticator.verify({ token: cleanTotp, secret: decryptAtRest(user.totp_secret) });
      if (!isValid) {
        recordAttemptFailure(totpLoginAttempts, totpRateKey);
        return reply.status(401).send({ error: '动态验证码错误或已过期，请重试' });
      }
      const now = Date.now();
      evictAuthMapIfFull(usedTotpCodes, AUTH_MAP_MAX_ENTRIES, (exp) => exp <= now);
      usedTotpCodes.set(totpReplayKey, now + 95_000);
      totpLoginAttempts.delete(totpRateKey);
    }

    // 登录成功，清除当前 IP 与用户名失败计数
    loginAttempts.delete(clientIp);
    usernameFailureWindow.delete(userAttemptKey);

    return issueAuthSession(request, reply, user, 'password', body.temporary);
  });

  // ==================== TOTP 2FA ====================

  fastify.post('/api/auth/totp/setup', { preHandler: [requireAuth] }, async (request, reply) => {
    const { userId } = request.user as any;
    const rateKey = `totp_setup:${userId}:${String(request.ip || 'unknown').slice(0, 64)}`;
    if (!checkWebAuthnRateLimit(rateKey, 10, 60_000)) {
      return reply.status(429).send({ error: 'TOTP 配置请求过于频繁，请稍后再试' });
    }
    const user = dbHelper.get('SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) {
      return reply.status(404).send({ error: '用户不存在' });
    }
    if (user.totp_enabled) {
      return reply.status(400).send({ error: '两步验证已开启，请先通过密码关闭后再重新配置' });
    }

    const secret = authenticator.generateSecret();
    const otpauth = authenticator.keyuri(user.username, RP_NAME, secret);
    const qrCodeUrl = await QRCode.toDataURL(otpauth);

    const now = Date.now();
    evictAuthMapIfFull(pendingTotpSecrets, 1000, (item) => item.expiresAt <= now);
    pendingTotpSecrets.set(userId, { secret, expiresAt: now + 10 * 60 * 1000 });

    return { secret, qrCodeUrl };
  });

  const totpVerifySchema = z.object({
    code: z.string().min(1, '请输入验证码').max(20),
  });

  fastify.post('/api/auth/totp/verify', { preHandler: [requireAuth] }, async (request, reply) => {
    const { userId } = request.user as any;
    const rateKey = `totp_verify:${userId}:${request.ip || 'unknown'}`;
    const attempt = sensitiveActionAttempts.get(rateKey);
    if (attempt && attempt.lockedUntil > Date.now()) {
      const waitMin = Math.ceil((attempt.lockedUntil - Date.now()) / 60000);
      return reply.status(429).send({ error: `尝试次数过多，请 ${waitMin} 分钟后再试` });
    }

    const { code } = totpVerifySchema.parse(request.body || {});

    const user = dbHelper.get('SELECT totp_secret FROM users WHERE id = ?', [userId]);
    const pending = pendingTotpSecrets.get(userId);
    if (pending && pending.expiresAt < Date.now()) {
      pendingTotpSecrets.delete(userId);
    }
    const secret = (pending && pending.expiresAt >= Date.now() ? pending.secret : null) || decryptAtRest(user?.totp_secret);
    if (!secret) {
      return reply.status(400).send({ error: '请先生成 TOTP 配置' });
    }

    const cleanCode = code ? String(code).replace(/\D/g, '') : '';
    if (!/^\d{6}$/.test(cleanCode)) {
      recordAttemptFailure(sensitiveActionAttempts, rateKey);
      return reply.status(400).send({ error: '验证码格式无效，请输入 6 位数字' });
    }
    const totpReplayKey = `${userId}:${cleanCode}`;
    const usedUntil = usedTotpCodes.get(totpReplayKey);
    if (usedUntil && usedUntil > Date.now()) {
      recordAttemptFailure(sensitiveActionAttempts, rateKey);
      return reply.status(400).send({ error: '该动态验证码已使用，请等待下一个周期重试' });
    }
    const isValid = authenticator.verify({ token: cleanCode, secret });
    if (!isValid) {
      recordAttemptFailure(sensitiveActionAttempts, rateKey);
      return reply.status(400).send({ error: '验证码错误，请确保手机时间同步并重试' });
    }

    sensitiveActionAttempts.delete(rateKey);
    const now = Date.now();
    evictAuthMapIfFull(usedTotpCodes, AUTH_MAP_MAX_ENTRIES, (exp) => exp <= now);
    usedTotpCodes.set(totpReplayKey, now + 95_000);
    dbHelper.run('UPDATE users SET totp_secret = ?, totp_enabled = 1 WHERE id = ?', [encryptAtRest(secret), userId]);
    pendingTotpSecrets.delete(userId);
    saveDatabase();
    return { success: true, message: '2FA 两步验证已启用' };
  });

  const totpDisableSchema = z.object({
    password: z.string().min(1, '请输入当前账户密码以关闭 2FA').max(200),
  });

  fastify.post('/api/auth/totp/disable', { preHandler: [requireAuth] }, async (request, reply) => {
    const { userId } = request.user as any;
    const rateKey = `totp_disable:${userId}:${request.ip || 'unknown'}`;
    const attempt = sensitiveActionAttempts.get(rateKey);
    if (attempt && attempt.lockedUntil > Date.now()) {
      const waitMin = Math.ceil((attempt.lockedUntil - Date.now()) / 60000);
      return reply.status(429).send({ error: `尝试次数过多，请 ${waitMin} 分钟后再试` });
    }

    const parsed = totpDisableSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '请输入当前账户密码以关闭 2FA' });
    }
    const { password } = parsed.data;

    const user = dbHelper.get('SELECT password_hash FROM users WHERE id = ?', [userId]);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      recordAttemptFailure(sensitiveActionAttempts, rateKey);
      return reply.status(401).send({ error: '密码错误，无法关闭 2FA' });
    }

    sensitiveActionAttempts.delete(rateKey);
    dbHelper.run('UPDATE users SET totp_enabled = 0, totp_secret = NULL WHERE id = ?', [userId]);
    pendingTotpSecrets.delete(userId);
    const replayPrefix = `${userId}:`;
    for (const k of usedTotpCodes.keys()) {
      if (k.startsWith(replayPrefix)) usedTotpCodes.delete(k);
    }
    saveDatabase();
    return { success: true, message: 'TOTP 两步验证已成功关闭' };
  });

// WebAuthn 动态配置助手（兼容 IPv6 Host）
function getWebAuthnContext(request: any) {
  const reqOrigin = request.headers.origin;
  const hostHeader = (request.headers.host || 'localhost:3000').trim();
  let parsedHost = '';
  let hostname = 'localhost';
  if (!/[@/\\?#\s\x00-\x1f\x7f]/.test(hostHeader)) {
    try {
      const u = new URL(`http://${hostHeader}`);
      parsedHost = u.host.toLowerCase();
      hostname = u.hostname.replace(/^\[|\]$/g, '').toLowerCase() || 'localhost';
    } catch {
      hostname = 'localhost';
    }
  }

  const isDevOrTest = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test' || (!process.env.NODE_ENV && !process.env.APP_URL);
  const isLoopbackReqHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';

  const origins = new Set<string>();
  if (isDevOrTest && isLoopbackReqHost) {
    origins.add('http://localhost:3000');
    origins.add('http://localhost:5173');
    origins.add('http://127.0.0.1:3000');
    origins.add('http://127.0.0.1:5173');
  }

  if (process.env.ORIGIN) origins.add(process.env.ORIGIN);
  if (process.env.APP_URL) {
    try {
      origins.add(new URL(process.env.APP_URL).origin);
    } catch {}
  }

  // 严格校验 reqOrigin：仅当其 Host 与当前请求的主机一致，或在本地开发模式下为环回地址时方可放行
  if (reqOrigin) {
    try {
      const parsed = new URL(reqOrigin);
      const originHostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      if (
        parsed.host.toLowerCase() === parsedHost ||
        (isDevOrTest && isLoopbackReqHost &&
          (originHostname === 'localhost' || originHostname === '127.0.0.1' || originHostname === '::1'))
      ) {
        origins.add(reqOrigin);
      }
    } catch {}
  }

  const rpId = process.env.RP_ID || (hostname === '127.0.0.1' ? '127.0.0.1' : hostname);
  const rpName = 'ZenLink';

  return {
    rpName,
    rpId,
    allowedOrigins: Array.from(origins),
  };
}

  // ==================== WebAuthn (Passkey) ====================

  fastify.post('/api/auth/webauthn/register-options', { preHandler: [requireAuth] }, async (request, reply) => {
    const { userId, username } = request.user as any;
    const rateKey = `wa_reg_opt:${userId}:${String(request.ip || 'unknown').slice(0, 64)}`;
    if (!checkWebAuthnRateLimit(rateKey, 15, 60_000)) {
      return reply.status(429).send({ error: 'Passkey 注册请求过于频繁，请稍后再试' });
    }
    const { rpName, rpId } = getWebAuthnContext(request);

    const existingCredentials = dbHelper.all(
      'SELECT id, transports FROM webauthn_credentials WHERE user_id = ?',
      [userId]
    );

    const options = await generateRegistrationOptions({
      rpName,
      rpID: rpId,
      userID: new Uint8Array(Buffer.from(String(userId), 'utf8')),
      userName: username,
      attestationType: 'none',
      excludeCredentials: existingCredentials.map((cred: any) => {
        let transports: string[] | undefined;
        try {
          transports = cred.transports ? JSON.parse(cred.transports) : undefined;
        } catch {
          transports = undefined;
        }
        return { id: String(cred.id), transports };
      }),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const now = Date.now();
    evictAuthMapIfFull(regChallengeStore, 1000, (item) => item.expiresAt <= now);
    regChallengeStore.set(userId, { challenge: options.challenge, expiresAt: now + 5 * 60 * 1000 });
    return options;
  });

  fastify.post('/api/auth/webauthn/register-verify', { preHandler: [requireAuth] }, async (request, reply) => {
    const { userId } = request.user as any;
    const body = request.body as RegistrationResponseJSON;
    const { rpId, allowedOrigins } = getWebAuthnContext(request);

    const stored = regChallengeStore.get(userId);
    // 一次性使用：立即销毁 challenge 防止重放
    regChallengeStore.delete(userId);
    if (!stored || stored.expiresAt < Date.now()) {
      return reply.status(400).send({ error: 'Challenge 已过期，请重试' });
    }

    try {
      const verification = await verifyRegistrationResponse({
        response: body,
        expectedChallenge: stored.challenge,
        expectedOrigin: allowedOrigins,
        expectedRPID: rpId,
      });

      if (verification.verified && verification.registrationInfo) {
        const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

        dbHelper.transaction(() => {
          dbHelper.run(
            'INSERT INTO webauthn_credentials (id, user_id, public_key, counter, device_type, backed_up, transports) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [
              credential.id,
              userId,
              Buffer.from(credential.publicKey).toString('base64url'),
              credential.counter,
              credentialDeviceType || null,
              credentialBackedUp ? 1 : 0,
              JSON.stringify((body.response as any).transports || credential.transports || []),
            ]
          );

          dbHelper.run('UPDATE users SET webauthn_enabled = 1 WHERE id = ?', [userId]);
        });
        saveDatabase();

        return { success: true, message: 'Passkey 注册成功' };
      }

      return reply.status(400).send({ error: '验证失败' });
    } catch {
      return reply.status(400).send({ error: 'Passkey 注册验证失败，请确认当前域名与设备支持' });
    }
  });

  fastify.post('/api/auth/webauthn/login-options', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const clientIp = request.ip || 'unknown';
    if (!checkWebAuthnRateLimit(`wa_opt:${clientIp}`, 30, 60_000)) {
      return reply.status(429).send({ error: 'Passkey 请求过于频繁，请稍后再试' });
    }
    const { rpId } = getWebAuthnContext(request);
    const options = await generateAuthenticationOptions({
      rpID: rpId,
      userVerification: 'preferred',
    });

    if (loginChallengeStore.size >= MAX_LOGIN_CHALLENGES) {
      const now = Date.now();
      for (const [k, exp] of loginChallengeStore.entries()) {
        if (exp < now) loginChallengeStore.delete(k);
      }
      if (loginChallengeStore.size >= MAX_LOGIN_CHALLENGES) {
        const oldestKey = loginChallengeStore.keys().next().value;
        if (oldestKey) loginChallengeStore.delete(oldestKey);
      }
    }
    loginChallengeStore.set(options.challenge, Date.now() + 5 * 60 * 1000);
    return options;
  });

  fastify.post('/api/auth/webauthn/login-verify', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const clientIp = request.ip || 'unknown';
    if (!checkWebAuthnRateLimit(`wa_ver:${clientIp}`, 20, 60_000)) {
      return reply.status(429).send({ error: 'Passkey 验证过于频繁，请稍后再试' });
    }
    const body = request.body as AuthenticationResponseJSON;
    if (!body || typeof body !== 'object' || typeof body.id !== 'string' || !body.response || typeof (body.response as any).clientDataJSON !== 'string') {
      return reply.status(400).send({ error: '无效的 Passkey 响应参数' });
    }
    const { rpId, allowedOrigins } = getWebAuthnContext(request);

    // 解析 clientDataJSON 获取 challenge
    let clientChallenge = '';
    try {
      const rawClientData = Buffer.from((body.response as any).clientDataJSON, 'base64url').toString('utf8');
      const parsedData = JSON.parse(rawClientData);
      clientChallenge = typeof parsedData.challenge === 'string' ? parsedData.challenge : '';
    } catch {}

    const expiresAt = loginChallengeStore.get(clientChallenge);
    // 一次性使用：立即删除 challenge 防止重放攻击
    if (clientChallenge) loginChallengeStore.delete(clientChallenge);
    if (!expiresAt || expiresAt < Date.now()) {
      return reply.status(400).send({ error: 'Challenge 已过期或无效，请重新尝试登录' });
    }

    const credentialId = body.id;
    const credential = dbHelper.get(
      'SELECT * FROM webauthn_credentials WHERE id = ?',
      [credentialId]
    );

    if (!credential) {
      return reply.status(400).send({ error: '未找到对应的 Passkey 凭据' });
    }

    try {
      const verification = await verifyAuthenticationResponse({
        response: body,
        expectedChallenge: clientChallenge,
        expectedOrigin: allowedOrigins,
        expectedRPID: rpId,
        credential: {
          id: credential.id,
          publicKey: new Uint8Array(Buffer.from(credential.public_key, 'base64url')),
          counter: credential.counter,
          transports: (() => {
            try {
              return credential.transports ? JSON.parse(credential.transports) : undefined;
            } catch {
              return undefined;
            }
          })(),
        },
      });

      if (verification.verified) {
        const user = dbHelper.get(
          'SELECT id, username, role, display_name, disabled, token_version, must_change_password, totp_enabled, webauthn_enabled FROM users WHERE id = ?',
          [credential.user_id]
        );
        if (!user) {
          return reply.status(401).send({ error: '关联用户不存在' });
        }
        if (Number(user.disabled || 0) === 1) {
          return reply.status(403).send({ error: '该账号已被管理员禁用' });
        }

        dbHelper.run(
          'UPDATE webauthn_credentials SET counter = ? WHERE id = ?',
          [verification.authenticationInfo.newCounter, credential.id]
        );
        saveDatabase();

        return issueAuthSession(request, reply, user, 'passkey', Boolean((request.body as any)?.temporary));
      }

      return reply.status(400).send({ error: '验证失败' });
    } catch {
      return reply.status(400).send({ error: 'Passkey 验证失败，请重试' });
    }
  });

  // ==================== 用户信息 ====================

  fastify.get('/api/auth/me', { preHandler: [requireAuth] }, async (request) => {
    const { userId } = request.user as any;
    const user = dbHelper.get(
      'SELECT id, username, role, display_name, totp_enabled, webauthn_enabled, must_change_password, created_at FROM users WHERE id = ?',
      [userId]
    );
    return {
      user: {
        ...user,
        role: user?.role === 'member' ? 'member' : 'admin',
        display_name: String(user?.display_name || ''),
        must_change_password: !!user?.must_change_password,
      },
    };
  });

  // ==================== 修改密码 ====================

  const changePasswordSchema = z.object({
    currentPassword: z.string().min(1, '请输入当前密码').max(200),
    newPassword: z.string().min(8, '新密码至少8位').max(200),
  });

  fastify.post('/api/auth/change-password', { preHandler: [requireAuth] }, async (request, reply) => {
    const { userId } = request.user as any;
    const rateKey = `change_pwd:${userId}:${request.ip || 'unknown'}`;
    const attempt = sensitiveActionAttempts.get(rateKey);
    if (attempt && attempt.lockedUntil > Date.now()) {
      const waitMin = Math.ceil((attempt.lockedUntil - Date.now()) / 60000);
      return reply.status(429).send({ error: `密码验证错误次数过多，请 ${waitMin} 分钟后再试` });
    }

    const parsed = changePasswordSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '新密码至少8位' });
    }
    const { currentPassword, newPassword } = parsed.data;

    const weakPasswords = ['admin123', '12345678', 'password', 'password123', 'adminadmin', '123456789'];
    if (weakPasswords.includes(newPassword.toLowerCase())) {
      return reply.status(400).send({ error: '新密码不能为常见弱口令' });
    }

    if (newPassword === currentPassword) {
      return reply.status(400).send({ error: '新密码不能与当前密码相同' });
    }

    const user = dbHelper.get('SELECT password_hash, token_version FROM users WHERE id = ?', [userId]);
    if (!user || !(await bcrypt.compare(currentPassword, user.password_hash))) {
      recordAttemptFailure(sensitiveActionAttempts, rateKey);
      return reply.status(400).send({ error: '当前密码错误' });
    }

    sensitiveActionAttempts.delete(rateKey);
    const newHash = await bcrypt.hash(newPassword, 12);
    // 密码变更时自动递增 token_version 并吊销所有设备会话，解除 must_change_password 强制改密标记
    dbHelper.run(
      'UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1, must_change_password = 0, updated_at = datetime("now") WHERE id = ?',
      [newHash, userId]
    );
    dbHelper.run(
      `UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`,
      [userId]
    );
    revokeClipboardSseConnections({ userId });
    removeInitialPasswordFile();
    saveDatabase();
    recordAuditLog({
      action: 'password_changed',
      status: 'success',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip || 'unknown',
      deviceName: parseDeviceName(String(request.headers['user-agent'] || '')),
      detail: '修改管理员密码并注销全部旧设备会话',
    });

    return { success: true, message: '密码已修改，所有既有设备会话已安全注销' };
  });

  // ==================== 退出登录 ====================

  fastify.post('/api/auth/logout', async (request, reply) => {
    // 登出时仅吊销当前设备独立会话（旧版无 sid 令牌回退为递增 token_version），避免退出单台电脑时踢掉手机等其他设备
    // 纵深防御：API Key 绝不可触发管理员会话吊销
    const authed = await verifyToken(request);
    if (authed && !authed.isApiKey) {
      if (authed.sid) {
        dbHelper.run(
          `UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
          [authed.sid, authed.userId]
        );
        revokeClipboardSseConnections({ userId: authed.userId, sid: authed.sid });
      } else {
        dbHelper.run(
          'UPDATE users SET token_version = COALESCE(token_version, 1) + 1, updated_at = datetime("now") WHERE id = ?',
          [authed.userId]
        );
        revokeClipboardSseConnections({ userId: authed.userId });
      }
      saveDatabase();
    }
    reply.clearCookie('token', {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: request.protocol === 'https',
    });
    return { success: true };
  });

  // ==================== 修改用户名 ====================

  const changeUsernameSchema = z.object({
    newUsername: z
      .string()
      .trim()
      .min(2, '用户名至少2个字符')
      .max(50, '用户名不能超过50个字符')
      .refine((v) => !/[\x00-\x1F\x7F]/.test(v), { message: '用户名不能包含控制字符' }),
  });

  fastify.post('/api/auth/change-username', { preHandler: [requireAuth] }, async (request, reply) => {
    const { userId } = request.user as any;
    const rateKey = `change_uname:${userId}:${request.ip || 'unknown'}`;
    if (!checkWebAuthnRateLimit(rateKey, 10, 60_000)) {
      return reply.status(429).send({ error: '修改用户名过于频繁，请稍后再试' });
    }
    const parsed = changeUsernameSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '用户名至少2个字符' });
    }
    const { newUsername } = parsed.data;

    // 检查是否已存在（忽略大小写，避免创建如 Admin 与 admin 的大小写碰撞账号）
    const existing = dbHelper.get('SELECT id FROM users WHERE lower(username) = lower(?) AND id != ?', [newUsername, userId]);
    if (existing) {
      return reply.status(400).send({ error: '用户名已被使用' });
    }

    dbHelper.run('UPDATE users SET username = ?, updated_at = datetime("now") WHERE id = ?', [newUsername, userId]);
    saveDatabase();

    return { success: true, message: '用户名已修改' };
  });

  // ==================== Telegram 数字匹配审批登录 ====================

  const tgLoginRequestSchema = z.object({
    username: z.string().trim().min(1, '请输入用户名').max(100),
    temporary: z.boolean().optional().default(false),
  });

  const tgLoginPollSchema = z.object({
    requestId: z.string().regex(/^[0-9a-f]{32}$/i, '无效的审批请求 ID'),
    pollSecret: z.string().regex(/^[0-9a-f]{64}$/i, '无效的轮询凭据'),
  });

  fastify.post('/api/auth/telegram/request', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const parsed = tgLoginRequestSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
    }

    const res = await createTelegramLoginRequest({
      username: parsed.data.username,
      ip: request.ip || 'unknown',
      userAgent: String(request.headers['user-agent'] || ''),
      temporary: parsed.data.temporary,
    });

    if (res.rateLimited) {
      const waitMin = Math.max(1, Math.ceil((res.waitSeconds || 60) / 60));
      return reply.status(429).send({ error: `请求过于频繁，请 ${waitMin} 分钟后再试` });
    }

    return {
      requestId: res.requestId,
      pollSecret: res.pollSecret,
      verifyCode: res.verifyCode,
      expiresIn: res.expiresIn,
      message: '若账号匹配且已开启 Telegram 审批登录，请在 Telegram 通知中点击对应数字确认',
    };
  });

  fastify.post('/api/auth/telegram/poll', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const parsed = tgLoginPollSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数无效' });
    }

    const preCheck = pollTelegramLoginRequest(parsed.data.requestId, parsed.data.pollSecret);
    if (!preCheck.valid) {
      return reply.status(404).send({ status: 'expired', error: '登录请求不存在或已失效' });
    }

    let state = preCheck;
    if (state.status === 'pending' && state.isReal && process.env.NODE_ENV !== 'test') {
      // 触发一次节流轮询（1.5s 间隔上限），让手机端点击 TG 按钮后 1~2 秒内即时生效
      await pollTelegramCallbacksOnce(1500).catch(() => {});
      state = pollTelegramLoginRequest(parsed.data.requestId, parsed.data.pollSecret);
    }

    if (state.status === 'approved' && state.userId) {
      const user = dbHelper.get(
        'SELECT id, username, role, display_name, disabled, token_version, must_change_password, totp_enabled, webauthn_enabled FROM users WHERE id = ?',
        [state.userId]
      );
      if (!user) {
        return reply.status(401).send({ status: 'rejected', error: '关联用户不存在' });
      }
      if (Number(user.disabled || 0) === 1 || user.role === 'member') {
        return reply.status(403).send({ status: 'rejected', error: '该账号不可使用 Telegram 审批登录' });
      }
      const issued = issueAuthSession(request, reply, user, 'telegram', Boolean(state.temporary));
      return {
        status: 'approved',
        ...issued,
      };
    }

    return {
      status: state.status,
      remainingSeconds: state.remainingSeconds,
    };
  });

  fastify.post('/api/auth/telegram/cancel', async (request, reply) => {
    const parsed = tgLoginPollSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: '参数无效' });
    }
    cancelTelegramLoginRequest(parsed.data.requestId, parsed.data.pollSecret);
    return { success: true };
  });

  // ==================== 安全登录设置（TG 审批开关 & 临时会话时长） ====================

  const securitySettingsSchema = z.object({
    tg_login_enabled: z.boolean().optional(),
    tg_bot_commands_enabled: z.boolean().optional(),
    login_alert_enabled: z.boolean().optional(),
    preferred_login_method: z.enum(['password', 'passkey', 'telegram']).optional(),
    temp_session_minutes: z
      .number()
      .int('临时会话时长必须为整数分钟')
      .min(MIN_TEMP_SESSION_MINUTES, `临时会话时长最少 ${MIN_TEMP_SESSION_MINUTES} 分钟`)
      .max(MAX_TEMP_SESSION_MINUTES, `临时会话时长最多 ${MAX_TEMP_SESSION_MINUTES} 分钟（7 天）`)
      .optional(),
  });

  fastify.get('/api/auth/security-settings', { preHandler: [requireAdmin] }, async () => {
    return { settings: getAuthSecuritySettings() };
  });

  fastify.post('/api/auth/security-settings', { preHandler: [requireAdmin] }, async (request, reply) => {
    const parsed = securitySettingsSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message || '安全配置参数无效' });
    }
    try {
      const settings = saveAuthSecuritySettings(parsed.data);
      return { success: true, settings };
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || '保存安全配置失败' });
    }
  });

  // ==================== 独立设备会话管理（查看与单设备踢下线） ====================

  const SESSION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  fastify.get('/api/auth/sessions', { preHandler: [requireAuth] }, async (request) => {
    const { userId, sid: currentSid } = request.user as any;
    const now = Date.now();
    const rows = dbHelper.all(
      `SELECT id, login_method, is_temporary, device_name, user_agent, ip_address, created_at, last_active_at, expires_at
       FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL
       ORDER BY last_active_at DESC`,
      [userId]
    ) as Array<{
      id: string;
      login_method: string;
      is_temporary: number;
      device_name: string;
      user_agent: string;
      ip_address: string;
      created_at: string;
      last_active_at: string;
      expires_at: string;
    }>;

    const sessions = rows
      .filter((r) => {
        const expMs = new Date(r.expires_at).getTime();
        return Number.isFinite(expMs) && expMs > now;
      })
      .map((r) => ({
        id: r.id,
        loginMethod: r.login_method,
        isTemporary: !!r.is_temporary,
        deviceName: r.device_name || parseDeviceName(r.user_agent),
        userAgent: r.user_agent,
        ipAddress: r.ip_address || 'unknown',
        createdAt: r.created_at,
        lastActiveAt: r.last_active_at,
        expiresAt: r.expires_at,
        isCurrent: Boolean(currentSid && r.id === currentSid),
      }))
      .sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));

    return { sessions, currentSessionId: currentSid || null };
  });

  fastify.delete('/api/auth/sessions/:id', { preHandler: [requireAuth] }, async (request, reply) => {
    const { userId, sid: currentSid } = request.user as any;
    const { id } = request.params as { id: string };
    if (!SESSION_UUID_RE.test(String(id || ''))) {
      return reply.status(400).send({ error: '无效的设备会话 ID' });
    }

    const existing = dbHelper.get(
      'SELECT id FROM user_sessions WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
      [id, userId]
    );
    if (!existing) {
      return reply.status(404).send({ error: '该设备会话不存在或已下线' });
    }

    dbHelper.run(
      `UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ? AND user_id = ?`,
      [id, userId]
    );
    revokeClipboardSseConnections({ userId, sid: id });
    saveDatabase();
    recordAuditLog({
      action: 'session_revoked',
      status: 'success',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip || 'unknown',
      deviceName: parseDeviceName(String(request.headers['user-agent'] || '')),
      detail: `强制下线设备会话 ${id.slice(0, 8)}`,
    });

    const isSelf = Boolean(currentSid && id === currentSid);
    if (isSelf) {
      reply.clearCookie('token', {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: request.protocol === 'https',
      });
    }

    return { success: true, revokedCurrent: isSelf };
  });

  fastify.post('/api/auth/sessions/revoke-others', { preHandler: [requireAuth] }, async (request) => {
    const { userId, sid: currentSid } = request.user as any;
    let res;
    if (currentSid) {
      res = dbHelper.run(
        `UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND id != ? AND revoked_at IS NULL`,
        [userId, currentSid]
      );
      revokeClipboardSseConnections({ userId, exceptSid: currentSid });
    } else {
      res = dbHelper.run(
        `UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`,
        [userId]
      );
      revokeClipboardSseConnections({ userId });
    }
    saveDatabase();
    recordAuditLog({
      action: 'sessions_revoked_others',
      status: 'success',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip || 'unknown',
      deviceName: parseDeviceName(String(request.headers['user-agent'] || '')),
      detail: `强制下线其他全部设备（共 ${res?.changes || 0} 台）`,
    });
    return { success: true, revokedCount: res?.changes || 0 };
  });

  // ==================== 安全审计日志（保留最近 200 条） ====================

  fastify.get('/api/auth/audit-logs', { preHandler: [requireAdmin] }, async (request) => {
    const q = (request.query || {}) as { limit?: string };
    const lim = q.limit ? Number(q.limit) : 80;
    const logs = listAuditLogs(Number.isFinite(lim) ? lim : 80);
    return { logs };
  });

  fastify.delete('/api/auth/audit-logs', { preHandler: [requireAdmin] }, async (request) => {
    clearAuditLogs();
    recordAuditLog({
      action: 'audit_logs_cleared',
      status: 'success',
      actor: (request.user as any)?.username || 'admin',
      ip: request.ip || 'unknown',
      deviceName: parseDeviceName(String(request.headers['user-agent'] || '')),
      detail: '手动清空历史安全审计日志',
    });
    return { success: true };
  });
}
