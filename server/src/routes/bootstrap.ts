import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import dbHelper from '../db/index.js';
import { optionalAuth, isAdminUser } from '../middleware/auth.js';
import { buildWeakEtag, getCacheVersion, matchesIfNoneMatch } from '../utils/cache.js';
import { listCustomPluginMetas } from './plugins.js';
import { buildPublicSettingsMap } from '../services/settings-sanitizers.js';

export default async function bootstrapRoutes(fastify: FastifyInstance): Promise<void> {
  let cachedBootstrapVer = '';
  const bootstrapHotCache = new Map<string, { user: Record<string, any> | null; settings: Record<string, string>; categories: any[]; bookmarks: any[]; plugins: any[] }>();

  /**
   * 首页首屏单次聚合初始化接口：一次 RTT 返回 user + settings + categories + bookmarks + plugins
   * 严格遵循公开/私有数据隔离、版本化内存热缓存（<0.5ms 命中）与 ETag 304 协商缓存
   */
  fastify.get('/api/bootstrap', { preHandler: [optionalAuth] }, async (request: FastifyRequest, reply: FastifyReply) => {
    const authPayload = (request as any).user as { userId?: number; tokenVersion?: number; role?: string } | undefined;
    const isLoggedIn = Boolean(authPayload && typeof authPayload.userId === 'number');
    const isAdmin = isLoggedIn && isAdminUser(authPayload);
    const isMember = isLoggedIn && !isAdmin;

    const dataVer = `u${getCacheVersion('users')}:s${getCacheVersion('settings')}:c${getCacheVersion('categories')}:b${getCacheVersion('bookmarks')}:p${getCacheVersion('plugins')}`;
    const cacheKey = isLoggedIn ? `auth:${authPayload!.userId}:v${authPayload!.tokenVersion ?? 1}:${isAdmin ? 'a' : 'm'}` : 'public';
    const etag = buildWeakEtag('bookmarks', `bootstrap:${cacheKey}:${dataVer}`);
    reply.header('ETag', etag);
    reply.header('Vary', 'Cookie, Authorization');
    reply.header('Cache-Control', isLoggedIn ? 'private, no-cache' : 'public, max-age=60, must-revalidate');
    if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
      return reply.status(304).send();
    }

    if (cachedBootstrapVer !== dataVer) {
      bootstrapHotCache.clear();
      cachedBootstrapVer = dataVer;
    }
    const hotHit = bootstrapHotCache.get(cacheKey);
    if (hotHit) {
      return reply.send(hotHit);
    }

    let user: Record<string, any> | null = null;
    if (isLoggedIn) {
      const row = dbHelper.get(
        'SELECT id, username, role, display_name, totp_enabled, webauthn_enabled, must_change_password, created_at FROM users WHERE id = ?',
        [authPayload!.userId]
      );
      if (row) {
        user = {
          ...row,
          role: row.role === 'member' ? 'member' : 'admin',
          display_name: String(row.display_name || ''),
          must_change_password: !!row.must_change_password,
        };
      }
    }

    const settingsRows = dbHelper.all('SELECT key, value FROM system_settings') as Array<{ key: string; value: string }>;
    const settings = buildPublicSettingsMap(settingsRows);
    if (isMember) {
      const personalRows = dbHelper.all(
        `SELECT key, value FROM user_preferences WHERE user_id = ? AND key IN ('wallpaper_config', 'desktop_layout', 'enabled_plugins')`,
        [authPayload!.userId]
      ) as Array<{ key: string; value: string }>;
      for (const p of personalRows) {
        settings[p.key] = p.value;
      }
    }

    const catSql = isAdmin
      ? 'SELECT c.id, c.name, c.icon, c.sort_order, c.is_private, c.parent_id FROM categories c WHERE (c.owner_id IS NULL OR c.owner_id = ?) ORDER BY c.sort_order ASC, c.created_at ASC'
      : isMember
        ? 'SELECT c.id, c.name, c.icon, c.sort_order, c.is_private, c.parent_id FROM categories c LEFT JOIN categories p ON c.parent_id = p.id WHERE (c.owner_id = ?) OR (c.is_private = 0 AND COALESCE(p.is_private, 0) = 0 AND (c.owner_id IS NULL OR c.owner_id = 1)) ORDER BY c.sort_order ASC, c.created_at ASC'
        : 'SELECT c.id, c.name, c.icon, c.sort_order, c.is_private, c.parent_id FROM categories c LEFT JOIN categories p ON c.parent_id = p.id WHERE c.is_private = 0 AND COALESCE(p.is_private, 0) = 0 AND (c.owner_id IS NULL OR c.owner_id = 1) ORDER BY c.sort_order ASC, c.created_at ASC';
    const categories = dbHelper.all(catSql, isLoggedIn ? [authPayload!.userId] : []);

    const bmSql = isAdmin
      ? 'SELECT id, title, description, url, backup_url, favicon, category_id, is_private, sort_order, status, last_check_at FROM bookmarks WHERE deleted_at IS NULL AND (owner_id IS NULL OR owner_id = ?) ORDER BY sort_order ASC, created_at DESC LIMIT 5000'
      : isMember
        ? `SELECT b.id, b.title, b.description, b.url, b.backup_url, b.favicon, b.category_id, b.is_private, b.sort_order, b.status
             FROM bookmarks b
             LEFT JOIN categories c ON b.category_id = c.id
             LEFT JOIN categories p ON c.parent_id = p.id
            WHERE b.deleted_at IS NULL
              AND (
                b.owner_id = ?
                OR (b.is_private = 0 AND COALESCE(c.is_private, 0) = 0 AND COALESCE(p.is_private, 0) = 0 AND (b.owner_id IS NULL OR b.owner_id = 1))
              )
            ORDER BY b.sort_order ASC, b.created_at DESC
            LIMIT 2000`
        : `SELECT b.id, b.title, b.description, b.url, b.backup_url, b.favicon, b.category_id, b.is_private, b.sort_order, b.status
             FROM bookmarks b
             LEFT JOIN categories c ON b.category_id = c.id
             LEFT JOIN categories p ON c.parent_id = p.id
            WHERE b.deleted_at IS NULL
              AND b.is_private = 0
              AND COALESCE(c.is_private, 0) = 0
              AND COALESCE(p.is_private, 0) = 0
              AND (b.owner_id IS NULL OR b.owner_id = 1)
            ORDER BY b.sort_order ASC, b.created_at DESC
            LIMIT 1000`;
    const bookmarks = dbHelper.all(bmSql, isLoggedIn ? [authPayload!.userId] : []);

    const plugins = listCustomPluginMetas();
    const payload = { user, settings, categories, bookmarks, plugins };
    if (bootstrapHotCache.size >= 16) {
      const oldest = bootstrapHotCache.keys().next().value;
      if (oldest) bootstrapHotCache.delete(oldest);
    }
    bootstrapHotCache.set(cacheKey, payload);
    return reply.send(payload);
  });
}
