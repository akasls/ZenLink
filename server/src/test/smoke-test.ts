process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'zenlink_smoke_test_secret_1234567890';

const { fastify } = await import('../index.js');
import dbHelper, { saveDatabase } from '../db/index.js';
import bcrypt from 'bcryptjs';

interface SmokeStepResult {
  step: string;
  target: string;
  passed: boolean;
  latencyMs: number;
  detail?: string;
}

const smokeResults: SmokeStepResult[] = [];

async function smokeStep(step: string, target: string, fn: () => Promise<string | void>) {
  const start = Date.now();
  try {
    const detail = (await fn()) || 'OK';
    const latencyMs = Date.now() - start;
    smokeResults.push({ step, target, passed: true, latencyMs, detail });
    console.log(`  🟢 [PASS] ${step.padEnd(26)} -> ${target} (${latencyMs}ms) - ${detail}`);
  } catch (err: any) {
    const latencyMs = Date.now() - start;
    const errorMsg = err.message || String(err);
    smokeResults.push({ step, target, passed: false, latencyMs, detail: errorMsg });
    console.error(`  🔴 [FAIL] ${step.padEnd(26)} -> ${target} (${latencyMs}ms) - ${errorMsg}`);
  }
}

function assert(condition: any, message: string) {
  if (!condition) throw new Error(message);
}

async function runSmokeTest() {
  console.log('='.repeat(70));
  console.log('🔥 启动 ZenLink 冒烟测试 (Smoke Testing - 关键骨干链路连通验证)');
  console.log('='.repeat(70) + '\n');

  await fastify.ready();

  // 重置管理员密码与 2FA 状态
  const initHash = bcrypt.hashSync('admin123', 12);
  dbHelper.run("UPDATE users SET password_hash = ?, totp_enabled = 0, totp_secret = NULL, must_change_password = 0 WHERE username = 'admin'", [initHash]);
  saveDatabase();

  let authToken = '';
  let tempCategoryId = 0;
  let tempBookmarkId = 0;
  let tempNoteId = 0;
  let tempShareCode = '';

  console.log('👉 [阶段 1: 服务环境与静态基础设施冒烟]');
  await smokeStep('Fastify 服务实例状态', 'Fastify Instance', async () => {
    assert(fastify.server, 'Fastify HTTP Server 实例不存在');
    return '服务实例就绪';
  });

  await smokeStep('SQLite 数据库连通性', 'DB Tables & Query', async () => {
    const count = dbHelper.all("SELECT count(*) as cnt FROM users");
    assert(count && count.length > 0, '数据库 users表无法查询');
    return `users 记录数: ${count[0].cnt}`;
  });

  await smokeStep('SPA 前端首页载入', 'GET /', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/' });
    assert([200, 304].includes(res.statusCode), `响应状态码应为 200，实际: ${res.statusCode}`);
    assert(res.body.includes('<html'), '首页响应未包含 html 标签');
    return `状态码: ${res.statusCode}, 响应长度: ${res.body.length} 字节`;
  });

  await smokeStep('PWA Manifest 配置文件', 'GET /manifest.webmanifest', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/manifest.webmanifest' });
    assert(res.statusCode === 200, `状态码异常: ${res.statusCode}`);
    const data = JSON.parse(res.body);
    assert(data.name, 'manifest 缺少 name 字段');
    return `App名称: "${data.name}"`;
  });

  console.log('\n👉 [阶段 2: 核心公开只读接口冒烟]');
  await smokeStep('系统基础配置接口', 'GET /api/settings', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/settings' });
    assert(res.statusCode === 200, `状态码异常: ${res.statusCode}`);
    const data = JSON.parse(res.body);
    assert(data.settings?.site_name, '缺少 site_name');
    return `站点名: "${data.settings.site_name}"`;
  });

  await smokeStep('公开分类列表接口', 'GET /api/categories', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/categories' });
    assert(res.statusCode === 200, `状态码异常: ${res.statusCode}`);
    const data = JSON.parse(res.body);
    assert(Array.isArray(data.categories), 'categories 应为数组');
    return `当前公开分类数: ${data.categories.length}`;
  });

  await smokeStep('公开书签导航接口', 'GET /api/bookmarks', async () => {
    const res = await fastify.inject({ method: 'GET', url: '/api/bookmarks' });
    assert(res.statusCode === 200, `状态码异常: ${res.statusCode}`);
    const data = JSON.parse(res.body);
    assert(Array.isArray(data.bookmarks), 'bookmarks 应为数组');
    return `当前公开书签数: ${data.bookmarks.length}`;
  });

  console.log('\n👉 [阶段 3: 用户认证与受保护骨干链路冒烟]');
  await smokeStep('管理员账密登录', 'POST /api/auth/login', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'admin123' },
    });
    assert(res.statusCode === 200, `登录失败，状态码: ${res.statusCode}`);
    const body = JSON.parse(res.body);
    assert(body.token, '未返回 JWT Token');
    authToken = body.token;
    return `登录成功，获取 JWT (长度: ${authToken.length})`;
  });

  await smokeStep('认证会话凭据检查', 'GET /api/auth/me', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${authToken}` },
    });
    assert(res.statusCode === 200, `获取当前用户失败: ${res.statusCode}`);
    const body = JSON.parse(res.body);
    assert(body.user?.username === 'admin', '返回用户非 admin');
    return `当前身份: ${body.user.username}`;
  });

  console.log('\n👉 [阶段 4: 核心业务写入与公开分享最小闭环冒烟]');
  await smokeStep('创建测试导航分类', 'POST /api/categories', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { authorization: `Bearer ${authToken}` },
      payload: { name: '冒烟测试临时分类', icon: 'Sparkles', is_private: false },
    });
    assert([200, 201].includes(res.statusCode), `创建分类失败: ${res.statusCode}`);
    const body = JSON.parse(res.body);
    tempCategoryId = body.category.id;
    return `创建成功 (ID: ${tempCategoryId})`;
  });

  await smokeStep('创建测试导航书签', 'POST /api/bookmarks', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${authToken}` },
      payload: {
        title: '冒烟测试站点',
        url: 'https://example.com/smoke',
        category_id: tempCategoryId,
        description: '冒烟测试专用书签',
        is_private: false,
      },
    });
    assert([200, 201].includes(res.statusCode), `创建书签失败: ${res.statusCode}`);
    const body = JSON.parse(res.body);
    tempBookmarkId = body.bookmark.id;
    return `创建成功 (ID: ${tempBookmarkId})`;
  });

  await smokeStep('创建测试在线笔记', 'POST /api/notes', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${authToken}` },
      payload: {
        title: '冒烟测试笔记',
        content: '# 冒烟测试标题\n\n这是一篇通过自动化冒烟测试创建的即时测试笔记。',
      },
    });
    assert([200, 201].includes(res.statusCode), `创建笔记失败: ${res.statusCode}`);
    const body = JSON.parse(res.body);
    tempNoteId = body.note.id;
    return `创建成功 (ID: ${tempNoteId})`;
  });

  await smokeStep('创建笔记安全分享外链', `POST /api/notes/${tempNoteId}/share`, async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${tempNoteId}/share`,
      headers: { authorization: `Bearer ${authToken}` },
      payload: { burn_after_reading: false },
    });
    assert(res.statusCode === 200, `创建分享失败: ${res.statusCode}`);
    const body = JSON.parse(res.body);
    assert(body.share?.id, '未返回分享码');
    tempShareCode = body.share.id;
    return `分享成功 (Code: ${tempShareCode})`;
  });

  await smokeStep('匿名免登访问公开分享', `GET /api/shares/${tempShareCode}`, async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: `/api/shares/${tempShareCode}`,
    });
    assert(res.statusCode === 200, `公开分享不可读: ${res.statusCode}`);
    const body = JSON.parse(res.body);
    assert(body.transfer?.title === '冒烟测试笔记', '笔记内容不匹配');
    return `公开访问成功: "${body.transfer.title}"`;
  });

  console.log('\n👉 [阶段 5: 脏数据清理与环境还原]');
  await smokeStep('清理冒烟测试书签', `DELETE /api/bookmarks/${tempBookmarkId}`, async () => {
    const res = await fastify.inject({
      method: 'DELETE',
      url: `/api/bookmarks/${tempBookmarkId}`,
      headers: { authorization: `Bearer ${authToken}` },
    });
    assert(res.statusCode === 200, `删除书签失败: ${res.statusCode}`);
    return '已清理';
  });

  await smokeStep('清理冒烟测试分类', `DELETE /api/categories/${tempCategoryId}`, async () => {
    const res = await fastify.inject({
      method: 'DELETE',
      url: `/api/categories/${tempCategoryId}`,
      headers: { authorization: `Bearer ${authToken}` },
    });
    assert(res.statusCode === 200, `删除分类失败: ${res.statusCode}`);
    return '已清理';
  });

  await smokeStep('清理冒烟测试笔记', `DELETE /api/notes/${tempNoteId}`, async () => {
    const res = await fastify.inject({
      method: 'DELETE',
      url: `/api/notes/${tempNoteId}`,
      headers: { authorization: `Bearer ${authToken}` },
    });
    assert(res.statusCode === 200, `删除笔记失败: ${res.statusCode}`);
    return '已清理';
  });

  const total = smokeResults.length;
  const passed = smokeResults.filter((r) => r.passed).length;
  const failed = total - passed;

  console.log('\n' + '='.repeat(70));
  console.log(`📊 冒烟测试执行报告总结: 总项: ${total} | 通过: ${passed} | 失败: ${failed}`);
  console.log('='.repeat(70));

  if (failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runSmokeTest().catch((err) => {
  console.error('冒烟测试发生未捕获异常:', err);
  process.exit(1);
});
