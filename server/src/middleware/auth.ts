import { FastifyRequest, FastifyReply } from 'fastify';
import crypto from 'crypto';
import dbHelper, { saveDatabase } from '../db/index.js';

export const API_KEY_PREFIX = 'zlk_';

export const ALL_API_SCOPES = [
  'bookmarks:read',
  'bookmarks:write',
  'notes:read',
  'notes:write',
  'reminders:read',
  'reminders:write',
  'imgbed:read',
  'imgbed:write',
  'clipboard:read',
  'clipboard:write',
] as const;

export type ApiKeyScope = (typeof ALL_API_SCOPES)[number];

export const VALID_API_SCOPE_SET = new Set<string>(ALL_API_SCOPES);

export interface JwtPayload {
  userId: number;
  username: string;
  role?: 'admin' | 'member';
  tokenVersion?: number;
  sid?: string;
  isTemporary?: boolean;
  isApiKey?: boolean;
  apiKeyId?: string;
  apiKeyScopes?: ApiKeyScope[];
}

export function isAdminUser(user: any): boolean {
  return Boolean(user && user.role !== 'member');
}

const sessionTouchCache = new Map<string, number>();
const apiKeyTouchCache = new Map<string, number>();
const apiKeyRateWindow = new Map<string, { count: number; resetAt: number }>();
const apiKeyFailRateByIp = new Map<string, { count: number; resetAt: number }>();

const API_KEY_RATE_LIMIT_PER_MIN = 120;
const API_KEY_FAIL_LIMIT_PER_MIN = 30;

const authCacheCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, ts] of sessionTouchCache.entries()) {
    if (now - ts > 120_000) sessionTouchCache.delete(k);
  }
  evictOldestIfFull(sessionTouchCache, 2000, (ts) => now - ts > 120_000);
  for (const [k, ts] of apiKeyTouchCache.entries()) {
    if (now - ts > 120_000) apiKeyTouchCache.delete(k);
  }
  evictOldestIfFull(apiKeyTouchCache, 2000, (ts) => now - ts > 120_000);
  for (const store of [apiKeyRateWindow, apiKeyFailRateByIp]) {
    for (const [k, v] of store.entries()) {
      if (v.resetAt <= now) store.delete(k);
    }
  }
}, 60_000);
authCacheCleanupTimer.unref();

function evictOldestIfFull<K, V>(store: Map<K, V>, maxEntries: number, isExpired?: (v: V) => boolean): void {
  if (store.size < maxEntries) return;
  if (isExpired) {
    for (const [k, v] of store.entries()) {
      if (isExpired(v)) store.delete(k);
    }
  }
  while (store.size >= maxEntries) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

function checkWindowRate(
  store: Map<string, { count: number; resetAt: number }>,
  key: string,
  limit: number,
  windowMs = 60_000
): boolean {
  const now = Date.now();
  if (!store.has(key)) {
    evictOldestIfFull(store, 2000, (v) => v.resetAt <= now);
  }
  const rec = store.get(key);
  if (!rec || rec.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (rec.count >= limit) return false;
  rec.count++;
  return true;
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

/**
 * 从请求头提取 API Key（仅支持 Authorization: Bearer zlk_... 或 X-API-Key: zlk_...，严禁 URL Query 传参）
 */
export function extractApiKey(request: FastifyRequest): string | null {
  const xApiKey = request.headers['x-api-key'];
  if (typeof xApiKey === 'string') {
    const trimmed = xApiKey.trim();
    if (trimmed.startsWith(API_KEY_PREFIX)) return trimmed;
  }
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const raw = authHeader.slice(7).trim();
    if (raw.startsWith(API_KEY_PREFIX)) return raw;
  }
  return null;
}

function normalizeScopePath(rawPath: string): string | null {
  let current = String(rawPath || '').split('?')[0];
  for (let i = 0; i < 3; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) break;
    current = decoded;
  }
  if (
    current.includes('\0') ||
    current.includes('\\') ||
    current.includes('//') ||
    current.split('/').some((s) => s === '.' || s === '..')
  ) {
    return null;
  }
  const normalized = current.toLowerCase().replace(/\/+$/, '') || '/';
  return normalized;
}

function isForbiddenApiKeyPath(pathname: string): boolean {
  return (
    pathname === '/api/auth' ||
    pathname.startsWith('/api/auth/') ||
    pathname === '/api/users' ||
    pathname.startsWith('/api/users/') ||
    pathname === '/api/automations' ||
    pathname.startsWith('/api/automations/') ||
    pathname === '/api/profile' ||
    pathname.startsWith('/api/profile/') ||
    pathname === '/api/api-keys' ||
    pathname.startsWith('/api/api-keys/') ||
    pathname === '/api/backup' ||
    pathname.startsWith('/api/backup/') ||
    pathname === '/api/ai' ||
    pathname.startsWith('/api/ai/') ||
    pathname === '/api/storage' ||
    pathname.startsWith('/api/storage/') ||
    pathname === '/api/settings' ||
    pathname.startsWith('/api/settings/') ||
    pathname === '/api/system-logs' ||
    pathname.startsWith('/api/system-logs/') ||
    pathname === '/api/reminders/notify-settings' ||
    pathname.startsWith('/api/reminders/notify-settings/') ||
    pathname === '/api/reminders/digest' ||
    pathname.startsWith('/api/reminders/digest/') ||
    pathname === '/api/reminders/ics-token' ||
    pathname.startsWith('/api/reminders/ics-token/') ||
    pathname === '/api/imgbed/profiles' ||
    pathname.startsWith('/api/imgbed/profiles/') ||
    pathname === '/api/imgbed/public-settings' ||
    pathname.startsWith('/api/imgbed/public-settings/') ||
    pathname === '/api/openlist' ||
    pathname.startsWith('/api/openlist/') ||
    pathname === '/api/snippets/nexterm-settings' ||
    pathname.startsWith('/api/snippets/nexterm-settings/') ||
    pathname === '/api/snippets/ai-assist' ||
    pathname === '/api/clipboard/ai-organize' ||
    pathname === '/api/bookmarks/fetch-meta' ||
    pathname === '/api/bookmarks/check-all' ||
    pathname === '/api/bookmarks/check-settings' ||
    pathname.startsWith('/api/bookmarks/check-settings/') ||
    pathname === '/api/ytmusic/cookie' ||
    pathname.startsWith('/api/ytmusic/cookie/')
  );
}

function mapPathToScope(pathname: string, isRead: boolean): ApiKeyScope | null {
  if (isForbiddenApiKeyPath(pathname)) {
    return null;
  }

  if (
    pathname === '/api/bookmarks' ||
    pathname.startsWith('/api/bookmarks/') ||
    pathname === '/api/categories' ||
    pathname.startsWith('/api/categories/') ||
    pathname === '/api/favicon' ||
    pathname.startsWith('/api/favicon/')
  ) {
    return isRead ? 'bookmarks:read' : 'bookmarks:write';
  }

  if (
    pathname === '/api/notes' ||
    pathname.startsWith('/api/notes/') ||
    pathname === '/api/note-categories' ||
    pathname.startsWith('/api/note-categories/') ||
    pathname === '/api/shares' ||
    pathname.startsWith('/api/shares/') ||
    pathname === '/api/snippets' ||
    pathname.startsWith('/api/snippets/')
  ) {
    return isRead ? 'notes:read' : 'notes:write';
  }

  if (pathname === '/api/reminders' || pathname.startsWith('/api/reminders/')) {
    return isRead ? 'reminders:read' : 'reminders:write';
  }

  if (pathname === '/api/imgbed' || pathname.startsWith('/api/imgbed/')) {
    return isRead ? 'imgbed:read' : 'imgbed:write';
  }

  if (pathname === '/api/clipboard' || pathname.startsWith('/api/clipboard/')) {
    return isRead ? 'clipboard:read' : 'clipboard:write';
  }

  return null;
}

/**
 * 将请求路径与 HTTP Method 映射为所需的最小 API Key 权限 Scope；
 * 同时对原始解码路径与 Fastify 规范匹配路由做双重校验，防止大小写或百分号编码绕过管理接口黑名单；
 * 返回 null 表示该路径属于高危管理/凭据接口，严禁任何 API Key 访问。
 */
export function resolveRequiredApiKeyScope(
  method: string,
  rawUrl: string,
  matchedRoute?: string
): ApiKeyScope | null {
  const pathname = normalizeScopePath(rawUrl);
  if (!pathname) return null;

  const upperMethod = (method || 'GET').toUpperCase();
  const isRead = upperMethod === 'GET' || upperMethod === 'HEAD';

  const rawScope = mapPathToScope(pathname, isRead);
  if (!rawScope) return null;

  if (matchedRoute) {
    const normalizedRoute = normalizeScopePath(matchedRoute);
    if (!normalizedRoute) return null;
    const routeScope = mapPathToScope(normalizedRoute, isRead);
    if (!routeScope || routeScope !== rawScope) {
      return null;
    }
  }

  return rawScope;
}

/**
 * 从请求中提取 JWT Token（仅允许 Authorization 标头或 HttpOnly Cookie，禁止通过 URL Query 传参泄漏令牌）
 */
export function extractToken(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const raw = authHeader.slice(7).trim();
    if (raw && !raw.startsWith(API_KEY_PREFIX)) return raw;
  }
  const cookies = (request as any).cookies;
  if (cookies && cookies.token && typeof cookies.token === 'string') {
    return cookies.token.trim();
  }
  return null;
}

/**
 * 校验 API Key 或 JWT Token 有效性，并对 API Key 执行细粒度 Scope 强制拦截
 */
export async function verifyToken(request: FastifyRequest): Promise<JwtPayload | null> {
  // 优先识别开放 API Key (zlk_...)
  const rawApiKey = extractApiKey(request);
  if (rawApiKey) {
    delete (request as any).apiKeyAuthError;
    const reqIp = String(request.ip || 'unknown').slice(0, 64);

    // 防止针对无效 API Key 的高频撞库探测
    const ipFailRec = apiKeyFailRateByIp.get(reqIp);
    if (ipFailRec && ipFailRec.resetAt > Date.now() && ipFailRec.count >= API_KEY_FAIL_LIMIT_PER_MIN) {
      (request as any).apiKeyAuthError = { status: 429, message: 'API Key 鉴权失败过于频繁，请 1 分钟后再试' };
      return null;
    }

    if (rawApiKey.length < 24 || rawApiKey.length > 128) {
      checkWindowRate(apiKeyFailRateByIp, reqIp, API_KEY_FAIL_LIMIT_PER_MIN);
      (request as any).apiKeyAuthError = { status: 401, message: '无效的 API Key' };
      return null;
    }

    const keyHash = hashApiKey(rawApiKey);
    const row = dbHelper.get(
      `SELECT k.id, k.user_id, k.name, k.key_hash, k.scopes, k.is_active, k.expires_at, u.username, u.role, u.disabled
         FROM api_keys k
         INNER JOIN users u ON k.user_id = u.id
        WHERE k.key_hash = ?`,
      [keyHash]
    ) as
      | {
          id: string;
          user_id: number;
          name: string;
          key_hash: string;
          scopes: string;
          is_active: number;
          expires_at: string | null;
          username: string;
          role?: string;
          disabled?: number;
        }
      | undefined;

    const hashMatches = Boolean(
      row &&
        typeof row.key_hash === 'string' &&
        row.key_hash.length === keyHash.length &&
        crypto.timingSafeEqual(Buffer.from(row.key_hash, 'utf8'), Buffer.from(keyHash, 'utf8'))
    );
    if (!row || !hashMatches || Number(row.is_active) !== 1 || Number(row.disabled) === 1) {
      checkWindowRate(apiKeyFailRateByIp, reqIp, API_KEY_FAIL_LIMIT_PER_MIN);
      (request as any).apiKeyAuthError = { status: 401, message: 'API Key 无效或已被禁用' };
      return null;
    }

    if (row.expires_at) {
      const expMs = new Date(row.expires_at).getTime();
      if (!Number.isFinite(expMs) || expMs <= Date.now()) {
        checkWindowRate(apiKeyFailRateByIp, reqIp, API_KEY_FAIL_LIMIT_PER_MIN);
        (request as any).apiKeyAuthError = { status: 401, message: 'API Key 已过期' };
        return null;
      }
    }

    // 单 Key 每分钟 120 次请求限流，防止外部脚本死循环打满单容器资源
    if (!checkWindowRate(apiKeyRateWindow, row.id, API_KEY_RATE_LIMIT_PER_MIN)) {
      (request as any).apiKeyAuthError = { status: 429, message: 'API Key 请求过于频繁（上限 120 次/分钟），请稍后重试' };
      return null;
    }

    let scopes: ApiKeyScope[] = [];
    try {
      const parsed = JSON.parse(row.scopes || '[]');
      if (Array.isArray(parsed)) {
        scopes = parsed.filter((s): s is ApiKeyScope => typeof s === 'string' && VALID_API_SCOPE_SET.has(s));
      }
    } catch {}

    const matchedRoute = typeof (request as any).routeOptions?.url === 'string'
      ? String((request as any).routeOptions.url)
      : undefined;
    const normRawPath = normalizeScopePath(request.raw.url || request.url);
    const isMcpEndpoint = normRawPath === '/api/mcp' && (!matchedRoute || normalizeScopePath(matchedRoute) === '/api/mcp');
    if (isMcpEndpoint) {
      if (scopes.length === 0) {
        (request as any).apiKeyAuthError = {
          status: 403,
          message: '当前 API Key 未分配任何权限 Scope，无法接入 MCP',
        };
        return null;
      }
    } else {
      const requiredScope = resolveRequiredApiKeyScope(
        request.method,
        request.raw.url || request.url,
        matchedRoute
      );
      if (!requiredScope) {
        (request as any).apiKeyAuthError = {
          status: 403,
          message: '该系统管理接口禁止通过 API Key 访问，请使用管理员会话登录',
        };
        return null;
      }
      if (!scopes.includes(requiredScope)) {
        (request as any).apiKeyAuthError = {
          status: 403,
          message: `当前 API Key 缺少所需权限：${requiredScope}`,
        };
        return null;
      }
    }

    // 节流刷新 API Key 最近使用时间与来源 IP（每 60 秒最多落盘一次）
    const now = Date.now();
    const lastTouched = apiKeyTouchCache.get(row.id) || 0;
    if (now - lastTouched > 60_000) {
      evictOldestIfFull(apiKeyTouchCache, 1000, (ts) => now - ts > 120_000);
      apiKeyTouchCache.set(row.id, now);
      try {
        dbHelper.run(
          `UPDATE api_keys SET last_used_at = datetime('now'), last_used_ip = ? WHERE id = ?`,
          [String(request.ip || '').slice(0, 64), row.id]
        );
        saveDatabase();
      } catch {}
    }

    const payload: JwtPayload = {
      userId: Number(row.user_id),
      username: String(row.username),
      role: row.role === 'member' ? 'member' : 'admin',
      isApiKey: true,
      apiKeyId: row.id,
      apiKeyScopes: scopes,
    };
    (request as any).user = payload;
    (request as any).apiKey = { id: row.id, name: row.name, scopes };
    return payload;
  }

  const token = extractToken(request);
  if (!token) return null;
  try {
    const decoded = request.server.jwt.verify<JwtPayload>(token, { algorithms: ['HS256'] } as any);
    if (
      !decoded ||
      typeof decoded !== 'object' ||
      Array.isArray(decoded) ||
      typeof decoded.userId !== 'number' ||
      !Number.isInteger(decoded.userId) ||
      decoded.userId <= 0 ||
      decoded.isApiKey === true
    ) {
      return null;
    }

    const user = dbHelper.get('SELECT id, token_version, role, disabled FROM users WHERE id = ?', [decoded.userId]);
    if (!user || Number(user.disabled) === 1) return null;

    // 强制校验 tokenVersion 存在且与数据库活跃版本一致，防止绕过密码变更吊销机制
    const activeVersion = user.token_version ?? 1;
    if (decoded.tokenVersion === undefined || decoded.tokenVersion !== activeVersion) {
      return null;
    }
    decoded.role = user.role === 'member' ? 'member' : 'admin';

    // 独立设备会话校验（支持单设备踢下线与临时会话过期控制）
    if (decoded.sid !== undefined) {
      if (typeof decoded.sid !== 'string' || !/^[0-9a-f-]{36}$/i.test(decoded.sid)) {
        return null;
      }
      const sess = dbHelper.get(
        'SELECT id, expires_at, revoked_at FROM user_sessions WHERE id = ? AND user_id = ?',
        [decoded.sid, decoded.userId]
      ) as { id: string; expires_at: string; revoked_at: string | null } | undefined;

      if (!sess || sess.revoked_at) {
        return null;
      }
      const expMs = new Date(sess.expires_at).getTime();
      if (!Number.isFinite(expMs) || expMs <= Date.now()) {
        return null;
      }

      // 每 60 秒节流刷新最近活跃时间与 IP，避免高频写盘
      const now = Date.now();
      const lastTouched = sessionTouchCache.get(sess.id) || 0;
      if (now - lastTouched > 60_000) {
        evictOldestIfFull(sessionTouchCache, 2000, (ts) => now - ts > 120_000);
        sessionTouchCache.set(sess.id, now);
        try {
          dbHelper.run(
            `UPDATE user_sessions SET last_active_at = datetime('now'), ip_address = ? WHERE id = ?`,
            [String(request.ip || '').slice(0, 64), sess.id]
          );
          saveDatabase();
        } catch {}
      }
    }

    (request as any).user = decoded;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * 严格认证中间件：验证 JWT Token 或带有效 Scope 的开放 API Key
 */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const payload = await verifyToken(request);
  if (!payload) {
    const apiErr = (request as any).apiKeyAuthError as { status: number; message: string } | undefined;
    if (apiErr) {
      return reply.status(apiErr.status).send({ error: apiErr.message });
    }
    return reply.status(401).send({ error: '未授权，请先登录' });
  }
}

/**
 * 管理员专用中间件：验证登录态且角色必须为 admin
 */
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireAuth(request, reply);
  if (reply.sent) return;
  if (!isAdminUser((request as any).user)) {
    return reply.status(403).send({ error: '需要管理员权限' });
  }
}

/**
 * 可选认证：不强制要求登录；但若显式传入了无效或越权的 API Key，则明确拒绝
 */
export async function optionalAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await verifyToken(request);
  const apiErr = (request as any).apiKeyAuthError as { status: number; message: string } | undefined;
  if (apiErr) {
    return reply.status(apiErr.status).send({ error: apiErr.message });
  }
}
