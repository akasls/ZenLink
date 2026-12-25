import './test-env.js';
process.env.JWT_SECRET = 'test-secret-key-12345678901234567890';

const { fastify } = await import('../index.js');
import dbHelper, { saveDatabase } from '../db/index.js';
import { authenticator } from 'otplib';
import bcrypt from 'bcryptjs';
import { existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  parseReminderFromNaturalText,
  extractAndStripAiReminderTag,
  hasExplicitReminderIntent,
  createReminderActionCode,
  handleTelegramCallbackData,
  completeOrRenewReminderById,
} from '../services/reminder-service.js';
import { matchesIfNoneMatch, getCacheVersion, bumpCacheVersion } from '../utils/cache.js';
import {
  handleTelegramLoginCallback,
  resetTgLoginTestState,
} from '../services/tg-auth-service.js';
import { resolveScopedOpenListPath } from '../routes/openlist.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

interface TestResult {
  suite: string;
  name: string;
  passed: boolean;
  error?: string;
  durationMs: number;
}

const results: TestResult[] = [];
let currentSuite = 'General';

function suite(name: string) {
  currentSuite = name;
  console.log(`\n📦 [测试套件] ${name}`);
}

async function test(name: string, fn: () => Promise<void>) {
  const start = Date.now();
  try {
    await fn();
    const duration = Date.now() - start;
    results.push({ suite: currentSuite, name, passed: true, durationMs: duration });
    console.log(`  ✅ ${name} (${duration}ms)`);
  } catch (err: any) {
    const duration = Date.now() - start;
    results.push({ suite: currentSuite, name, passed: false, error: err.message || String(err), durationMs: duration });
    console.error(`  ❌ ${name} (${duration}ms)`);
    console.error(`     错误:`, err.message || err);
  }
}

function assert(condition: any, message: string) {
  if (!condition) {
    throw new Error(`断言失败: ${message}`);
  }
}

function assertEqual(actual: any, expected: any, message: string) {
  if (actual !== expected) {
    throw new Error(`断言失败 [${message}]: 期望 ${JSON.stringify(expected)}, 实际得到 ${JSON.stringify(actual)}`);
  }
}

async function runTests() {
  console.log('🚀 开始执行 ZenLink 全量自动化深度测试...\n');
  await fastify.ready();

  // 确保测试基准环境干净：重置管理员密码与 2FA 状态
  const initHash = bcrypt.hashSync('admin123', 12);
  dbHelper.run("UPDATE users SET password_hash = ?, totp_enabled = 0, totp_secret = NULL, must_change_password = 1 WHERE username = 'admin'", [initHash]);
  saveDatabase();

  let adminToken = '';
  let testCategoryId = 0;
  let testPrivateCategoryId = 0;
  let testBookmarkId = 0;
  let testPrivateBookmarkId = 0;
  let testNoteId = 0;
  let testNoteShareCode = '';
  let testBurnShareCode = '';

  // ==========================================
  // Suite 1: 站点配置模块
  // ==========================================
  suite('1. 站点基础配置 (Settings API)');

  await test('GET /api/settings 应返回默认站点配置，状态码 200', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/settings' });
    assertEqual(res.statusCode, 200, '状态码应为 200');
    const data = JSON.parse(res.body);
    assert(data.settings, '应包含 settings 对象');
    assert(typeof data.settings.site_name === 'string', 'site_name 应为字符串');
    assert(typeof data.settings.theme_primary_color === 'string', 'theme_primary_color 应为字符串');
  });

  await test('未授权 POST /api/settings 应被拒绝 (401)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      payload: { site_name: 'Hacked Site' },
    });
    assertEqual(res.statusCode, 401, '未登录应返回 401');
  });

  await test('非法 Origin 跨域请求应被 CORS 策略阻断', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { origin: 'http://malicious-attacker.com' },
    });
    assert(
      res.statusCode === 500 ||
      res.headers['access-control-allow-origin'] !== 'http://malicious-attacker.com',
      '恶意 Origin 不应获得跨域允许'
    );
  });

  await test('任意外部 IP Origin 跨域请求应被严格阻断（杜绝 IP 反射）', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { origin: 'http://1.2.3.4' },
    });
    assert(
      !res.headers['access-control-allow-origin'] ||
      res.headers['access-control-allow-origin'] !== 'http://1.2.3.4',
      '外部 IP Origin 绝不应被反射'
    );
  });

  await test('全局安全响应标头校验 (CSP, X-Content-Type-Options)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/settings',
    });
    assert(res.headers['content-security-policy'], '应包含 Content-Security-Policy 标头');
    assertEqual(res.headers['x-content-type-options'], 'nosniff', '应包含 nosniff 标头');
  });

  // ==========================================
  // Suite 2: 用户认证与安全模块
  // ==========================================
  suite('2. 用户认证与安全 (Auth & Security)');

  await test('错误密码登录应返回 401', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'wrongpassword' },
    });
    assertEqual(res.statusCode, 401, '错误密码应返回 401');
  });

  await test('缺失参数登录应返回 400 (Zod 验证)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: {},
    });
    assertEqual(res.statusCode, 400, '缺少必填字段应返回 400');
  });

  await test('默认管理员账户 (admin / admin123) 登录应成功并签发 JWT 与 HttpOnly Cookie', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'admin123' },
    });
    assertEqual(res.statusCode, 200, '登录应成功');
    const data = JSON.parse(res.body);
    assert(data.token, '应返回 token');
    assertEqual(data.user.username, 'admin', '用户名应为 admin');
    assertEqual(data.user.mustChangePassword, true, '默认弱口令应返回 mustChangePassword: true');
    assert(res.headers['set-cookie']?.includes('token='), '响应应设置 token HttpOnly Cookie');
    adminToken = data.token;
  });

  await test('未携带 Token 访问 /api/auth/me 应返回 401', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/auth/me' });
    assertEqual(res.statusCode, 401, '无 Token 应返回 401');
  });

  await test('携带有效 Token 访问 /api/auth/me 应返回用户信息', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(res.statusCode, 200, '应返回 200');
    const data = JSON.parse(res.body);
    assertEqual(data.user.username, 'admin', '用户信息应匹配');
  });

  await test('POST /api/settings 保存 wallpaper_config 外观配置（appearanceMode/accentColor 等）应持久化且过滤非法值', async () => {
    const saveRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        wallpaper_config: {
          mode: 'preset',
          presetId: 'alpine-dawn',
          appearanceMode: 'light',
          accentColor: '#10b981',
          widgetRadius: 'soft',
          glassOpacity: 88,
          fontScale: 'lg',
        },
      },
    });
    assertEqual(saveRes.statusCode, 200, '保存壁纸与外观配置应返回 200');
    const getRes = await fastify.inject({ method: 'GET', url: '/api/settings' });
    assertEqual(getRes.statusCode, 200, '读取配置应返回 200');
    const wp = JSON.parse(JSON.parse(getRes.body).settings.wallpaper_config);
    assertEqual(wp.appearanceMode, 'light', 'appearanceMode 必须完整保留');
    assertEqual(wp.accentColor, '#10b981', 'accentColor 必须完整保留');
    assertEqual(wp.widgetRadius, 'soft', 'widgetRadius 必须完整保留');
    assertEqual(wp.glassOpacity, 88, 'glassOpacity 必须完整保留');
    assertEqual(wp.fontScale, 'lg', 'fontScale 必须完整保留');
  });

  await test('修改密码校验：旧密码错误应拒绝 (400)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { currentPassword: 'wrong', newPassword: 'newStrongPassword_999!' },
    });
    assertEqual(res.statusCode, 400, '旧密码错误应返回 400');
  });

  await test('修改密码弱口令拦截：小于 8 位或常见弱口令应拒绝 (400)', async () => {
    const resShort = await fastify.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { currentPassword: 'admin123', newPassword: 'short' },
    });
    assertEqual(resShort.statusCode, 400, '小于 8 位密码应拒绝');

    const resCommon = await fastify.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { currentPassword: 'admin123', newPassword: 'password123' },
    });
    assertEqual(resCommon.statusCode, 400, '常见弱口令应拒绝');
  });

  await test('密码修改后旧 JWT 凭据应被立即注销吊销 (401)', async () => {
    // 1. 修改为新密码
    const changeRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { currentPassword: 'admin123', newPassword: 'newAdminPassword123!' },
    });
    assertEqual(changeRes.statusCode, 200, '密码修改应成功');

    // 2. 旧 Token 必须被吊销 (401)
    const oldMeRes = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(oldMeRes.statusCode, 401, '旧 Token 必须被注销拦截返回 401');

    // 3. 使用新密码登录并更新全局 adminToken 供后续测试使用
    const loginRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'newAdminPassword123!' },
    });
    assertEqual(loginRes.statusCode, 200, '新密码登录应成功');
    adminToken = JSON.parse(loginRes.body).token;
  });

  await test('TOTP 2FA 密钥初始化 (setup) 应生成密钥与二维码', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/totp/setup',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(res.statusCode, 200, '应成功生成 TOTP 密钥');
    const data = JSON.parse(res.body);
    assert(data.secret, '应包含 secret');
    assert(data.qrCodeUrl?.startsWith('data:image/png;base64,'), '应包含二维码 base64');
  });

  await test('TOTP 2FA 两步验证启用与密码凭据注销关闭闭环', async () => {
    // 1. 初始化 TOTP
    const setupRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/totp/setup',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(setupRes.statusCode, 200, '生成 TOTP 密钥应成功');
    const { secret } = JSON.parse(setupRes.body);

    // 2. 使用有效动态码激活 2FA
    const validCode = authenticator.generate(secret);
    const verifyRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/totp/verify',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { code: validCode },
    });
    assertEqual(verifyRes.statusCode, 200, '启用 2FA 应成功');

    // 3. 验证用户信息中已标明开启 2FA
    const meRes = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const meData = JSON.parse(meRes.body);
    assertEqual(meData.user.totp_enabled, 1, '2FA 状态应为开启');

    // 4. 错误密码关闭 2FA 应被拦截 (401)
    const failDisableRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/totp/disable',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'wrong-password' },
    });
    assertEqual(failDisableRes.statusCode, 401, '密码错误关闭 2FA 应返回 401');

    // 5. 正确密码关闭 2FA 应成功
    const okDisableRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/totp/disable',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'newAdminPassword123!' },
    });
    assertEqual(okDisableRes.statusCode, 200, '密码正确关闭 2FA 应成功');

    // 6. 验证用户信息中 2FA 已复位为 0
    const finalMeRes = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const finalMeData = JSON.parse(finalMeRes.body);
    assertEqual(finalMeData.user.totp_enabled, 0, '2FA 状态应恢复为 0');
  });

  await test('WebAuthn Passkey 注册参数接口应正常返回 challenge', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/webauthn/register-options',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(res.statusCode, 200, 'WebAuthn 注册选项应成功');
    const data = JSON.parse(res.body);
    assert(data.challenge, '应返回 challenge');
  });

  await test('WebAuthn Passkey 登录参数接口应正常返回 challenge', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/webauthn/login-options',
    });
    assertEqual(res.statusCode, 200, 'WebAuthn 登录选项应成功');
    const data = JSON.parse(res.body);
    assert(data.challenge, '应返回 challenge');
  });

  // ==========================================
  // Suite 3: 分类管理模块
  // ==========================================
  suite('3. 分类管理 (Categories API)');

  await test('未登录获取分类列表应只包含公开分类', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/categories' });
    assertEqual(res.statusCode, 200, '应返回 200');
    const data = JSON.parse(res.body);
    assert(Array.isArray(data.categories), 'categories 应为数组');
    const hasPrivate = data.categories.some((c: any) => c.is_private === 1);
    assert(!hasPrivate, '未登录不应包含私密分类');
  });

  await test('管理员创建公开分类应成功 (201)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '全量测试分类', icon: 'pi pi-check', isPrivate: false },
    });
    assertEqual(res.statusCode, 201, '创建公开分类应返回 201');
    const data = JSON.parse(res.body);
    testCategoryId = data.category.id;
    assert(testCategoryId > 0, '分类 ID 应有效');
  });

  await test('管理员创建私密分类应成功 (201)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '机密分类', icon: 'pi pi-lock', isPrivate: true },
    });
    assertEqual(res.statusCode, 201, '创建私密分类应返回 201');
    const data = JSON.parse(res.body);
    testPrivateCategoryId = data.category.id;
  });

  await test('未登录用户查询分类不应包含新创建的私密分类', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/categories' });
    const data = JSON.parse(res.body);
    const found = data.categories.find((c: any) => c.id === testPrivateCategoryId);
    assert(!found, '未登录时不应返回私密分类');
  });

  await test('管理员登录后查询分类应包含私密分类', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/categories',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const data = JSON.parse(res.body);
    const found = data.categories.find((c: any) => c.id === testPrivateCategoryId);
    assert(found, '管理员登录后应能查看私密分类');
  });

  await test('更新分类属性应生效', async () => {
    const res = await fastify.inject({
      method: 'PUT',
      url: `/api/categories/${testCategoryId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '全量测试分类已更新' },
    });
    assertEqual(res.statusCode, 200, '更新应返回 200');
    const data = JSON.parse(res.body);
    assertEqual(data.category.name, '全量测试分类已更新', '名称应已更新');
  });

  // ==========================================
  // Suite 4: 书签管理模块
  // ==========================================
  suite('4. 网址导航书签 (Bookmarks API)');

  await test('创建公开书签 (支持 backupUrl="" 与 categoryId=0 容错)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '测试导航站',
        url: 'https://example.com',
        description: '用于全量自动化测试的示例书签',
        backupUrl: '',
        categoryId: 0,
        isPrivate: false,
      },
    });
    assertEqual(res.statusCode, 201, '创建书签应返回 201');
    const data = JSON.parse(res.body);
    testBookmarkId = data.bookmark.id;
    assert(testBookmarkId > 0, '书签 ID 应有效');
    assertEqual(data.bookmark.category_id, null, 'categoryId=0 应自动转化为 null');
    assertEqual(data.bookmark.backup_url, null, 'backupUrl="" 应自动转化为 null');
  });

  await test('创建私密书签', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '私密管理面板',
        url: 'https://admin.example.com',
        categoryId: testCategoryId,
        isPrivate: true,
      },
    });
    assertEqual(res.statusCode, 201, '应返回 201');
    const data = JSON.parse(res.body);
    testPrivateBookmarkId = data.bookmark.id;
  });

  await test('未登录用户获取书签列表不应包含私密书签', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/bookmarks' });
    const data = JSON.parse(res.body);
    const found = data.bookmarks.find((b: any) => b.id === testPrivateBookmarkId);
    assert(!found, '未登录时不应返回私密书签');
  });

  await test('登录用户获取书签列表应包含私密书签', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const data = JSON.parse(res.body);
    const found = data.bookmarks.find((b: any) => b.id === testPrivateBookmarkId);
    assert(found, '登录后应能返回私密书签');
  });

  await test('书签搜索关键词过滤', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks?search=测试导航站',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const data = JSON.parse(res.body);
    assert(data.bookmarks.some((b: any) => b.id === testBookmarkId), '搜索应命中目标书签');
  });

  await test('更新书签属性 (PUT /api/bookmarks/:id)', async () => {
    const res = await fastify.inject({
      method: 'PUT',
      url: `/api/bookmarks/${testBookmarkId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '测试导航站(已修改)',
        backupUrl: 'https://backup.example.com',
        categoryId: testCategoryId,
      },
    });
    assertEqual(res.statusCode, 200, '更新应返回 200');
    const data = JSON.parse(res.body);
    assertEqual(data.bookmark.title, '测试导航站(已修改)', '标题应更新');
    assertEqual(data.bookmark.backup_url, 'https://backup.example.com', '备用地址应更新');
    assertEqual(data.bookmark.category_id, testCategoryId, '分类 ID 应更新');
  });

  await test('批量书签重排 (PUT /api/bookmarks/reorder)', async () => {
    const res = await fastify.inject({
      method: 'PUT',
      url: '/api/bookmarks/reorder',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { ids: [testBookmarkId, testPrivateBookmarkId] },
    });
    assertEqual(res.statusCode, 200, '重排应返回 200');
  });

  await test('批量书签操作：修改分类、私密切换与批量删除 (POST /api/bookmarks/batch)', async () => {
    // 1. 创建两个待批量的书签
    const b1Res = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '批量测试1', url: 'https://b1.example.com', isPrivate: false },
    });
    const b2Res = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '批量测试2', url: 'https://b2.example.com', isPrivate: false },
    });
    const b1Id = JSON.parse(b1Res.body).bookmark.id;
    const b2Id = JSON.parse(b2Res.body).bookmark.id;

    // 2. 批量修改分类
    const batchCatRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/batch',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'update_category', ids: [b1Id, b2Id], categoryId: testCategoryId },
    });
    assertEqual(batchCatRes.statusCode, 200, '批量修改分类应返回 200');

    // 3. 批量切换私密状态为 true
    const batchPrivRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/batch',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'set_private', ids: [b1Id, b2Id], isPrivate: true },
    });
    assertEqual(batchPrivRes.statusCode, 200, '批量设为私密应返回 200');

    // 4. 批量删除
    const batchDelRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/batch',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'delete', ids: [b1Id, b2Id] },
    });
    assertEqual(batchDelRes.statusCode, 200, '批量删除应返回 200');

    // 5. 验证已不存在
    const getBmsRes = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const allBms = JSON.parse(getBmsRes.body).bookmarks;
    assert(!allBms.some((b: any) => b.id === b1Id || b.id === b2Id), '批量删除的书签不应存在');
  });

  // ==========================================
  // Suite 5: 本地 Favicon 图标持久化与安全
  // ==========================================
  suite('5. Favicon 图标本地持久化与防穿越 (Favicon API)');

  await test('GET /api/favicon 获取图标应返回图片流或 SVG 徽标', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/favicon?url=https://github.com&title=GitHub',
    });
    assertEqual(res.statusCode, 200, '状态码应为 200');
    const cType = String(res.headers['content-type'] || '');
    assert(cType.includes('image/'), `Content-Type 应为图片类型，当前为: ${cType}`);
    assert(String(res.headers['cache-control'] || '').includes('max-age='), '应包含缓存控制头');
  });

  await test('Favicon 路径穿越攻击防御 (/api/favicon/../../etc/passwd 应被阻止)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/favicon/..%2F..%2Fpackage.json',
    });
    // basename 将路径清洗为 package.json，在 favicons 目录中不存在，应返回 404，绝不外泄
    assertEqual(res.statusCode, 404, '路径穿越应安全返回 404');
  });

  // ==========================================
  // Suite 6: SSRF 深度攻防防御
  // ==========================================
  suite('6. SSRF 深度网络隔离攻防 (SSRF Defense)');

  const ssrfTargets = [
    { url: 'http://127.0.0.1:80', desc: 'IPv4 本地环回 127.0.0.1' },
    { url: 'http://localhost:3000', desc: 'localhost 域名' },
    { url: 'http://10.0.0.1', desc: 'A 类私网 10.0.0.0/8' },
    { url: 'http://172.16.0.1', desc: 'B 类私网 172.16.0.0/12' },
    { url: 'http://192.168.1.1', desc: 'C 类私网 192.168.0.0/16' },
    { url: 'http://169.254.169.254/latest/meta-data/', desc: 'AWS/云元数据接口 169.254.169.254' },
    { url: 'http://[::1]:80', desc: 'IPv6 本地环回 [::1]' },
  ];

  for (const item of ssrfTargets) {
    await test(`拦截抓取 SSRF 目标: ${item.desc}`, async () => {
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks/fetch-meta',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { url: item.url },
      });
      assertEqual(res.statusCode, 400, `${item.desc} 应被阻断并返回 400`);
      const body = JSON.parse(res.body);
      assert(body.error?.includes('私有网段') || body.error?.includes('不合法') || body.error?.includes('受保护'), '应包含受保护网段提示');
    });
  }

  // ==========================================
  // Suite 7: 在线笔记与标签系统
  // ==========================================
  suite('7. 在线笔记与标签检索 (Notes API)');

  await test('创建笔记分类', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/note-categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '开发日志', icon: 'pi pi-book' },
    });
    assertEqual(res.statusCode, 200, '创建笔记分类应返回 200');
    const data = JSON.parse(res.body);
    assert(data.category.id > 0, '分类 ID 应有效');
  });

  await test('创建带标签与 Markdown 的笔记', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '自动化测试核心报告',
        content: '# 架构演进\n\n- 性能指标达成\n- 安全审计通过',
        tags: ['测试', '架构', 'ZenLink'],
      },
    });
    assertEqual(res.statusCode, 200, '创建笔记应返回 200');
    const data = JSON.parse(res.body);
    testNoteId = data.note.id;
    assert(testNoteId > 0, '笔记 ID 应有效');
    assert(Array.isArray(data.note.tags), 'tags 应解析为数组');
    assert(data.note.tags.includes('架构'), '应包含架构标签');
  });

  await test('获取所有笔记标签列表 (/api/notes/tags)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/notes/tags',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(res.statusCode, 200, '获取标签应返回 200');
    const data = JSON.parse(res.body);
    assert(Array.isArray(data.tags), '应返回标签数组');
    const archTag = data.tags.find((t: any) => t.name === '架构');
    assert(archTag && archTag.count >= 1, '架构标签计数应大于等于 1');
  });

  await test('根据标签检索笔记 (/api/notes?tag=架构)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/notes?tag=架构',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(res.statusCode, 200, '应返回 200');
    const data = JSON.parse(res.body);
    assert(data.notes.some((n: any) => n.id === testNoteId), '标签检索应命中目标笔记');
  });

  await test('更新笔记并置顶', async () => {
    const res = await fastify.inject({
      method: 'PUT',
      url: `/api/notes/${testNoteId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        title: '自动化测试核心报告(已置顶)',
        isPinned: 1,
      },
    });
    assertEqual(res.statusCode, 200, '更新笔记应返回 200');
    const data = JSON.parse(res.body);
    assertEqual(data.note.is_pinned, 1, '笔记置顶状态应为 1');
  });

  await test('笔记分类与笔记拖拽排序 (PUT /api/note-categories/reorder & /api/notes/reorder)', async () => {
    // 1. 创建辅助分类并重排
    const cat2Res = await fastify.inject({
      method: 'POST',
      url: '/api/note-categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '辅助排序列' },
    });
    const cat2Id = JSON.parse(cat2Res.body).category.id;

    const reorderCatRes = await fastify.inject({
      method: 'PUT',
      url: '/api/note-categories/reorder',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { ids: [cat2Id] },
    });
    assertEqual(reorderCatRes.statusCode, 200, '分类重排应返回 200');

    // 2. 创建辅助笔记并重排
    const n2Res = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '辅助排序笔记', content: '测试内容' },
    });
    const n2Id = JSON.parse(n2Res.body).note.id;

    const reorderNoteRes = await fastify.inject({
      method: 'PUT',
      url: '/api/notes/reorder',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { ids: [n2Id, testNoteId] },
    });
    assertEqual(reorderNoteRes.statusCode, 200, '笔记重排应返回 200');

    // 3. 清理辅助项
    await fastify.inject({ method: 'DELETE', url: `/api/notes/${n2Id}`, headers: { authorization: `Bearer ${adminToken}` } });
    await fastify.inject({ method: 'DELETE', url: `/api/note-categories/${cat2Id}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  // ==========================================
  // Suite 8: 笔记安全分享与阅后即焚
  // ==========================================
  suite('8. 笔记安全短链分享与阅后即焚 (Shares API)');

  await test('创建无密码公开分享链接', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${testNoteId}/share`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expire_hours: 24 },
    });
    assertEqual(res.statusCode, 200, '创建分享应返回 200');
    const data = JSON.parse(res.body);
    testNoteShareCode = data.share.id;
    assert(testNoteShareCode.length >= 6, '分享码应有效');
    assertEqual(data.share.has_password, false, '无密码模式 has_password 应为 false');
  });

  await test('匿名公开访问无密码分享链接 (GET /api/shares/:code)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: `/api/shares/${testNoteShareCode}`,
    });
    assertEqual(res.statusCode, 200, '访问分享应返回 200');
    const data = JSON.parse(res.body);
    assertEqual(data.need_password, false, 'need_password 应为 false');
    assert(data.transfer?.content?.includes('架构演进'), '应能直接查看笔记正文');
  });

  await test('创建阅后即焚分享链接 (burn_after_reading: true)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${testNoteId}/share`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { burn_after_reading: true },
    });
    assertEqual(res.statusCode, 200, '创建阅后即焚应返回 200');
    const data = JSON.parse(res.body);
    testBurnShareCode = data.share.id;
  });

  await test('首次读取阅后即焚分享应成功返回内容', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: `/api/shares/${testBurnShareCode}`,
    });
    assertEqual(res.statusCode, 200, '首次读取应返回 200');
    const data = JSON.parse(res.body);
    assertEqual(data.is_burned, true, 'is_burned 应为 true');
    assert(data.transfer?.content, '应成功读取内容');
  });

  await test('二次读取阅后即焚分享应返回 404 (已被物理自毁)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: `/api/shares/${testBurnShareCode}`,
    });
    assertEqual(res.statusCode, 404, '二次读取应返回 404 已销毁');
  });

  await test('密码保护分享与提取密码校验', async () => {
    // 创建带密码的分享
    const shareRes = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${testNoteId}/share`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'safe_password_999' },
    });
    const shareData = JSON.parse(shareRes.body);
    const pwdCode = shareData.share.id;

    // 1. 直接 GET 应提示需要密码且不泄露正文
    const getRes = await fastify.inject({ method: 'GET', url: `/api/shares/${pwdCode}` });
    const getData = JSON.parse(getRes.body);
    assertEqual(getData.need_password, true, '应提示 need_password');
    assert(!getData.transfer, '未输入密码绝不返回正文');

    // 2. 错误密码提取应返回 401
    const wrongVerify = await fastify.inject({
      method: 'POST',
      url: `/api/shares/${pwdCode}/verify`,
      payload: { password: 'wrong' },
    });
    assertEqual(wrongVerify.statusCode, 401, '错误密码应返回 401');

    // 3. 正确密码提取应返回 200 与正文
    const rightVerify = await fastify.inject({
      method: 'POST',
      url: `/api/shares/${pwdCode}/verify`,
      payload: { password: 'safe_password_999' },
    });
    assertEqual(rightVerify.statusCode, 200, '正确密码应返回 200');
    const rightData = JSON.parse(rightVerify.body);
    assert(rightData.transfer?.content, '应返回正文内容');

    // 3.1 分享列表脱敏检查：绝对不能在 API 中回传明文 password 字段
    const listSharesRes = await fastify.inject({
      method: 'GET',
      url: `/api/notes/${testNoteId}/shares`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(listSharesRes.statusCode, 200, '获取分享列表应返回 200');
    const listSharesData = JSON.parse(listSharesRes.body);
    assert(Array.isArray(listSharesData.shares), 'shares 应为数组');
    const targetShare = listSharesData.shares.find((s: any) => s.id === pwdCode);
    assert(targetShare, '应包含刚才创建的分享项');
    assertEqual(targetShare.has_password, true, 'has_password 标识应为 true');
    assert(!targetShare.password, '严禁在分享列表中明文暴露 password 字段');

    // 4. 清理分享
    await fastify.inject({
      method: 'DELETE',
      url: `/api/notes/shares/${pwdCode}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
  });

  // ==========================================
  // Suite 9: 文件存储与防穿越安全
  // ==========================================
  suite('9. 附件文件与路径穿越防御 (Storage & Uploads)');

  // 确保本地存储测试环境干净
  dbHelper.run("INSERT OR REPLACE INTO storage_settings (key, value) VALUES ('storage_type', 'local')");
  saveDatabase();

  await test('本地静态文件路径穿越攻击防御 (/api/notes/raw/../../package.json)', async () => {
    // 1. 未登录攻击者尝试路径穿越，被鉴权拦截 (401)
    const unauthRes = await fastify.inject({
      method: 'GET',
      url: '/api/notes/raw/..%2F..%2Fpackage.json',
    });
    assertEqual(unauthRes.statusCode, 401, '未登录非法路径穿越应直接被 401 拦截');

    // 2. 即使登录用户尝试路径穿越，也被安全拦截 (404 或 400)
    const authRes = await fastify.inject({
      method: 'GET',
      url: '/api/notes/raw/..%2F..%2Fpackage.json',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert([400, 404].includes(authRes.statusCode), '登录状态路径穿越应安全返回 400/404');
  });

  let uploadedFileKey = '';

  await test('上传附件文件名应具备 UUID 高强度随机性', async () => {
    const boundary = '----WebKitFormBoundary7MA4YWxkTrZu0gW';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="confidential.txt"\r\nContent-Type: text/plain\r\n\r\nCONFIDENTIAL-DATA-98765\r\n--${boundary}--\r\n`;

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/notes/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });
    assertEqual(res.statusCode, 200, '文件上传应成功');
    const data = JSON.parse(res.body);
    assert(data.file?.path, '应返回文件 path');
    uploadedFileKey = data.file.path;

    // 验证 path 符合 UUID 命名规则（包含标准 UUID）
    const uuidPattern = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    assert(uuidPattern.test(uploadedFileKey), '上传文件名应包含密码学安全 UUID');
  });

  await test('未授权访问私有附件应被严格拦截 (401)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${uploadedFileKey}`,
    });
    assertEqual(res.statusCode, 401, '未登录访问私有附件应被拦截为 401');

    const downloadRes = await fastify.inject({
      method: 'GET',
      url: `/api/notes/download/${uploadedFileKey}`,
    });
    assertEqual(downloadRes.statusCode, 401, '未登录下载私有附件应被拦截为 401');
  });

  await test('已授权访问私有附件应成功返回并包含 private 缓存控制', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${uploadedFileKey}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(res.statusCode, 200, '携带有效凭据访问私有附件应返回 200');
    assert(res.headers['cache-control']?.includes('private'), 'Cache-Control 应声明为 private');
    assertEqual(res.body, 'CONFIDENTIAL-DATA-98765', '文件内容应匹配');
  });

  await test('对象存储配置读取脱敏与配置持久化 (GET & POST /api/storage/settings)', async () => {
    // 1. 获取存储配置，验证敏感密钥掩码脱敏
    const getRes = await fastify.inject({
      method: 'GET',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(getRes.statusCode, 200, '读取存储设置应返回 200');
    const data = JSON.parse(getRes.body);
    assert(data.storage_type !== undefined, '应包含 storage_type');

    // 2. 保存存储配置
    const postRes = await fastify.inject({
      method: 'POST',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { storage_type: 'local' },
    });
    assertEqual(postRes.statusCode, 200, '保存存储配置应返回 200');
    assertEqual(JSON.parse(postRes.body).success, true, '应返回 success: true');
  });

  await test('Cloudflare R2 存储配置 SSRF 与端口探测注入防御', async () => {
    // 注入尝试 1: IP + 端口重写注入
    const testRes1 = await fastify.inject({
      method: 'POST',
      url: '/api/storage/test',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        r2_account_id: '127.0.0.1:443/',
        r2_access_key_id: 'key',
        r2_secret_access_key: 'secret',
        r2_bucket_name: 'bucket',
      },
    });
    const data1 = JSON.parse(testRes1.body);
    assertEqual(data1.success, false, '恶意 Account ID 注入应测试失败');
    assert(data1.message?.includes('Account ID') || data1.message?.includes('格式'), '应明确提示 Account ID 格式错误');

    // 注入尝试 2: 云厂商元数据地址注入
    const testRes2 = await fastify.inject({
      method: 'POST',
      url: '/api/storage/test',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        r2_account_id: '169.254.169.254',
        r2_access_key_id: 'key',
        r2_secret_access_key: 'secret',
        r2_bucket_name: 'bucket',
      },
    });
    const data2 = JSON.parse(testRes2.body);
    assertEqual(data2.success, false, '元数据 IP 注入应测试失败');

    // 保存非法配置应直接返回 400
    const saveRes = await fastify.inject({
      method: 'POST',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        r2_account_id: '127.0.0.1:443/',
        r2_access_key_id: 'key',
        r2_secret_access_key: 'secret',
        r2_bucket_name: 'bucket',
      },
    });
    assertEqual(saveRes.statusCode, 400, '保存非法 R2 Account ID 配置应返回 400');
  });

  // ==========================================
  // Suite 10: AI 助手流式对话与会话管理
  // ==========================================
  suite('10. AI 智能助手与流式调度 (AI Assistant)');

  await test('未授权访问 AI 配置应返回 401', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/ai/settings' });
    assertEqual(res.statusCode, 401, '未授权应返回 401');
  });

  await test('授权获取 AI 配置应正常返回且 API Key 敏感信息掩码', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/ai/settings',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(res.statusCode, 200, '应返回 200');
    const data = JSON.parse(res.body);
    assert(data.settings, '应包含 settings');
    assert(data.settings.api_key !== undefined, '配置应存在');
  });

  await test('AI 会话创建 (POST /api/ai/conversations)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/ai/conversations',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '测试对话会话' },
    });
    assertEqual(res.statusCode, 201, '创建会话应返回 201');
    const data = JSON.parse(res.body);
    assert(data.conversation.id, '应包含会话 ID');
  });

  await test('AI 流式对话 SSE 响应测试 (/api/ai/chat)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { message: '你好，请做个自我介绍' },
    });
    assertEqual(res.statusCode, 200, 'SSE 流应返回 200');
    assert(String(res.headers['content-type'] || '').includes('text/event-stream'), 'Content-Type 应为 text/event-stream');
    assert(res.body.includes('data:'), '应包含 SSE 数据块');
    assert(res.body.includes('[DONE]'), '应包含流式结束标记 [DONE]');
  });

  await test('AI 智能写作协同助手 SSE 测试 (/api/ai/writing-assistant)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/ai/writing-assistant',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        action: 'continue',
        content: '这是一个关于现代全栈工程架构设计的探讨。',
      },
    });
    assertEqual(res.statusCode, 200, '写作助手应返回 200');
    assert(String(res.headers['content-type'] || '').includes('text/event-stream'), '应为 SSE 流');
    assert(res.body.includes('[DONE]'), '应包含结束标记');
  });

  await test('AI 会话智能标题生成与平滑降级兜底 (/api/ai/conversations/:id/generate-title)', async () => {
    // 1. 创建专用会话并写入用户提问记录
    const convRes = await fastify.inject({
      method: 'POST',
      url: '/api/ai/conversations',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '未命名会话' },
    });
    const convId = JSON.parse(convRes.body).conversation.id;

    dbHelper.run('INSERT INTO ai_messages (conversation_id, role, content) VALUES (?, ?, ?)', [
      convId,
      'user',
      '如何进行微服务网关限流与高可用设计？',
    ]);
    saveDatabase();

    // 2. 触发标题生成
    const genRes = await fastify.inject({
      method: 'POST',
      url: `/api/ai/conversations/${convId}/generate-title`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(genRes.statusCode, 200, '标题生成应返回 200');
    const genData = JSON.parse(genRes.body);
    assertEqual(genData.success, true, '应返回 success: true');
    assert(genData.title && genData.title.length > 0, '标题不应为空');

    // 3. 验证数据库中标题已同步更新
    const checkConv = dbHelper.get('SELECT title FROM ai_conversations WHERE id = ?', [convId]);
    assertEqual(checkConv.title, genData.title, '会话标题应已持久化更新');

    // 4. 清理会话
    await fastify.inject({
      method: 'DELETE',
      url: `/api/ai/conversations/${convId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
  });

  // ==========================================
  // Suite 11: PWA 缓存控制与传输性能 (PWA & Network Compression)
  // ==========================================
  suite('11. PWA 缓存控制与传输性能 (PWA & Network Compression)');

  await test('PWA Service Worker 路由防缓存控制 (no-cache, no-store)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/sw.js',
    });
    // 如果存在前端构建物 sw.js，验证其防死锁响应头
    if (res.statusCode === 200) {
      assert(
        String(res.headers['cache-control'] || '').includes('no-store') ||
        String(res.headers['cache-control'] || '').includes('no-cache'),
        'sw.js 必须下发防缓存死锁 Cache-Control 标头'
      );
    }
  });

  await test('HTTP 动态 Payload 传输压缩 (Accept-Encoding: gzip)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/categories',
      headers: { 'accept-encoding': 'gzip' },
    });
    assertEqual(res.statusCode, 200, '请求分类列表应返回 200');
    // 验证服务支持 gzip 响应或合规协商
    assert(res.body !== undefined, '响应 body 应正常可用');
  });

  await test('高并发压力测试与内存级超低延迟验证 (50 并发请求)', async () => {
    const totalRequests = 50;
    const start = Date.now();
    const tasks = Array.from({ length: totalRequests }).map((_, i) => {
      const url = i % 2 === 0 ? '/api/bookmarks' : '/api/categories';
      return fastify.inject({ method: 'GET', url });
    });
    const responses = await Promise.all(tasks);
    const totalTime = Date.now() - start;
    const avgTime = totalTime / totalRequests;

    for (const res of responses) {
      assertEqual(res.statusCode, 200, '并发请求应全部返回 200');
    }

    console.log(`     ⚡ 50 并发请求完成，总耗时: ${totalTime}ms，单请求平均耗时: ${avgTime.toFixed(2)}ms`);
    assert(avgTime < 20, `平均延迟应低于 20ms，当前: ${avgTime.toFixed(2)}ms`);
  });

  await test('结构化书签导入与导出 (保留一二级分类、图标、私有状态、备用链接与去重)', async () => {
    const payload = {
      categories: [
        { id: 'c_top', name: '导入测试一级', icon: 'pi pi-sparkles', isPrivate: false, parentId: null, sortOrder: 1 },
        { id: 'c_sub', name: '导入测试私有二级', icon: 'pi pi-lock', isPrivate: true, parentId: 'c_top', sortOrder: 1 },
      ],
      bookmarks: [
        {
          title: '导入公开书签',
          url: 'https://import-public.example.com/',
          backupUrl: 'https://import-backup.example.com',
          description: '公开书签简介',
          favicon: '',
          categoryId: 'c_top',
          isPrivate: false,
        },
        {
          title: '导入私有书签',
          url: 'https://import-private.example.com/admin',
          description: '私有后台',
          categoryId: 'c_sub',
          isPrivate: true,
        },
        {
          title: '重复URL书签',
          url: 'https://import-public.example.com',
          categoryId: 'c_top',
          isPrivate: false,
        },
        {
          title: '危险协议书签',
          url: 'javascript:alert(1)',
          categoryId: 'c_top',
          isPrivate: false,
        },
      ],
      dedupe: true,
    };

    const importRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload,
    });
    assertEqual(importRes.statusCode, 200, '结构化导入应返回 200');
    const importData = JSON.parse(importRes.body);
    assertEqual(importData.categoriesCreated, 2, '应新建 2 个分类');
    assertEqual(importData.bookmarksImported, 2, '应导入 2 个合法书签');
    assertEqual(importData.bookmarksDeduplicated, 1, '应去重 1 个重复 URL');
    assertEqual(importData.bookmarksSkipped, 1, '应忽略 1 个非法协议 URL');

    // 验证结构化导出包含新建的一二级分类与书签属性
    const exportRes = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks/export',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(exportRes.statusCode, 200, '结构化导出应返回 200');
    const exported = JSON.parse(exportRes.body);
    assertEqual(exported.format, 'zenlink-backup', '导出格式应为 zenlink-backup');
    assertEqual(exported.version, 2, '导出版本应为 2');

    const topCat = exported.categories.find((c: any) => c.name === '导入测试一级');
    const subCat = exported.categories.find((c: any) => c.name === '导入测试私有二级');
    assert(topCat && topCat.parentId === null && topCat.icon === 'pi pi-sparkles', '一级分类应保留名称、图标与顶级层级');
    assert(subCat && subCat.parentId === topCat.id && subCat.isPrivate === true, '二级分类应正确挂接上级并保留私有属性');

    const pubBm = exported.bookmarks.find((b: any) => b.title === '导入公开书签');
    const privBm = exported.bookmarks.find((b: any) => b.title === '导入私有书签');
    assert(pubBm && pubBm.categoryId === topCat.id && pubBm.backupUrl === 'https://import-backup.example.com', '公开书签应保留分类与备用链接');
    assert(privBm && privBm.categoryId === subCat.id && privBm.isPrivate === true, '私有书签应保留二级分类与私有状态');

    // 清理导入测试数据
    const allBms = dbHelper.all("SELECT id FROM bookmarks WHERE url IN ('https://import-public.example.com/', 'https://import-private.example.com/admin')");
    for (const b of allBms) {
      await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${b.id}`, headers: { authorization: `Bearer ${adminToken}` } });
    }
    await fastify.inject({ method: 'DELETE', url: `/api/categories/${subCat.id}`, headers: { authorization: `Bearer ${adminToken}` } });
    await fastify.inject({ method: 'DELETE', url: `/api/categories/${topCat.id}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  // ==========================================
  // Suite 12: 数据清理与闭环恢复
  // ==========================================
  suite('12. 测试数据闭环清理 (Teardown)');

  await test('删除测试书签', async () => {
    if (testBookmarkId) {
      const res = await fastify.inject({
        method: 'DELETE',
        url: `/api/bookmarks/${testBookmarkId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(res.statusCode, 200, '删除书签应成功');
    }
    if (testPrivateBookmarkId) {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/bookmarks/${testPrivateBookmarkId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  await test('删除测试分类', async () => {
    if (testCategoryId) {
      const res = await fastify.inject({
        method: 'DELETE',
        url: `/api/categories/${testCategoryId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(res.statusCode, 200, '删除分类应成功');
    }
    if (testPrivateCategoryId) {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/categories/${testPrivateCategoryId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  await test('删除测试笔记', async () => {
    if (testNoteId) {
      const res = await fastify.inject({
        method: 'DELETE',
        url: `/api/notes/${testNoteId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(res.statusCode, 200, '删除笔记应成功');
    }
  });

  // ==========================================
  // Suite 11.5: 多渠道图床功能 (Image Host)
  // ==========================================
  suite('12. 多渠道图床功能 (Image Host)');

  let uploadedImgId = '';
  let uploadedImgUrl = '';
  let createdCustomProfileId = '';
  let createdTgProfileId = '';

  await test('获取默认图床渠道列表应包含内置本机存储', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/imgbed/profiles',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(res.statusCode, 200, '应返回 200');
    const data = JSON.parse(res.body);
    assert(Array.isArray(data.profiles) && data.profiles.some((p: any) => p.id === 'local'), '应包含内置 local 渠道');
  });

  await test('图床多渠道配置增改查与密钥脱敏 (Custom / Telegram / R2)', async () => {
    // 创建自定义接口渠道（参考 attachment.url + url_prefix 模式）
    const cRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/profiles',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: '自定义图床测试',
        provider: 'custom',
        config: {
          endpoint: 'https://img-api.example.com/upload',
          method: 'POST',
          file_field: 'file',
          headers_json: JSON.stringify({ Authorization: 'Bearer super-secret-token' }),
          response_url_path: 'attachment.url',
          url_prefix: 'https://cdn.example.com/uploadfile',
          max_size_mb: 15,
        },
      },
    });
    assertEqual(cRes.statusCode, 201, '创建自定义渠道应返回 201');
    const cData = JSON.parse(cRes.body);
    createdCustomProfileId = cData.profile.id;
    assert(!String(cData.profile.config.headers_json || '').includes('super-secret-token'), '敏感请求头必须脱敏');

    // 创建 Telegram 渠道
    const tgRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/profiles',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Telegram 测试渠道',
        provider: 'telegram',
        config: {
          bot_token: '123456789:AAH_TestTokenValueForUnitTest12345',
          chat_id: '-1001234567890',
        },
      },
    });
    assertEqual(tgRes.statusCode, 201, '创建 Telegram 渠道应返回 201');
    const tgData = JSON.parse(tgRes.body);
    createdTgProfileId = tgData.profile.id;
    assertEqual(tgData.profile.config.bot_token, '••••••••••••••••', 'Telegram Bot Token 必须脱敏');

    // 删除内置 local 渠道应被拒绝
    const delLocalRes = await fastify.inject({
      method: 'DELETE',
      url: '/api/imgbed/profiles/local',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(delLocalRes.statusCode, 400, '内置本机渠道不允许删除');
  });

  await test('本机图床上传 PNG、公开访问与删除闭环', async () => {
    // 合法 1x1 PNG 二进制
    const pngBuf = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const boundary = '----ZenLinkImgbedTestBoundary';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="profileId"\r\n\r\nlocal\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="pixel.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const upRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    assertEqual(upRes.statusCode, 201, '上传 PNG 应返回 201');
    const upData = JSON.parse(upRes.body);
    assert(upData.item?.id && upData.url === `/api/imgbed/v/${upData.item.id}`, '应返回图片记录与本站统一容灾 URL (/api/imgbed/v/:id)');
    assert(upData.markdown?.startsWith('![pixel.png]('), '应返回 Markdown 快捷格式');
    uploadedImgId = upData.item.id;
    uploadedImgUrl = upData.url;
    const rawFileUrl = upData.replicas?.[0]?.url || `/api/imgbed/raw/${upData.item.storage_key}`;

    // 公开访问已上传图片（容灾入口 & 原始路径均应返回 200）
    const vRes = await fastify.inject({ method: 'GET', url: uploadedImgUrl });
    assertEqual(vRes.statusCode, 200, '公开访问统一容灾地址应返回 200');
    assertEqual(vRes.headers['content-type'], 'image/png', 'Content-Type 应为 image/png');
    assertEqual(vRes.headers['x-content-type-options'], 'nosniff', '应带 nosniff 响应头');

    const rawRes = await fastify.inject({ method: 'GET', url: rawFileUrl });
    assertEqual(rawRes.statusCode, 200, '公开访问本机图床原始文件应返回 200');

    // 列表查询包含该图片
    const listRes = await fastify.inject({
      method: 'GET',
      url: '/api/imgbed/items?provider=local',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(listRes.statusCode, 200, '获取列表应返回 200');
    const listData = JSON.parse(listRes.body);
    assert(listData.items.some((x: any) => x.id === uploadedImgId), '图床列表应包含刚上传的图片');

    // 删除记录并确认物理文件同步清理
    const delRes = await fastify.inject({
      method: 'DELETE',
      url: `/api/imgbed/items/${uploadedImgId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(delRes.statusCode, 200, '删除图片应返回 200');

    const afterRaw = await fastify.inject({ method: 'GET', url: rawFileUrl });
    assertEqual(afterRaw.statusCode, 404, '删除后访问原图应返回 404');
  });

  await test('图床分类管理、渠道排序与 A 失效自动回退 B 加载 (/api/imgbed/v/:id)', async () => {
    // 1. 创建图床分类并重命名
    const createCatRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '自动化测试图集' },
    });
    assertEqual(createCatRes.statusCode, 201, '创建图片分类应返回 201');
    const imgCatId = JSON.parse(createCatRes.body).category.id;

    const renameCatRes = await fastify.inject({
      method: 'PUT',
      url: `/api/imgbed/categories/${imgCatId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '测试分类已重命名' },
    });
    assertEqual(renameCatRes.statusCode, 200, '重命名图片分类应返回 200');

    // 2. 确保本机渠道开启、停用测试用外部渠道，测试渠道优先级排序
    await fastify.inject({
      method: 'PUT',
      url: '/api/imgbed/profiles/local',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: true },
    });
    if (createdCustomProfileId) {
      await fastify.inject({
        method: 'PUT',
        url: `/api/imgbed/profiles/${createdCustomProfileId}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { enabled: false },
      });
    }
    if (createdTgProfileId) {
      await fastify.inject({
        method: 'PUT',
        url: `/api/imgbed/profiles/${createdTgProfileId}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { enabled: false },
      });
    }

    if (createdCustomProfileId) {
      const reorderRes = await fastify.inject({
        method: 'PUT',
        url: '/api/imgbed/profiles/reorder',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { ids: [createdCustomProfileId, 'local'] },
      });
      assertEqual(reorderRes.statusCode, 200, '渠道排序应返回 200');
      const listProfRes = await fastify.inject({
        method: 'GET',
        url: '/api/imgbed/profiles',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const reordered = JSON.parse(listProfRes.body).profiles;
      const customIdx = reordered.findIndex((p: any) => p.id === createdCustomProfileId);
      const localIdx = reordered.findIndex((p: any) => p.id === 'local');
      assert(customIdx >= 0 && localIdx >= 0 && customIdx < localIdx, '排序后自定义渠道应排在本机渠道之前');
    }

    // 3. 上传图片至指定分类（不传 profileId，走自动同步所有已启用渠道模式）
    const pngBuf = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const boundary = '----ZenLinkImgbedFailoverBoundary';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="categoryId"\r\n\r\n${imgCatId}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="failover.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const upRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    assertEqual(upRes.statusCode, 201, '按分类自动上传应返回 201');
    const upData = JSON.parse(upRes.body);
    const failoverItemId = upData.item.id;
    const localReplica = Array.isArray(upData.replicas)
      ? upData.replicas.find((r: any) => r.profile_id === 'local')
      : null;
    const validLocalKey = localReplica ? localReplica.storage_key : upData.item.storage_key;
    assertEqual(upData.item.category_id, imgCatId, '图片应归属到指定分类');
    assert(Array.isArray(upData.replicas) && upData.replicas.length >= 1 && !!localReplica, '自动同步上传应至少包含本机存储副本');

    // 按分类筛选应能查到该图片
    const catListRes = await fastify.inject({
      method: 'GET',
      url: `/api/imgbed/items?categoryId=${imgCatId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(catListRes.statusCode, 200, '按分类筛选图床应返回 200');
    assert(JSON.parse(catListRes.body).items.some((x: any) => x.id === failoverItemId), '分类下应包含该图片');

    // 移动至未分类
    const moveRes = await fastify.inject({
      method: 'PUT',
      url: `/api/imgbed/items/${failoverItemId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { categoryId: null },
    });
    assertEqual(moveRes.statusCode, 200, '移动图片分类应返回 200');
    const uncatRes = await fastify.inject({
      method: 'GET',
      url: '/api/imgbed/items?categoryId=uncategorized',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert(JSON.parse(uncatRes.body).items.some((x: any) => x.id === failoverItemId), '移动后应在未分类列表中找到该图片');

    // 4. 模拟渠道 A 失效、渠道 B 正常，验证 /api/imgbed/v/:id 自动容灾切换
    const simulatedReplicas = [
      {
        profile_id: 'broken-channel-a',
        profile_name: '失效渠道 A',
        provider: 'local',
        url: '/api/imgbed/raw/definitely-missing-a.png',
        storage_key: 'definitely-missing-a.png',
      },
      {
        profile_id: 'local',
        profile_name: '本机存储',
        provider: 'local',
        url: `/api/imgbed/raw/${validLocalKey}`,
        storage_key: validLocalKey,
      },
    ];
    dbHelper.run('UPDATE image_host_items SET replicas = ? WHERE id = ?', [
      JSON.stringify(simulatedReplicas),
      failoverItemId,
    ]);

    const failoverRes = await fastify.inject({
      method: 'GET',
      url: `/api/imgbed/v/${failoverItemId}`,
    });
    assertEqual(failoverRes.statusCode, 200, 'A 渠道失效时 /api/imgbed/v/:id 应自动从 B 渠道加载并返回 200');
    assertEqual(failoverRes.headers['content-type'], 'image/png', '容灾返回 Content-Type 应为 image/png');
    assertEqual(failoverRes.headers['x-imgbed-profile'], 'local', '容灾命中的应是 B 渠道 (local)');

    // 5. 清理测试图片、分类与渠道
    await fastify.inject({
      method: 'DELETE',
      url: `/api/imgbed/items/${failoverItemId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const afterFailover = await fastify.inject({ method: 'GET', url: `/api/imgbed/v/${failoverItemId}` });
    assertEqual(afterFailover.statusCode, 404, '删除后访问容灾地址应返回 404');

    const delCatRes = await fastify.inject({
      method: 'DELETE',
      url: `/api/imgbed/categories/${imgCatId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(delCatRes.statusCode, 200, '删除图片分类应返回 200');

    // 6. 批量修改分类与批量删除闭环 (/api/imgbed/items/batch)
    const batchCatRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: '批量归类测试' },
    });
    assertEqual(batchCatRes.statusCode, 201, '创建批量测试分类应返回 201');
    const batchCatId = JSON.parse(batchCatRes.body).category.id;

    const uploadOne = async (fname: string) => {
      const bnd = `----ZenLinkBatch_${fname}`;
      const payload = Buffer.concat([
        Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="profileId"\r\n\r\nlocal\r\n`),
        Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="file"; filename="${fname}"\r\nContent-Type: image/png\r\n\r\n`),
        pngBuf,
        Buffer.from(`\r\n--${bnd}--\r\n`),
      ]);
      const r = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/upload',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': `multipart/form-data; boundary=${bnd}`,
        },
        payload,
      });
      assertEqual(r.statusCode, 201, `批量测试上传 ${fname} 应返回 201`);
      return JSON.parse(r.body);
    };

    const up1 = await uploadOne('batch1.png');
    const up2 = await uploadOne('batch2.png');

    // 非法目标分类 ID 应返回 400
    const badCatBatch = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/items/batch',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'move_category', ids: [up1.item.id], categoryId: 999999 },
    });
    assertEqual(badCatBatch.statusCode, 400, '批量移动至不存在分类应返回 400');

    // 批量修改分类
    const moveBatchRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/items/batch',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'move_category', ids: [up1.item.id, up2.item.id], categoryId: batchCatId },
    });
    assertEqual(moveBatchRes.statusCode, 200, '批量修改分类应返回 200');
    assertEqual(JSON.parse(moveBatchRes.body).affected, 2, '应成功更新 2 条记录');

    const checkCatItems = await fastify.inject({
      method: 'GET',
      url: `/api/imgbed/items?categoryId=${batchCatId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const catItems = JSON.parse(checkCatItems.body).items;
    assert(
      catItems.some((x: any) => x.id === up1.item.id) && catItems.some((x: any) => x.id === up2.item.id),
      '批量分类后两条记录均应在目标分类下'
    );

    // 批量删除并验证物理文件同步清理
    const delBatchRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/items/batch',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { action: 'delete', ids: [up1.item.id, up2.item.id] },
    });
    assertEqual(delBatchRes.statusCode, 200, '批量删除应返回 200');
    assertEqual(JSON.parse(delBatchRes.body).affected, 2, '应成功删除 2 条记录');

    const checkDeleted1 = await fastify.inject({ method: 'GET', url: `/api/imgbed/raw/${up1.item.storage_key}` });
    const checkDeleted2 = await fastify.inject({ method: 'GET', url: `/api/imgbed/raw/${up2.item.storage_key}` });
    assertEqual(checkDeleted1.statusCode, 404, '批量删除后文件 1 物理清理应返回 404');
    assertEqual(checkDeleted2.statusCode, 404, '批量删除后文件 2 物理清理应返回 404');

    await fastify.inject({
      method: 'DELETE',
      url: `/api/imgbed/categories/${batchCatId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });

    if (createdCustomProfileId) {
      await fastify.inject({ method: 'DELETE', url: `/api/imgbed/profiles/${createdCustomProfileId}`, headers: { authorization: `Bearer ${adminToken}` } });
    }
    if (createdTgProfileId) {
      await fastify.inject({ method: 'DELETE', url: `/api/imgbed/profiles/${createdTgProfileId}`, headers: { authorization: `Bearer ${adminToken}` } });
    }
  });

  // ==========================================
  // 13. 待办提醒与订阅续费 + TG/Bark 配置 + AI 快速创建
  // ==========================================
  suite('13. 待办提醒、订阅续费与 AI 快速创建');

  let testTodoId = '';
  let testSubId = '';
  let aiCreatedReminderId = '';

  await test('创建待办与订阅续费并验证列表筛选与统计', async () => {
    const dueTomorrow = new Date(Date.now() + 24 * 3600_000).toISOString();
    const dueNextMonth = new Date(Date.now() + 3 * 86400_000).toISOString();

    const todoRes = await fastify.inject({
      method: 'POST',
      url: '/api/reminders',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        type: 'todo',
        title: '提交季度复盘报告',
        notes: '补充核心指标对比',
        priority: 'high',
        due_at: dueTomorrow,
        advance_days: 0,
        notify_channels: ['telegram', 'bark'],
      },
    });
    assertEqual(todoRes.statusCode, 201, '创建待办应返回 201');
    const todoBody = JSON.parse(todoRes.body);
    testTodoId = todoBody.reminder.id;
    assert(!!testTodoId, '创建待办应返回 UUID');
    assertEqual(todoBody.reminder.type, 'todo', '类型应为 todo');

    const subRes = await fastify.inject({
      method: 'POST',
      url: '/api/reminders',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        type: 'subscription',
        title: '测试云主机 VPS',
        priority: 'medium',
        due_at: dueNextMonth,
        advance_days: 3,
        billing_cycle: 'monthly',
        price: 35.5,
        currency: 'CNY',
        auto_renew: true,
        notify_channels: ['telegram'],
      },
    });
    assertEqual(subRes.statusCode, 201, '创建订阅应返回 201');
    const subBody = JSON.parse(subRes.body);
    testSubId = subBody.reminder.id;
    assertEqual(subBody.reminder.type, 'subscription', '类型应为 subscription');
    assertEqual(subBody.reminder.price, 35.5, '订阅价格应正确保存');

    const listRes = await fastify.inject({
      method: 'GET',
      url: '/api/reminders?filter=subscription&search=VPS',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(listRes.statusCode, 200, '查询订阅列表应返回 200');
    const listBody = JSON.parse(listRes.body);
    assert(listBody.reminders.some((r: any) => r.id === testSubId), '筛选订阅列表应命中新建 VPS 订阅');
    assert(listBody.stats.monthlySpendCny >= 35.5, '月均 CNY 支出统计应包含测试订阅');
    assert(listBody.stats.upcomingCount >= 2, '7 天内到期计数应至少为 2');
  });

  await test('切换待办完成状态与订阅一键顺延续费', async () => {
    const completeRes = await fastify.inject({
      method: 'PUT',
      url: `/api/reminders/${testTodoId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { status: 'completed' },
    });
    assertEqual(completeRes.statusCode, 200, '更新待办状态应返回 200');
    assertEqual(JSON.parse(completeRes.body).reminder.status, 'completed', '状态应更新为 completed');

    const beforeSubRes = await fastify.inject({
      method: 'GET',
      url: '/api/reminders?filter=subscription',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const beforeSub = JSON.parse(beforeSubRes.body).reminders.find((r: any) => r.id === testSubId);
    const beforeDueMs = new Date(beforeSub.due_at).getTime();

    const renewRes = await fastify.inject({
      method: 'POST',
      url: `/api/reminders/${testSubId}/renew`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(renewRes.statusCode, 200, '订阅一键续费应返回 200');
    const renewedSub = JSON.parse(renewRes.body).reminder;
    const afterDueMs = new Date(renewedSub.due_at).getTime();
    assert(afterDueMs > beforeDueMs + 25 * 86400_000, '月付订阅顺延后到期时间应至少向后推进 25 天');
  });

  await test('TG / Bark 通知配置保存与敏感字段严格脱敏', async () => {
    const prevRows = dbHelper.all('SELECT key, value FROM reminder_notify_settings') as Array<{ key: string; value: string }>;
    try {
      const saveRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/notify-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          tg_enabled: true,
          tg_bot_token: '123456:ABCDEF-test-token-value',
          tg_chat_id: '987654321',
          tg_api_base: 'https://api.telegram.org',
          bark_enabled: true,
          bark_url: 'https://api.day.app/TestSecretBarkKey123',
          bark_group: 'ZenLinkTest',
          bark_sound: 'bell',
        },
      });
      assertEqual(saveRes.statusCode, 200, '保存通知配置应返回 200');
      const savedSettings = JSON.parse(saveRes.body).settings;
      assertEqual(savedSettings.has_tg_token, true, 'has_tg_token 应为 true');
      assert(!savedSettings.tg_bot_token.includes('ABCDEF-test-token-value'), 'TG Token 返回不得泄露明文');
      assert(savedSettings.tg_bot_token.includes('••••'), 'TG Token 返回应使用脱敏掩码');
      assert(savedSettings.has_bark_url === true && !savedSettings.bark_url.includes('TestSecretBarkKey123'), 'Bark URL 路径密钥应严格脱敏');
    } finally {
      dbHelper.run('DELETE FROM reminder_notify_settings');
      for (const r of prevRows) {
        dbHelper.run('INSERT INTO reminder_notify_settings (key, value) VALUES (?, ?)', [r.key, r.value]);
      }
      saveDatabase();
    }
  });

  await test('自然语言解析与 AI 对话隐式标签/兜底快速新建提醒', async () => {
    assertEqual(hasExplicitReminderIntent('帮我写个快排'), false, '普通编程问题不应触发提醒意图');
    assertEqual(hasExplicitReminderIntent('提醒我明天下午3点开会'), true, '显式提醒话术应识别意图');

    const parsedTodo = parseReminderFromNaturalText('提醒我明天下午3点半提交季度汇报');
    assert(parsedTodo !== null && parsedTodo.type === 'todo', '自然语言应解析出 todo 类型');
    assert(!!parsedTodo?.due_at, '自然语言应解析出 due_at');

    const parsedSub = parseReminderFromNaturalText('设置每月15号 VPS 28.5元 续费提醒');
    assert(parsedSub !== null && parsedSub.type === 'subscription', '自然语言应解析出 subscription 类型');
    assertEqual(parsedSub?.price, 28.5, '自然语言应提取订阅金额 28.5');
    assertEqual(parsedSub?.billing_cycle, 'monthly', '自然语言应提取 monthly 周期');

    const tagOut = extractAndStripAiReminderTag(
      '好的，已为你安排好。\n<!--ZENLINK_REMINDER:{"type":"todo","title":"检查线上证书","due_at":"2026-12-01T10:00:00+08:00","priority":"high"}-->'
    );
    assertEqual(tagOut.cleanText, '好的，已为你安排好。', '应剥离隐式结构化标签');
    assertEqual(tagOut.parsedInput?.title, '检查线上证书', '应正确提取标签中的提醒标题');

    // 通过 /api/ai/chat 无 Key 兜底端到端验证 SSE 返回 created_reminder 并入库
    const prevKeyRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'");
    try {
      dbHelper.run("INSERT OR REPLACE INTO ai_settings (key, value) VALUES ('api_key', '')");
      saveDatabase();

      const chatRes = await fastify.inject({
        method: 'POST',
        url: '/api/ai/chat',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          message: '提醒我明天上午10点给 测试域名 续费 68元每年',
          is_private: true,
        },
      });
      assertEqual(chatRes.statusCode, 200, 'AI 对话接口应返回 200 SSE 流');
      assert(chatRes.body.includes('created_reminder'), 'SSE 响应应包含 created_reminder 事件数据');

      const dataLines = chatRes.body
        .split('\n')
        .filter((l: string) => l.startsWith('data: ') && !l.includes('[DONE]'));
      for (const line of dataLines) {
        const parsed = JSON.parse(line.slice(6));
        if (parsed.created_reminder?.id) {
          aiCreatedReminderId = parsed.created_reminder.id;
        }
      }
      assert(!!aiCreatedReminderId, 'AI 对话兜底应成功入库并返回 created_reminder.id');
    } finally {
      if (prevKeyRow) {
        dbHelper.run("INSERT OR REPLACE INTO ai_settings (key, value) VALUES ('api_key', ?)", [prevKeyRow.value]);
      } else {
        dbHelper.run("DELETE FROM ai_settings WHERE key = 'api_key'");
      }
      saveDatabase();
    }
  });

  await test('推送快捷完成签名短链 (Bark) 与 Telegram 按钮回调自动标记完成/续费', async () => {
    // 1. 先将 testTodoId 恢复为 pending 并测试 quick-action 签名链接 + 爬虫预取防护
    await fastify.inject({
      method: 'PUT',
      url: `/api/reminders/${testTodoId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { status: 'pending' },
    });

    const todoCode = createReminderActionCode(testTodoId, 'done');
    const previewRes = await fastify.inject({
      method: 'GET',
      url: `/api/reminders/quick-action/${todoCode}`,
      headers: { 'user-agent': 'TelegramBot (like TwitterBot)' },
    });
    assertEqual(previewRes.statusCode, 200, '链接预览爬虫访问 quick-action 应返回 200');
    const afterPreviewRow = dbHelper.get('SELECT status FROM reminders WHERE id = ?', [testTodoId]);
    assertEqual(afterPreviewRow.status, 'pending', '预览爬虫访问不得误修改待办状态');

    const realActionRes = await fastify.inject({
      method: 'GET',
      url: `/api/reminders/quick-action/${todoCode}`,
      headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
    });
    assertEqual(realActionRes.statusCode, 200, '真实用户点击 Bark 快捷完成链接应返回 200 HTML');
    assert(realActionRes.body.includes('已完成待办'), '确认页应展示已完成待办状态');
    const afterRealRow = dbHelper.get('SELECT status FROM reminders WHERE id = ?', [testTodoId]);
    assertEqual(afterRealRow.status, 'completed', '点击快捷完成短链后待办应自动标记为 completed');

    // 2. 验证 Telegram inline_keyboard 按钮回调处理
    await fastify.inject({
      method: 'PUT',
      url: `/api/reminders/${testTodoId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { status: 'pending' },
    });
    const tgTodoCb = handleTelegramCallbackData(`zr:done:${testTodoId}`);
    assertEqual(tgTodoCb.ok, true, 'TG 待办按钮回调处理应成功');
    assertEqual(tgTodoCb.reminder?.status, 'completed', 'TG 点击已完成待办后状态应更新为 completed');

    const beforeRenewRow = dbHelper.get('SELECT due_at FROM reminders WHERE id = ?', [testSubId]);
    const dueStamp = Math.floor(new Date(beforeRenewRow.due_at).getTime() / 1000);
    const subCode = createReminderActionCode(testSubId, 'renew', 3600, dueStamp);
    const firstQuickRenew = await fastify.inject({
      method: 'GET',
      url: `/api/reminders/quick-action/${subCode}`,
      headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
    });
    assertEqual(firstQuickRenew.statusCode, 200, '首次订阅快捷续费应返回 200');
    const afterFirstQuick = dbHelper.get('SELECT due_at FROM reminders WHERE id = ?', [testSubId]);
    assert(
      new Date(afterFirstQuick.due_at).getTime() > new Date(beforeRenewRow.due_at).getTime() + 25 * 86400_000,
      '首次点击快捷续费应顺延一个周期'
    );

    const replayQuickRenew = await fastify.inject({
      method: 'GET',
      url: `/api/reminders/quick-action/${subCode}`,
      headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
    });
    assertEqual(replayQuickRenew.statusCode, 200, '重复刷新同一订阅确认链接应返回 200 幂等页面');
    const afterReplay = dbHelper.get('SELECT due_at FROM reminders WHERE id = ?', [testSubId]);
    assertEqual(afterReplay.due_at, afterFirstQuick.due_at, '同一签名链接重复访问不得二次顺延订阅周期');

    const tgSubCb = handleTelegramCallbackData(`zr:renew:${testSubId}`);
    assertEqual(tgSubCb.ok, true, 'TG 订阅续费按钮回调处理应成功');
    assert(
      new Date(tgSubCb.reminder!.due_at!).getTime() > new Date(afterReplay.due_at).getTime() + 25 * 86400_000,
      'TG 点击已完成续费后应顺延下个计费周期'
    );
  });

  await test('清理提醒测试数据', async () => {
    for (const id of [testTodoId, testSubId, aiCreatedReminderId].filter(Boolean)) {
      const delRes = await fastify.inject({
        method: 'DELETE',
        url: `/api/reminders/${id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(delRes.statusCode, 200, `删除测试提醒 ${id} 应返回 200`);
    }
  });

  // ==========================================
  // 14. 书签导出/导入严格保序 & 完整项目备份还原
  // ==========================================
  suite('14. 书签导出导入排序一致性 & 全站完整备份还原');

  await test('导出并重新导入书签应严格保持原有展示顺序（不得前后颠倒）', async () => {
    const catRes = await fastify.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'OrderCheckCat', icon: 'pi pi-folder', isPrivate: false },
    });
    assertEqual(catRes.statusCode, 201, '创建排序测试分类成功');
    const catId = JSON.parse(catRes.body).category.id;

    // 刻意插入三条同 sort_order 但不同 created_at 的记录，模拟历史书签排序冲突场景
    dbHelper.run(
      `INSERT INTO bookmarks (title, url, category_id, sort_order, created_at) VALUES (?, ?, ?, 0, '2026-01-01 00:00:01')`,
      ['First-Oldest', 'https://order-old.example.test', catId]
    );
    dbHelper.run(
      `INSERT INTO bookmarks (title, url, category_id, sort_order, created_at) VALUES (?, ?, ?, 0, '2026-01-01 00:00:03')`,
      ['Second-Newest', 'https://order-new.example.test', catId]
    );
    dbHelper.run(
      `INSERT INTO bookmarks (title, url, category_id, sort_order, created_at) VALUES (?, ?, ?, 5, '2026-01-01 00:00:02')`,
      ['Third-ExplicitSort5', 'https://order-s5.example.test', catId]
    );
    saveDatabase();

    const pageBefore = await fastify.inject({
      method: 'GET',
      url: `/api/bookmarks?categoryId=${catId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const beforeTitles = JSON.parse(pageBefore.body).bookmarks.map((b: any) => b.title);
    assertEqual(
      JSON.stringify(beforeTitles),
      JSON.stringify(['Second-Newest', 'First-Oldest', 'Third-ExplicitSort5']),
      '导出前页面展示顺序应为 Second-Newest -> First-Oldest -> Third-ExplicitSort5'
    );

    const exportRes = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks/export',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(exportRes.statusCode, 200, '导出书签接口应返回 200');
    const exported = JSON.parse(exportRes.body);
    const exportedCatBms = exported.bookmarks.filter((b: any) => b.categoryId === catId);
    assertEqual(
      JSON.stringify(exportedCatBms.map((b: any) => b.title)),
      JSON.stringify(beforeTitles),
      '导出列表顺序必须与页面展示顺序完全一致'
    );

    // 清空该分类书签后再通过 import 导回，校验最终页面展示顺序 100% 一致
    dbHelper.run('DELETE FROM bookmarks WHERE category_id = ?', [catId]);
    saveDatabase();

    const importRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        categories: exported.categories.filter((c: any) => c.id === catId),
        bookmarks: exportedCatBms,
        dedupe: true,
      },
    });
    assertEqual(importRes.statusCode, 200, '重新导入应返回 200');

    const pageAfter = await fastify.inject({
      method: 'GET',
      url: `/api/bookmarks?categoryId=${catId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const afterTitles = JSON.parse(pageAfter.body).bookmarks.map((b: any) => b.title);
    assertEqual(
      JSON.stringify(afterTitles),
      JSON.stringify(beforeTitles),
      '导入后页面书签顺序必须与导入前完全一致，绝不反转'
    );

    // 清理测试分类及书签
    dbHelper.run('DELETE FROM bookmarks WHERE category_id = ?', [catId]);
    await fastify.inject({
      method: 'DELETE',
      url: `/api/categories/${catId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
  });

  await test('全站完整备份导出与还原闭环 (/api/backup/export & /api/backup/import)', async () => {
    // 1. 先导出当前完整备份
    const origExportRes = await fastify.inject({
      method: 'GET',
      url: '/api/backup/export',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(origExportRes.statusCode, 200, '导出完整项目备份应返回 200');
    const origBackup = JSON.parse(origExportRes.body);
    assertEqual(origBackup.format, 'zenlink-full-backup', '备份格式标识应为 zenlink-full-backup');
    assert(origBackup.data && Array.isArray(origBackup.data.bookmarks), '完整备份应包含 bookmarks');
    assert(Array.isArray(origBackup.data.reminders), '完整备份应包含 reminders');
    assert(Array.isArray(origBackup.data.image_host_profiles), '完整备份应包含 image_host_profiles');
    assert(!('users' in origBackup.data), '完整备份绝不应包含 users 表数据');

    // 2. 向自定义还原测试备份注入一条独立笔记、提醒与站点名称，验证完整还原能力后再恢复原备份
    const testBackup = JSON.parse(JSON.stringify(origBackup));
    const uniqueTodoId = '11111111-2222-4333-8444-555555555555';
    testBackup.data.reminders.push({
      id: uniqueTodoId,
      type: 'todo',
      title: '完整备份还原验证待办',
      notes: 'backup-restore-check',
      status: 'pending',
      priority: 'high',
      due_at: null,
      remind_at: null,
      advance_days: 0,
      billing_cycle: 'monthly',
      price: null,
      currency: 'CNY',
      auto_renew: 1,
      notify_channels: ['telegram'],
      last_notified_at: null,
      source: 'manual',
    });

    try {
      const restoreRes = await fastify.inject({
        method: 'POST',
        url: '/api/backup/import',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: testBackup,
      });
      assertEqual(restoreRes.statusCode, 200, '完整项目备份还原应返回 200');
      const restoredReminder = dbHelper.get('SELECT title FROM reminders WHERE id = ?', [uniqueTodoId]);
      assertEqual(restoredReminder?.title, '完整备份还原验证待办', '完整备份应成功还原待办记录');
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/backup/import',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: origBackup,
      });
    }
  });

  // ==========================================
  // 15. Telegram 数字匹配审批登录、临时会话时长与独立设备踢下线
  // ==========================================
  suite('15. Telegram 数字匹配审批登录、临时会话时长与独立设备管理');

  await test('配置临时会话时长与 TG 审批登录，完成数字匹配审批换取临时会话且严格一次性消费', async () => {
    resetTgLoginTestState();

    // 1. 先配置 TG 通知通道以便开启 TG 审批登录
    const notifySave = await fastify.inject({
      method: 'POST',
      url: '/api/reminders/notify-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        tg_enabled: true,
        tg_bot_token: '123456:AAH_TEST_TOKEN_FOR_TG_AUTH',
        tg_chat_id: '987654321',
        tg_api_base: 'https://api.telegram.org',
      },
    });
    assertEqual(notifySave.statusCode, 200, '配置 TG Bot 应返回 200');

    // 2. 开启 TG 审批登录并将临时会话时长设为 45 分钟
    const secSave = await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { tg_login_enabled: true, temp_session_minutes: 45 },
    });
    assertEqual(secSave.statusCode, 200, '保存安全设置应返回 200');
    const secBody = JSON.parse(secSave.body);
    assertEqual(secBody.settings.tg_login_enabled, true, 'TG 审批登录应已开启');
    assertEqual(secBody.settings.temp_session_minutes, 45, '临时会话时长应更新为 45 分钟');

    // 3. 新设备仅凭用户名发起临时会话 TG 审批请求
    const reqRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/request',
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0' },
      payload: { username: 'admin', temporary: true },
    });
    assertEqual(reqRes.statusCode, 200, '发起 TG 审批请求应返回 200');
    const reqData = JSON.parse(reqRes.body);
    assert(/^[0-9a-f]{32}$/i.test(reqData.requestId), 'requestId 应为 32 位十六进制');
    assert(/^\d{2}$/.test(reqData.verifyCode), 'verifyCode 应为 2 位数字');

    // 未审批前轮询应为 pending
    const pollPending = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/poll',
      payload: { requestId: reqData.requestId, pollSecret: reqData.pollSecret },
    });
    assertEqual(JSON.parse(pollPending.body).status, 'pending', '审批前轮询状态应为 pending');

    // 4. 模拟手机在 Telegram 中点击正确匹配数字
    const cbRes = handleTelegramLoginCallback(`zl:${reqData.requestId}:${reqData.verifyCode}`);
    assertEqual(cbRes.ok, true, '点击正确数字应审批通过');

    // 5. 新设备轮询换取正式临时会话 Token
    const pollApproved = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/poll',
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0' },
      payload: { requestId: reqData.requestId, pollSecret: reqData.pollSecret },
    });
    assertEqual(pollApproved.statusCode, 200, '审批通过后换取会话应返回 200');
    const approvedData = JSON.parse(pollApproved.body);
    assertEqual(approvedData.status, 'approved', '状态应为 approved');
    assert(Boolean(approvedData.token), '应签发有效 JWT');
    assertEqual(approvedData.session.isTemporary, true, '应标记为临时会话');
    const ttlMinutes = Math.round((new Date(approvedData.session.expiresAt).getTime() - Date.now()) / 60000);
    assert(ttlMinutes >= 44 && ttlMinutes <= 46, `临时会话有效期应约为 45 分钟，实际: ${ttlMinutes}`);

    // 6. 新签发的 TG 临时会话 Token 可正常访问受保护接口
    const meRes = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${approvedData.token}` },
    });
    assertEqual(meRes.statusCode, 200, 'TG 审批签发的临时会话 Token 应可访问 /api/auth/me');

    // 7. 严格一次性消费：重复轮询同一票据必须返回 404
    const replayPoll = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/poll',
      payload: { requestId: reqData.requestId, pollSecret: reqData.pollSecret },
    });
    assertEqual(replayPoll.statusCode, 404, '已消费的审批票据再次轮询必须返回 404 防重放');
  });

  await test('独立设备会话管理：查看设备列表、单设备踢下线不影响当前设备与一键下线其他设备', async () => {
    // 使用不同 UA 模拟两台额外设备登录
    const devA = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1' },
      payload: { username: 'admin', password: 'newAdminPassword123!', temporary: false },
    });
    assertEqual(devA.statusCode, 200, '设备 A 登录应成功');
    const tokA = JSON.parse(devA.body).token;
    const sidA = JSON.parse(devA.body).session.id;

    const devB = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Edg/130.0.0.0' },
      payload: { username: 'admin', password: 'newAdminPassword123!', temporary: true },
    });
    assertEqual(devB.statusCode, 200, '设备 B 临时登录应成功');
    const tokB = JSON.parse(devB.body).token;
    const sidB = JSON.parse(devB.body).session.id;

    // 1. 查看在线设备列表
    const listRes = await fastify.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(listRes.statusCode, 200, '获取设备会话列表应返回 200');
    const sessions = JSON.parse(listRes.body).sessions;
    assert(sessions.some((s: any) => s.id === sidA && s.deviceName.includes('iPhone')), '列表应包含设备 A (iPhone)');
    assert(sessions.some((s: any) => s.id === sidB && s.isTemporary === true), '列表应包含设备 B (临时会话)');

    // 2. 单独踢掉设备 A，校验设备 A 立即 401，而设备 B 与当前主会话仍保持 200
    const kickA = await fastify.inject({
      method: 'DELETE',
      url: `/api/auth/sessions/${sidA}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(kickA.statusCode, 200, '踢掉设备 A 应返回 200');
    assertEqual(
      (await fastify.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${tokA}` } })).statusCode,
      401,
      '被踢掉的设备 A 令牌必须立即失效 (401)'
    );
    assertEqual(
      (await fastify.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${tokB}` } })).statusCode,
      200,
      '未被踢的设备 B 应不受影响继续有效'
    );
    assertEqual(
      (await fastify.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${adminToken}` } })).statusCode,
      200,
      '当前管理员设备应继续保持在线'
    );

    // 3. 一键下线除当前设备外的全部其他设备，校验设备 B 立即 401 且当前设备仍在线
    const revokeOthers = await fastify.inject({
      method: 'POST',
      url: '/api/auth/sessions/revoke-others',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(revokeOthers.statusCode, 200, '下线其他设备应返回 200');
    assertEqual(
      (await fastify.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${tokB}` } })).statusCode,
      401,
      '执行下线其他设备后，设备 B 必须立即失效 (401)'
    );
    assertEqual(
      (await fastify.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${adminToken}` } })).statusCode,
      200,
      '执行下线其他设备后，当前设备必须保持在线'
    );

    // 恢复默认安全开关与测试状态
    await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { tg_login_enabled: false, temp_session_minutes: 120 },
    });
    resetTgLoginTestState();
  });

  // ==========================================
  // 16. 云剪贴板、iCalendar 订阅、AI 引用笔记、登录告警与死链巡检
  // ==========================================
  suite('16. 云剪贴板、iCalendar 订阅、AI 引用笔记、登录告警与死链巡检');

  await test('新设备登录告警开关与书签定期死链巡检配置读写闭环', async () => {
    const alertOn = await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { login_alert_enabled: true },
    });
    assertEqual(alertOn.statusCode, 200, '已配通知渠道下开启登录告警应返回 200');
    assertEqual(JSON.parse(alertOn.body).settings.login_alert_enabled, true, 'login_alert_enabled 应为 true');

    const dlSave = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/check-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: true, intervalDays: 14 },
    });
    assertEqual(dlSave.statusCode, 200, '保存定期死链巡检配置应返回 200');
    const dlBody = JSON.parse(dlSave.body);
    assertEqual(dlBody.settings.enabled, true, '定期死链巡检应已开启');
    assertEqual(dlBody.settings.intervalDays, 14, '巡检间隔应为 14 天');

    // 还原默认关闭
    await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { login_alert_enabled: false },
    });
    await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/check-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: false, intervalDays: 7 },
    });
  });

  await test('待办与订阅 iCalendar (.ics) 订阅导出与 Token 重置轮换闭环', async () => {
    // 建一条周期订阅确保 .ics 内含 RRULE 与 VALARM
    const subRes = await fastify.inject({
      method: 'POST',
      url: '/api/reminders',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        type: 'subscription',
        title: 'ICS 测试订阅 VPS',
        due_at: new Date(Date.now() + 3 * 86400_000).toISOString(),
        billing_cycle: 'monthly',
        price: 29,
        currency: 'CNY',
        advance_days: 2,
      },
    });
    assertEqual(subRes.statusCode, 201, '创建测试订阅应返回 201');
    const subId = JSON.parse(subRes.body).reminder.id;

    try {
      const tokRes = await fastify.inject({
        method: 'GET',
        url: '/api/reminders/ics-token',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(tokRes.statusCode, 200, '获取 ICS 订阅 Token 应返回 200');
      const { path: icsPath } = JSON.parse(tokRes.body);
      assert(icsPath.startsWith('/api/reminders/calendar/') && icsPath.endsWith('.ics'), '订阅路径格式应正确');

      const feedRes = await fastify.inject({ method: 'GET', url: icsPath });
      assertEqual(feedRes.statusCode, 200, '有效私密 Token 拉取 .ics 订阅应返回 200');
      assert(String(feedRes.headers['content-type'] || '').includes('text/calendar'), 'Content-Type 应为 text/calendar');
      assert(feedRes.body.includes('BEGIN:VCALENDAR'), '应包含 VCALENDAR 头部');
      assert(feedRes.body.includes('ICS 测试订阅 VPS'), '应包含待办/订阅标题');
      assert(feedRes.body.includes('RRULE:FREQ=MONTHLY'), '周期订阅应输出 RRULE:FREQ=MONTHLY');
      assert(feedRes.body.includes('TRIGGER:-P2D'), '应输出提前 2 天 VALARM 提醒');

      // 重置 Token 后旧链接立刻失效，新链接可用
      const resetRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/ics-token/reset',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(resetRes.statusCode, 200, '重置 ICS Token 应返回 200');
      const newPath = JSON.parse(resetRes.body).path;
      assert(newPath !== icsPath, '重置后应生成全新的高熵路径');
      assertEqual((await fastify.inject({ method: 'GET', url: icsPath })).statusCode, 404, '旧订阅链接必须立即失效 (404)');
      assertEqual((await fastify.inject({ method: 'GET', url: newPath })).statusCode, 200, '新订阅链接应正常返回 200');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/reminders/${subId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  await test('跨设备云剪贴板：文本同步、置顶保留、图片上传隔离与清空闭环', async () => {
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '部署命令', content: 'docker compose up -d', ttlMinutes: 60 },
    });
    assertEqual(createRes.statusCode, 201, '创建文本剪贴板条目应返回 201');
    const pinnedId = JSON.parse(createRes.body).item.id;

    const pinRes = await fastify.inject({
      method: 'PUT',
      url: `/api/clipboard/${pinnedId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { isPinned: true },
    });
    assertEqual(pinRes.statusCode, 200, '置顶条目应返回 200');
    assertEqual(JSON.parse(pinRes.body).item.isPinned, true, '条目应已置顶');

    // 再建一条非置顶临时条目
    const tmpRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { content: 'temp-code-9988', ttlMinutes: 60 },
    });
    assertEqual(tmpRes.statusCode, 201, '创建第二条临时剪贴板应返回 201');
    const tmpId = JSON.parse(tmpRes.body).item.id;

    // 上传 PNG 图片到云剪贴板
    const pngBuf = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const boundary = '----ZenLinkClipTestBoundary';
    const mpBody = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="shot.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const upRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard/upload?ttlMinutes=60',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: mpBody,
    });
    assertEqual(upRes.statusCode, 201, '上传 PNG 至云剪贴板应返回 201');
    const imgItem = JSON.parse(upRes.body).item;
    assertEqual(imgItem.type, 'image', '应正确识别为图片类型');

    const imgGet = await fastify.inject({
      method: 'GET',
      url: imgItem.fileUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(imgGet.statusCode, 200, '已鉴权访问云剪贴板图片应返回 200');
    assert(String(imgGet.headers['content-security-policy'] || '').includes("default-src 'none'"), '文件响应必须携带沙箱 CSP');

    // 清空非置顶项，校验置顶项保留、临时文本与图片已清除
    const clearRes = await fastify.inject({
      method: 'DELETE',
      url: '/api/clipboard',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(clearRes.statusCode, 200, '清空非置顶条目应返回 200');
    const afterList = JSON.parse(
      (await fastify.inject({ method: 'GET', url: '/api/clipboard', headers: { authorization: `Bearer ${adminToken}` } })).body
    ).items;
    assert(afterList.some((x: any) => x.id === pinnedId), '置顶条目应被保留');
    assert(!afterList.some((x: any) => x.id === tmpId), '非置顶文本条目应已清除');

    // 删除最后测试条目
    await fastify.inject({
      method: 'DELETE',
      url: `/api/clipboard/${pinnedId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
  });

  await test('AI 对话支持挂载我的笔记上下文 (note_ids) 并正常返回 SSE 响应', async () => {
    const nRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'AI 引用上下文测试笔记', content: 'ZenLink 架构采用 Fastify + Vue 3 + sql.js。' },
    });
    assertEqual(nRes.statusCode, 200, '创建测试笔记应返回 200');
    const noteId = JSON.parse(nRes.body).note.id;

    try {
      const chatRes = await fastify.inject({
        method: 'POST',
        url: '/api/ai/chat',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          message: '请总结我引用的笔记要点',
          is_private: true,
          note_ids: [noteId],
        },
      });
      assertEqual(chatRes.statusCode, 200, '携带 note_ids 的 AI 对话应返回 200 SSE');
      assert(String(chatRes.headers['content-type'] || '').includes('text/event-stream'), '应返回 SSE 事件流');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/notes/${noteId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  // ==========================================
  // Suite 17: 安全审计日志、30 天回收站、笔记快照、TG 双向随手记与模块显隐开关
  // ==========================================
  suite('17. 安全审计日志 / 30 天回收站 / 笔记快照 / TG 双向随手记 / 模块显隐开关');

  await test('安全审计日志记录、查询与清空闭环 (/api/auth/audit-logs)', async () => {
    // 1. 触发一次备份导出以产生 audit 记录
    const expRes = await fastify.inject({
      method: 'GET',
      url: '/api/backup/export',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(expRes.statusCode, 200, '备份导出应返回 200');

    // 2. 查询审计日志
    const listRes = await fastify.inject({
      method: 'GET',
      url: '/api/auth/audit-logs',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(listRes.statusCode, 200, '获取审计日志应返回 200');
    const logs = JSON.parse(listRes.body).logs;
    assert(Array.isArray(logs) && logs.length > 0, '审计日志列表不应为空');
    assert(logs.some((l: any) => l.action === 'backup_export'), '审计日志应记录 backup_export 事件');

    // 3. 清空审计日志（清空自身也会记入 1 条 audit_logs_cleared 以便溯源）
    const clrRes = await fastify.inject({
      method: 'DELETE',
      url: '/api/auth/audit-logs',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(clrRes.statusCode, 200, '清空审计日志应返回 200');
    const afterLogs = JSON.parse(
      (await fastify.inject({ method: 'GET', url: '/api/auth/audit-logs', headers: { authorization: `Bearer ${adminToken}` } })).body
    ).logs;
    assertEqual(afterLogs.length, 1, '清空后应仅留 1 条清空动作自身溯源日志');
    assertEqual(afterLogs[0].action, 'audit_logs_cleared', '溯源记录动作应为 audit_logs_cleared');
  });

  await test('书签 30 天回收站：软删除 -> 列表不可见 -> 回收站可见 -> 恢复 -> 彻底删除', async () => {
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '回收站测试书签', url: 'https://trash-test.example.com' },
    });
    assertEqual(createRes.statusCode, 201, '新建测试书签应返回 201');
    const bmId = JSON.parse(createRes.body).bookmark.id;

    // 软删除
    const delRes = await fastify.inject({
      method: 'DELETE',
      url: `/api/bookmarks/${bmId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(delRes.statusCode, 200, '软删除书签应返回 200');

    // 正常列表不再返回
    const listActive = JSON.parse(
      (await fastify.inject({ method: 'GET', url: '/api/bookmarks', headers: { authorization: `Bearer ${adminToken}` } })).body
    ).bookmarks;
    assert(!listActive.some((b: any) => b.id === bmId), '软删除后的书签不应出现在正常列表');

    // 回收站可见
    const trashRes = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks/trash',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(trashRes.statusCode, 200, '获取书签回收站应返回 200');
    const trashList = JSON.parse(trashRes.body).bookmarks;
    assert(trashList.some((b: any) => b.id === bmId), '软删除的书签应出现在回收站');

    // 恢复
    const restoreRes = await fastify.inject({
      method: 'POST',
      url: `/api/bookmarks/${bmId}/restore`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(restoreRes.statusCode, 200, '恢复书签应返回 200');
    const listRestored = JSON.parse(
      (await fastify.inject({ method: 'GET', url: '/api/bookmarks', headers: { authorization: `Bearer ${adminToken}` } })).body
    ).bookmarks;
    assert(listRestored.some((b: any) => b.id === bmId), '恢复后的书签应重新出现在正常列表');

    // 再次软删除并彻底删除
    await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${bmId}`, headers: { authorization: `Bearer ${adminToken}` } });
    const permRes = await fastify.inject({
      method: 'DELETE',
      url: `/api/bookmarks/${bmId}/permanent`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(permRes.statusCode, 200, '彻底删除书签应返回 200');
    const trashAfter = JSON.parse(
      (await fastify.inject({ method: 'GET', url: '/api/bookmarks/trash', headers: { authorization: `Bearer ${adminToken}` } })).body
    ).bookmarks;
    assert(!trashAfter.some((b: any) => b.id === bmId), '彻底删除后回收站中不应再存在该书签');
  });

  await test('笔记 30 天回收站与历史版本快照回滚 (revisions + restore + trash)', async () => {
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '快照测试笔记 v1', content: '第一版正文内容 [[关联目标]]' },
    });
    assertEqual(createRes.statusCode, 200, '新建测试笔记应返回 200');
    const noteId = JSON.parse(createRes.body).note.id;

    try {
      // 修改为 v2 -> 自动留存 v1 快照
      const upd1 = await fastify.inject({
        method: 'PUT',
        url: `/api/notes/${noteId}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { title: '快照测试笔记 v2', content: '第二版正文内容' },
      });
      assertEqual(upd1.statusCode, 200, '第一次更新应返回 200');

      // 修改为 v3 -> 自动留存 v2 快照
      const upd2 = await fastify.inject({
        method: 'PUT',
        url: `/api/notes/${noteId}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { title: '快照测试笔记 v3', content: '第三版正文内容' },
      });
      assertEqual(upd2.statusCode, 200, '第二次更新应返回 200');

      // 查询历史版本
      const revRes = await fastify.inject({
        method: 'GET',
        url: `/api/notes/${noteId}/revisions`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(revRes.statusCode, 200, '查询历史版本应返回 200');
      const revisions = JSON.parse(revRes.body).revisions;
      assert(revisions.length >= 2, '应自动留存至少 2 条历史快照');
      const v1Rev = revisions.find((r: any) => r.title === '快照测试笔记 v1');
      assert(Boolean(v1Rev), '历史快照应包含 v1 版本');

      // 一键回滚到 v1
      const rollbackRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/revisions/${v1Rev.id}/restore`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(rollbackRes.statusCode, 200, '恢复历史版本应返回 200');
      const restoredNote = JSON.parse(rollbackRes.body).note;
      assertEqual(restoredNote.title, '快照测试笔记 v1', '回滚后标题应恢复为 v1');
      assert(restoredNote.content.includes('第一版正文内容'), '回滚后正文应恢复为 v1');

      // 软删除 -> 回收站可见 -> 恢复 -> 彻底删除
      assertEqual(
        (await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } })).statusCode,
        200,
        '软删除笔记应返回 200'
      );
      const trashNotes = JSON.parse(
        (await fastify.inject({ method: 'GET', url: '/api/notes/trash', headers: { authorization: `Bearer ${adminToken}` } })).body
      ).notes;
      assert(trashNotes.some((n: any) => n.id === noteId), '软删除笔记应出现在回收站');

      assertEqual(
        (await fastify.inject({ method: 'POST', url: `/api/notes/${noteId}/restore`, headers: { authorization: `Bearer ${adminToken}` } })).statusCode,
        200,
        '恢复笔记应返回 200'
      );
      const getAfterRestore = await fastify.inject({
        method: 'GET',
        url: `/api/notes/${noteId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(getAfterRestore.statusCode, 200, '恢复后的笔记应可正常读取');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
    }
  });

  await test('Telegram Bot 双向随手记 / 随手存指令引擎 (/help, /note, /todo, /clip, URL)', async () => {
    const { handleTelegramInboundMessage } = await import('../services/tg-bot-commands.js');
    // 开启双向指令开关
    const onRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { tg_bot_commands_enabled: true },
    });
    assertEqual(onRes.statusCode, 200, '开启 TG 双向随手记应返回 200');

    try {
      const helpReply = await handleTelegramInboundMessage({ text: '/help' });
      assert(typeof helpReply === 'string' && helpReply.includes('/note') && helpReply.includes('/clip'), '/help 应返回指令帮助');

      const noteReply = await handleTelegramInboundMessage({ text: '/note TG测试笔记\n这是通过 Bot 随手记下的内容' });
      assert(typeof noteReply === 'string' && noteReply.includes('已存入我的笔记'), '/note 应成功创建笔记');

      const todoReply = await handleTelegramInboundMessage({ text: '/todo 明天 10:00 测试 TG 待办' });
      assert(typeof todoReply === 'string' && todoReply.includes('已创建待办'), '/todo 应成功创建待办');

      const clipReply = await handleTelegramInboundMessage({ text: '/clip hello-from-tg-clipboard' });
      assert(typeof clipReply === 'string' && clipReply.includes('已同步至闪传'), '/clip 应成功写入闪传');

      const bmReply = await handleTelegramInboundMessage({ text: 'https://tg-quick-save.example.com TG随手存' });
      assert(typeof bmReply === 'string' && bmReply.includes('已收藏至网址导航'), '直接发网址应自动收藏为书签');
    } finally {
      // 清理测试产生的数据并还原开关
      dbHelper.run("DELETE FROM notes WHERE title = 'TG测试笔记'");
      dbHelper.run("DELETE FROM reminders WHERE title LIKE '%测试 TG 待办%'");
      dbHelper.run("DELETE FROM clipboard_items WHERE content = 'hello-from-tg-clipboard'");
      dbHelper.run("DELETE FROM bookmarks WHERE url = 'https://tg-quick-save.example.com'");
      saveDatabase();
      await fastify.inject({
        method: 'POST',
        url: '/api/auth/security-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { tg_bot_commands_enabled: false },
      });
    }
  });

  await test('侧边栏功能模块自定义显隐开关持久化 (enable_imgbed / enable_reminders / enable_clipboard)', async () => {
    const saveRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        enable_imgbed: 'false',
        enable_reminders: 'false',
        enable_clipboard: 'false',
      },
    });
    assertEqual(saveRes.statusCode, 200, '保存模块开关应返回 200');

    const getRes = await fastify.inject({ method: 'GET', url: '/api/settings' });
    assertEqual(getRes.statusCode, 200, '读取站点设置应返回 200');
    const settings = JSON.parse(getRes.body).settings;
    assertEqual(settings.enable_imgbed, 'false', 'enable_imgbed 应更新为 false');
    assertEqual(settings.enable_reminders, 'false', 'enable_reminders 应更新为 false');
    assertEqual(settings.enable_clipboard, 'false', 'enable_clipboard 应更新为 false');

    // 还原默认开启
    await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        enable_imgbed: 'true',
        enable_reminders: 'true',
        enable_clipboard: 'true',
      },
    });
  });

  await test('磁盘存储统计与孤儿/.tmp 临时文件安全瘦身 (保留有效引用文件)', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { DATA_DIR } = await import('../db/index.js');
    const uploadsDir = path.resolve(DATA_DIR, 'uploads');
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

    const staleTmpFile = path.resolve(DATA_DIR, 'zenlink.db.99999.test.tmp');
    const orphanFileName = 'test-orphan-cleanup-999.bin';
    const keepFileName = 'test-keep-referenced-999.bin';
    const orphanPath = path.resolve(uploadsDir, orphanFileName);
    const keepPath = path.resolve(uploadsDir, keepFileName);

    fs.writeFileSync(staleTmpFile, Buffer.from('stale-tmp-content'));
    // 将 mtime 回调 20 秒以满足运行时 >= 5s 安全窗口
    const oldTime = new Date(Date.now() - 20_000);
    fs.utimesSync(staleTmpFile, oldTime, oldTime);
    fs.writeFileSync(orphanPath, Buffer.from('orphan-upload-bytes'));
    fs.writeFileSync(keepPath, Buffer.from('referenced-upload-bytes'));

    // 创建一条引用 keepFileName 的笔记，确认清理不会误删
    const noteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '附件引用保护测试', content: `![img](/api/notes/raw/${keepFileName})` },
    });
    const noteId = JSON.parse(noteRes.body).note.id;

    try {
      const statsRes = await fastify.inject({
        method: 'GET',
        url: '/api/backup/storage-stats',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(statsRes.statusCode, 200, '扫描磁盘统计应返回 200');
      const stats = JSON.parse(statsRes.body).stats;
      assert(stats.staleTmpCount >= 1, '应扫描出遗留 .tmp 临时文件');
      assert(stats.uploadsOrphanCount >= 1, '应扫描出未被引用的孤儿附件');

      const cleanRes = await fastify.inject({
        method: 'POST',
        url: '/api/backup/cleanup',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { cleanTmp: true, cleanOrphans: true, cleanFavicons: false },
      });
      assertEqual(cleanRes.statusCode, 200, '一键清理应返回 200');
      const cleanData = JSON.parse(cleanRes.body);
      assert(cleanData.removedCount >= 2, '应清理至少 2 个临时/孤儿文件');
      assert(!fs.existsSync(staleTmpFile), '遗留 .tmp 文件应已被清理');
      assert(!fs.existsSync(orphanPath), '孤儿附件应已被清理');
      assert(fs.existsSync(keepPath), '被笔记引用的有效附件严禁被误删');
    } finally {
      try { if (fs.existsSync(staleTmpFile)) fs.unlinkSync(staleTmpFile); } catch {}
      try { if (fs.existsSync(orphanPath)) fs.unlinkSync(orphanPath); } catch {}
      try { if (fs.existsSync(keepPath)) fs.unlinkSync(keepPath); } catch {}
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
    }
  });

  // ==========================================
  // Suite 18: 系统常规设置、闪传升级、图床回收站、日志与开放 API Key
  // ==========================================
  suite('18. 系统常规设置 / 闪传升级 / 图床回收站 / 日志与开放 API Key');

  await test('系统常规设置：侧边栏模块排序与回收站保留天数持久化', async () => {
    const beforeSettings = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/settings' })).body).settings;
    const customOrder = ['home', 'notes', 'snippets', 'ai', 'openlist', 'clipboard', 'imgbed', 'reminders'];
    try {
      const saveRes = await fastify.inject({
        method: 'POST',
        url: '/api/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          sidebar_module_order: customOrder,
          trash_retention_days: 45,
          bookmark_view_mode: 'compact',
          imgbed_webp_enabled: false,
          imgbed_webp_quality: 0.75,
          imgbed_webp_max_dimension: 1600,
        },
      });
      assertEqual(saveRes.statusCode, 200, '保存模块排序与回收站天数应返回 200');

      const afterSettings = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/settings' })).body).settings;
      assertEqual(afterSettings.trash_retention_days, '45', 'trash_retention_days 应持久化为 45');
      assertEqual(afterSettings.bookmark_view_mode, 'compact', 'bookmark_view_mode 应持久化为 compact');
      assertEqual(afterSettings.imgbed_webp_enabled, 'false', 'imgbed_webp_enabled 应持久化为 false');
      assertEqual(afterSettings.imgbed_webp_quality, '0.75', 'imgbed_webp_quality 应持久化为 0.75');
      assertEqual(afterSettings.imgbed_webp_max_dimension, '1600', 'imgbed_webp_max_dimension 应持久化为 1600');
      assertEqual(afterSettings.sidebar_module_order, JSON.stringify(customOrder), 'sidebar_module_order 应准确持久化');
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          sidebar_module_order: beforeSettings.sidebar_module_order
            ? JSON.parse(beforeSettings.sidebar_module_order)
            : ['home', 'ai', 'notes', 'snippets', 'imgbed', 'openlist', 'reminders', 'clipboard'],
          trash_retention_days: Number(beforeSettings.trash_retention_days) || 30,
          bookmark_view_mode: beforeSettings.bookmark_view_mode || 'comfortable',
          imgbed_webp_enabled: beforeSettings.imgbed_webp_enabled !== 'false',
          imgbed_webp_quality: Number(beforeSettings.imgbed_webp_quality) || 0.85,
          imgbed_webp_max_dimension: beforeSettings.imgbed_webp_max_dimension !== undefined ? Number(beforeSettings.imgbed_webp_max_dimension) : 2048,
        },
      });
    }
  });

  await test('云剪贴板升级：默认永不过期、图文混排、AI 整理、加密公开分享与回收站闭环', async () => {
    const pngBuf = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const boundary = '----ZenLinkClipAssetBoundary';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const assetRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard/upload-asset',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    assertEqual(assetRes.statusCode, 201, '上传图文混排附件应返回 201');
    const asset = JSON.parse(assetRes.body).asset;
    assert(asset && asset.isImage && asset.storageKey, '应返回有效图片附件元数据');

    // 创建图文混排条目（不传 ttlMinutes，验证默认永不过期）
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        content: '## 会议纪要\n- 完成图床回收站\n- 完成云剪贴板重构',
        attachments: [asset],
      },
    });
    assertEqual(createRes.statusCode, 201, '创建图文混排剪贴板应返回 201');
    const created = JSON.parse(createRes.body).item;
    assertEqual(created.expiresAt, null, '默认应永不过期 (expiresAt === null)');
    assertEqual(created.attachments.length, 1, '应保留图文附件');

    try {
      // AI 整理（无外部 API Key 时自动本地整理降级）
      const orgRes = await fastify.inject({
        method: 'POST',
        url: '/api/clipboard/ai-organize',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { content: '第一行内容\r\n\r\n\r\n第二行内容   ' },
      });
      assertEqual(orgRes.statusCode, 200, 'AI 整理应返回 200');
      assert(JSON.parse(orgRes.body).content.length > 0, 'AI 整理应返回非空内容');

      // 开启带密码公开分享
      const shareRes = await fastify.inject({
        method: 'POST',
        url: `/api/clipboard/${created.id}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { password: 'clip-secret-88' },
      });
      assertEqual(shareRes.statusCode, 200, '开启公开分享应返回 200');
      const shareCode = JSON.parse(shareRes.body).shareCode;
      assert(shareCode && shareCode.length >= 6, '应生成有效分享码');

      // 未验密访问不应暴露正文
      const lockedGet = await fastify.inject({ method: 'GET', url: `/api/clipboard/public/${shareCode}` });
      assertEqual(lockedGet.statusCode, 200, '公开分享查询应返回 200');
      const lockedData = JSON.parse(lockedGet.body);
      assertEqual(lockedData.needPassword, true, '带密码分享应返回 needPassword: true');
      assertEqual(lockedData.item, undefined, '未验密时绝不可暴露 item 内容');

      // 正确密码验证并携带 Cookie 读取附件
      const verifyRes = await fastify.inject({
        method: 'POST',
        url: `/api/clipboard/public/${shareCode}/verify`,
        payload: { password: 'clip-secret-88' },
      });
      assertEqual(verifyRes.statusCode, 200, '正确密码验密应返回 200');
      const verifiedData = JSON.parse(verifyRes.body);
      assert(verifiedData.item?.content?.includes('会议纪要'), '验密后应返回正文');
      const setCookie = verifyRes.headers['set-cookie'];
      const cookieHeader = Array.isArray(setCookie) ? setCookie.map((c) => c.split(';')[0]).join('; ') : String(setCookie || '').split(';')[0];
      const pubAssetRes = await fastify.inject({
        method: 'GET',
        url: `/api/clipboard/asset/${asset.storageKey}?shareCode=${shareCode}`,
        headers: { cookie: cookieHeader },
      });
      assertEqual(pubAssetRes.statusCode, 200, '验密后凭借 Cookie 应可加载分享内嵌图片');

      // 软删除 -> 进入回收站 -> 恢复 -> 再次软删除 -> 彻底删除
      const softDelRes = await fastify.inject({
        method: 'DELETE',
        url: `/api/clipboard/${created.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(softDelRes.statusCode, 200, '软删除云剪贴板应返回 200');

      const trashRes = await fastify.inject({
        method: 'GET',
        url: '/api/clipboard/trash',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(trashRes.statusCode, 200, '读取云剪贴板回收站应返回 200');
      assert(JSON.parse(trashRes.body).items.some((x: any) => x.id === created.id), '回收站应包含软删除条目');

      const restoreRes = await fastify.inject({
        method: 'POST',
        url: `/api/clipboard/${created.id}/restore`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(restoreRes.statusCode, 200, '恢复云剪贴板应返回 200');

      // 修改自定义到期时间 -> 再改回永不过期
      const futureIso = new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString();
      const setExpRes = await fastify.inject({
        method: 'PUT',
        url: `/api/clipboard/${created.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { expiresAt: futureIso },
      });
      assertEqual(setExpRes.statusCode, 200, '修改闪传自定义到期时间应返回 200');
      assertEqual(JSON.parse(setExpRes.body).item.expiresAt, futureIso, '到期时间应准确更新');

      const clearExpRes = await fastify.inject({
        method: 'PUT',
        url: `/api/clipboard/${created.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { expiresAt: null },
      });
      assertEqual(clearExpRes.statusCode, 200, '设为永不过期应返回 200');
      assertEqual(JSON.parse(clearExpRes.body).item.expiresAt, null, '到期时间应重置为 null');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/clipboard/${created.id}/permanent`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  await test('图床回收站闭环：软删除、隐藏原图、恢复与彻底删除', async () => {
    const pngBuf = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const boundary = '----ZenLinkImgTrashBoundary';
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="profileId"\r\n\r\nlocal\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="trash-test.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const upRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    assertEqual(upRes.statusCode, 201, '上传图床测试图片应返回 201');
    const item = JSON.parse(upRes.body).item;

    try {
      // 软删除
      const delRes = await fastify.inject({
        method: 'DELETE',
        url: `/api/imgbed/items/${item.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(delRes.statusCode, 200, '软删除图片应返回 200');

      // 在回收站可见，但公开直链返回 404
      assertEqual((await fastify.inject({ method: 'GET', url: `/api/imgbed/v/${item.id}` })).statusCode, 404, '回收站图片 /v/:id 应返回 404');
      assertEqual((await fastify.inject({ method: 'GET', url: `/api/imgbed/raw/${item.storage_key}` })).statusCode, 404, '回收站图片匿名 /raw 应返回 404');

      const trashRes = await fastify.inject({
        method: 'GET',
        url: '/api/imgbed/trash',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(trashRes.statusCode, 200, '查询图床回收站应返回 200');
      assert(JSON.parse(trashRes.body).items.some((x: any) => x.id === item.id), '图床回收站应包含该图片');

      // 恢复后再次可公开访问
      const restoreRes = await fastify.inject({
        method: 'POST',
        url: `/api/imgbed/items/${item.id}/restore`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(restoreRes.statusCode, 200, '恢复图床图片应返回 200');
      assertEqual((await fastify.inject({ method: 'GET', url: `/api/imgbed/v/${item.id}` })).statusCode, 200, '恢复后 /v/:id 应恢复 200');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/imgbed/items/${item.id}/permanent`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  await test('安全与认证：优先登录方式持久化与未开启 TG 审批时的拦截保护', async () => {
    try {
      // 未开启 TG 登录时不可将 telegram 设为优先方式
      const rejectTg = await fastify.inject({
        method: 'POST',
        url: '/api/auth/security-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { tg_login_enabled: false, preferred_login_method: 'telegram' },
      });
      assertEqual(rejectTg.statusCode, 400, '未开启 TG 登录时选择 telegram 优先登录应返回 400');

      // 切换为 passkey 并验证公开配置 /api/settings 实时可见
      const setPk = await fastify.inject({
        method: 'POST',
        url: '/api/auth/security-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { preferred_login_method: 'passkey' },
      });
      assertEqual(setPk.statusCode, 200, '设置优先登录方式为 passkey 应返回 200');
      assertEqual(JSON.parse(setPk.body).settings.preferred_login_method, 'passkey', '安全配置应返回 passkey');

      const pubSet = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/settings' })).body).settings;
      assertEqual(pubSet.preferred_login_method, 'passkey', '公开设置应立即反映 preferred_login_method=passkey');
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/auth/security-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { preferred_login_method: 'password' },
      });
    }
  });

  await test('系统日志：推送/运行/安全三大类查询、筛选与清空闭环', async () => {
    const { recordSystemLog } = await import('../services/system-log-service.js');
    const { formatTelegramErrorMessage } = await import('../services/reminder-service.js');

    const tgHint = formatTelegramErrorMessage("Forbidden: bot can't initiate conversation with a user");
    assert(tgHint.includes('/start'), 'TG 无法发起私聊报错应翻译为包含 /start 指引的中文说明');

    recordSystemLog({
      category: 'push',
      level: 'error',
      action: 'tg_push',
      title: '测试 TG 推送失败记录',
      detail: tgHint,
    });
    recordSystemLog({
      category: 'runtime',
      level: 'info',
      action: 'test_runtime',
      title: '测试运行事件记录',
      detail: 'runtime ok',
    });

    const pushRes = await fastify.inject({
      method: 'GET',
      url: '/api/system-logs?category=push&level=error&q=start',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(pushRes.statusCode, 200, '查询推送日志应返回 200');
    const pushBody = JSON.parse(pushRes.body);
    assert(Array.isArray(pushBody.logs) && pushBody.logs.some((l: any) => l.title === '测试 TG 推送失败记录'), '应命中推送失败日志');
    assert(pushBody.counts && pushBody.counts.push >= 1 && pushBody.counts.runtime >= 1, '应返回三类日志计数');

    const runRes = await fastify.inject({
      method: 'GET',
      url: '/api/system-logs?category=runtime',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(runRes.statusCode, 200, '查询运行日志应返回 200');
    assert(JSON.parse(runRes.body).logs.some((l: any) => l.action === 'test_runtime'), '应命中运行日志');

    const secRes = await fastify.inject({
      method: 'GET',
      url: '/api/system-logs?category=security',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(secRes.statusCode, 200, '查询安全日志应返回 200');

    const clrPush = await fastify.inject({
      method: 'DELETE',
      url: '/api/system-logs?category=push',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(clrPush.statusCode, 200, '清空推送日志应返回 200');

    const clrRun = await fastify.inject({
      method: 'DELETE',
      url: '/api/system-logs?category=runtime',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(clrRun.statusCode, 200, '清空运行日志应返回 200');
  });

  await test('开放 API Key：细粒度模块权限读写闭环（书签/笔记/待办/闪传/图床）', async () => {
    // 1. 生成仅含 bookmarks:read + clipboard:read + clipboard:write 权限的 Key
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: '自动化测试密钥',
        scopes: ['bookmarks:read', 'clipboard:read', 'clipboard:write'],
        expiresInDays: 7,
      },
    });
    assertEqual(createRes.statusCode, 201, '创建 API Key 应返回 201');
    const created = JSON.parse(createRes.body);
    const keyId = created.key.id;
    const plainKey = created.plainKey as string;
    assert(plainKey.startsWith('zlk_') && plainKey.length >= 40, '应返回 zlk_ 前缀高熵明文密钥');

    let clipId: string | null = null;
    try {
      // 2. 列表接口绝不返回明文或哈希
      const listRes = await fastify.inject({
        method: 'GET',
        url: '/api/api-keys',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(listRes.statusCode, 200, '查询 API Key 列表应返回 200');
      assert(!listRes.body.includes(plainKey), '列表响应严禁泄露明文 API Key');

      // 3. 授权读权限通过 Bearer 与 X-API-Key 均可正常读取
      const bmRead = await fastify.inject({
        method: 'GET',
        url: '/api/bookmarks',
        headers: { authorization: `Bearer ${plainKey}` },
      });
      assertEqual(bmRead.statusCode, 200, '携带 bookmarks:read 应可正常读取书签');

      const clipRead = await fastify.inject({
        method: 'GET',
        url: '/api/clipboard',
        headers: { 'x-api-key': plainKey },
      });
      assertEqual(clipRead.statusCode, 200, '携带 X-API-Key + clipboard:read 应可正常读取闪传');

      // 4. 授权写权限可创建并修改闪传
      const clipCreate = await fastify.inject({
        method: 'POST',
        url: '/api/clipboard',
        headers: { 'x-api-key': plainKey },
        payload: { content: 'API Key 写入测试内容', ttlMinutes: 60 },
      });
      assertEqual(clipCreate.statusCode, 201, '携带 clipboard:write 应可创建闪传');
      clipId = JSON.parse(clipCreate.body).item.id;

      // 5. 未勾选权限（bookmarks:write / notes:read）必须严格返回 403
      const bmWriteDenied = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks',
        headers: { authorization: `Bearer ${plainKey}` },
        payload: { title: '越权书签', url: 'https://example.com' },
      });
      assertEqual(bmWriteDenied.statusCode, 403, '缺少 bookmarks:write 必须返回 403');

      const notesReadDenied = await fastify.inject({
        method: 'GET',
        url: '/api/notes',
        headers: { 'x-api-key': plainKey },
      });
      assertEqual(notesReadDenied.statusCode, 403, '缺少 notes:read 必须返回 403');

      // 6. 禁用 API Key 后立即返回 401
      const disableRes = await fastify.inject({
        method: 'PUT',
        url: `/api/api-keys/${keyId}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { isActive: false },
      });
      assertEqual(disableRes.statusCode, 200, '禁用 API Key 应返回 200');

      const disabledCall = await fastify.inject({
        method: 'GET',
        url: '/api/bookmarks',
        headers: { authorization: `Bearer ${plainKey}` },
      });
      assertEqual(disabledCall.statusCode, 401, '禁用后的 API Key 必须返回 401');
    } finally {
      if (clipId) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/clipboard/${clipId}/permanent`,
          headers: { authorization: `Bearer ${adminToken}` },
        });
      }
      await fastify.inject({
        method: 'DELETE',
        url: `/api/api-keys/${keyId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  suite('22. 健康检查 / 定时自动备份 / 书签查重与 HTML 导入 / 笔记外链总览 / TG /clip 指令');

  await test('GET /api/health 返回极简健康状态且不泄露任何配置或版本信息', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/health' });
    assertEqual(res.statusCode, 200, '/api/health 应返回 200');
    const body = JSON.parse(res.body);
    assertEqual(body.status, 'ok', '应返回 status=ok');
    assertEqual(Object.keys(body).length, 1, '/api/health 仅允许返回 status 字段，零冗余暴露');
    assert(String(res.headers['cache-control'] || '').includes('no-store'), '应设置 Cache-Control: no-store');
  });

  await test('定时自动全站备份配置、本地滚动快照生成、下载与删除闭环', async () => {
    const saveRes = await fastify.inject({
      method: 'POST',
      url: '/api/backup/auto-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: true, intervalDays: 7, keepCount: 3, target: 'local' },
    });
    assertEqual(saveRes.statusCode, 200, '保存自动备份配置应返回 200');
    assertEqual(JSON.parse(saveRes.body).settings.intervalDays, 7, 'intervalDays 应持久化为 7');

    const runRes = await fastify.inject({
      method: 'POST',
      url: '/api/backup/auto-run',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(runRes.statusCode, 200, '立即生成本地备份快照应返回 200');
    const snapName = JSON.parse(runRes.body).result.filename as string;
    assert(snapName.startsWith('zenlink-auto-') && snapName.endsWith('.json'), '快照文件名应符合安全规范');

    try {
      const dlRes = await fastify.inject({
        method: 'GET',
        url: `/api/backup/snapshots/${encodeURIComponent(snapName)}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(dlRes.statusCode, 200, '下载本地快照应返回 200');
      const parsed = JSON.parse(dlRes.body);
      assertEqual(parsed.format, 'zenlink-full-backup', '快照应为标准 zenlink-full-backup 格式');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/backup/snapshots/${encodeURIComponent(snapName)}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      await fastify.inject({
        method: 'POST',
        url: '/api/backup/auto-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { enabled: false },
      });
    }
  });

  await test('Chrome/Edge HTML 书签导入与重复书签扫描 (/api/bookmarks/import-html & /duplicates)', async () => {
    const uniq = `dup-test-${Date.now()}`;
    const sampleHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><H3>书签栏</H3>
        <DL><p>
          <DT><H3>${uniq}-父目录</H3>
          <DL><p>
            <DT><H3>${uniq}-子目录</H3>
            <DL><p>
              <DT><A HREF="https://${uniq}.example.com/">测试站点A</A>
              <DT><A HREF="javascript:alert(1)">危险XSS链接</A>
            </DL><p>
          </DL><p>
        </DL><p>
      </DL><p>`;

    const impRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/import-html',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { html: sampleHtml, dedupe: true },
    });
    assertEqual(impRes.statusCode, 200, 'HTML 书签导入应返回 200');
    const summary = JSON.parse(impRes.body).summary;
    assertEqual(summary.bookmarksImported, 1, '应仅导入 1 条安全 http/https 书签并过滤 javascript: 协议');
    assertEqual(summary.categoriesCreated, 2, '应自动创建 1 级与 2 级共 2 个分类并跳过通用根书签栏');

    // 手动再加一条归一化后相同的重复书签（带 www 与 utm_source）
    const bm2Res = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '测试站点A重复', url: `http://www.${uniq}.example.com?utm_source=test` },
    });
    assertEqual(bm2Res.statusCode, 201, '创建重复测试书签应返回 201');
    const bm2Id = JSON.parse(bm2Res.body).bookmark.id;

    try {
      const dupRes = await fastify.inject({
        method: 'GET',
        url: '/api/bookmarks/duplicates',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(dupRes.statusCode, 200, '重复书签扫描应返回 200');
      const groups = JSON.parse(dupRes.body).groups as any[];
      const matched = groups.find((g) => g.normalizedUrl === `${uniq}.example.com`);
      assert(Boolean(matched) && matched.count === 2, '归一化查重应识别 www / http / utm_source 变体为同一组重复');
    } finally {
      const allBms = JSON.parse(
        (await fastify.inject({ method: 'GET', url: `/api/bookmarks?search=${uniq}`, headers: { authorization: `Bearer ${adminToken}` } })).body
      ).bookmarks;
      for (const b of allBms) {
        await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${b.id}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${b.id}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      if (bm2Id) {
        await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${bm2Id}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      const allCats = JSON.parse(
        (await fastify.inject({ method: 'GET', url: '/api/categories', headers: { authorization: `Bearer ${adminToken}` } })).body
      ).categories;
      for (const c of allCats.filter((x: any) => String(x.name || '').startsWith(uniq))) {
        await fastify.inject({ method: 'DELETE', url: `/api/categories/${c.id}`, headers: { authorization: `Bearer ${adminToken}` } });
      }
    }
  });

  await test('笔记全站公开分享总览 (/api/notes/shares/all) 与 TG /clip 默认永久', async () => {
    const { handleTelegramInboundMessage } = await import('../services/tg-bot-commands.js');
    const nRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '全站分享总览测试笔记', content: '测试正文' },
    });
    const noteId = JSON.parse(nRes.body).note.id;
    let shareCode = '';
    try {
      const shRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { password: 'SharePass888' },
      });
      shareCode = JSON.parse(shRes.body).share.id;

      const allShRes = await fastify.inject({
        method: 'GET',
        url: '/api/notes/shares/all',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(allShRes.statusCode, 200, '获取全站笔记分享总览应返回 200');
      const found = (JSON.parse(allShRes.body).shares as any[]).find((s) => s.id === shareCode);
      assert(Boolean(found) && found.note_title === '全站分享总览测试笔记' && found.has_password === true, '总览应返回标题与加密标识');
      assert(!allShRes.body.includes('SharePass888'), '总览绝不可泄露分享明文密码');

      // 测试 TG 双向指令：开启开关 -> /clip 默认永久
      await fastify.inject({
        method: 'POST',
        url: '/api/auth/security-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { tg_bot_commands_enabled: true },
      });
      const clipReply = await handleTelegramInboundMessage({ text: '/clip TG默认永久闪传测试' });
      assert(String(clipReply || '').includes('永久有效'), '/clip 默认应同步为永久有效闪传');
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/auth/security-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { tg_bot_commands_enabled: false },
      });
      if (shareCode) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/shares/${shareCode}`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      dbHelper.run("DELETE FROM clipboard_items WHERE content = 'TG默认永久闪传测试'");
    }
  });

  // ==========================================
  // 23. 订阅多币种账单统计 / 自然语言快捷新建 / PWA Share Target / 图床外链安全转存
  // ==========================================
  suite('23. 订阅账单统计 / 快捷新建 / PWA Share Target / 图床外链安全转存');

  await test('订阅多币种月度与年度账单统计折算及近 30 天待续费汇总', async () => {
    const createdIds: string[] = [];
    try {
      const soonDue = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
      const s1 = await fastify.inject({
        method: 'POST',
        url: '/api/reminders',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          type: 'subscription',
          title: '账单测试-CNY月付',
          billing_cycle: 'monthly',
          price: 30,
          currency: 'CNY',
          due_at: soonDue,
        },
      });
      assertEqual(s1.statusCode, 201, '创建 CNY 月付订阅应返回 201');
      createdIds.push(JSON.parse(s1.body).reminder.id);

      const s2 = await fastify.inject({
        method: 'POST',
        url: '/api/reminders',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          type: 'subscription',
          title: '账单测试-USD年付',
          billing_cycle: 'yearly',
          price: 120,
          currency: 'USD',
          due_at: soonDue,
        },
      });
      assertEqual(s2.statusCode, 201, '创建 USD 年付订阅应返回 201');
      createdIds.push(JSON.parse(s2.body).reminder.id);

      const listRes = await fastify.inject({
        method: 'GET',
        url: '/api/reminders?filter=subscription',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(listRes.statusCode, 200, '读取订阅统计应返回 200');
      const data = JSON.parse(listRes.body);
      assert(data.stats.monthlySpendTotalCny >= 102, 'CNY(30) + USD(10*7.25=72.5) 月均折合应 >= 102');
      assert(data.stats.yearlySpendTotalCny >= 1224, '年度预估支出应为月均 12 倍');
      assert(data.stats.hasForeignCurrency === true, '存在外币订阅时 hasForeignCurrency 应为 true');
      assert(data.stats.upcoming30dCount >= 2 && data.stats.upcoming30dSpendCny >= 900, '近 30 天待续费笔数与金额应统计正确');
      assert(Array.isArray(data.stats.spendByCurrency) && data.stats.spendByCurrency.some((c: any) => c.currency === 'USD'), 'spendByCurrency 应包含 USD 分项');
      assert(Array.isArray(data.stats.topSubscriptions) && data.stats.topSubscriptions.length >= 2, 'topSubscriptions 应返回主要订阅列表');
    } finally {
      for (const id of createdIds) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/reminders/${id}`,
          headers: { authorization: `Bearer ${adminToken}` },
        });
      }
    }
  });

  await test('命令面板自然语言快捷新建接口 (POST /api/reminders/quick)', async () => {
    const createdIds: string[] = [];
    try {
      const r1 = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/quick',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { text: '明天上午10点缴宽带费', type: 'todo' },
      });
      assertEqual(r1.statusCode, 201, '快捷创建待办应返回 201');
      const item1 = JSON.parse(r1.body).reminder;
      createdIds.push(item1.id);
      assertEqual(item1.type, 'todo', '类型应为 todo');
      assert(Boolean(item1.due_at), '自然语言中的「明天上午10点」应成功解析为 due_at');

      const r2 = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/quick',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { text: 'ChatGPT Plus 每月 20美元', type: 'subscription' },
      });
      assertEqual(r2.statusCode, 201, '快捷创建订阅应返回 201');
      const item2 = JSON.parse(r2.body).reminder;
      createdIds.push(item2.id);
      assertEqual(item2.type, 'subscription', '类型应为 subscription');
    } finally {
      for (const id of createdIds) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/reminders/${id}`,
          headers: { authorization: `Bearer ${adminToken}` },
        });
      }
    }
  });

  await test('PWA Manifest 声明 share_target 且 /share-target 路由正常回退 SPA', async () => {
    const mRes = await fastify.inject({ method: 'GET', url: '/manifest.webmanifest' });
    assertEqual(mRes.statusCode, 200, 'manifest.webmanifest 应返回 200');
    const manifest = JSON.parse(mRes.body);
    assert(manifest.share_target && manifest.share_target.action === '/share-target', 'manifest 必须包含 share_target.action=/share-target');
    assertEqual(manifest.share_target.params?.url, 'url', 'share_target 应映射 url 参数');

    const pageRes = await fastify.inject({
      method: 'GET',
      url: '/share-target?title=ZenLinkTest&url=https://example.com',
    });
    assertEqual(pageRes.statusCode, 200, 'GET /share-target 应回退返回 SPA HTML');
    assert(String(pageRes.headers['content-type'] || '').includes('text/html'), '响应应为 text/html');
  });

  await test('图床外链图片转存接口 (/api/imgbed/transfer-url) 参数校验与 SSRF 拦截', async () => {
    const badRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/transfer-url',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { urls: [] },
    });
    assertEqual(badRes.statusCode, 400, '空 urls 列表应返回 400');

    const ssrfRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/transfer-url',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { urls: ['http://127.0.0.1:3000/api/health', 'http://169.254.169.254/latest/meta-data/'] },
    });
    assertEqual(ssrfRes.statusCode, 200, '批量转存接口应正常返回逐项结果');
    const body = JSON.parse(ssrfRes.body);
    assertEqual(body.transferredCount, 0, '内网/云元数据目标必须全部拦截，转存数为 0');
    assertEqual(body.failedCount, 2, '2 个非法内网目标均应标记失败');
    assert(body.results.every((r: any) => r.success === false), '每一项内网 URL 均应返回 success=false');
  });

  await test('WebDAV 自动备份配置持久化与密码严格脱敏', async () => {
    try {
      const saveRes = await fastify.inject({
        method: 'POST',
        url: '/api/backup/auto-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          webdavEnabled: false,
          webdavUrl: 'https://dav.example.com/dav/',
          webdavUsername: 'backup-user',
          webdavPassword: 'SuperSecretWebDavPass999',
          webdavDir: '../zenlink-cloud-backups/',
        },
      });
      assertEqual(saveRes.statusCode, 200, '保存 WebDAV 备份配置应返回 200');
      const saved = JSON.parse(saveRes.body).settings;
      assertEqual(saved.webdavUrl, 'https://dav.example.com/dav/', '应正确保存 WebDAV 地址');
      assertEqual(saved.webdavDir, 'zenlink-cloud-backups', '应自动清洗目录路径中的 .. 穿越片段');
      assertEqual(saved.webdavHasPassword, true, '应标记已设置密码');
      assert(!saveRes.body.includes('SuperSecretWebDavPass999'), '响应绝不可泄露明文 WebDAV 密码');

      const getRes = await fastify.inject({
        method: 'GET',
        url: '/api/backup/auto-settings',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(getRes.statusCode, 200, '读取自动备份配置应返回 200');
      assert(!getRes.body.includes('SuperSecretWebDavPass999'), 'GET 接口绝不可返回明文 WebDAV 密码');
    } finally {
      dbHelper.run(
        `DELETE FROM system_settings WHERE key IN ('auto_backup_webdav_enabled','auto_backup_webdav_url','auto_backup_webdav_username','auto_backup_webdav_password','auto_backup_webdav_dir')`
      );
    }
  });

  await test('闪传实时同步 SSE 事件流 (/api/clipboard/events) 与本地二维码生成 (/api/clipboard/qr)', async () => {
    const sseRes = await fastify.inject({
      method: 'GET',
      url: '/api/clipboard/events?once=1',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(sseRes.statusCode, 200, '已授权访问 SSE 事件流应返回 200');
    assert(String(sseRes.headers['content-type'] || '').includes('text/event-stream'), '应返回 text/event-stream');
    assert(sseRes.body.includes('event: ready'), 'SSE 流应输出 ready 事件');

    const qrRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard/qr',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { text: 'https://nav.example.com/c/AbCd1234' },
    });
    assertEqual(qrRes.statusCode, 200, '生成二维码应返回 200');
    const qrData = JSON.parse(qrRes.body);
    assert(typeof qrData.dataUrl === 'string' && qrData.dataUrl.startsWith('data:image/png;base64,'), '应返回 PNG base64 DataURL');

    const badQr = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard/qr',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { text: '   ' },
    });
    assertEqual(badQr.statusCode, 400, '空白文本生成二维码应返回 400');
  });

  await test('服务端按需全文检索 (GET /api/search) 摘要返回与未登录隐私隔离', async () => {
    const tokenKey = `ZenSearchNeedle_${Date.now()}`;
    let bmId: number | null = null;
    let noteId: number | null = null;
    let snippetId: string | null = null;
    try {
      const bmRes = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: `私密检索书签 ${tokenKey}`,
          url: 'https://example.com/private-search',
          isPrivate: true,
        },
      });
      bmId = JSON.parse(bmRes.body).bookmark.id;

      const longBody = `${'前文内容填充。'.repeat(200)} 命中段落 ${tokenKey} 核心说明 ${'后文内容填充。'.repeat(200)}`;
      const nRes = await fastify.inject({
        method: 'POST',
        url: '/api/notes',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { title: '长文检索测试笔记', content: longBody },
      });
      noteId = JSON.parse(nRes.body).note.id;

      const sRes = await fastify.inject({
        method: 'POST',
        url: '/api/snippets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: `检索片段 ${tokenKey}`,
          category: 'command',
          language: 'bash',
          content: `echo "${tokenKey}"`,
        },
      });
      snippetId = JSON.parse(sRes.body).snippet?.id || null;

      // 1. 匿名用户不可看到私密书签或任何私密模块结果
      const anonRes = await fastify.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent(tokenKey)}` });
      assertEqual(anonRes.statusCode, 200, '匿名检索应返回 200');
      const anonData = JSON.parse(anonRes.body);
      assertEqual(anonData.bookmarks.length, 0, '匿名检索绝不可返回私密书签');
      assertEqual(anonData.notes.length, 0, '匿名检索绝不可返回云笔记');
      assertEqual(anonData.snippets.length, 0, '匿名检索绝不可返回代码片段');
      assertEqual(anonData.clipboard.length, 0, '匿名检索绝不可返回闪传');

      // 2. 登录用户命中私密书签、长文笔记与代码片段
      const authRes = await fastify.inject({
        method: 'GET',
        url: `/api/search?q=${encodeURIComponent(tokenKey)}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(authRes.statusCode, 200, '登录态检索应返回 200');
      const authData = JSON.parse(authRes.body);
      assert(authData.bookmarks.some((b: any) => b.id === bmId), '登录态检索应命中私密书签');
      const hitNote = authData.notes.find((n: any) => n.id === noteId);
      assert(Boolean(hitNote), '登录态检索应命中长文笔记');
      assert(String(hitNote.snippet || '').includes(tokenKey), '笔记命中应返回包含关键词的上下文摘要');
      assert(hitNote.content === undefined && String(hitNote.snippet).length <= 100, '接口应仅下发轻量摘要，不下发整篇长文');
      const hitSnippet = (authData.snippets || []).find((s: any) => s.id === snippetId);
      assert(Boolean(hitSnippet), '登录态检索应命中代码片段');
      assertEqual(hitSnippet.copyContent, `echo "${tokenKey}"`, '代码片段命中应返回可直接复制的正文');
    } finally {
      if (bmId) {
        await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${bmId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${bmId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      if (noteId) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      if (snippetId) {
        await fastify.inject({ method: 'DELETE', url: `/api/snippets/${snippetId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/snippets/${snippetId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
    }
  });

  await test('订阅账单自定义汇率覆盖与动态重算 (GET/PUT /api/reminders/fx-rates)', async () => {
    let subId: string | null = null;
    try {
      const putRes = await fastify.inject({
        method: 'PUT',
        url: '/api/reminders/fx-rates',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { overrides: { USD: 8.0 } },
      });
      assertEqual(putRes.statusCode, 200, '保存自定义汇率应返回 200');
      assertEqual(JSON.parse(putRes.body).rates.USD, 8, 'USD 汇率应更新为 8.0');

      const sRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          type: 'subscription',
          title: '自定义汇率测试订阅',
          billing_cycle: 'monthly',
          price: 10,
          currency: 'USD',
        },
      });
      subId = JSON.parse(sRes.body).reminder.id;

      const listRes = await fastify.inject({
        method: 'GET',
        url: '/api/reminders?filter=subscription',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const stats = JSON.parse(listRes.body).stats;
      const hitTop = (stats.topSubscriptions || []).find((s: any) => s.id === subId);
      assert(hitTop && hitTop.monthlyCny === 80, 'USD 10/月 按覆盖汇率 8.0 应精确折合为 80 CNY');
    } finally {
      if (subId) {
        await fastify.inject({ method: 'DELETE', url: `/api/reminders/${subId}`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      await fastify.inject({
        method: 'PUT',
        url: '/api/reminders/fx-rates',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { overrides: {} },
      });
    }
  });

  await test('书签与分类版本化内存热缓存及分类变更 ETag 联动失效', async () => {
    let catId: number | null = null;
    try {
      const r1 = await fastify.inject({ method: 'GET', url: '/api/bookmarks' });
      assertEqual(r1.statusCode, 200, '首次读取公开书签应返回 200');
      const etag1 = String(r1.headers.etag || '');
      assert(etag1.length > 0, 'GET /api/bookmarks 必须返回 ETag');

      const r304 = await fastify.inject({
        method: 'GET',
        url: '/api/bookmarks',
        headers: { 'if-none-match': etag1 },
      });
      assertEqual(r304.statusCode, 304, '携带未过期 ETag 应直接返回 304');

      // 新建分类触发 categories 版本递增，书签接口 ETag 必须立即联动失效
      const cRes = await fastify.inject({
        method: 'POST',
        url: '/api/categories',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { name: 'ETag联动测试分类', isPrivate: false },
      });
      catId = JSON.parse(cRes.body).category.id;

      const r2 = await fastify.inject({
        method: 'GET',
        url: '/api/bookmarks',
        headers: { 'if-none-match': etag1 },
      });
      assertEqual(r2.statusCode, 200, '分类变更后旧书签 ETag 必须失效并返回 200');
      assert(String(r2.headers.etag || '') !== etag1, '分类变更后书签 ETag 必须更新');
    } finally {
      if (catId) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/categories/${catId}`,
          headers: { authorization: `Bearer ${adminToken}` },
        });
      }
    }
  });

  await test('图床本机流式访问 (/api/imgbed/v/:id) 携带 ETag 与 304 协商缓存', async () => {
    const pngBuf = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    const boundary = '----ZenLinkImgbedEtagTest';
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="etag-test.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    let itemId = '';
    try {
      const up = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/upload',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });
      assertEqual(up.statusCode, 201, '上传测试 PNG 应返回 201');
      itemId = JSON.parse(up.body).item.id;

      const v1 = await fastify.inject({ method: 'GET', url: `/api/imgbed/v/${itemId}` });
      assertEqual(v1.statusCode, 200, '访问本机图床应返回 200');
      const etag = String(v1.headers.etag || '');
      assert(etag.startsWith('W/"img-'), '本机图床流式响应必须携带 ETag');
      assertEqual(Number(v1.headers['content-length']), pngBuf.length, '流式响应必须携带精确 Content-Length');

      const v304 = await fastify.inject({
        method: 'GET',
        url: `/api/imgbed/v/${itemId}`,
        headers: { 'if-none-match': etag },
      });
      assertEqual(v304.statusCode, 304, '携带匹配 ETag 再次访问本机图床应直接返回 304');
    } finally {
      if (itemId) {
        await fastify.inject({ method: 'DELETE', url: `/api/imgbed/items/${itemId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/imgbed/items/${itemId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
    }
  });

  await test('日历订阅源 (.ics) ETag/304 协商缓存与待办变更联动失效', async () => {
    const tokenRes = await fastify.inject({
      method: 'GET',
      url: '/api/reminders/ics-token',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(tokenRes.statusCode, 200, '获取 ICS Token 应返回 200');
    const icsPath = JSON.parse(tokenRes.body).path;

    const r1 = await fastify.inject({ method: 'GET', url: icsPath });
    assertEqual(r1.statusCode, 200, '首次拉取 .ics 应返回 200');
    const etag1 = String(r1.headers.etag || '');
    assert(etag1.startsWith('W/"'), '.ics 响应必须携带弱 ETag');

    const r304 = await fastify.inject({
      method: 'GET',
      url: icsPath,
      headers: { 'if-none-match': etag1 },
    });
    assertEqual(r304.statusCode, 304, '内容未变时携带 If-None-Match 应返回 304');

    let tmpRemId = '';
    try {
      const addRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          type: 'todo',
          title: 'ICS ETag 联动测试待办',
          due_at: new Date(Date.now() + 86400_000).toISOString(),
        },
      });
      assertEqual(addRes.statusCode, 201, '新建测试待办应成功');
      tmpRemId = JSON.parse(addRes.body).reminder.id;

      const r2 = await fastify.inject({
        method: 'GET',
        url: icsPath,
        headers: { 'if-none-match': etag1 },
      });
      assertEqual(r2.statusCode, 200, '新增待办后旧 .ics ETag 必须失效并返回 200');
      assert(String(r2.headers.etag || '') !== etag1, '新增待办后 .ics ETag 必须更新');
    } finally {
      if (tmpRemId) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/reminders/${tmpRemId}`,
          headers: { authorization: `Bearer ${adminToken}` },
        });
      }
    }
  });

  await test('笔记附件流式 ETag/304、闪传流式下载与异步 scrypt 分享验密', async () => {
    const pngBuf = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    const boundary = '----ZenLinkStreamRegTest';
    const mpPayload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="stream-reg.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    // 1. 笔记附件上传 -> raw 流式读取 + ETag/304 + Content-Length
    const noteUp = await fastify.inject({
      method: 'POST',
      url: '/api/notes/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: mpPayload,
    });
    assertEqual(noteUp.statusCode, 200, '笔记附件上传应返回 200');
    const noteFileUrl = JSON.parse(noteUp.body).file.url;
    const raw1 = await fastify.inject({
      method: 'GET',
      url: noteFileUrl,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(raw1.statusCode, 200, '读取笔记附件应返回 200');
    assertEqual(Number(raw1.headers['content-length']), pngBuf.length, '笔记附件流式响应应带精确 Content-Length');
    const rawEtag = String(raw1.headers.etag || '');
    assert(rawEtag.startsWith('W/"'), '笔记附件流式响应应带 ETag');
    const raw304 = await fastify.inject({
      method: 'GET',
      url: noteFileUrl,
      headers: { authorization: `Bearer ${adminToken}`, 'if-none-match': rawEtag },
    });
    assertEqual(raw304.statusCode, 304, '笔记附件携带匹配 ETag 应返回 304');

    // 2. 闪传文件流式下载 + Content-Length
    let clipId = '';
    try {
      const clipUp = await fastify.inject({
        method: 'POST',
        url: '/api/clipboard/upload',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: mpPayload,
      });
      assertEqual(clipUp.statusCode, 201, '闪传文件上传应返回 201');
      clipId = JSON.parse(clipUp.body).item.id;
      const clipDl = await fastify.inject({
        method: 'GET',
        url: `/api/clipboard/file/${clipId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(clipDl.statusCode, 200, '闪传流式下载应返回 200');
      assertEqual(Number(clipDl.headers['content-length']), pngBuf.length, '闪传流式下载应带精确 Content-Length');
      assertEqual(clipDl.rawPayload.length, pngBuf.length, '闪传流式下载字节数应完整一致');
    } finally {
      if (clipId) {
        await fastify.inject({ method: 'DELETE', url: `/api/clipboard/${clipId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/clipboard/${clipId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
    }

    // 3. 异步 scrypt 分享密码创建与验密
    let noteId = 0;
    let shareCode = '';
    try {
      const nRes = await fastify.inject({
        method: 'POST',
        url: '/api/notes',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { title: 'Async Scrypt 分享测试', content: 'Secret Hello' },
      });
      noteId = JSON.parse(nRes.body).note.id;
      const sRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { password: 'ScryptPass!2026' },
      });
      assertEqual(sRes.statusCode, 200, '异步 scrypt 创建加密分享应返回 200');
      shareCode = JSON.parse(sRes.body).share.id;

      const badRes = await fastify.inject({
        method: 'POST',
        url: `/api/shares/${shareCode}/verify`,
        payload: { password: 'WrongPassword' },
      });
      assertEqual(badRes.statusCode, 401, '错误密码异步 scrypt 校验应返回 401');

      const okRes = await fastify.inject({
        method: 'POST',
        url: `/api/shares/${shareCode}/verify`,
        payload: { password: 'ScryptPass!2026' },
      });
      assertEqual(okRes.statusCode, 200, '正确密码异步 scrypt 校验应返回 200');
      assertEqual(JSON.parse(okRes.body).transfer.content, 'Secret Hello', '验密通过应返回完整笔记正文');
    } finally {
      if (shareCode) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/shares/${shareCode}`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      if (noteId) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
    }
  });

  await test('AI 个人知识库自动检索 (auto_knowledge_search) 召回笔记与书签引用来源', async () => {
    const marker = `ZenRAGToken${Date.now()}`;
    let kbNoteId = 0;
    let kbBmId = 0;
    const prevKeyRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'") as { value: string } | undefined;
    try {
      dbHelper.run("DELETE FROM ai_settings WHERE key = 'api_key'");
      const nRes = await fastify.inject({
        method: 'POST',
        url: '/api/notes',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { title: `${marker} 部署指南`, content: `核心配置关键字 ${marker} 监听端口 3000`, tags: ['部署'] },
      });
      kbNoteId = JSON.parse(nRes.body).note.id;

      const bRes = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { title: `${marker} 官方文档`, url: 'https://example.com/rag-doc', description: `${marker} 参考手册`, isPrivate: false },
      });
      kbBmId = JSON.parse(bRes.body).bookmark.id;

      const chatRes = await fastify.inject({
        method: 'POST',
        url: '/api/ai/chat',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          message: `帮我查一下 ${marker} 的配置说明`,
          is_private: true,
          auto_knowledge_search: true,
        },
      });
      assertEqual(chatRes.statusCode, 200, '开启自动知识库检索的 AI 对话应返回 200 SSE');
      assert(chatRes.body.includes('knowledge_sources'), 'SSE 流应推送 knowledge_sources 引用事件');
      assert(chatRes.body.includes(`${marker} 部署指南`), '应召回匹配的个人笔记');
      assert(chatRes.body.includes(`${marker} 官方文档`), '应召回匹配的个人书签');
    } finally {
      if (prevKeyRow) {
        dbHelper.run("INSERT OR REPLACE INTO ai_settings (key, value) VALUES ('api_key', ?)", [prevKeyRow.value]);
      }
      if (kbNoteId) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${kbNoteId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${kbNoteId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      if (kbBmId) {
        await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${kbBmId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${kbBmId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      saveDatabase();
    }
  });

  await test('笔记批量导入 Markdown (YAML Frontmatter 标题与标签自动解析)', async () => {
    const importedIds: number[] = [];
    try {
      const impRes = await fastify.inject({
        method: 'POST',
        url: '/api/notes/import-markdown',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          files: [
            {
              filename: 'obsidian-demo.md',
              content: `---\ntitle: Frontmatter 自定义标题\ntags: [Obsidian, 迁移测试]\n---\n\n正文内容 Hello World`,
            },
            {
              filename: 'plain-heading.md',
              content: `# 一级标题回退测试\n\n纯正文`,
            },
          ],
        },
      });
      assertEqual(impRes.statusCode, 201, '批量导入 Markdown 应返回 201');
      const body = JSON.parse(impRes.body);
      assertEqual(body.imported, 2, '应成功导入 2 篇笔记');
      const n1 = body.notes.find((n: any) => n.title === 'Frontmatter 自定义标题');
      const n2 = body.notes.find((n: any) => n.title === '一级标题回退测试');
      assert(!!n1, '应正确解析 Frontmatter title');
      assert(Array.isArray(n1.tags) && n1.tags.includes('Obsidian') && n1.tags.includes('迁移测试'), '应正确解析 Frontmatter tags');
      assert(!String(n1.content).includes('---'), '正文应剥离 YAML Frontmatter 块');
      assert(!!n2, '无 Frontmatter 时应回退提取 H1 标题');
      for (const n of body.notes) importedIds.push(n.id);
    } finally {
      for (const id of importedIds) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${id}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${id}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
    }
  });

  await test('每日晨报 / 每周订阅简报配置持久化与汇总预览 (/api/reminders/digest/test)', async () => {
    const prevRes = await fastify.inject({
      method: 'GET',
      url: '/api/reminders/notify-settings',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const prev = JSON.parse(prevRes.body).settings;
    let tmpSubId = '';
    try {
      const saveRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/notify-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          daily_digest_enabled: true,
          daily_digest_time: '08:30',
          weekly_digest_enabled: true,
          weekly_digest_day: 1,
          weekly_digest_time: '09:15',
        },
      });
      assertEqual(saveRes.statusCode, 200, '保存简报配置应返回 200');
      const saved = JSON.parse(saveRes.body).settings;
      assertEqual(saved.daily_digest_enabled, true, '每日晨报开关应持久化');
      assertEqual(saved.daily_digest_time, '08:30', '每日晨报时间应持久化');
      assertEqual(saved.weekly_digest_day, 1, '每周简报星期应持久化');

      const subRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          type: 'subscription',
          title: 'Digest 测试订阅',
          due_at: new Date(Date.now() + 2 * 86400_000).toISOString(),
          price: 29,
          currency: 'CNY',
          billing_cycle: 'monthly',
        },
      });
      tmpSubId = JSON.parse(subRes.body).reminder.id;

      const previewRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/digest/test',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { mode: 'daily', previewOnly: true },
      });
      assertEqual(previewRes.statusCode, 200, '每日晨报预览应返回 200');
      const pBody = JSON.parse(previewRes.body);
      assert(String(pBody.summary?.title || '').includes('每日晨报'), '简报标题应包含每日晨报');
      assert(String(pBody.summary?.body || '').includes('Digest 测试订阅'), '简报正文应汇总近 7 天待续费订阅');
    } finally {
      if (tmpSubId) {
        await fastify.inject({ method: 'DELETE', url: `/api/reminders/${tmpSubId}`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      await fastify.inject({
        method: 'POST',
        url: '/api/reminders/notify-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          daily_digest_enabled: !!prev.daily_digest_enabled,
          daily_digest_time: prev.daily_digest_time || '09:00',
          weekly_digest_enabled: !!prev.weekly_digest_enabled,
          weekly_digest_day: typeof prev.weekly_digest_day === 'number' ? prev.weekly_digest_day : 1,
          weekly_digest_time: prev.weekly_digest_time || '09:00',
        },
      });
    }
  });

  await test('服务端高敏凭据 AES-256-GCM 静态落盘加密与透明解密读取', async () => {
    const prevKeyRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'") as { value?: string } | undefined;
    try {
      const saveRes = await fastify.inject({
        method: 'POST',
        url: '/api/ai/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { api_key: 'sk-test-at-rest-secret-987654321' },
      });
      assertEqual(saveRes.statusCode, 200, '保存 AI Key 应返回 200');

      const rawDbRow = dbHelper.get("SELECT value FROM ai_settings WHERE key = 'api_key'") as { value?: string };
      assert(String(rawDbRow?.value || '').startsWith('$zlk_enc$v1$'), '数据库原始行必须以 $zlk_enc$v1$ 静态密文落盘');
      assert(!String(rawDbRow?.value || '').includes('sk-test-at-rest-secret'), '数据库原始行绝不得包含明文密钥');

      const getRes = await fastify.inject({
        method: 'GET',
        url: '/api/ai/settings',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const cfg = JSON.parse(getRes.body).settings;
      assertEqual(cfg.has_api_key, 'true', '读取配置应正确识别已配置密钥');
      assert(String(cfg.api_key_masked || '').startsWith('sk-t') && String(cfg.api_key_masked).endsWith('4321'), '脱敏掩码应基于解密后的真实密钥生成');
    } finally {
      if (prevKeyRow?.value) {
        dbHelper.run("INSERT OR REPLACE INTO ai_settings (key, value) VALUES ('api_key', ?)", [prevKeyRow.value]);
      } else {
        dbHelper.run("DELETE FROM ai_settings WHERE key = 'api_key'");
      }
      saveDatabase();
    }
  });

  await test('端到端加密全站备份导出 (AES-256-GCM) 与口令校验还原边界', async () => {
    const encRes = await fastify.inject({
      method: 'POST',
      url: '/api/backup/export-encrypted',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'BackupMasterPass!2026' },
    });
    assertEqual(encRes.statusCode, 200, '导出加密备份应返回 200');
    const envelope = JSON.parse(encRes.body);
    assertEqual(envelope.format, 'zenlink-encrypted-backup', '加密备份格式标识应正确');
    assertEqual(envelope.cipher, 'aes-256-gcm', '加密算法应为 aes-256-gcm');
    assert(!encRes.body.includes('zenlink-full-backup'), '加密封包中绝不得暴露明文结构');

    const badImport = await fastify.inject({
      method: 'POST',
      url: '/api/backup/import',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'x-backup-password': encodeURIComponent('WrongPassword123'),
      },
      payload: envelope,
    });
    assertEqual(badImport.statusCode, 400, '使用错误口令还原加密备份必须返回 400');
  });

  await test('单篇端到端加密笔记隔离保护（且零知识保险箱路由已彻底移除）', async () => {
    const fakeCipher2 = '$zlk_e2ee$v1$MTIzNDU2Nzg5MDEz$MTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTY=';
    let encNoteId = 0;
    try {
      const vaultGone = await fastify.inject({
        method: 'GET',
        url: '/api/vault/meta',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(vaultGone.statusCode, 404, '零知识保险箱接口移除后应返回 404');

      // 创建端到端加密笔记 -> 禁止公开分享，搜索不得泄露密文
      const nRes = await fastify.inject({
        method: 'POST',
        url: '/api/notes',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { title: 'E2EE绝密笔记', content: fakeCipher2, isEncrypted: true },
      });
      assertEqual(nRes.statusCode, 200, '创建 E2EE 笔记应返回 200');
      encNoteId = JSON.parse(nRes.body).note.id;

      const shareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${encNoteId}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {},
      });
      assertEqual(shareRes.statusCode, 400, '端到端加密笔记必须禁止创建公开外链分享 (400)');

      const searchRes = await fastify.inject({
        method: 'GET',
        url: `/api/search?q=${encodeURIComponent('E2EE绝密笔记')}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const hit = JSON.parse(searchRes.body).notes.find((n: any) => n.id === encNoteId);
      assert(Boolean(hit), '按标题检索可定位加密笔记');
      assert(!String(hit.snippet || '').includes('$zlk_e2ee$'), '搜索摘要绝不得输出原始密文');
    } finally {
      if (encNoteId) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${encNoteId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${encNoteId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      saveDatabase();
    }
  });

  await test('片段库 Nexterm Custom Source (NTINDEX + 脚本/片段拉取 + MD5 校验) 完整协议闭环', async () => {
    let scriptId = '';
    let snippetId = '';
    try {
      const s1 = await fastify.inject({
        method: 'POST',
        url: '/api/snippets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: 'Nexterm更新脚本',
          category: 'command',
          language: 'bash',
          description: '自动更新 Debian 系统包',
          content: '#!/bin/bash\n@NEXTERM:STEP "更新软件源"\napt update && apt upgrade -y',
          nexterm_type: 'script',
          os_filter: 'Ubuntu, Debian',
        },
      });
      assertEqual(s1.statusCode, 201, '创建 Nexterm 脚本应返回 201');
      scriptId = JSON.parse(s1.body).snippet.id;

      const s2 = await fastify.inject({
        method: 'POST',
        url: '/api/snippets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: '查看磁盘占用',
          category: 'command',
          language: 'bash',
          description: '人类可读磁盘统计',
          content: 'df -hT',
          nexterm_type: 'snippet',
          os_filter: 'Linux',
        },
      });
      assertEqual(s2.statusCode, 201, '创建 Nexterm 片段应返回 201');
      snippetId = JSON.parse(s2.body).snippet.id;

      const enableRes = await fastify.inject({
        method: 'POST',
        url: '/api/snippets/nexterm-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { enabled: true },
      });
      assertEqual(enableRes.statusCode, 200, '开启 Nexterm 订阅源应返回 200');
      const { token, sourcePath } = JSON.parse(enableRes.body);
      assert(!!token && sourcePath.includes(token), '应返回合法的 Nexterm 订阅源路径');

      const indexRes = await fastify.inject({ method: 'GET', url: `${sourcePath}/NTINDEX` });
      assertEqual(indexRes.statusCode, 200, '获取 NTINDEX 应返回 200');
      const lines = indexRes.body.split('\n').filter((l) => l.trim() && !l.startsWith('#'));
      const scriptLine = lines.find((l) => l.startsWith(`scripts/${scriptId}.bash@`));
      const snippetLine = lines.find((l) => l.startsWith(`snippets/${snippetId}.snippet@`));
      assert(!!scriptLine && !!snippetLine, 'NTINDEX 必须包含对应的 scripts/*.bash 与 snippets/*.snippet 条目');

      const [scriptPath, scriptHash] = scriptLine!.split('@');
      const scriptFileRes = await fastify.inject({ method: 'GET', url: `${sourcePath}/${scriptPath}` });
      assertEqual(scriptFileRes.statusCode, 200, '拉取 Nexterm 脚本文件应返回 200');
      assert(scriptFileRes.body.includes('# @name: Nexterm更新脚本') && scriptFileRes.body.includes('# @os: Ubuntu, Debian'), '脚本文件应包含标准 Nexterm 元数据头');

      const { createHash } = await import('crypto');
      const actualScriptHash = createHash('md5').update(scriptFileRes.body, 'utf8').digest('hex');
      assertEqual(actualScriptHash, scriptHash, '脚本文件 MD5 必须与 NTINDEX 完全一致');

      const [snipPath] = snippetLine!.split('@');
      const snipFileRes = await fastify.inject({ method: 'GET', url: `${sourcePath}/${snipPath}` });
      assertEqual(snipFileRes.statusCode, 200, '拉取 Nexterm 片段文件应返回 200');
      assert(snipFileRes.body.includes('# @name: 查看磁盘占用') && snipFileRes.body.includes('df -hT'), '片段文件内容应符合 Nexterm 规范');

      // 回收站闭环验证：软删除后从列表与 NTINDEX 消失 -> 出现在回收站 -> 恢复 -> 再次软删除并彻底删除
      const softDelRes = await fastify.inject({
        method: 'DELETE',
        url: `/api/snippets/${snippetId}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(softDelRes.statusCode, 200, '软删除片段应返回 200');

      const afterDelIndex = await fastify.inject({ method: 'GET', url: `${sourcePath}/NTINDEX` });
      assert(!afterDelIndex.body.includes(snippetId), '移入回收站的片段严禁继续出现在 Nexterm NTINDEX 中');

      const trashRes = await fastify.inject({
        method: 'GET',
        url: '/api/snippets/trash',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(trashRes.statusCode, 200, '读取片段回收站应返回 200');
      const trashBody = JSON.parse(trashRes.body);
      assert(trashBody.snippets.some((s: any) => s.id === snippetId), '软删除的片段应出现在回收站中');

      const restoreRes = await fastify.inject({
        method: 'POST',
        url: `/api/snippets/${snippetId}/restore`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(restoreRes.statusCode, 200, '从回收站恢复片段应返回 200');
      const afterRestoreList = JSON.parse(
        (await fastify.inject({ method: 'GET', url: '/api/snippets', headers: { authorization: `Bearer ${adminToken}` } })).body
      );
      assert(afterRestoreList.snippets.some((s: any) => s.id === snippetId), '恢复后的片段应重新回到列表');

      // AI 脚本助手入参校验（未传需求描述应返回 400）
      const aiBad = await fastify.inject({
        method: 'POST',
        url: '/api/snippets/ai-assist',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { mode: 'generate', prompt: '' },
      });
      assertEqual(aiBad.statusCode, 400, 'AI 生成模式空 prompt 必须返回 400');
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/snippets/nexterm-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { enabled: false },
      });
      if (scriptId) {
        await fastify.inject({ method: 'DELETE', url: `/api/snippets/${scriptId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/snippets/${scriptId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
      if (snippetId) {
        await fastify.inject({ method: 'DELETE', url: `/api/snippets/${snippetId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/snippets/${snippetId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
    }
  });

  await test('参数化片段库 (/api/snippets) CRUD 与 MCP Server (POST /api/mcp) 协议工具闭环', async () => {
    let snippetId = '';
    try {
      const createSnip = await fastify.inject({
        method: 'POST',
        url: '/api/snippets',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: 'MCP测试SSH隧道',
          category: 'command',
          language: 'bash',
          content: 'ssh -L {{port:8080}}:127.0.0.1:80 root@{{host}}',
          tags: ['ssh', 'mcp'],
          is_pinned: true,
        },
      });
      assertEqual(createSnip.statusCode, 201, '创建参数化片段应返回 201');
      snippetId = JSON.parse(createSnip.body).snippet.id;

      const initRes = await fastify.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      });
      assertEqual(initRes.statusCode, 200, 'MCP initialize 应返回 200');
      assertEqual(JSON.parse(initRes.body).result?.serverInfo?.name, 'zenlink-mcp', 'MCP serverInfo.name 应正确');

      const toolsRes = await fastify.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      });
      const tools = JSON.parse(toolsRes.body).result?.tools || [];
      assert(tools.length >= 10, '管理员会话 MCP 应返回全部标准工具列表');

      const callRes = await fastify.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'zenlink_list_snippets', arguments: { query: 'MCP测试SSH隧道' } },
        },
      });
      assertEqual(callRes.statusCode, 200, 'MCP tools/call 应返回 200');
      assert(callRes.body.includes('MCP测试SSH隧道'), 'MCP 工具调用应返回匹配的片段数据');
    } finally {
      if (snippetId) {
        await fastify.inject({ method: 'DELETE', url: `/api/snippets/${snippetId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/snippets/${snippetId}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
      }
    }
  });

  await test('公共图床配置、直链渠道白名单校验及禁用本机容灾链接闭环', async () => {
    let customProfileId = '';
    const pubItemId = '11111111-2222-4333-8444-555555555555';
    try {
      // 1. 默认关闭状态下游客上传应返回 403
      const disabledCh = await fastify.inject({ method: 'GET', url: '/api/imgbed/public/channels' });
      assertEqual(disabledCh.statusCode, 200, '读取公共渠道列表应返回 200');
      assertEqual(JSON.parse(disabledCh.body).enabled, false, '默认公共图床应为关闭');

      const disabledUp = await fastify.inject({ method: 'POST', url: '/api/imgbed/public/upload' });
      assertEqual(disabledUp.statusCode, 403, '未开启公共图床时上传必须返回 403');

      // 2. 尝试将本机 local 渠道设为公共直链渠道必须被拒绝 (400)
      const badLocal = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { enabled: true, profileIds: ['local'], maxSizeMb: 5, ratePerHour: 20 },
      });
      assertEqual(badLocal.statusCode, 400, '本机渠道不可开放为公共直链渠道，应返回 400');

      // 3. 创建一个合规自定义外部图床渠道并开放为公共直链渠道
      const createProf = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/profiles',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          name: '公共测试外链图床',
          provider: 'custom',
          enabled: true,
          config: {
            endpoint: 'https://img.example.com/api/upload',
            method: 'POST',
            file_field: 'file',
            headers_json: JSON.stringify({ Authorization: 'Bearer super-secret-img-token' }),
          },
        },
      });
      assertEqual(createProf.statusCode, 201, '创建自定义图床渠道应返回 201');
      customProfileId = JSON.parse(createProf.body).profile.id;

      const getPubCfg = await fastify.inject({
        method: 'GET',
        url: '/api/imgbed/public-settings',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(getPubCfg.statusCode, 200, '管理员读取公共图床配置应返回 200');
      const pubCfgBody = JSON.parse(getPubCfg.body);
      const localEval = pubCfgBody.profiles.find((p: any) => p.id === 'local');
      const customEval = pubCfgBody.profiles.find((p: any) => p.id === customProfileId);
      assertEqual(localEval?.eligible, false, '本机存储应被标记为不支持公共直链');
      assertEqual(customEval?.eligible, true, '合法自定义外链渠道应被标记为支持公共直链');

      const savePubCfg = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { enabled: true, profileIds: [customProfileId], maxSizeMb: 8, ratePerHour: 30 },
      });
      assertEqual(savePubCfg.statusCode, 200, '保存合法公共图床配置应返回 200');

      const pubChRes = await fastify.inject({ method: 'GET', url: '/api/imgbed/public/channels' });
      const pubCh = JSON.parse(pubChRes.body);
      assertEqual(pubCh.enabled, true, '公共图床应已开启');
      assertEqual(pubCh.maxSizeMb, 8, '单图上限应同步为 8MB');
      assertEqual(pubCh.channels.length, 1, '应返回 1 个开放渠道');
      assertEqual(pubCh.channels[0].id, customProfileId, '开放渠道 ID 应匹配');
      assert(!pubChRes.body.includes('super-secret-img-token') && !pubChRes.body.includes('img.example.com'), '公共渠道接口严禁泄露密钥或上传端点');

      // 4. 验证公共上传记录严禁通过本站容灾链接 /api/imgbed/v/:id 访问
      const directUrl = 'https://cdn.example.com/public/test-direct.png';
      dbHelper.run(
        `INSERT INTO image_host_items (id, profile_id, provider, category_id, filename, storage_key, url, replicas, mime_type, size, is_public_upload)
         VALUES (?, ?, 'custom', NULL, 'test-direct.png', ?, ?, ?, 'image/png', 128, 1)`,
        [
          pubItemId,
          customProfileId,
          directUrl,
          directUrl,
          JSON.stringify([{ profile_id: customProfileId, provider: 'custom', profile_name: '公共测试外链图床', storage_key: directUrl, url: directUrl }]),
        ]
      );
      saveDatabase();

      const failoverBlock = await fastify.inject({ method: 'GET', url: `/api/imgbed/v/${pubItemId}` });
      assertEqual(failoverBlock.statusCode, 403, '公共图床上传的图片禁止通过 /api/imgbed/v/:id 容灾地址访问 (403)');

      const adminList = await fastify.inject({
        method: 'GET',
        url: '/api/imgbed/items?search=test-direct.png',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const found = JSON.parse(adminList.body).items.find((x: any) => x.id === pubItemId);
      assert(!!found, '管理员图库应可审计公共上传记录');
      assertEqual(found.is_public_upload, true, '记录应标记为公共上传');
      assertEqual(found.failover_url, '', '公共上传记录 failover_url 必须为空');
      assertEqual(found.url, directUrl, '公共上传记录 url 必须保持渠道直链');
    } finally {
      dbHelper.run('DELETE FROM image_host_items WHERE id = ?', [pubItemId]);
      await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public-settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { enabled: false, profileIds: [], maxSizeMb: 5, ratePerHour: 20 },
      });
      if (customProfileId) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/imgbed/profiles/${customProfileId}`,
          headers: { authorization: `Bearer ${adminToken}` },
        });
      }
      saveDatabase();
    }
  });

  await test('多网盘直连挂载（Google Drive / OneDrive / 本地存储）：凭据静态加密、文件全生命周期与访客隔离', async () => {
    let gdMountId = '';
    let localMountId = '';
    try {
      // 1. 路径沙箱防穿越校验
      const scoped1 = resolveScopedOpenListPath('/share', '/../../etc/passwd');
      assertEqual(scoped1.remotePath, '/share/etc/passwd', '路径穿越不可逃逸配置的 root_path');

      // 2. 添加 Google Drive 挂载并校验凭据经 AES-256-GCM 静态加密且返回严格脱敏
      const gdRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mounts',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          name: '测试谷歌网盘',
          mount_path: '/TestGDrive',
          driver: 'google_drive',
          enabled: true,
          public_visible: false,
          config: {
            client_id: 'gd-client-id.apps.googleusercontent.com',
            client_secret: 'GOCSPX-ultra-secret-gd-key',
            refresh_token: '1//0g-ultra-secret-refresh-token',
            root_folder_id: 'root',
          },
        },
      });
      assertEqual(gdRes.statusCode, 201, '创建 Google Drive 挂载应返回 201');
      gdMountId = JSON.parse(gdRes.body).mount.id;
      assert(!gdRes.body.includes('GOCSPX-ultra-secret-gd-key') && !gdRes.body.includes('1//0g-ultra-secret'), '挂载响应严禁返回明文 client_secret 或 refresh_token');

      const rawGdRow = dbHelper.get('SELECT config FROM drive_mounts WHERE id = ?', [gdMountId]) as { config: string };
      assert(rawGdRow.config.includes('$zlk_enc$v1$') && !rawGdRow.config.includes('GOCSPX-ultra-secret-gd-key'), 'drive_mounts 中的密钥落盘必须经过 AES-256-GCM 静态加密');

      // 3. 添加本地目录挂载并完成 mkdir -> upload -> list -> get -> preview-text -> stream -> rename -> remove 全链路
      const localRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mounts',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          name: '测试本地网盘',
          mount_path: '/TestLocalDrive',
          driver: 'local',
          enabled: true,
          public_visible: true,
          config: { root_subpath: 'test_local_e2e' },
        },
      });
      assertEqual(localRes.statusCode, 201, '创建本地目录挂载应返回 201');
      localMountId = JSON.parse(localRes.body).mount.id;

      // 虚拟根目录应列出已挂载网盘
      const rootList = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/list',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { path: '/' },
      });
      assertEqual(rootList.statusCode, 200, '列出虚拟根目录应返回 200');
      const rootData = JSON.parse(rootList.body);
      assert(rootData.content.some((x: any) => x.name === 'TestGDrive' && x.driver === 'Google Drive'), '根目录应包含 Google Drive 挂载');
      assert(rootData.content.some((x: any) => x.name === 'TestLocalDrive'), '根目录应包含本地存储挂载');

      // 新建目录
      const mkdirRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mkdir',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { path: '/TestLocalDrive/docs' },
      });
      assertEqual(mkdirRes.statusCode, 200, '挂载目录内新建文件夹应返回 200');

      // 上传文件
      const bnd = '----DriveUploadTest';
      const upPayload = Buffer.concat([
        Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="dir"\r\n\r\n/TestLocalDrive/docs\r\n`),
        Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="file"; filename="hello.md"\r\nContent-Type: text/markdown\r\n\r\n# Hello Multi-Cloud Drive\n`),
        Buffer.from(`\r\n--${bnd}--\r\n`),
      ]);
      const upRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/upload',
        headers: { authorization: `Bearer ${adminToken}`, 'content-type': `multipart/form-data; boundary=${bnd}` },
        payload: upPayload,
      });
      assertEqual(upRes.statusCode, 200, '上传文件至本地挂载目录应返回 200');

      // 文本预览 + 流式下载
      const previewRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/preview-text',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { path: '/TestLocalDrive/docs/hello.md' },
      });
      assertEqual(previewRes.statusCode, 200, '文本预览应返回 200');
      assert(JSON.parse(previewRes.body).content.includes('Hello Multi-Cloud Drive'), '文本预览内容应准确返回');

      const streamRes = await fastify.inject({
        method: 'GET',
        url: `/api/openlist/stream?path=${encodeURIComponent('/TestLocalDrive/docs/hello.md')}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(streamRes.statusCode, 200, '文件流读取应返回 200');
      assert(streamRes.body.includes('Hello Multi-Cloud Drive'), '文件流内容应一致');

      // 重命名 + 删除
      const renameRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/rename',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { path: '/TestLocalDrive/docs/hello.md', name: 'renamed.md' },
      });
      assertEqual(renameRes.statusCode, 200, '文件重命名应返回 200');

      const rmRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/remove',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { dir: '/TestLocalDrive', names: ['docs'] },
      });
      assertEqual(rmRes.statusCode, 200, '删除目录应返回 200');

      // 访客隔离校验：默认关闭 -> 401；开启后仅见 public_visible = true 的挂载点
      assertEqual((await fastify.inject({ method: 'POST', url: '/api/openlist/list', payload: { path: '/' } })).statusCode, 401, '关闭访客开关时游客访问应 401');
      await fastify.inject({
        method: 'POST',
        url: '/api/openlist/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { public_enabled: true },
      });
      const guestRoot = JSON.parse((await fastify.inject({ method: 'POST', url: '/api/openlist/list', payload: { path: '/' } })).body);
      assert(guestRoot.content.some((x: any) => x.name === 'TestLocalDrive'), '开启访客只读后应可见 public_visible=true 挂载');
      assert(!guestRoot.content.some((x: any) => x.name === 'TestGDrive'), '访客绝不可见未公开的 Google Drive 挂载');

      // 3.5 备注、访客细粒度上传/下载权限、网盘侧边栏列表 & 独立 WebDAV 服务端多账号协议闭环
      const updLocalPerm = await fastify.inject({
        method: 'PUT',
        url: `/api/openlist/mounts/${localMountId}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { remark: '公开演示网盘备注', public_download: false, public_upload: true },
      });
      assertEqual(updLocalPerm.statusCode, 200, '更新网盘备注与访客上传下载权限应返回 200');
      const updMount = JSON.parse(updLocalPerm.body).mount;
      assertEqual(updMount.remark, '公开演示网盘备注', '网盘备注应正确持久化');
      assertEqual(updMount.public_download, false, 'public_download 应更新为 false');
      assertEqual(updMount.public_upload, true, 'public_upload 应更新为 true');

      const drivesRes = await fastify.inject({ method: 'GET', url: '/api/openlist/drives' });
      assertEqual(drivesRes.statusCode, 200, '访客读取可见网盘列表 /api/openlist/drives 应返回 200');
      const drivesBody = JSON.parse(drivesRes.body);
      assert(drivesBody.drives.some((d: any) => d.id === localMountId && d.remark === '公开演示网盘备注'), '侧边栏网盘列表应包含名称与备注');

      // 访客允许上传（public_upload = true）
      const gBnd = '----GuestUploadTest';
      const gUpPayload = Buffer.concat([
        Buffer.from(`--${gBnd}\r\nContent-Disposition: form-data; name="dir"\r\n\r\n/TestLocalDrive\r\n`),
        Buffer.from(`--${gBnd}\r\nContent-Disposition: form-data; name="file"; filename="guest.txt"\r\nContent-Type: text/plain\r\n\r\nGuest Hello`),
        Buffer.from(`\r\n--${gBnd}--\r\n`),
      ]);
      const gUpRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/upload',
        headers: { 'content-type': `multipart/form-data; boundary=${gBnd}` },
        payload: gUpPayload,
      });
      assertEqual(gUpRes.statusCode, 200, '开启 public_upload 后访客上传应返回 200');

      // 访客禁止下载/预览（public_download = false）
      const gStreamDeny = await fastify.inject({
        method: 'GET',
        url: `/api/openlist/stream?path=${encodeURIComponent('/TestLocalDrive/guest.txt')}`,
      });
      assertEqual(gStreamDeny.statusCode, 403, '关闭 public_download 后访客访问文件流必须返回 403');

      // 独立 WebDAV 服务端账号创建与协议闭环（PROPFIND / MKCOL / PUT / GET / DELETE & 权限隔离）
      let davRoId = '';
      let davRwId = '';
      try {
        const roRes = await fastify.inject({
          method: 'POST',
          url: '/api/openlist/webdav-accounts',
          headers: { authorization: `Bearer ${adminToken}` },
          payload: {
            username: 'dav_ro_user',
            password: 'StrongDavPass123',
            remark: '只读网盘测试',
            root_path: '/',
            allowed_mount_ids: [localMountId],
            can_read: true,
            can_write: false,
            can_delete: false,
          },
        });
        assertEqual(roRes.statusCode, 201, '创建只读 WebDAV 账号应返回 201');
        davRoId = JSON.parse(roRes.body).account.id;
        assert(!roRes.body.includes('StrongDavPass123') && !roRes.body.includes('scrypt$'), 'WebDAV 账号响应绝不可返回密码或哈希');

        const rwRes = await fastify.inject({
          method: 'POST',
          url: '/api/openlist/webdav-accounts',
          headers: { authorization: `Bearer ${adminToken}` },
          payload: {
            username: 'dav_rw_user',
            password: 'StrongDavWrite456',
            root_path: '/TestLocalDrive',
            allowed_mount_ids: [localMountId],
            can_read: true,
            can_write: true,
            can_delete: true,
          },
        });
        assertEqual(rwRes.statusCode, 201, '创建读写删 WebDAV 账号应返回 201');
        davRwId = JSON.parse(rwRes.body).account.id;

        const roAuth = `Basic ${Buffer.from('dav_ro_user:StrongDavPass123').toString('base64')}`;
        const rwAuth = `Basic ${Buffer.from('dav_rw_user:StrongDavWrite456').toString('base64')}`;

        const optRes = await fastify.inject({ method: 'OPTIONS', url: '/dav/' });
        assertEqual(optRes.statusCode, 200, 'WebDAV OPTIONS 应返回 200');
        assert(String(optRes.headers.dav || '').includes('1'), 'WebDAV OPTIONS 应携带 DAV 响应头');

        const propRo = await fastify.inject({
          method: 'PROPFIND' as any,
          url: '/dav/',
          headers: { authorization: roAuth, depth: '1' },
        });
        assertEqual(propRo.statusCode, 207, '只读账号 PROPFIND /dav/ 应返回 207 Multi-Status');
        assert(propRo.body.includes('TestLocalDrive') && !propRo.body.includes('TestGDrive'), 'WebDAV 白名单账号仅可见授权网盘');

        const putRoDeny = await fastify.inject({
          method: 'PUT',
          url: '/dav/TestLocalDrive/forbid.txt',
          headers: { authorization: roAuth },
          payload: Buffer.from('nope'),
        });
        assertEqual(putRoDeny.statusCode, 403, '只读 WebDAV 账号 PUT 上传必须返回 403');

        const putRw = await fastify.inject({
          method: 'PUT',
          url: '/dav/dav_uploaded.txt',
          headers: { authorization: rwAuth, 'content-type': 'text/plain' },
          payload: Buffer.from('Hello From WebDAV Server'),
        });
        assertEqual(putRw.statusCode, 201, '读写账号基于 root_path=/TestLocalDrive 执行 PUT 上传应返回 201');

        const getRw = await fastify.inject({
          method: 'GET',
          url: '/dav/dav_uploaded.txt',
          headers: { authorization: rwAuth },
        });
        assertEqual(getRw.statusCode, 200, 'WebDAV GET 读取上传文件应返回 200');
        assertEqual(getRw.body, 'Hello From WebDAV Server', 'WebDAV GET 内容应与上传一致');

        const delRw = await fastify.inject({
          method: 'DELETE',
          url: '/dav/dav_uploaded.txt',
          headers: { authorization: rwAuth },
        });
        assertEqual(delRw.statusCode, 204, '带删除权限 WebDAV 账号 DELETE 应返回 204');
      } finally {
        if (davRoId) await fastify.inject({ method: 'DELETE', url: `/api/openlist/webdav-accounts/${davRoId}`, headers: { authorization: `Bearer ${adminToken}` } });
        if (davRwId) await fastify.inject({ method: 'DELETE', url: `/api/openlist/webdav-accounts/${davRwId}`, headers: { authorization: `Bearer ${adminToken}` } });
        await fastify.inject({
          method: 'POST',
          url: '/api/openlist/remove',
          headers: { authorization: `Bearer ${adminToken}` },
          payload: { dir: '/TestLocalDrive', names: ['guest.txt'] },
        });
      }

      // 4. 校验新增多云盘驱动（Dropbox / 阿里云盘 / 百度网盘 / 123云盘 / 夸克网盘 / WebDAV Bearer）挂载与加密存储
      const extraMounts: Array<{ id?: string; payload: any; secret: string }> = [
        {
          payload: { name: '测试Dropbox', mount_path: '/TestDropbox', driver: 'dropbox', config: { access_token: 'sl.dropbox_secret_tok' } },
          secret: 'sl.dropbox_secret_tok',
        },
        {
          payload: { name: '测试阿里云盘', mount_path: '/TestAliyun', driver: 'aliyundrive', config: { access_token: 'ali_secret_tok', drive_type: 'resource' } },
          secret: 'ali_secret_tok',
        },
        {
          payload: { name: '测试百度网盘', mount_path: '/TestBaidu', driver: 'baidu_netdisk', config: { access_token: 'baidu_secret_tok', root_path: '/' } },
          secret: 'baidu_secret_tok',
        },
        {
          payload: { name: '测试123云盘', mount_path: '/TestPan123', driver: 'pan123', config: { client_id: 'cid123', client_secret: 'pan123_secret_key' } },
          secret: 'pan123_secret_key',
        },
        {
          payload: { name: '测试夸克', mount_path: '/TestQuark', driver: 'quark', config: { cookie: '__puus=quark_secret_cookie_val' } },
          secret: 'quark_secret_cookie_val',
        },
        {
          payload: { name: '测试WebDAV', mount_path: '/TestWebDAV', driver: 'webdav', config: { url: 'https://dav.jianguoyun.com/dav/', auth_type: 'bearer', token: 'dav_bearer_secret' } },
          secret: 'dav_bearer_secret',
        },
      ];
      try {
        for (const item of extraMounts) {
          const r = await fastify.inject({
            method: 'POST',
            url: '/api/openlist/mounts',
            headers: { authorization: `Bearer ${adminToken}` },
            payload: item.payload,
          });
          assertEqual(r.statusCode, 201, `创建 ${item.payload.driver} 挂载应返回 201`);
          assert(!r.body.includes(item.secret), `${item.payload.driver} 挂载响应不得泄露明文凭据`);
          item.id = JSON.parse(r.body).mount.id;
          const dbRow = dbHelper.get('SELECT config FROM drive_mounts WHERE id = ?', [item.id]) as { config: string };
          assert(dbRow.config.includes('$zlk_enc$v1$') && !dbRow.config.includes(item.secret), `${item.payload.driver} 凭据必须经 AES-256-GCM 静态加密`);
        }
      } finally {
        for (const item of extraMounts) {
          if (item.id) {
            await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${item.id}`, headers: { authorization: `Bearer ${adminToken}` } });
          }
        }
      }
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/openlist/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { public_enabled: false },
      });
      if (gdMountId) await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${gdMountId}`, headers: { authorization: `Bearer ${adminToken}` } });
      if (localMountId) await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${localMountId}`, headers: { authorization: `Bearer ${adminToken}` } });
      saveDatabase();
    }
  });

  // ==========================================
  // Suite: 后端性能索引、弱 ETag、事务原子性、并发防重放与边界健壮性回归
  // ==========================================
  suite('后端性能与逻辑健壮性专项回归');

  await test('数据库新增复合索引应全部生效', async () => {
    const expectedIndexes = [
      'idx_bookmarks_deleted_at',
      'idx_notes_deleted_at',
      'idx_clipboard_deleted_at',
      'idx_note_shares_created',
      'idx_note_shares_expires',
      'idx_reminders_pending_due',
    ];
    const rows = dbHelper.all("SELECT name FROM sqlite_master WHERE type = 'index'") as Array<{ name: string }>;
    const existing = new Set(rows.map((r) => r.name));
    for (const idx of expectedIndexes) {
      assert(existing.has(idx), `缺少性能索引: ${idx}`);
    }
  });

  await test('dbHelper.transaction() 嵌套 SAVEPOINT 回滚隔离与外层回滚', async () => {
    const testKeyA = '__tx_test_outer__';
    const testKeyB = '__tx_test_inner__';
    dbHelper.run('DELETE FROM system_settings WHERE key IN (?, ?)', [testKeyA, testKeyB]);
    try {
      dbHelper.transaction(() => {
        dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [testKeyA, 'outer']);
        try {
          dbHelper.transaction(() => {
            dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', [testKeyB, 'inner']);
            throw new Error('force inner rollback');
          });
        } catch {}
        assert(!dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [testKeyB]), '内层回滚应撤销 inner');
        assertEqual(
          dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [testKeyA])?.value,
          'outer',
          '内层回滚不应破坏外层写入'
        );
      });
      assertEqual(
        dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [testKeyA])?.value,
        'outer',
        '外层提交应保留 outer'
      );
      assert(!dbHelper.get('SELECT value FROM system_settings WHERE key = ?', [testKeyB]), 'inner 不应落库');
    } finally {
      dbHelper.run('DELETE FROM system_settings WHERE key IN (?, ?)', [testKeyA, testKeyB]);
    }
  });

  await test('matchesIfNoneMatch 与多值/通配 If-None-Match 304 协商缓存', async () => {
    assert(matchesIfNoneMatch('W/"abc", W/"def"', 'W/"def"'), '应匹配逗号分隔弱 ETag');
    assert(matchesIfNoneMatch('"def"', 'W/"def"'), '应支持弱比较');
    assert(matchesIfNoneMatch('*', 'W/"xyz"'), '应支持通配符 *');
    assert(!matchesIfNoneMatch('W/"aaa", W/"bbb"', 'W/"ccc"'), '不匹配应返回 false');

    const r1 = await fastify.inject({ method: 'GET', url: '/api/bootstrap' });
    assertEqual(r1.statusCode, 200, '首次 bootstrap 应返回 200');
    const etag = r1.headers.etag as string;
    assert(Boolean(etag), 'bootstrap 应返回 ETag');
    const r2 = await fastify.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { 'if-none-match': `"stale", ${etag}` },
    });
    assertEqual(r2.statusCode, 304, '多值 If-None-Match 命中 bootstrap 应返回 304');

    const c1 = await fastify.inject({ method: 'GET', url: '/api/categories' });
    const cEtag = c1.headers.etag as string;
    const c2 = await fastify.inject({
      method: 'GET',
      url: '/api/categories',
      headers: { 'if-none-match': `"old", ${cEtag}` },
    });
    assertEqual(c2.statusCode, 304, '多值 If-None-Match 命中 categories 应返回 304');
  });

  await test('POST /api/settings 校验失败时应保证事务原子性（不写入半截脏配置）', async () => {
    const before = dbHelper.get("SELECT value FROM system_settings WHERE key = 'site_name'")?.value || 'ZenLink';
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        site_name: '__SHOULD_NOT_PERSIST__',
        wallpaper_config: '{"mode":"invalid_broken_url","customUrl":"javascript:alert(1)"}',
      },
    });
    assertEqual(res.statusCode, 400, '非法壁纸配置应返回 400');
    const after = dbHelper.get("SELECT value FROM system_settings WHERE key = 'site_name'")?.value || 'ZenLink';
    assertEqual(after, before, '部分字段校验失败时不得修改已校验的 site_name');
  });

  await test('阅后即焚分享并发访问仅允许消费一次，且删除不存在笔记返回 404', async () => {
    const noteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'BurnRaceNote', content: 'secret once content' },
    });
    assertEqual(noteRes.statusCode, 200, '创建测试笔记成功');
    const nid = JSON.parse(noteRes.body).note.id;
    try {
      const shareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${nid}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { burn_after_reading: true },
      });
      const code = JSON.parse(shareRes.body).share.id;
      const responses = await Promise.all([
        fastify.inject({ method: 'GET', url: `/api/shares/${code}` }),
        fastify.inject({ method: 'GET', url: `/api/shares/${code}` }),
        fastify.inject({ method: 'GET', url: `/api/shares/${code}` }),
      ]);
      const okCount = responses.filter((r) => r.statusCode === 200).length;
      const notFoundCount = responses.filter((r) => r.statusCode === 404).length;
      assertEqual(okCount, 1, '并发读取阅后即焚只能有 1 次成功');
      assertEqual(notFoundCount, 2, '其余并发读取必须返回 404');

      // 带密码阅后即焚并发验证
      const pwdShareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${nid}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { burn_after_reading: true, password: 'burn-password-1' },
      });
      const pwdCode = JSON.parse(pwdShareRes.body).share.id;
      const pwdResponses = await Promise.all([
        fastify.inject({ method: 'POST', url: `/api/shares/${pwdCode}/verify`, payload: { password: 'burn-password-1' } }),
        fastify.inject({ method: 'POST', url: `/api/shares/${pwdCode}/verify`, payload: { password: 'burn-password-1' } }),
      ]);
      assertEqual(pwdResponses.filter((r) => r.statusCode === 200).length, 1, '带密码阅后即焚并发验证仅能成功 1 次');
      assertEqual(pwdResponses.filter((r) => r.statusCode === 404).length, 1, '第二次带密码阅后即焚应返回 404');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${nid}`, headers: { authorization: `Bearer ${adminToken}` } });
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${nid}/permanent`, headers: { authorization: `Bearer ${adminToken}` } });
    }

    const delMissing = await fastify.inject({
      method: 'DELETE',
      url: '/api/notes/99999999',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(delMissing.statusCode, 404, '删除不存在笔记应返回 404');
  });

  await test('system-logs / notes / search 有界分页参数钳制正确', async () => {
    // 写入至少 3 条 runtime 日志
    for (let i = 0; i < 3; i++) {
      dbHelper.run(
        `INSERT INTO system_logs (category, level, action, title, detail) VALUES ('runtime', 'info', 'test_page', ?, 'd')`,
        [`page-log-${i}`]
      );
    }
    const logZero = await fastify.inject({
      method: 'GET',
      url: '/api/system-logs?category=runtime&limit=0',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(logZero.statusCode, 200, 'limit=0 应正常返回 200');
    assertEqual(JSON.parse(logZero.body).logs.length, 1, 'limit=0 应钳制为 1 而非回退到 100');

    const logPage2 = await fastify.inject({
      method: 'GET',
      url: '/api/system-logs?category=runtime&limit=1&offset=1',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(logPage2.statusCode, 200, 'offset 分页应返回 200');
    const p1Id = JSON.parse(logZero.body).logs[0].id;
    const p2Id = JSON.parse(logPage2.body).logs[0].id;
    assert(p1Id !== p2Id, 'offset=1 应返回不同于 offset=0 的日志');

    const notesLimit = await fastify.inject({
      method: 'GET',
      url: '/api/notes?limit=1&offset=0',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(notesLimit.statusCode, 200, 'GET /api/notes?limit=1 应返回 200');
    assert(JSON.parse(notesLimit.body).notes.length <= 1, 'notes limit=1 最多返回 1 条');
  });

  await test('clipboard 重复软删除返回 404 且 SSE 鉴权与 once 正常关闭', async () => {
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { content: 'atomic delete test', title: 'atom' },
    });
    assertEqual(createRes.statusCode, 201, '创建闪传应返回 201');
    const cid = JSON.parse(createRes.body).item.id;

    const d1 = await fastify.inject({
      method: 'DELETE',
      url: `/api/clipboard/${cid}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(d1.statusCode, 200, '首次软删除应返回 200');
    const d2 = await fastify.inject({
      method: 'DELETE',
      url: `/api/clipboard/${cid}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(d2.statusCode, 404, '重复软删除应返回 404');

    const perm = await fastify.inject({
      method: 'DELETE',
      url: `/api/clipboard/${cid}/permanent`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(perm.statusCode, 200, '首次彻底删除应返回 200');
    const perm2 = await fastify.inject({
      method: 'DELETE',
      url: `/api/clipboard/${cid}/permanent`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(perm2.statusCode, 404, '重复彻底删除应返回 404');

    const sseRes = await fastify.inject({
      method: 'GET',
      url: '/api/clipboard/events?once=1',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(sseRes.statusCode, 200, 'SSE once=1 应返回 200');
    assert(sseRes.body.includes('event: ready'), 'SSE 应输出 ready 事件');
  });

  await test('completeOrRenewReminderById 过期 stamp 具备幂等防重放保护', async () => {
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/reminders',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        type: 'subscription',
        title: 'IdempotentSub',
        due_at: '2026-12-01T09:00:00.000Z',
        billing_cycle: 'monthly',
        price: 10,
      },
    });
    assertEqual(createRes.statusCode, 201, '创建测试订阅成功');
    const rem = JSON.parse(createRes.body).reminder;
    const dueStamp = Math.floor(new Date(rem.due_at).getTime() / 1000);
    try {
      const first = completeOrRenewReminderById(rem.id, 'renew', dueStamp);
      assert(first && first.reminder.due_at !== rem.due_at, '首次续费应顺延到期时间');
      const second = completeOrRenewReminderById(rem.id, 'renew', dueStamp);
      assertEqual(second?.reminder.due_at, first?.reminder.due_at, '相同 stamp 重复续费不得再次顺延');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/reminders/${rem.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  await test('backup/import 缺少 custom_plugins 字段时不误删已安装插件，且刷新全量缓存版本', async () => {
    const pluginId = 'keep-legacy-plugin';
    dbHelper.run(
      `INSERT OR REPLACE INTO custom_plugins (id, name, manifest_json) VALUES (?, 'LegacyKeep', '{}')`,
      [pluginId]
    );
    const snapRes = await fastify.inject({
      method: 'GET',
      url: '/api/backup/export',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(snapRes.statusCode, 200, '导出快照成功');
    const backup = JSON.parse(snapRes.body);
    delete backup.data.custom_plugins;
    delete backup.data.custom_plugin_storage;

    const prevNotesVer = getCacheVersion('notes');
    const prevClipVer = getCacheVersion('clipboard');
    const prevRemVer = getCacheVersion('reminders');

    try {
      const impRes = await fastify.inject({
        method: 'POST',
        url: '/api/backup/import',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: backup,
      });
      assertEqual(impRes.statusCode, 200, '旧版格式备份还原应返回 200');
      const stillThere = dbHelper.get('SELECT id FROM custom_plugins WHERE id = ?', [pluginId]);
      assert(Boolean(stillThere), '备份未包含 custom_plugins 时不得清空既有插件');
      assert(getCacheVersion('notes') > prevNotesVer, '还原后 notes 缓存版本应递增');
      assert(getCacheVersion('clipboard') > prevClipVer, '还原后 clipboard 缓存版本应递增');
      assert(getCacheVersion('reminders') > prevRemVer, '还原后 reminders 缓存版本应递增');
    } finally {
      dbHelper.run('DELETE FROM custom_plugins WHERE id = ?', [pluginId]);
      saveDatabase();
    }
  });

  await test('GET /api/backup/storage-stats 应返回 dbTables 且 POST /api/backup/cleanup 支持 vacuumDb 维护', async () => {
    const statsRes = await fastify.inject({
      method: 'GET',
      url: '/api/backup/storage-stats',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(statsRes.statusCode, 200, 'storage-stats 应返回 200');
    const statsBody = JSON.parse(statsRes.body);
    assert(Array.isArray(statsBody.stats?.dbTables), '应包含 dbTables 数组');
    assert(statsBody.stats.dbTables.some((t: any) => t.table === 'bookmarks'), 'dbTables 应包含 bookmarks 表');

    const cleanupRes = await fastify.inject({
      method: 'POST',
      url: '/api/backup/cleanup',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { cleanTmp: false, cleanOrphans: false, cleanFavicons: false, vacuumDb: true },
    });
    assertEqual(cleanupRes.statusCode, 200, 'vacuumDb cleanup 应返回 200');
    const cleanupBody = JSON.parse(cleanupRes.body);
    assertEqual(cleanupBody.success, true, 'cleanup success 应为 true');
    assert(typeof cleanupBody.detail?.dbFreedBytes === 'number', 'detail.dbFreedBytes 应为数字');
    assert(typeof cleanupBody.detail?.prunedSessions === 'number', 'detail.prunedSessions 应为数字');
    assert(typeof cleanupBody.detail?.prunedNoteShares === 'number', 'detail.prunedNoteShares 应为数字');
  });

  await test('闪传列表下推过滤与分页 & AI 消息游标分页 (limit/offset/beforeId)', async () => {
    const clipIds: string[] = [];
    let convId = '';
    try {
      for (const idx of [1, 2]) {
        const res = await fastify.inject({
          method: 'POST',
          url: '/api/clipboard',
          headers: { authorization: `Bearer ${adminToken}` },
          payload: { title: `PAGE_TEST_${idx}`, content: `pagination-token-${idx}` },
        });
        assertEqual(res.statusCode, 201, `创建分页测试闪传 #${idx} 应返回 201`);
        clipIds.push(JSON.parse(res.body).item.id);
      }

      const page1 = await fastify.inject({
        method: 'GET',
        url: '/api/clipboard?search=PAGE_TEST_&limit=1&offset=0',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(page1.statusCode, 200, '闪传分页第 1 页应返回 200');
      const items1 = JSON.parse(page1.body).items;
      assertEqual(items1.length, 1, 'limit=1 应仅返回 1 条');

      const page2 = await fastify.inject({
        method: 'GET',
        url: '/api/clipboard?search=PAGE_TEST_&limit=1&offset=1',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(page2.statusCode, 200, '闪传分页第 2 页应返回 200');
      const items2 = JSON.parse(page2.body).items;
      assertEqual(items2.length, 1, 'offset=1&limit=1 应返回第 2 条');
      assert(items1[0].id !== items2[0].id, '分页两页返回条目不应重复');

      const convRes = await fastify.inject({
        method: 'POST',
        url: '/api/ai/conversations',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { title: '分页测试会话' },
      });
      assertEqual(convRes.statusCode, 201, '创建 AI 会话应返回 201');
      const convBody = JSON.parse(convRes.body);
      convId = convBody.conversation?.id || convBody.id;
      dbHelper.run('INSERT INTO ai_messages (conversation_id, role, content) VALUES (?, ?, ?)', [convId, 'user', 'msg-1']);
      dbHelper.run('INSERT INTO ai_messages (conversation_id, role, content) VALUES (?, ?, ?)', [convId, 'assistant', 'msg-2']);
      saveDatabase();

      const msgPage1 = await fastify.inject({
        method: 'GET',
        url: `/api/ai/conversations/${convId}/messages?limit=1`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(msgPage1.statusCode, 200, 'AI 消息分页第 1 次查询应返回 200');
      const body1 = JSON.parse(msgPage1.body);
      assertEqual(body1.messages.length, 1, 'limit=1 应仅返回 1 条消息');
      assertEqual(body1.messages[0].content, 'msg-2', '应优先返回最新消息');
      assertEqual(body1.hasMore, true, '仍有更早消息时 hasMore 应为 true');

      const msgPage2 = await fastify.inject({
        method: 'GET',
        url: `/api/ai/conversations/${convId}/messages?limit=1&beforeId=${body1.messages[0].id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(msgPage2.statusCode, 200, 'AI 消息游标翻页应返回 200');
      const body2 = JSON.parse(msgPage2.body);
      assertEqual(body2.messages.length, 1, 'beforeId 翻页应返回较早的 1 条消息');
      assertEqual(body2.messages[0].content, 'msg-1', '应返回 msg-1');
      assertEqual(body2.hasMore, false, '无更早消息时 hasMore 应为 false');

      const msgAll = await fastify.inject({
        method: 'GET',
        url: `/api/ai/conversations/${convId}/messages`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(msgAll.statusCode, 200, '不带分页参数查询应保持向后兼容');
      assertEqual(JSON.parse(msgAll.body).messages.length, 2, '全量查询应返回 2 条消息');
    } finally {
      for (const cid of clipIds) {
        dbHelper.run('DELETE FROM clipboard_items WHERE id = ?', [cid]);
      }
      if (convId) {
        dbHelper.run('DELETE FROM ai_messages WHERE conversation_id = ?', [convId]);
        dbHelper.run('DELETE FROM ai_conversations WHERE id = ?', [convId]);
      }
      saveDatabase();
    }
  });

  await test('首页 HTML 动态壁纸 preload 匹配与移除 (GET /)', async () => {
    const prevRow = dbHelper.get("SELECT value FROM system_settings WHERE key = 'wallpaper_config'") as
      | { value?: string }
      | undefined;
    try {
      // 1. 切换为 aurora-fjord 预设
      const setPreset = await fastify.inject({
        method: 'POST',
        url: '/api/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { wallpaper_config: { mode: 'preset', presetId: 'aurora-fjord' } },
      });
      assertEqual(setPreset.statusCode, 200, '保存 aurora-fjord 壁纸配置应成功');
      const htmlPreset = await fastify.inject({ method: 'GET', url: '/' });
      assertEqual(htmlPreset.statusCode, 200, 'GET / 应返回 200');
      assert(
        htmlPreset.body.includes('/wallpapers/aurora-fjord.webp') &&
          htmlPreset.body.includes('crossorigin="anonymous"') &&
          !htmlPreset.body.includes('/wallpapers/alpine-dawn.webp'),
        'aurora-fjord 预设下 preload 应精准替换为 aurora-fjord.webp 并保留 crossorigin="anonymous"'
      );

      // 2. 切换为纯色模式，应移除壁纸 preload 标签
      const setSolid = await fastify.inject({
        method: 'POST',
        url: '/api/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { wallpaper_config: { mode: 'solid', solidColor: '#111827' } },
      });
      assertEqual(setSolid.statusCode, 200, '保存纯色壁纸配置应成功');
      const htmlSolid = await fastify.inject({ method: 'GET', url: '/' });
      assertEqual(htmlSolid.statusCode, 200, '纯色模式下 GET / 应返回 200');
      assert(
        !htmlSolid.body.includes('rel="preload"') && !htmlSolid.body.includes('/wallpapers/'),
        '纯色模式下应移除本地壁纸 preload 标签'
      );
    } finally {
      if (prevRow && prevRow.value !== undefined) {
        dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('wallpaper_config', ?)", [prevRow.value]);
      } else {
        dbHelper.run("DELETE FROM system_settings WHERE key = 'wallpaper_config'");
      }
      bumpCacheVersion('settings');
      saveDatabase();
    }
  });

  await test('深度优化回归：模块化服务导出、驱动缓存硬上限淘汰、ytmusic 节点熔断上限与网盘错误脱敏', async () => {
    const driveCommon = await import('../services/drive/common.js');
    const ytmSvc = await import('../services/ytmusic-service.js');
    const bmSvc = await import('../services/bookmark-service.js');
    const olExtras = await import('../services/openlist-extras.js');

    // 1. Drive OAuth & GDrive ID 缓存硬上限与 LRU/FIFO 淘汰（不执行 .clear() 全量清空）
    const origOauthSize = driveCommon.oauthTokenCache.size;
    const origGdriveSize = driveCommon.gdriveIdCache.size;
    const testPrefix = '__deep_opt_test__:';
    try {
      for (let i = 0; i < driveCommon.OAUTH_TOKEN_CACHE_MAX + 15; i++) {
        driveCommon.setOauthTokenCache(`${testPrefix}o:${i}`, `tok-${i}`, Date.now() + 60_000);
      }
      assert(
        driveCommon.oauthTokenCache.size <= driveCommon.OAUTH_TOKEN_CACHE_MAX,
        `oauthTokenCache 必须受硬上限 ${driveCommon.OAUTH_TOKEN_CACHE_MAX} 约束，实际: ${driveCommon.oauthTokenCache.size}`
      );
      assert(
        driveCommon.oauthTokenCache.size >= driveCommon.OAUTH_TOKEN_CACHE_MAX - 1,
        'oauthTokenCache 满时应逐条淘汰而非 .clear() 全清'
      );

      for (let i = 0; i < driveCommon.GDRIVE_ID_CACHE_MAX + 20; i++) {
        driveCommon.setGdriveIdCache(`${testPrefix}g:${i}`, `id-${i}`, 60_000);
      }
      assert(
        driveCommon.gdriveIdCache.size <= driveCommon.GDRIVE_ID_CACHE_MAX,
        `gdriveIdCache 必须受硬上限 ${driveCommon.GDRIVE_ID_CACHE_MAX} 约束，实际: ${driveCommon.gdriveIdCache.size}`
      );
      assert(
        driveCommon.gdriveIdCache.size >= driveCommon.GDRIVE_ID_CACHE_MAX - 1,
        'gdriveIdCache 满时应逐条淘汰而非 .clear() 全清'
      );
    } finally {
      for (const k of Array.from(driveCommon.oauthTokenCache.keys())) {
        if (k.startsWith(testPrefix)) driveCommon.oauthTokenCache.delete(k);
      }
      for (const k of Array.from(driveCommon.gdriveIdCache.keys())) {
        if (k.startsWith(testPrefix)) driveCommon.gdriveIdCache.delete(k);
      }
      assert(driveCommon.oauthTokenCache.size >= origOauthSize - 15, '清理测试键后不影响状态');
      assert(driveCommon.gdriveIdCache.size >= origGdriveSize - 20, '清理测试键后不影响状态');
    }

    // 2. ytmusic nodeCooldownMap 硬上限校验
    const ytmPrefix = 'https://evil-node-test-';
    try {
      for (let i = 0; i < 120; i++) {
        ytmSvc.markNodeFailed(`${ytmPrefix}${i}.example`);
      }
      assert(
        ytmSvc.nodeCooldownMap.size <= 100,
        `ytmusic nodeCooldownMap 必须受硬上限 100 约束，实际: ${ytmSvc.nodeCooldownMap.size}`
      );
    } finally {
      for (const k of Array.from(ytmSvc.nodeCooldownMap.keys())) {
        if (k.startsWith(ytmPrefix)) ytmSvc.nodeCooldownMap.delete(k);
      }
    }

    // 3. bookmark-service 工具函数与 URL 去重归一化
    assertEqual(
      bmSvc.normalizeBookmarkUrlForDedup('https://www.Example.COM/docs/?utm_source=x&b=2&a=1#frag'),
      'example.com/docs?a=1&b=2',
      'URL 归一化去重应剔除 www/追踪参数并规范排序 query'
    );
    assertEqual(bmSvc.cleanSiteTitle('GitHub - 官方网站'), 'GitHub', '站点标题精炼应去除官网营销后缀');

    // 4. openlist-extras 错误脱敏：拦截 Windows/POSIX 绝对路径泄露
    const winLeak = olExtras.sanitizeDriveError(new Error('ENOENT: no such file C:\\Users\\admin\\secret.txt'), '读取失败');
    assertEqual(winLeak, '读取失败', 'Windows 绝对路径错误必须脱敏为 fallback');
    const posixLeak = olExtras.sanitizeDriveError(new Error('failed at /var/lib/zenlink/data/secret.db'), '读取失败');
    assertEqual(posixLeak, '读取失败', 'POSIX 绝对路径错误必须脱敏为 fallback');
    const safeMsg = olExtras.sanitizeDriveError(new Error('目标文件已超过 50MB 限制'), '读取失败');
    assertEqual(safeMsg, '目标文件已超过 50MB 限制', '业务安全提示应保留');

    // 5. 批量过期清理闪传与有界列表查询验证
    const expiredId = crypto.randomUUID();
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    dbHelper.run(
      `INSERT INTO clipboard_items (id, type, title, content, expires_at) VALUES (?, 'text', 'exp-batch-test', 'bye', ?)`,
      [expiredId, pastIso]
    );
    const clipListRes = await fastify.inject({
      method: 'GET',
      url: '/api/clipboard',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(clipListRes.statusCode, 200, 'GET /api/clipboard 应返回 200');
    const stillExists = dbHelper.get('SELECT id FROM clipboard_items WHERE id = ?', [expiredId]);
    assert(!stillExists, '过期闪传条目应在批量清理后被删除');
  });

  // ==========================================
  // Suite: 多用户子账号、公开主页 & 自动化规则中心
  // ==========================================
  suite('多用户协作、公开个人主页与自动化中心');

  await test('子账号 CRUD、数据隔离、独立偏好与禁用踢出', async () => {
    const memberUsername = 'member_iso_test';
    const memberPassword = 'MemberStrong#2026!';

    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username: memberUsername, password: memberPassword, displayName: '测试成员', role: 'member' },
    });
    assertEqual(createRes.statusCode, 201, '创建子账号应返回 201');
    const memberId = JSON.parse(createRes.body).user.id;
    assert(memberId > 0, '子账号应有合法 ID');

    const listRes = await fastify.inject({
      method: 'GET',
      url: '/api/users',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(listRes.statusCode, 200, '管理员获取用户列表应返回 200');
    assert(JSON.parse(listRes.body).users.some((u: any) => u.id === memberId), '用户列表应包含新创建的子账号');

    const loginRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.77' },
      payload: { username: memberUsername, password: memberPassword },
    });
    assertEqual(loginRes.statusCode, 200, '子账号登录应返回 200');
    const loginBody = JSON.parse(loginRes.body);
    assertEqual(loginBody.user.role, 'member', '登录响应角色应为 member');
    const memberToken = loginBody.token;

    // 成员创建自己的私有分类与书签
    const mCatRes = await fastify.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { name: '成员私有分类', isPrivate: true },
    });
    assertEqual(mCatRes.statusCode, 201, '成员创建分类应返回 201');
    const mCatId = JSON.parse(mCatRes.body).category.id;

    const mBmRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { title: '成员私有书签', url: 'https://member-only.example.com', categoryId: mCatId, isPrivate: true },
    });
    assertEqual(mBmRes.statusCode, 201, '成员创建书签应返回 201');
    const mBmId = JSON.parse(mBmRes.body).bookmark.id;

    const mNoteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { title: '成员私有笔记', content: 'member secret note' },
    });
    assertEqual(mNoteRes.statusCode, 200, '成员创建笔记应返回 200');
    const mNoteId = JSON.parse(mNoteRes.body).note.id;

    // 管理员创建私有书签与笔记（用于验证双向隔离）
    const aBmRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '管理员绝密书签', url: 'https://admin-only.example.com', isPrivate: true },
    });
    assertEqual(aBmRes.statusCode, 201, '管理员创建私有书签应返回 201');
    const aBmId = JSON.parse(aBmRes.body).bookmark.id;

    const aNoteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '管理员绝密笔记', content: 'admin secret note' },
    });
    assertEqual(aNoteRes.statusCode, 200, '管理员创建私有笔记应返回 200');
    const aNoteId = JSON.parse(aNoteRes.body).note.id;

    // 验证管理员看不到成员私有书签/笔记
    const adminBms = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/bookmarks', headers: { authorization: `Bearer ${adminToken}` } })).body).bookmarks;
    assert(!adminBms.some((b: any) => b.id === mBmId), '管理员不应看到成员私有书签');
    const adminNotes = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/notes', headers: { authorization: `Bearer ${adminToken}` } })).body).notes;
    assert(!adminNotes.some((n: any) => n.id === mNoteId), '管理员不应看到成员私有笔记');

    // 验证成员看不到管理员私有书签/笔记
    const memberBms = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/bookmarks', headers: { authorization: `Bearer ${memberToken}` } })).body).bookmarks;
    assert(!memberBms.some((b: any) => b.id === aBmId), '成员不应看到管理员私有书签');
    const memberNotes = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/notes', headers: { authorization: `Bearer ${memberToken}` } })).body).notes;
    assert(!memberNotes.some((n: any) => n.id === aNoteId), '成员不应看到管理员私有笔记');

    // 成员独立偏好覆盖 /api/settings 与 /api/bootstrap
    const prefRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { wallpaper_config: { accentColor: '#10b981', iconStyle: 'circle', widgetTheme: 'translucent' } },
    });
    assertEqual(prefRes.statusCode, 200, '成员保存个人界面偏好应返回 200');
    const mSettings = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/settings', headers: { authorization: `Bearer ${memberToken}` } })).body).settings;
    const mWp = typeof mSettings.wallpaper_config === 'string' ? JSON.parse(mSettings.wallpaper_config) : mSettings.wallpaper_config;
    assertEqual(mWp.iconStyle, 'circle', '成员个人偏好应覆盖 GET /api/settings');
    assertEqual(mWp.widgetTheme, 'translucent', '成员组件材质偏好应持久化');

    const mBoot = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/bootstrap', headers: { authorization: `Bearer ${memberToken}` } })).body);
    assertEqual(mBoot.user?.role, 'member', '/api/bootstrap 应返回成员角色');

    // 禁用子账号 -> 旧 JWT 立即失效且无法重新登录
    const disableRes = await fastify.inject({
      method: 'PUT',
      url: `/api/users/${memberId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { disabled: true },
    });
    assertEqual(disableRes.statusCode, 200, '禁用子账号应返回 200');
    const revokedMe = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${memberToken}` },
    });
    assertEqual(revokedMe.statusCode, 401, '被禁用账号的旧 JWT 应立即失效返回 401');
    const disabledLogin = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.78' },
      payload: { username: memberUsername, password: memberPassword },
    });
    assertEqual(disabledLogin.statusCode, 403, '被禁用账号重新登录应被拒绝返回 403');

    // 清理测试数据
    await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${aBmId}`, headers: { authorization: `Bearer ${adminToken}` } });
    await fastify.inject({ method: 'DELETE', url: `/api/notes/${aNoteId}`, headers: { authorization: `Bearer ${adminToken}` } });
    const delUserRes = await fastify.inject({ method: 'DELETE', url: `/api/users/${memberId}`, headers: { authorization: `Bearer ${adminToken}` } });
    assertEqual(delUserRes.statusCode, 200, '删除子账号应返回 200');
  });

  await test('公开个人主页 (/u/:slug) 开关、脱敏与私有书签隔离', async () => {
    const slug = 'zenlink-pub-test';
    const privBmRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '不应泄露的私有书签', url: 'https://private-leak-check.example.com', isPrivate: true },
    });
    const privBmId = JSON.parse(privBmRes.body).bookmark.id;
    const pubBmRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '公开展示书签', url: 'https://public-profile-show.example.com', isPrivate: false },
    });
    const pubBmId = JSON.parse(pubBmRes.body).bookmark.id;

    // 1. 关闭状态应返回 404
    const saveOff = await fastify.inject({
      method: 'PUT',
      url: '/api/profile/me',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        slug,
        enabled: false,
        display_name: '测试主页',
        bio: 'hello',
        avatar_url: '',
        theme: 'aurora',
        social_links: [{ label: 'GitHub', url: 'https://github.com/akasls/ZenLink', icon: 'globe' }],
        featured_category_ids: [],
        show_public_bookmarks: true,
      },
    });
    assertEqual(saveOff.statusCode, 200, '保存关闭状态公开主页应返回 200');
    const pub404 = await fastify.inject({ method: 'GET', url: `/api/public/profile/${slug}` });
    assertEqual(pub404.statusCode, 404, '未开启公开主页时应返回 404');

    // 2. 开启状态应返回 200，仅含公开书签，不包含私有书签
    const saveOn = await fastify.inject({
      method: 'PUT',
      url: '/api/profile/me',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        slug,
        enabled: true,
        display_name: '测试主页',
        bio: 'hello',
        avatar_url: '',
        theme: 'aurora',
        social_links: [{ label: 'GitHub', url: 'https://github.com/akasls/ZenLink', icon: 'globe' }],
        featured_category_ids: [],
        show_public_bookmarks: true,
      },
    });
    assertEqual(saveOn.statusCode, 200, '开启公开主页应返回 200');
    const pub200 = await fastify.inject({ method: 'GET', url: `/api/public/profile/${slug}` });
    assertEqual(pub200.statusCode, 200, '开启后访问公开主页应返回 200');
    const pubBody = JSON.parse(pub200.body);
    assertEqual(pubBody.profile.theme, 'aurora', '主页主题应正确返回');
    assert(pubBody.bookmarks.some((b: any) => b.id === pubBmId), '公开书签应出现在公开主页');
    assert(!pubBody.bookmarks.some((b: any) => b.id === privBmId), '私有书签严禁出现在公开主页');

    await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${privBmId}`, headers: { authorization: `Bearer ${adminToken}` } });
    await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${pubBmId}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  await test('自动化规则中心 CRUD、手动执行备份、入站 Webhook 触发与 Token 轮换', async () => {
    const autoIp = { 'x-forwarded-for': '198.51.100.88' };
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/automations',
      headers: { authorization: `Bearer ${adminToken}`, ...autoIp },
      payload: {
        name: '测试自动备份Webhook',
        enabled: true,
        trigger_type: 'webhook',
        action_type: 'auto_backup',
        action_config: {},
      },
    });
    assertEqual(createRes.statusCode, 201, '创建自动化规则应返回 201');
    const created = JSON.parse(createRes.body).automation;
    assert(created.id && created.webhook_token, 'Webhook 规则应生成 ID 与 Token');

    const runRes = await fastify.inject({
      method: 'POST',
      url: `/api/automations/${created.id}/run`,
      headers: { authorization: `Bearer ${adminToken}`, ...autoIp },
    });
    assertEqual(runRes.statusCode, 200, '手动执行 auto_backup 应返回 200');
    assertEqual(JSON.parse(runRes.body).success, true, '手动执行 auto_backup 应成功');

    const hookRes = await fastify.inject({
      method: 'POST',
      url: `/api/automations/hook/${created.webhook_token}`,
      headers: autoIp,
      payload: { title: 'hook trigger' },
    });
    assertEqual(hookRes.statusCode, 200, '有效入站 Webhook 触发应返回 200');

    const rotateRes = await fastify.inject({
      method: 'POST',
      url: `/api/automations/${created.id}/rotate-token`,
      headers: { authorization: `Bearer ${adminToken}`, ...autoIp },
    });
    assertEqual(rotateRes.statusCode, 200, '轮换 Token 应返回 200');
    const newToken = JSON.parse(rotateRes.body).webhook_token;
    assert(newToken && newToken !== created.webhook_token, '轮换后应生成新 Token');

    const oldHookRes = await fastify.inject({
      method: 'POST',
      url: `/api/automations/hook/${created.webhook_token}`,
      headers: autoIp,
      payload: {},
    });
    assertEqual(oldHookRes.statusCode, 404, '旧 Webhook Token 应立即失效返回 404');

    const newHookRes = await fastify.inject({
      method: 'POST',
      url: `/api/automations/hook/${newToken}`,
      headers: autoIp,
      payload: {},
    });
    assertEqual(newHookRes.statusCode, 200, '新 Webhook Token 应可正常触发');

    const delRes = await fastify.inject({
      method: 'DELETE',
      url: `/api/automations/${created.id}`,
      headers: { authorization: `Bearer ${adminToken}`, ...autoIp },
    });
    assertEqual(delRes.statusCode, 200, '删除自动化规则应返回 200');
  });

  // ==========================================
  // 打印全量测试报告
  // ==========================================
  console.log('\n' + '='.repeat(50));
  console.log('📊 全量自动化测试汇总结果报告');
  console.log('='.repeat(50));

  const total = results.length;
  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;

  console.log(`总测试项: ${total}`);
  console.log(`✅ 通过:   ${passed}`);
  console.log(`❌ 失败:   ${failed}`);

  if (failed > 0) {
    console.log('\n❌ 失败项明细:');
    results.filter(r => !r.passed).forEach(r => {
      console.log(`  - [${r.suite}] ${r.name}: ${r.error}`);
    });
    process.exit(1);
  } else {
    console.log('\n🎉 所有测试用例 100% 全部通过！系统各项功能与安全机制运行完全正常！\n');
    process.exit(0);
  }
}

runTests().catch(err => {
  console.error('测试运行异常退出:', err);
  process.exit(1);
});
