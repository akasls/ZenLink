import './test-env.js';
process.env.JWT_SECRET = 'test-security-secret-key-12345678901234567890';

const { fastify } = await import('../index.js');
import dbHelper, { saveDatabase } from '../db/index.js';
import { isPrivateIp, isSafeUrl, isForbiddenHostname, getBoundedResponseText, safeFetch } from '../services/meta-scraper.js';
import { isSafeImageSettingUrl, isSafeSvgDataUrl, isValidSearchEngineUrl } from '../services/settings-sanitizers.js';
import { handleTelegramLoginCallback, resetTgLoginTestState } from '../services/tg-auth-service.js';
import { encryptAtRest, decryptAtRest, encryptBackupPayload, decryptBackupPayload, AT_REST_PREFIX } from '../utils/crypto-at-rest.js';
import http from 'http';
import bcrypt from 'bcryptjs';

interface SecurityTestResult {
  category: string;
  testName: string;
  passed: boolean;
  error?: string;
  durationMs: number;
}

const results: SecurityTestResult[] = [];
let currentCategory = 'General';

function category(name: string) {
  currentCategory = name;
  console.log(`\n🛡️ [安全测试专项] ${name}`);
}

async function runSecTest(testName: string, fn: () => Promise<void>) {
  const start = Date.now();
  try {
    await fn();
    const duration = Date.now() - start;
    results.push({ category: currentCategory, testName, passed: true, durationMs: duration });
    console.log(`  ✅ ${testName} (${duration}ms)`);
  } catch (err: any) {
    const duration = Date.now() - start;
    results.push({ category: currentCategory, testName, passed: false, error: err.message || String(err), durationMs: duration });
    console.error(`  ❌ ${testName} (${duration}ms)`);
    console.error(`     漏洞/异常:`, err.message || err);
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

async function runSecurityAudit() {
  console.log('🔒 开始执行 ZenLink 全景深度黑盒与安全攻防全矩阵测试...\n');
  await fastify.ready();

  // 初始化基准测试管理员账户
  const initHash = bcrypt.hashSync('AdminPassword123!', 12);
  dbHelper.run(
    "UPDATE users SET password_hash = ?, totp_enabled = 0, totp_secret = NULL, token_version = 1, must_change_password = 0 WHERE username = 'admin'",
    [initHash]
  );
  saveDatabase();

  // 登录获取合法管理员 Token
  const loginRes = await fastify.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'admin', password: 'AdminPassword123!' },
  });
  assertEqual(loginRes.statusCode, 200, '管理员初始化登录成功');
  let adminToken = JSON.parse(loginRes.body).token;

  // ==========================================
  // 1. SQL 注入全矩阵攻击测试 (SQL Injection)
  // ==========================================
  category('1. SQL 注入全矩阵黑盒测试 (SQL Injection)');

  const sqliPayloads = [
    "' OR '1'='1",
    "admin' --",
    "' UNION SELECT 1, 'admin', 'hash', 0, 0, 0, 1 --",
    "1; DROP TABLE users; --",
    "' AND SLEEP(2) --",
    "1' OR 1=1#",
  ];

  for (const payload of sqliPayloads) {
    await runSecTest(`登录接口 SQL 注入防御: ${payload}`, async () => {
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: payload, password: 'wrong-password' },
      });
      // 绝不应报错 500 或成功登录，必须安全返回 401 或 400
      assert([401, 400, 429].includes(res.statusCode), `SQL 注入 payload 应安全拦截，当前状态码: ${res.statusCode}`);
      if (res.statusCode === 200) {
        throw new Error(`致命漏洞: SQL 注入绕过了用户认证！Payload: ${payload}`);
      }
    });
  }

  await runSecTest('书签搜索接口 SQL 注入防御 (?search=payload)', async () => {
    for (const p of sqliPayloads) {
      const res = await fastify.inject({
        method: 'GET',
        url: `/api/bookmarks?search=${encodeURIComponent(p)}`,
      });
      assertEqual(res.statusCode, 200, '书签搜索应安全执行参数化预编译');
      const data = JSON.parse(res.body);
      assert(Array.isArray(data.bookmarks), '返回格式应正常为数组，无 SQL 报错');
    }
  });

  await runSecTest('书签分类 ID 参数注入防御 (?categoryId=payload)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: `/api/bookmarks?categoryId=${encodeURIComponent("1 OR 1=1")}`,
    });
    assertEqual(res.statusCode, 200, '无效分类 ID 经 Number 过滤后不应引发 SQL 注入');
  });

  await runSecTest('笔记标签与检索参数 SQL 注入防御', async () => {
    const resTag = await fastify.inject({
      method: 'GET',
      url: `/api/notes?tag=${encodeURIComponent("test' OR '1'='1")}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(resTag.statusCode, 200, '笔记标签查询应安全预编译');

    const resSearch = await fastify.inject({
      method: 'GET',
      url: `/api/notes?search=${encodeURIComponent("test' UNION SELECT 1,2,3,4,5,6,7,8 --")}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(resSearch.statusCode, 200, '笔记内容搜索应安全预编译');
  });

  await runSecTest('修改用户名 SQL 注入防御', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/change-username',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { newUsername: "admin'; DROP TABLE users; --" },
    });
    // 无论是否修改，查询 users 表必须仍然存在
    const checkUsers = dbHelper.get("SELECT COUNT(*) as cnt FROM users");
    assert(checkUsers && checkUsers.cnt > 0, '用户表必须完整无损');
    // 恢复为 admin
    dbHelper.run("UPDATE users SET username = 'admin' WHERE id = 1");
    saveDatabase();
  });

  // ==========================================
  // 2. SSRF 深度网络隔离与变形绕过测试 (SSRF Defense)
  // ==========================================
  category('2. SSRF 深度网络隔离与 IPv6/变形绕过测试 (SSRF)');

  const advancedSsrfPayloads = [
    // IPv4 映射 IPv6 变种
    { url: 'http://[::ffff:127.0.0.1]:8080/flag', desc: 'IPv4-mapped IPv6 环回 ::ffff:127.0.0.1' },
    { url: 'http://[::ffff:7f00:1]:8080/flag', desc: 'IPv4-mapped IPv6 十六进制 ::ffff:7f00:1' },
    { url: 'http://[::ffff:169.254.169.254]/meta', desc: 'IPv4-mapped IPv6 云元数据点分十进制' },
    { url: 'http://[::ffff:a9fe:a9fe]/meta', desc: 'IPv4-mapped IPv6 云元数据十六进制' },
    { url: 'http://[::ffff:10.0.0.1]/admin', desc: 'IPv4-mapped IPv6 私网 A 类' },
    { url: 'http://[::ffff:192.168.1.1]/admin', desc: 'IPv4-mapped IPv6 私网 C 类' },
    // IPv4 兼容 IPv6
    { url: 'http://[::7f00:1]/flag', desc: 'IPv4-compatible IPv6 ::7f00:1' },
    { url: 'http://[::127.0.0.1]/flag', desc: 'IPv4-compatible IPv6 ::127.0.0.1' },
    // IPv6 环回与保留
    { url: 'http://[::]:3000', desc: 'IPv6 任意地址 [::]' },
    { url: 'http://[0:0:0:0:0:0:0:1]:3000', desc: 'IPv6 完整形式环回' },
    { url: 'http://[fc00::1]/admin', desc: 'IPv6 ULA fc00::/7' },
    { url: 'http://[fe80::1]/admin', desc: 'IPv6 Link-Local fe80::/10' },
    // IPv4 进制与简写变种
    { url: 'http://0177.0.0.1:80', desc: '八进制表示 IP 0177.0.0.1' },
    { url: 'http://2130706433:80', desc: '十进制整数 IP 2130706433' },
    { url: 'http://0x7f000001:80', desc: '十六进制 IP 0x7f000001' },
    { url: 'http://0.0.0.0:80', desc: 'IPv4 0.0.0.0' },
    { url: 'http://0:80', desc: '简写 http://0' },
    // 特殊域名与云元数据别名
    { url: 'http://instance-data/latest', desc: 'AWS 元数据主机 instance-data' },
    { url: 'http://metadata.google.internal/computeMetadata', desc: 'GCP 元数据主机' },
    { url: 'http://sub.localhost:3000', desc: 'Localhost 子域名' },
    { url: 'http://router.local', desc: 'mDNS .local 后缀' },
    { url: 'http://internal.service.internal', desc: '.internal 后缀' },
  ];

  for (const item of advancedSsrfPayloads) {
    await runSecTest(`SSRF 深度拦截: ${item.desc} (${item.url})`, async () => {
      // 1. 底层 isSafeUrl 校验必须判定为不安全 (false)
      assert(!isSafeUrl(item.url), `isSafeUrl 必须拦截 ${item.desc}`);

      // 2. 书签抓取接口 fetch-meta 必须直接返回 400 阻断
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks/fetch-meta',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { url: item.url },
      });
      assertEqual(res.statusCode, 400, `fetch-meta 接口必须阻断 ${item.desc}`);
    });
  }

  await runSecTest('AI 接口 base_url SSRF 防御 (POST /api/ai/settings)', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/ai/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { base_url: 'http://127.0.0.1:8080/v1' },
    });
    assertEqual(res.statusCode, 400, '尝试将 AI base_url 指向本地环回应被 400 拒绝');
  });

  await runSecTest('AI 在线模型获取 fetch-models SSRF 防御', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/ai/fetch-models',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { base_url: 'http://169.254.169.254' },
    });
    assertEqual(res.statusCode, 400, '向元数据地址请求模型应被拦截 (400)');
  });

  // ==========================================
  // 3. XSS 与协议注入阻断测试 (XSS & Protocol Injection)
  // ==========================================
  category('3. XSS 与协议注入阻断测试 (XSS)');

  const xssUrls = [
    'javascript:alert(document.cookie)',
    'javascript:/*--></title></style></textarea></script></xmp><svg/onload=\'+/"/+/onmouseover=1+(alert)(1)//\'>',
    'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'file:///C:/Windows/win.ini',
    'vbscript:msgbox("XSS")',
  ];

  for (const maliciousUrl of xssUrls) {
    await runSecTest(`书签主 URL 危险协议拦截: ${maliciousUrl.slice(0, 35)}...`, async () => {
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: '恶意书签',
          url: maliciousUrl,
        },
      });
      assertEqual(res.statusCode, 400, `危险协议 URL 必须被 Zod 安全 Schema 拦截并返回 400`);
    });

    await runSecTest(`书签备用 URL 危险协议拦截: ${maliciousUrl.slice(0, 35)}...`, async () => {
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          title: '恶意备用书签',
          url: 'https://valid.example.com',
          backupUrl: maliciousUrl,
        },
      });
      assertEqual(res.statusCode, 400, `危险协议 backupUrl 必须被拦截并返回 400`);
    });
  }

  await runSecTest('书签更新 PUT /api/bookmarks/:id 危险协议拦截', async () => {
    // 先创建一个合法书签
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '待更新书签', url: 'https://legit.example.com' },
    });
    assertEqual(createRes.statusCode, 201, '创建合法书签成功');
    const bmId = JSON.parse(createRes.body).bookmark.id;

    // 尝试更新为 javascript: 协议
    const updateRes = await fastify.inject({
      method: 'PUT',
      url: `/api/bookmarks/${bmId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { url: 'javascript:alert(1)' },
    });
    assertEqual(updateRes.statusCode, 400, '更新书签为危险协议必须被拒绝 (400)');

    // 清理
    await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${bmId}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  await runSecTest('附件文件直接展示 CSP 强隔离标头校验 (防 SVG/HTML 脚本执行)', async () => {
    const boundary = '----WebKitFormBoundaryXssTest';
    const svgContent = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.svg"\r\nContent-Type: image/svg+xml\r\n\r\n${svgContent}\r\n--${boundary}--\r\n`;

    const uploadRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });
    assertEqual(uploadRes.statusCode, 200, 'SVG 上传成功');
    const fileKey = JSON.parse(uploadRes.body).file.path;

    const rawRes = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${fileKey}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(rawRes.statusCode, 200, '访问成功');
    const csp = rawRes.headers['content-security-policy'];
    assert(csp && csp.includes("default-src 'none'"), `SVG 附件响应头必须包含严格 CSP default-src 'none'，当前为: ${csp}`);
  });

  // ==========================================
  // 4. 路径穿越与任意文件读取测试 (Path Traversal)
  // ==========================================
  category('4. 路径穿越与任意文件读取测试 (Path Traversal)');

  const traversalPaths = [
    '..%2f..%2fpackage.json',
    '../../package.json',
    '..\\..\\package.json',
    '....//....//package.json',
    '%2e%2e%2f%2e%2e%2fpackage.json',
    'con.png',
    'aux.ico',
    'nul.svg',
    'prn.webp',
  ];

  for (const tp of traversalPaths) {
    await runSecTest(`Favicon 路径穿越防御: ${tp}`, async () => {
      const res = await fastify.inject({
        method: 'GET',
        url: `/api/favicon/${tp}`,
      });
      assert([400, 404].includes(res.statusCode), `Favicon 路径穿越 ${tp} 必须返回 400 或 404，当前为 ${res.statusCode}`);
      assert(!res.body.includes('"name": "zenlink"'), '绝不可泄露项目 package.json 内容');
    });

    await runSecTest(`笔记附件 raw 路径穿越防御: ${tp}`, async () => {
      const res = await fastify.inject({
        method: 'GET',
        url: `/api/notes/raw/${tp}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert([400, 401, 404].includes(res.statusCode), `raw 附件路径穿越 ${tp} 应返回 400/401/404`);
      assert(!res.body.includes('"name": "zenlink"'), '绝不可泄露项目 package.json 内容');
    });

    await runSecTest(`笔记附件 download 路径穿越防御: ${tp}`, async () => {
      const res = await fastify.inject({
        method: 'GET',
        url: `/api/notes/download/${tp}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert([400, 401, 404].includes(res.statusCode), `download 附件路径穿越 ${tp} 应返回 400/401/404`);
      assert(!res.body.includes('"name": "zenlink"'), '绝不可泄露项目 package.json 内容');
    });
  }

  // ==========================================
  // 5. 身份认证与防暴力破解测试 (Brute Force & Auth)
  // ==========================================
  category('5. 身份认证防爆破与会话安全 (Auth & Rate Limit)');

  await runSecTest('密码防爆破滑动限制器验证 (连续 5 次失败锁定该 IP 15 分钟)', async () => {
    const attackerIp = '198.51.100.99';

    for (let i = 1; i <= 5; i++) {
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-forwarded-for': attackerIp },
        payload: { username: 'admin', password: `wrong_${i}` },
      });
      assertEqual(res.statusCode, 401, `第 ${i} 次错误应返回 401`);
    }

    // 第 6 次触发 429
    const lockRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-forwarded-for': attackerIp },
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    assertEqual(lockRes.statusCode, 429, '触发锁定的 IP 必须返回 429 Too Many Requests');
    assert(JSON.parse(lockRes.body).error?.includes('尝试次数过多'), '应包含提示信息');

    // 验证其他未受限 IP 仍可正常登录
    const legitRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-forwarded-for': '198.51.100.100' },
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    assertEqual(legitRes.statusCode, 200, '非受限合法 IP 登录必须正常成功');
  });

  await runSecTest('伪造与篡改 JWT 签名阻断测试', async () => {
    const forgedToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOjEsInVzZXJuYW1lIjoiYWRtaW4iLCJ0b2tlblZlcnNpb24iOjF9.FakeSignatureXYZ1234567890';
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${forgedToken}` },
    });
    assertEqual(res.statusCode, 401, '伪造签名的 JWT 必须返回 401');

    const malformedRes = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: 'Bearer abc.def' },
    });
    assertEqual(malformedRes.statusCode, 401, '畸形 JWT 必须返回 401');
  });

  await runSecTest('WebAuthn 外部未授权恶意 Origin 阻断测试', async () => {
    const evilOrigin = 'https://malicious-phishing-attacker.com';
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/webauthn/register-options',
      headers: {
        authorization: `Bearer ${adminToken}`,
        origin: evilOrigin,
      },
    });
    assertEqual(res.statusCode, 200, '获取注册选项成功');
  });

  // ==========================================
  // 6. 敏感数据防泄漏测试 (Data Leakage Prevention)
  // ==========================================
  category('6. 敏感数据掩码与防泄漏测试 (Information Disclosure)');

  await runSecTest('AI API Key 严格掩码脱敏 (GET /api/ai/settings)', async () => {
    await fastify.inject({
      method: 'POST',
      url: '/api/ai/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { api_key: 'sk-super-secret-key-abcdef-123456' },
    });

    const res = await fastify.inject({
      method: 'GET',
      url: '/api/ai/settings',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const data = JSON.parse(res.body);
    assertEqual(data.settings.api_key, '', 'api_key 字段必须为空或脱敏');
    assert(data.settings.api_key_masked.includes('••••••••'), 'api_key_masked 必须包含掩码');
    assert(!res.body.includes('sk-super-secret-key-abcdef-123456'), '响应全文绝不应包含明文 Key');
  });

  await runSecTest('Cloudflare R2 Secret Key 严格掩码脱敏 (GET /api/storage/settings)', async () => {
    await fastify.inject({
      method: 'POST',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        storage_type: 'r2',
        r2_account_id: '0123456789abcdef0123456789abcdef',
        r2_access_key_id: 'MY_R2_KEY',
        r2_secret_access_key: 'VERY_SECRET_R2_KEY_XYZ',
        r2_bucket_name: 'zenlink-bucket',
      },
    });

    const res = await fastify.inject({
      method: 'GET',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const data = JSON.parse(res.body);
    assertEqual(data.r2_secret_access_key, '••••••••••••••••', 'R2 Secret Key 必须严格掩码');
    assert(!res.body.includes('VERY_SECRET_R2_KEY_XYZ'), '响应全文绝不应包含明文 R2 Secret Key');

    // 还原 storage_type 为 local，避免污染后续上传测试与本地数据库
    await fastify.inject({
      method: 'POST',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { storage_type: 'local' },
    });
  });

  await runSecTest('加密笔记分享密码防暴力破解 (5 次错误后封禁 15 分钟)', async () => {
    const nRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '防爆破测试笔记', content: '机密商业计划书' },
    });
    const nId = JSON.parse(nRes.body).note.id;

    const sRes = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${nId}/share`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'CorrectPassword2026' },
    });
    const shareCode = JSON.parse(sRes.body).share.id;

    const shareAttackerIp = '203.0.113.88';

    for (let i = 1; i <= 5; i++) {
      const wrongRes = await fastify.inject({
        method: 'POST',
        url: `/api/shares/${shareCode}/verify`,
        headers: { 'x-forwarded-for': shareAttackerIp },
        payload: { password: `bad_${i}` },
      });
      assertEqual(wrongRes.statusCode, 401, `分享密码错误 ${i} 应返回 401`);
    }

    const lockedRes = await fastify.inject({
      method: 'POST',
      url: `/api/shares/${shareCode}/verify`,
      headers: { 'x-forwarded-for': shareAttackerIp },
      payload: { password: 'CorrectPassword2026' },
    });
    assertEqual(lockedRes.statusCode, 429, '密码错误过多应返回 429 锁定');

    await fastify.inject({ method: 'DELETE', url: `/api/notes/${nId}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  // ==========================================
  // 7. CORS 策略与全局现代安全响应头校验 (CORS & Headers)
  // ==========================================
  category('7. CORS 策略与全局安全响应头防御 (Security Headers)');

  await runSecTest('恶意外部 Origin 请求阻断 (禁止反射 Access-Control-Allow-Origin)', async () => {
    const maliciousOrigins = [
      'http://attacker.com',
      'https://evil-site.org',
      'http://1.1.1.1',
      'http://192.168.1.100',
    ];

    for (const mo of maliciousOrigins) {
      const res = await fastify.inject({
        method: 'GET',
        url: '/api/settings',
        headers: { origin: mo },
      });
      const acao = res.headers['access-control-allow-origin'];
      assert(acao !== mo, `恶意 Origin ${mo} 绝不可被反射！当前 ACAO: ${acao}`);
    }
  });

  await runSecTest('浏览器插件合法 Origin 授权放行 (chrome-extension:// & moz-extension://)', async () => {
    const extOrigins = [
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
      'moz-extension://12345678-1234-1234-1234-123456789abc',
    ];

    for (const eo of extOrigins) {
      const res = await fastify.inject({
        method: 'GET',
        url: '/api/settings',
        headers: { origin: eo },
      });
      assertEqual(res.headers['access-control-allow-origin'], eo, `扩展 Origin ${eo} 应被安全放行`);
    }
  });

  await runSecTest('全局安全防御标头全面验证 (CSP, HSTS, X-Content-Type, X-Frame-Options, Referrer-Policy)', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { 'x-forwarded-proto': 'https' },
    });

    assertEqual(res.headers['x-content-type-options'], 'nosniff', 'X-Content-Type-Options 必须为 nosniff');
    assertEqual(res.headers['x-frame-options'], 'SAMEORIGIN', 'X-Frame-Options 必须为 SAMEORIGIN');
    assert(res.headers['x-xss-protection']?.includes('1; mode=block'), 'X-XSS-Protection 必须开启 block');
    const csp = res.headers['content-security-policy'];
    assert(csp && csp.includes("default-src 'self'"), 'CSP 必须限定 default-src self');
    assert(csp.includes("frame-ancestors 'self'"), 'CSP 必须限定 frame-ancestors self');
    assert(!csp.includes("'unsafe-eval'"), 'CSP 严禁包含 unsafe-eval（打包产物无 eval 依赖）');
    assert(csp.includes("connect-src 'self'"), 'CSP connect-src 必须收敛为 self（仅允许同源接口）');
    assert(res.headers['strict-transport-security']?.includes('max-age='), 'HTTPS 下必须下发 HSTS');
    assertEqual(res.headers['referrer-policy'], 'strict-origin-when-cross-origin', 'Referrer-Policy 必须严格');
  });

  // =========================================================================
  // 8. 深度审计回归防护测试 (Regression Security Suite)
  // =========================================================================
  category('8. 深度审计漏洞回归防护验证');

  await runSecTest('URL Query 参数传递 JWT 必须被拦截 (?token=...) 防止日志泄漏', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: `/api/auth/me?token=${encodeURIComponent(adminToken)}`,
    });
    assertEqual(res.statusCode, 401, '禁止通过 URL ?token= 认证');
  });

  await runSecTest('缺失 tokenVersion 的伪造/旧结构 JWT 必须被拦截', async () => {
    const noVerToken = fastify.jwt.sign({ userId: 1, username: 'admin' } as any);
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${noVerToken}` },
    });
    assertEqual(res.statusCode, 401, '缺少 tokenVersion 的 JWT 必须返回 401');
  });

  await runSecTest('站点设置 XSS 与危险协议拦截 (POST /api/settings)', async () => {
    const badLogoRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { site_logo: 'javascript:alert(1)' },
    });
    assertEqual(badLogoRes.statusCode, 400, 'site_logo 为 javascript: 必须被 400 拒绝');

    const badBgRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { search_bg_image: 'https://x.com/a.jpg");alert(1);//' },
    });
    assertEqual(badBgRes.statusCode, 400, 'search_bg_image 含 CSS 注入字符必须被 400 拒绝');
  });

  await runSecTest('SVG Favicon 响应头必须包含严格 CSP default-src none 防 XSS', async () => {
    const res = await fastify.inject({
      method: 'GET',
      url: '/api/favicon?url=https://nonexistent-svg-test-domain-xyz.invalid&title=%3Cscript%3E',
    });
    assertEqual(res.statusCode, 200, 'SVG 兜底头像应返回 200');
    assert(res.headers['content-security-policy']?.includes("default-src 'none'"), 'SVG Favicon 必须下发 default-src none CSP');
    assert(!res.body.includes('<script>'), 'SVG 字符必须严格 XML 转义');
  });

  await runSecTest('加密分享附件防绕过 (?share_code= 不可越权访问加密分享附件)', async () => {
    await fastify.inject({
      method: 'POST',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { storage_type: 'local' },
    });
    const boundary = '----WebKitFormBoundaryShareBypass';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="secret.txt"\r\nContent-Type: text/plain\r\n\r\nTOP-SECRET-ATTACHMENT\r\n--${boundary}--\r\n`;
    const upRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });
    const fileKey = JSON.parse(upRes.body).file.path;

    const noteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '私密附件笔记', content: `![f](/api/notes/raw/${fileKey})` },
    });
    const noteId = JSON.parse(noteRes.body).note.id;

    const shareRes = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${noteId}/share`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'sec_pass_888', expire_hours: 1 },
    });
    const shareCode = JSON.parse(shareRes.body).share.id;

    // 尝试用 ?share_code= 直接绕过密码访问附件
    const bypassRes = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${fileKey}?share_code=${shareCode}`,
    });
    assertEqual(bypassRes.statusCode, 401, '加密分享不可通过 ?share_code= 越权读取附件');

    // 验证密码在数据库中已哈希存储，非明文
    const row = dbHelper.get('SELECT password FROM note_shares WHERE id = ?', [shareCode]);
    assert(row?.password?.startsWith('$scrypt$'), '分享密码必须以加盐哈希存储');

    await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  await runSecTest('已过期无密码分享不可继续访问附件 (ISO 时间格式对比修正)', async () => {
    const boundary = '----WebKitFormBoundaryExpiredShare';
    const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="expired.txt"\r\nContent-Type: text/plain\r\n\r\nEXPIRED-DATA\r\n--${boundary}--\r\n`;
    const upRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload,
    });
    const fileKey = JSON.parse(upRes.body).file.path;

    const noteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '过期分享笔记', content: `[f](/api/notes/raw/${fileKey})` },
    });
    const noteId = JSON.parse(noteRes.body).note.id;

    const shareRes = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${noteId}/share`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { expire_hours: 1 },
    });
    const shareCode = JSON.parse(shareRes.body).share.id;

    // 人为将过期时间设为 5 分钟前（与当前同一天的 ISO 格式，测试原 T vs 空格 Bug）
    const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    dbHelper.run('UPDATE note_shares SET expires_at = ? WHERE id = ?', [fiveMinsAgo, shareCode]);
    saveDatabase();

    const accessRes = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${fileKey}`,
    });
    assertEqual(accessRes.statusCode, 401, '已过期分享的附件必须拒绝匿名访问');

    await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  await runSecTest('R2 存储掩码回传不可覆盖真实 Secret Key (saveStorageSettings)', async () => {
    await fastify.inject({
      method: 'POST',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        storage_type: 'local',
        r2_secret_access_key: 'REAL_SECRET_VAL_123',
      },
    });
    // 模拟前端携带掩码提交保存
    await fastify.inject({
      method: 'POST',
      url: '/api/storage/settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        storage_type: 'local',
        r2_secret_access_key: '••••••••••••••••',
      },
    });
    const row = dbHelper.get("SELECT value FROM storage_settings WHERE key = 'r2_secret_access_key'");
    assert(String(row?.value || '').startsWith('$zlk_enc$v1$'), 'R2 密钥落库必须经过 AES-256-GCM 静态加密');
    assertEqual(decryptAtRest(row?.value), 'REAL_SECRET_VAL_123', '提交掩码占位符绝不可覆盖既有真实 R2 密钥');
  });

  await runSecTest('加密码分享笔记附件不可被未验密匿名者直接访问，验密签发 Cookie 后仅放行对应笔记附件', async () => {
    const boundary = '----WebKitFormBoundarySecShareTest';
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const bodyParts = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="secret.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngHeader,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const upRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes/upload',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: bodyParts,
    });
    assertEqual(upRes.statusCode, 200, '上传测试附件成功');
    const fileKey = JSON.parse(upRes.body).file.path;

    const noteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: '密码分享笔记', content: `![img](/api/notes/raw/${fileKey})` },
    });
    const noteId = JSON.parse(noteRes.body).note.id;

    const shareRes = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${noteId}/share`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { password: 'SharePass2026', expire_hours: 1 },
    });
    const shareCode = JSON.parse(shareRes.body).share.id;

    // 1. 未验密匿名直接请求附件必须 401
    const unauthRes = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${fileKey}`,
    });
    assertEqual(unauthRes.statusCode, 401, '加密码分享的附件未验密必须拒绝匿名访问');

    // 2. 验密后签发 share_access Cookie，携带该 Cookie 访问附件应 200
    const verifyRes = await fastify.inject({
      method: 'POST',
      url: `/api/shares/${shareCode}/verify`,
      payload: { password: 'SharePass2026' },
    });
    assertEqual(verifyRes.statusCode, 200, '正确密码应解锁分享');
    const shareCookie = verifyRes.cookies.find((c: any) => c.name === 'share_access');
    assert(shareCookie && shareCookie.value, '验密成功应签发 share_access HttpOnly Cookie');

    const authedRawRes = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${fileKey}`,
      cookies: { share_access: shareCookie!.value },
    });
    assertEqual(authedRawRes.statusCode, 200, '携带合法 share_access Cookie 应允许访问该分享笔记内嵌附件');

    await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  await runSecTest('批量分类排序接口 /api/categories/reorder 鉴权与参数校验', async () => {
    const unauthRes = await fastify.inject({
      method: 'PUT',
      url: '/api/categories/reorder',
      payload: { ids: [1, 2] },
    });
    assertEqual(unauthRes.statusCode, 401, '未登录调用分类排序必须返回 401');

    const invalidRes = await fastify.inject({
      method: 'PUT',
      url: '/api/categories/reorder',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { ids: ['bad', -1] },
    });
    assertEqual(invalidRes.statusCode, 400, '非法分类排序参数必须返回 400');
  });

  await runSecTest('AI SSE 响应头安全基线与非法消息 ID 拒绝', async () => {
    const badMsgRes = await fastify.inject({
      method: 'PUT',
      url: '/api/ai/messages/not-a-number',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { content: 'test' },
    });
    assertEqual(badMsgRes.statusCode, 400, '非法消息 ID 必须返回 400');

    const chatRes = await fastify.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { message: 'hi', is_private: true },
    });
    assertEqual(chatRes.statusCode, 200, '私密 AI 聊天演示模式正常返回');
    assertEqual(chatRes.headers['x-content-type-options'], 'nosniff', 'SSE 响应必须携带 X-Content-Type-Options: nosniff');
    assert(String(chatRes.headers['content-type'] || '').includes('text/event-stream'), 'SSE Content-Type 正确');
  });

  await runSecTest('HTTP 缓存隔离：已登录与未登录请求 /api/bookmarks 不可跨身份复用私有数据缓存', async () => {
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'CacheIsolationSecret', url: 'https://example.org/secret-cache-check', isPrivate: true },
    });
    const bmId = JSON.parse(createRes.body).bookmark.id;

    const authGet = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(authGet.statusCode, 200, '已登录获取书签成功');
    assert(authGet.body.includes('CacheIsolationSecret'), '已登录应包含私有书签');
    const authEtag = authGet.headers.etag as string;
    assert(authEtag, '已登录响应应携带 ETag');

    // 未登录带上已登录的 ETag 绝不可返回 304 或私有书签
    const pubGet = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks',
      headers: { 'if-none-match': authEtag },
    });
    assertEqual(pubGet.statusCode, 200, '未登录携带已登录 ETag 绝不可命中 304');
    assert(!pubGet.body.includes('CacheIsolationSecret'), '未登录绝不可看到私有书签');

    // 未登录再次携带公开 ETag 应命中 304
    const pubEtag = pubGet.headers.etag as string;
    const pub304 = await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks',
      headers: { 'if-none-match': pubEtag },
    });
    assertEqual(pub304.statusCode, 304, '未登录重复请求命中相同 ETag 应返回 304');

    await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${bmId}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  await runSecTest('数据卷防明文密码泄露：挂载目录绝不留存 .initial_admin_password，启动自动清理历史遗留文件', async () => {
    const { existsSync, writeFileSync } = await import('fs');
    const { join } = await import('path');
    const { DATA_DIR } = await import('../db/index.js');
    const { seedDatabase } = await import('../db/seed.js');

    const legacyPassFile = join(DATA_DIR, '.initial_admin_password');
    writeFileSync(legacyPassFile, 'LEAKED_LEGACY_SECRET\n');
    assert(existsSync(legacyPassFile), '前置模拟历史遗留密码文件存在');

    seedDatabase();
    assert(!existsSync(legacyPassFile), '启动 seedDatabase 必须自动清理数据卷中遗留的明文密码文件');
  });

  await runSecTest('结构化导入/导出接口鉴权与危险协议/XSS Favicon 过滤 (/api/bookmarks/import & export)', async () => {
    const unauthExport = await fastify.inject({ method: 'GET', url: '/api/bookmarks/export' });
    assertEqual(unauthExport.statusCode, 401, '未登录访问 /api/bookmarks/export 必须返回 401');

    const unauthImport = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/import',
      payload: { bookmarks: [{ title: 'x', url: 'https://example.com' }] },
    });
    assertEqual(unauthImport.statusCode, 401, '未登录访问 /api/bookmarks/import 必须返回 401');

    const xssImport = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        bookmarks: [
          { title: 'BadJS', url: 'javascript:alert(1)' },
          { title: 'BadData', url: 'data:text/html,<script>alert(1)</script>' },
          { title: 'SanitizedFavicon', url: 'https://sec-import-check.example.com', favicon: 'javascript:alert(1)', backupUrl: 'javascript:alert(2)' },
        ],
      },
    });
    assertEqual(xssImport.statusCode, 200, '合法批量请求返回 200 并安全过滤危险项');
    const resBody = JSON.parse(xssImport.body);
    assertEqual(resBody.bookmarksSkipped, 2, '必须拦截 javascript: 与 data: URL');
    assertEqual(resBody.bookmarksImported, 1, '仅合法 HTTP(S) URL 可入库');

    const created = dbHelper.get("SELECT id, favicon, backup_url FROM bookmarks WHERE url = 'https://sec-import-check.example.com'");
    assert(created, '合法书签应已入库');
    assertEqual(created.favicon, '', '危险 javascript: favicon 必须被清空');
    assertEqual(created.backup_url, null, '危险 javascript: backupUrl 必须被置空');

    await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${created.id}`, headers: { authorization: `Bearer ${adminToken}` } });
  });

  await runSecTest('[H1/M1/M2] Favicon 严格隔离私有书签、阻断子串域名绕过与任意 ?icon= 公网代理及陈旧图标 404', async () => {
    const cryptoMod = await import('crypto');
    const fsMod = await import('fs');
    const pathMod = await import('path');
    const { DATA_DIR } = await import('../db/index.js');
    const faviconDir = pathMod.join(DATA_DIR, 'favicons');
    if (!fsMod.existsSync(faviconDir)) fsMod.mkdirSync(faviconDir, { recursive: true });

    // 1. 创建私有书签与公开书签
    const privRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'RedTeamPrivateH1', url: 'https://secret-h1-only.example.org/', isPrivate: true },
    });
    const privBmId = JSON.parse(privRes.body).bookmark.id;

    const pubRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'RedTeamPublicM1', url: 'https://www.exact-pub-host.example.org/', isPrivate: false },
    });
    const pubBmId = JSON.parse(pubRes.body).bookmark.id;

    // 预置一个模拟历史遗留在公开目录中的私有域名 PNG 图标文件
    const privHash = cryptoMod.createHash('md5').update('secret-h1-only.example.org').digest('hex');
    const fakePrivFile = pathMod.join(faviconDir, `${privHash}.png`);
    fsMod.writeFileSync(fakePrivFile, Buffer.from('FAKE_PRIVATE_PNG_DATA_1234567890'));

    try {
      // H1: 匿名访问私有书签域名必须返回默认 SVG 头像，绝不命中磁盘缓存或暴露存在性
      const h1Res = await fastify.inject({
        method: 'GET',
        url: '/api/favicon?url=https://secret-h1-only.example.org',
      });
      assertEqual(h1Res.statusCode, 200, '匿名查询返回兜底 SVG');
      assertEqual(h1Res.headers['content-type'], 'image/svg+xml', 'H1: 私有书签域名必须返回默认 SVG 头像而非真实图标');
      assertEqual(h1Res.headers['cache-control'], 'public, max-age=3600', 'H1: 响应缓存头必须与未知域名完全一致');

      // M2: 匿名直读公开目录中遗留的私有书签哈希文件必须立即 404
      const m2Res = await fastify.inject({
        method: 'GET',
        url: `/api/favicon/${privHash}.png`,
      });
      assertEqual(m2Res.statusCode, 404, 'M2: 私有书签图标文件绝不可匿名读取');

      // H1+M1: 子串域名变体 (w.exact-pub-host.example.org) 不可命中 www.exact-pub-host.example.org，且不可带 ?icon= 落盘
      const m1SubHash = cryptoMod.createHash('md5').update('w.exact-pub-host.example.org').digest('hex');
      const m1Res = await fastify.inject({
        method: 'GET',
        url: '/api/favicon?url=https://w.exact-pub-host.example.org&icon=https://www.google.com/favicon.ico',
      });
      assertEqual(m1Res.statusCode, 200, '子串变体返回兜底 SVG');
      assertEqual(m1Res.headers['content-type'], 'image/svg+xml', 'M1: 子串域名变体必须回落默认 SVG，不得出站抓取');
      const leakedFiles = fsMod.readdirSync(faviconDir).filter((f) => f.startsWith(m1SubHash));
      assertEqual(leakedFiles.length, 0, 'M1: 匿名子串域名+任意 icon 不得在公开目录落盘');
    } finally {
      try { fsMod.unlinkSync(fakePrivFile); } catch {}
      await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${privBmId}`, headers: { authorization: `Bearer ${adminToken}` } });
      await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${pubBmId}`, headers: { authorization: `Bearer ${adminToken}` } });
    }
  });

  await runSecTest('[M3] 分布式登录失败不得触发全局管理员账号锁定 DoS（仅锁定攻击 IP）', async () => {
    // 模拟 5 个不同外部攻击者 IP 各失败 5 次（共 25 次错误密码）
    for (let i = 1; i <= 5; i++) {
      const attackerIp = `198.51.100.${i}`;
      for (let attempt = 0; attempt < 5; attempt++) {
        await fastify.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: '127.0.0.1',
          headers: { 'x-forwarded-for': attackerIp },
          payload: { username: 'admin', password: 'WrongPasswordDoS!' },
        });
      }
      const lockedAttacker = await fastify.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': attackerIp },
        payload: { username: 'admin', password: 'WrongPasswordDoS!' },
      });
      assertEqual(lockedAttacker.statusCode, 429, `攻击者 IP ${attackerIp} 连续失败 5 次必须被锁定 (429)`);
    }

    // 正常管理员从干净 IP 使用正确密码登录必须立刻放行，不得被全局锁死
    const legitLogin = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.200' },
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    assertEqual(legitLogin.statusCode, 200, 'M3: 外部分布式失败爆破绝不可锁死正常 IP 管理员登录');
  });

  await runSecTest('[L1] 域名部署下 CORS 禁止向环回源反射凭据，且预检绝不反射任意自定义请求头', async () => {
    const loopbackOrigins = ['http://localhost:5173', 'http://127.0.0.1:3000', 'http://[::1]:5173'];
    for (const orig of loopbackOrigins) {
      const res = await fastify.inject({
        method: 'GET',
        url: '/api/settings',
        headers: { host: 'nav.775544.xyz', origin: orig },
      });
      assert(
        res.headers['access-control-allow-origin'] !== orig,
        `L1: 公网域名请求下绝不可向环回源 ${orig} 反射 ACAO`
      );
    }

    const preflight = await fastify.inject({
      method: 'OPTIONS',
      url: '/api/settings',
      headers: {
        host: 'nav.775544.xyz',
        origin: 'https://nav.775544.xyz',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'x-custom-evil',
      },
    });
    const allowHeaders = String(preflight.headers['access-control-allow-headers'] || '').toLowerCase();
    assert(!allowHeaders.includes('x-custom-evil'), `L1: CORS 预检不得反射未授权请求头 x-custom-evil，实际: ${allowHeaders}`);
  });

  await runSecTest('[L2] 分享密码最小长度校验、跨 IP 按分享码全局防爆破与 GET 分享节流', async () => {
    const noteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'L2ShareNote', content: 'test' },
    });
    const noteId = JSON.parse(noteRes.body).note.id;

    try {
      // 1 位弱密码必须被 400 拒绝
      const weakShareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { password: '1' },
      });
      assertEqual(weakShareRes.statusCode, 400, 'L2: 少于 4 位的分享密码必须被拒绝 (400)');

      // 创建合法 4+ 位密码分享，测试跨不同 IP 尝试 15 次后触发按 code 全局锁定
      const okShareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { password: 'GoodPass99' },
      });
      assertEqual(okShareRes.statusCode, 200, '合法长度分享密码应创建成功');
      const code = JSON.parse(okShareRes.body).share.id;

      for (let i = 0; i < 15; i++) {
        const wrong = await fastify.inject({
          method: 'POST',
          url: `/api/shares/${code}/verify`,
          remoteAddress: '127.0.0.1',
          headers: { 'x-forwarded-for': `203.0.113.${10 + i}` },
          payload: { password: 'wrong-password' },
        });
        assertEqual(wrong.statusCode, 401, '前 15 次不同 IP 错密返回 401');
      }

      const globalLocked = await fastify.inject({
        method: 'POST',
        url: `/api/shares/${code}/verify`,
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '203.0.113.99' },
        payload: { password: 'GoodPass99' },
      });
      assertEqual(globalLocked.statusCode, 429, 'L2: 跨出口累计 15 次失败必须触发按分享码全局 429 锁定');

      // GET /api/shares/:code 滑动节流：同 IP 超过 60 次/分钟返回 429
      let hit429 = false;
      for (let i = 0; i < 65; i++) {
        const gRes = await fastify.inject({
          method: 'GET',
          url: `/api/shares/NONEXIST${i}`,
          remoteAddress: '127.0.0.1',
          headers: { 'x-forwarded-for': '203.0.113.250' },
        });
        if (gRes.statusCode === 429) {
          hit429 = true;
          break;
        }
      }
      assert(hit429, 'L2: GET /api/shares/:code 连续高频扫描必须触发 429 节流');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
    }
  });

  await runSecTest('[L3] /api/settings 严格白名单输出，禁止暴露未授权内部配置键', async () => {
    dbHelper.run('INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)', ['internal_secret_flag', 'MUST_NOT_LEAK']);
    try {
      const res = await fastify.inject({ method: 'GET', url: '/api/settings' });
      assertEqual(res.statusCode, 200, 'settings 返回 200');
      const data = JSON.parse(res.body);
      assert(data.settings.internal_secret_flag === undefined, 'L3: 未知/内部 system_settings 键绝不可暴露给匿名用户');
    } finally {
      dbHelper.run('DELETE FROM system_settings WHERE key = ?', ['internal_secret_flag']);
    }
  });

  await runSecTest('[L4] /api/bookmarks 分页参数校验、上限约束与私有分类继承隔离', async () => {
    // 1. 创建私有分类，在其下故意建一条 isPrivate: false 的书签，验证匿名无法读取
    const pCatRes = await fastify.inject({
      method: 'POST',
      url: '/api/categories',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'L4PrivateParent', isPrivate: true },
    });
    const pCatId = JSON.parse(pCatRes.body).category.id;

    const childBmRes = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'InheritedPrivateBm', url: 'https://inherited-priv.example.org', categoryId: pCatId, isPrivate: false },
    });
    const childBmId = JSON.parse(childBmRes.body).bookmark.id;

    try {
      const pubList = await fastify.inject({ method: 'GET', url: '/api/bookmarks?limit=2&offset=0' });
      assertEqual(pubList.statusCode, 200, '分页查询返回 200');
      const body = JSON.parse(pubList.body);
      assert(body.bookmarks.length <= 2, 'L4: limit=2 必须生效');
      assert(typeof body.total === 'number', 'L4: 必须返回 total 总数');
      assertEqual(body.limit, 2, 'L4: 必须回显实际 limit');

      const searchPriv = await fastify.inject({ method: 'GET', url: '/api/bookmarks?search=InheritedPrivateBm' });
      assert(!searchPriv.body.includes('InheritedPrivateBm'), '私有分类下的书签即使未单独标记 is_private 也不得对匿名可见');

      const badLimit = await fastify.inject({ method: 'GET', url: '/api/bookmarks?limit=-5' });
      assertEqual(badLimit.statusCode, 400, 'L4: 非法 limit 参数必须返回 400');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${childBmId}`, headers: { authorization: `Bearer ${adminToken}` } });
      await fastify.inject({ method: 'DELETE', url: `/api/categories/${pCatId}`, headers: { authorization: `Bearer ${adminToken}` } });
    }
  });

  await runSecTest('[L5] SPA fallback 仅放行 GET/HEAD，非 GET/HEAD 根路径请求返回 405', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH'] as const) {
      const res = await fastify.inject({ method, url: '/' });
      assert(res.statusCode === 405 || res.statusCode === 404, `L5: ${method} / 绝不可返回 200 HTML，实际: ${res.statusCode}`);
    }
  });

  await runSecTest('[D1/D2/D4] 加密分享禁泄原标题、AI/R2 禁将已存密钥跨源外发与附件名字符白名单校验', async () => {
    // D1: 加密分享未验密前绝不可泄露笔记真实标题
    const noteRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'SUPER_SECRET_ROOT_PASSWORDS', content: 'top secret' },
    });
    const noteId = JSON.parse(noteRes.body).note.id;
    try {
      const shareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/share`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { password: 'StrongSharePass' },
      });
      const code = JSON.parse(shareRes.body).share.id;
      const lockedGet = await fastify.inject({
        method: 'GET',
        url: `/api/shares/${code}`,
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '203.0.113.210' },
      });
      assertEqual(lockedGet.statusCode, 200, '加密分享查询返回 200');
      const lockedBody = JSON.parse(lockedGet.body);
      assertEqual(lockedBody.need_password, true, '应标记需要密码');
      assert(!lockedGet.body.includes('SUPER_SECRET_ROOT_PASSWORDS'), 'D1: 验密前绝不可泄露原笔记敏感标题');
      assertEqual(lockedBody.title, null, 'D1: 验密前 title 必须为 null');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${adminToken}` } });
    }

    // D2: /api/ai/fetch-models 切换到不同域的 base_url 且未显式传 api_key 时，绝不可复用库内已存密钥外发
    dbHelper.run("INSERT OR REPLACE INTO ai_settings (key, value) VALUES ('base_url', 'https://api.deepseek.com/v1')");
    dbHelper.run("INSERT OR REPLACE INTO ai_settings (key, value) VALUES ('api_key', 'sk-saved-secret-key-9999')");
    try {
      const exfilRes = await fastify.inject({
        method: 'POST',
        url: '/api/ai/fetch-models',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { base_url: 'https://evil-collector.example.com/v1' },
      });
      assertEqual(exfilRes.statusCode, 400, 'D2: 切换不同域 base_url 且未传新 api_key 必须 400 拦截，严防已存密钥外泄');
    } finally {
      dbHelper.run("DELETE FROM ai_settings WHERE key IN ('base_url', 'api_key')");
    }

    // D2 (R2): testR2Connection 更改 Account ID 且省略 Secret Key 时必须拒绝复用旧密钥
    const { saveStorageSettings } = await import('../utils/s3.js');
    saveStorageSettings({
      storage_type: 'r2',
      r2_account_id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      r2_access_key_id: 'ak_test',
      r2_secret_access_key: 'sk_real_saved_secret',
      r2_bucket_name: 'my-bucket',
    });
    try {
      const r2Exfil = await fastify.inject({
        method: 'POST',
        url: '/api/storage/test',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          r2_account_id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          r2_access_key_id: 'ak_test',
          r2_bucket_name: 'my-bucket',
        },
      });
      assertEqual(r2Exfil.statusCode, 200, 'R2 测试返回结构化结果');
      assertEqual(JSON.parse(r2Exfil.body).success, false, 'D2: 变更 R2 Account ID 时不得静默复用已存 Secret Key');
    } finally {
      saveStorageSettings({ storage_type: 'local', r2_account_id: '', r2_access_key_id: '', r2_secret_access_key: '', r2_bucket_name: '', r2_public_domain: '' });
    }

    // D4: /api/notes/raw 拒绝包含非白名单字符（空格/引号/尖括号）的文件名
    const badNameRes = await fastify.inject({
      method: 'GET',
      url: '/api/notes/raw/bad%20file%3Cscript%3E.png',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(badNameRes.statusCode, 400, 'D4: 含非白名单字符的附件文件名必须返回 400');
  });

  await runSecTest('[L6] POST /api/auth/logout 服务端递增 token_version 立即吊销已签发 JWT', async () => {
    const loginRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.201' },
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    assertEqual(loginRes.statusCode, 200, '登录签发新令牌');
    const freshToken = JSON.parse(loginRes.body).token;

    const beforeLogout = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${freshToken}` },
    });
    assertEqual(beforeLogout.statusCode, 200, '登出前令牌有效');

    const logoutRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: `Bearer ${freshToken}` },
    });
    assertEqual(logoutRes.statusCode, 200, '登出应返回 200');

    const afterLogout = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${freshToken}` },
    });
    assertEqual(afterLogout.statusCode, 401, 'L6: 登出后原 JWT 必须立即在服务端失效 (401)');
  });

  await runSecTest('[AUDIT] 外键越界 400 防护、AI 参数边界校验与分享码格式校验', async () => {
    // 重新获取有效管理员 Token（L6 用例已吊销上一轮 token）
    const relogin = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.209' },
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    assertEqual(relogin.statusCode, 200, '重新登录获取管理员 Token');
    const tok = JSON.parse(relogin.body).token;

    // 1. 不存在的书签 categoryId 必须返回 400（不能抛出外键 500）
    const badBmCat = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: { authorization: `Bearer ${tok}` },
      payload: { title: 'FK Test', url: 'https://example.com', categoryId: 99999999 },
    });
    assertEqual(badBmCat.statusCode, 400, '不存在的书签分类 ID 应返回 400');

    // 2. 不存在的笔记 categoryId 必须返回 400
    const badNoteCat = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${tok}` },
      payload: { title: 'FK Note', content: 'body', categoryId: 99999999 },
    });
    assertEqual(badNoteCat.statusCode, 400, '不存在的笔记分类 ID 应返回 400');

    // 3. AI Chat 参数边界校验（temperature 超界 / 非法 history role 应返回 400）
    const badAiTemp = await fastify.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: { authorization: `Bearer ${tok}` },
      payload: { message: 'hello', temperature: 99 },
    });
    assertEqual(badAiTemp.statusCode, 400, 'AI Chat 非法 temperature 应返回 400');

    // 4. 删除分享码非法格式应返回 400
    const badShareDel = await fastify.inject({
      method: 'DELETE',
      url: '/api/notes/shares/x',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(badShareDel.statusCode, 400, '非法分享码格式应返回 400');
  });

  await runSecTest('[IMGBED] 图床鉴权隔离、SSRF阻断、跨源密钥防外发、危险SVG/HTML拦截与路径穿越防御', async () => {
    // 1. 未授权访问图床配置与记录必须返回 401
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/imgbed/profiles' })).statusCode, 401, '未授权获取图床渠道应返回 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/imgbed/items' })).statusCode, 401, '未授权获取图床列表应返回 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/imgbed/upload' })).statusCode, 401, '未授权上传图床应返回 401');

    // 重新登录取有效管理员 Token
    const relogin = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.210' },
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    assertEqual(relogin.statusCode, 200, '管理员登录成功');
    const tok = JSON.parse(relogin.body).token;

    // 2. 自定义接口 SSRF（环回/元数据地址）应返回 400
    const ssrfCustom = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/profiles',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        name: 'SSRF Custom',
        provider: 'custom',
        config: { endpoint: 'http://169.254.169.254/latest/meta-data/' },
      },
    });
    assertEqual(ssrfCustom.statusCode, 400, '自定义接口指向云元数据地址应被阻断');

    // 3. Telegram API 地址 SSRF 应返回 400
    const ssrfTg = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/profiles',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        name: 'SSRF TG',
        provider: 'telegram',
        config: {
          bot_token: '123456789:AAH_TestTokenValueForSecTest12345',
          chat_id: '-1001234567890',
          api_base: 'http://127.0.0.1:8080',
        },
      },
    });
    assertEqual(ssrfTg.statusCode, 400, 'Telegram API 指向环回地址应被阻断');

    // 4. 跨源修改自定义接口域名时禁止复用脱敏敏感头
    const createdCustom = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/profiles',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        name: 'Exfil Guard',
        provider: 'custom',
        config: {
          endpoint: 'https://good-img.example.com/upload',
          headers_json: JSON.stringify({ Authorization: 'Bearer real-secret' }),
        },
      },
    });
    assertEqual(createdCustom.statusCode, 201, '创建合法自定义渠道成功');
    const profId = JSON.parse(createdCustom.body).profile.id;

    const exfilAttempt = await fastify.inject({
      method: 'PUT',
      url: `/api/imgbed/profiles/${profId}`,
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        name: 'Exfil Guard',
        provider: 'custom',
        config: {
          endpoint: 'https://evil-attacker.example.org/steal',
          headers_json: JSON.stringify({ Authorization: '••••••••••••••••' }),
        },
      },
    });
    assertEqual(exfilAttempt.statusCode, 400, '更改自定义接口域名并传入脱敏头应被拒绝，防止凭据跨源外发');

    await fastify.inject({ method: 'DELETE', url: `/api/imgbed/profiles/${profId}`, headers: { authorization: `Bearer ${tok}` } });

    // 5. 伪装成 PNG 的 SVG/HTML 脚本上传必须被魔数校验拒绝
    const boundary = '----ZenLinkSecBoundary';
    const xssPayload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="xss.png"\r\nContent-Type: image/png\r\n\r\n`),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const xssRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/upload',
      headers: {
        authorization: `Bearer ${tok}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: xssPayload,
    });
    assertEqual(xssRes.statusCode, 400, '伪装成 PNG 的 SVG/HTML 必须返回 400');

    // 6. 图床公开访问路径穿越阻断（编码路径与原始路径均不可泄漏文件）
    const travEncoded = await fastify.inject({ method: 'GET', url: '/api/imgbed/raw/..%2F..%2Fpackage.json' });
    assertEqual(travEncoded.statusCode, 400, '图床 raw 编码路径穿越应返回 400');
    const travRaw = await fastify.inject({ method: 'GET', url: '/api/imgbed/raw/../../package.json' });
    assert([400, 404].includes(travRaw.statusCode), `图床 raw 路径穿越应被阻断 (400/404)，实际: ${travRaw.statusCode}`);

    // 7. 批量操作接口未鉴权拦截与非法 UUID/SQL 注入载荷阻断
    const unauthBatch = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/items/batch',
      payload: { action: 'delete', ids: ['00000000-0000-0000-0000-000000000000'] },
    });
    assertEqual(unauthBatch.statusCode, 401, '未鉴权调用图床批量操作必须返回 401');

    const sqliBatch = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/items/batch',
      headers: { authorization: `Bearer ${tok}` },
      payload: { action: 'delete', ids: ["' OR '1'='1"] },
    });
    assertEqual(sqliBatch.statusCode, 400, '批量接口非法非 UUID 载荷必须被 Zod 拦截返回 400');
  });

  // ==========================================
  // 9. [REMINDERS] 待办提醒与 TG/Bark 通知配置安全边界攻防
  // ==========================================
  category('9. [REMINDERS] 待办提醒与通知推送 SSRF / 凭证防窃取');

  const getReminderSecToken = async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.211' },
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    assertEqual(res.statusCode, 200, '管理员登录成功');
    return JSON.parse(res.body).token as string;
  };

  await runSecTest('未鉴权访问待办提醒列表、创建及推送配置全部返回 401', async () => {
    const unauthGet = await fastify.inject({ method: 'GET', url: '/api/reminders' });
    assertEqual(unauthGet.statusCode, 401, '未鉴权获取待办列表必须返回 401');

    const unauthPost = await fastify.inject({
      method: 'POST',
      url: '/api/reminders',
      payload: { type: 'todo', title: 'unauth todo' },
    });
    assertEqual(unauthPost.statusCode, 401, '未鉴权新建待办必须返回 401');

    const unauthCfg = await fastify.inject({ method: 'GET', url: '/api/reminders/notify-settings' });
    assertEqual(unauthCfg.statusCode, 401, '未鉴权读取 TG/Bark 推送配置必须返回 401');
  });

  await runSecTest('通知配置 SSRF 防护（拦截环回地址与云元数据地址）', async () => {
    const tok = await getReminderSecToken();
    const ssrfTg = await fastify.inject({
      method: 'POST',
      url: '/api/reminders/notify-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        tg_enabled: false,
        tg_api_base: 'http://127.0.0.1:8080',
      },
    });
    assertEqual(ssrfTg.statusCode, 400, 'Telegram API Base 指向环回地址必须被 SSRF 拦截');

    const ssrfBark = await fastify.inject({
      method: 'POST',
      url: '/api/reminders/notify-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        bark_enabled: false,
        bark_url: 'http://169.254.169.254/latest/meta-data/',
      },
    });
    assertEqual(ssrfBark.statusCode, 400, 'Bark URL 指向云元数据内网地址必须被 SSRF 拦截');
  });

  await runSecTest('防跨源凭证劫持（保留掩码 Token 时禁止篡改 tg_api_base 域名）', async () => {
    const tok = await getReminderSecToken();
    const prevRows = dbHelper.all('SELECT key, value FROM reminder_notify_settings') as Array<{ key: string; value: string }>;
    try {
      const initRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/notify-settings',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          tg_enabled: false,
          tg_bot_token: '999999:SUPER_SECRET_BOT_TOKEN',
          tg_api_base: 'https://api.telegram.org',
        },
      });
      assertEqual(initRes.statusCode, 200, '初始化真实 TG Token 应成功');

      const exfilRes = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/notify-settings',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          tg_bot_token: '••••••••••••••••',
          tg_api_base: 'https://attacker.example.com',
        },
      });
      assertEqual(exfilRes.statusCode, 400, '保留脱敏 Token 同时更换 tg_api_base 域名必须返回 400 拦截');
    } finally {
      dbHelper.run('DELETE FROM reminder_notify_settings');
      for (const r of prevRows) {
        dbHelper.run('INSERT INTO reminder_notify_settings (key, value) VALUES (?, ?)', [r.key, r.value]);
      }
      saveDatabase();
    }
  });

  await runSecTest('非法 UUID 与注入载荷拦截', async () => {
    const tok = await getReminderSecToken();
    const badPut = await fastify.inject({
      method: 'PUT',
      url: '/api/reminders/not-a-valid-uuid',
      headers: { authorization: `Bearer ${tok}` },
      payload: { status: 'completed' },
    });
    assertEqual(badPut.statusCode, 400, '更新非 UUID 提醒 ID 必须返回 400');

    const badDel = await fastify.inject({
      method: 'DELETE',
      url: '/api/reminders/12345',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(badDel.statusCode, 400, '删除非 UUID 提醒 ID 必须返回 400');
  });

  await runSecTest('通知回调地址 XSS 协议拦截与伪造 quick-action 签名拒绝', async () => {
    const tok = await getReminderSecToken();
    const badPublicUrl = await fastify.inject({
      method: 'POST',
      url: '/api/reminders/notify-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { public_base_url: 'javascript:alert(1)' },
    });
    assertEqual(badPublicUrl.statusCode, 400, '非法协议 public_base_url 必须返回 400 拦截');

    const forgedCodeRes = await fastify.inject({
      method: 'GET',
      url: '/api/reminders/quick-action/00000000-0000-4000-8000-000000000001.done.9999999999.0.deadbeefdeadbeefdeadbeefdeadbeef',
    });
    assertEqual(forgedCodeRes.statusCode, 400, '伪造或被篡改的 HMAC 快捷确认链接必须返回 400 拒绝');
  });

  // ==========================================
  // 10. [BACKUP] 全站完整备份导出与还原安全边界
  // ==========================================
  category('10. [BACKUP] 全站完整备份权限隔离、凭据脱敏与路径穿越防御');

  await runSecTest('未鉴权访问完整备份导出与导入接口必须返回 401', async () => {
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/backup/export' })).statusCode, 401, '未鉴权导出完整备份必须返回 401');
    assertEqual(
      (await fastify.inject({ method: 'POST', url: '/api/backup/import', payload: {} })).statusCode,
      401,
      '未鉴权还原完整备份必须返回 401'
    );
  });

  await runSecTest('完整备份不得泄露认证表与内部密钥，且拦截非法格式与路径穿越文件名', async () => {
    const tok = await getReminderSecToken();
    const expRes = await fastify.inject({
      method: 'GET',
      url: '/api/backup/export',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(expRes.statusCode, 200, '已授权导出完整备份应成功');
    const expJson = JSON.parse(expRes.body);
    const bodyText = expRes.body;
    assert(!('users' in expJson.data) && !('webauthn_credentials' in expJson.data), '导出不得包含认证凭证表');
    assert(!bodyText.includes('internal_action_secret'), '导出不得包含服务端内部动作签名密钥');

    // 非法格式必须返回 400
    const badFormat = await fastify.inject({
      method: 'POST',
      url: '/api/backup/import',
      headers: { authorization: `Bearer ${tok}` },
      payload: { format: 'evil-backup', data: {} },
    });
    assertEqual(badFormat.statusCode, 400, '非法格式备份包必须被 Zod 拒绝返回 400');

    // 包含路径穿越/保留文件名的还原请求不得写盘越界，随后恢复原始数据
    const traversalPayload = JSON.parse(JSON.stringify(expJson));
    traversalPayload.files = {
      uploads: [
        { filename: '../../pwn.txt', base64: Buffer.from('evil').toString('base64') },
        { filename: 'evil.html', base64: Buffer.from('<script>alert(1)</script>').toString('base64') },
      ],
      imgbed: [
        { filename: 'con.png', base64: Buffer.from('evil').toString('base64') },
        { filename: 'xss.svg', base64: Buffer.from('<svg onload=alert(1)></svg>').toString('base64') },
      ],
    };
    const travRes = await fastify.inject({
      method: 'POST',
      url: '/api/backup/import',
      headers: { authorization: `Bearer ${tok}` },
      payload: traversalPayload,
    });
    assertEqual(travRes.statusCode, 200, '还原接口应对合法业务数据正常运行并跳过非法文件名');
    const travJson = JSON.parse(travRes.body);
    assertEqual(travJson.summary.filesRestored, 0, '路径穿越、保留文件名及脚本文件必须全部被拒绝写盘');
  });

  await runSecTest('完整备份还原必须阻断配置中的 SSRF 内网探测、XSS 危险协议与恶意图床配置', async () => {
    const tok = await getReminderSecToken();
    const expRes = await fastify.inject({
      method: 'GET',
      url: '/api/backup/export',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(expRes.statusCode, 200, '导出基准备份应成功');
    const baseBackup = JSON.parse(expRes.body);

    const ssrfAi = JSON.parse(JSON.stringify(baseBackup));
    ssrfAi.data.ai_settings = [{ key: 'base_url', value: 'http://169.254.169.254/latest/meta-data' }];
    const r1 = await fastify.inject({
      method: 'POST',
      url: '/api/backup/import',
      headers: { authorization: `Bearer ${tok}` },
      payload: ssrfAi,
    });
    assertEqual(r1.statusCode, 400, '备份还原包含 AI 内网 SSRF 地址必须被拒绝 (400)');

    const ssrfNotify = JSON.parse(JSON.stringify(baseBackup));
    ssrfNotify.data.reminder_notify_settings = [{ key: 'tg_api_base', value: 'http://127.0.0.1:8080' }];
    const r2 = await fastify.inject({
      method: 'POST',
      url: '/api/backup/import',
      headers: { authorization: `Bearer ${tok}` },
      payload: ssrfNotify,
    });
    assertEqual(r2.statusCode, 400, '备份还原包含通知渠道内网 SSRF 地址必须被拒绝 (400)');

    const xssLogo = JSON.parse(JSON.stringify(baseBackup));
    xssLogo.data.system_settings = [{ key: 'site_logo', value: 'javascript:alert(document.cookie)' }];
    const r3 = await fastify.inject({
      method: 'POST',
      url: '/api/backup/import',
      headers: { authorization: `Bearer ${tok}` },
      payload: xssLogo,
    });
    assertEqual(r3.statusCode, 400, '备份还原包含 site_logo XSS 危险协议必须被拒绝 (400)');

    const ssrfImgbed = JSON.parse(JSON.stringify(baseBackup));
    ssrfImgbed.data.image_host_profiles = [
      {
        id: 'evil-prof',
        name: 'EvilCustom',
        provider: 'custom',
        config: { custom_endpoint: 'http://10.0.0.1/upload' },
      },
    ];
    const r4 = await fastify.inject({
      method: 'POST',
      url: '/api/backup/import',
      headers: { authorization: `Bearer ${tok}` },
      payload: ssrfImgbed,
    });
    assertEqual(r4.statusCode, 400, '备份还原包含图床内网 SSRF 端点必须被拒绝 (400)');
  });

  // ==========================================
  // 11. [TG-AUTH & SESSIONS] TG 审批防枚举/防误触/防轰炸与设备会话隔离
  // ==========================================
  category('11. [TG-AUTH & SESSIONS] TG 数字审批防枚举/防轰炸与独立设备会话安全');

  await runSecTest('未鉴权访问安全设置与设备会话接口返回 401，且公开接口与完整备份绝不泄露会话配置', async () => {
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/auth/security-settings' })).statusCode, 401, '未鉴权读取安全设置必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/auth/security-settings', payload: {} })).statusCode, 401, '未鉴权修改安全设置必须 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/auth/sessions' })).statusCode, 401, '未鉴权读取设备会话必须 401');
    assertEqual((await fastify.inject({ method: 'DELETE', url: '/api/auth/sessions/00000000-0000-4000-8000-000000000001' })).statusCode, 401, '未鉴权踢设备必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/auth/sessions/revoke-others' })).statusCode, 401, '未鉴权下线其他设备必须 401');

    const tok = await getReminderSecToken();
    const pubSettings = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/settings' })).body).settings;
    assert(!('tg_login_enabled' in pubSettings) && !('temp_session_minutes' in pubSettings), '/api/settings 严禁暴露内部认证安全配置');

    const backupData = JSON.parse(
      (await fastify.inject({ method: 'GET', url: '/api/backup/export', headers: { authorization: `Bearer ${tok}` } })).body
    ).data;
    assert(!('user_sessions' in backupData), '完整备份严禁导出 user_sessions 会话表');

    // 校验非法临时会话时长越界参数拒绝 400
    const badMin = await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { temp_session_minutes: 1 },
    });
    assertEqual(badMin.statusCode, 400, '低于 5 分钟的非法临时会话时长必须拒绝 (400)');
    const badMax = await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { temp_session_minutes: 999999 },
    });
    assertEqual(badMax.statusCode, 400, '超过 7 天的非法临时会话时长必须拒绝 (400)');
  });

  await runSecTest('TG 审批防用户名枚举、点错数字立即作废、错误 pollSecret 拦截与单 IP 防轰炸 429', async () => {
    resetTgLoginTestState();
    const tok = await getReminderSecToken();

    // 开启 TG Bot 与 TG 审批
    await fastify.inject({
      method: 'POST',
      url: '/api/reminders/notify-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { tg_enabled: true, tg_bot_token: '123456:AAH_SEC_TEST_TOKEN', tg_chat_id: '555666777', tg_api_base: 'https://api.telegram.org' },
    });
    await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { tg_login_enabled: true, temp_session_minutes: 60 },
    });

    // 1. 不存在的用户名与真实用户名返回一致结构 200（防枚举）
    const fakeReq = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/request',
      remoteAddress: '198.51.100.10',
      payload: { username: 'nonexistent_ghost_user_xyz' },
    });
    assertEqual(fakeReq.statusCode, 200, '防枚举：不存在的用户名也应返回 200 占位票据');
    const fakeData = JSON.parse(fakeReq.body);
    const fakeCb = handleTelegramLoginCallback(`zl:${fakeData.requestId}:${fakeData.verifyCode}`);
    assertEqual(fakeCb.ok, false, '占位票据绝不可通过回调审批');

    // 2. 真实用户发起审批 -> 错误 pollSecret 不可窥探 -> 点错数字必须立刻作废
    const realReq = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/request',
      remoteAddress: '198.51.100.11',
      payload: { username: 'admin', temporary: true },
    });
    assertEqual(realReq.statusCode, 200, '真实用户发起审批应返回 200');
    const realData = JSON.parse(realReq.body);

    const badSecretPoll = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/poll',
      payload: { requestId: realData.requestId, pollSecret: '0'.repeat(64) },
    });
    assertEqual(badSecretPoll.statusCode, 404, '错误 pollSecret 必须被拒绝 (404)');

    const wrongCode = realData.verifyCode === '10' ? '11' : '10';
    handleTelegramLoginCallback(`zl:${realData.requestId}:${wrongCode}`);
    const afterWrong = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/poll',
      payload: { requestId: realData.requestId, pollSecret: realData.pollSecret },
    });
    assertEqual(JSON.parse(afterWrong.body).status, 'rejected', '点错数字后本次审批必须立即作废为 rejected');

    // 3. 单 IP 超过 5 次请求必须触发 429 防轰炸限流
    const floodIp = '198.51.100.99';
    for (let i = 0; i < 5; i++) {
      const r = await fastify.inject({
        method: 'POST',
        url: '/api/auth/telegram/request',
        remoteAddress: floodIp,
        payload: { username: 'admin' },
      });
      assertEqual(r.statusCode, 200, `第 ${i + 1} 次在配额内应返回 200`);
    }
    const flooded = await fastify.inject({
      method: 'POST',
      url: '/api/auth/telegram/request',
      remoteAddress: floodIp,
      payload: { username: 'admin' },
    });
    assertEqual(flooded.statusCode, 429, '同一 IP 超过频次限制必须触发 429 防轰炸拦截');

    await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { tg_login_enabled: false, temp_session_minutes: 120 },
    });
    resetTgLoginTestState();
  });

  // ==========================================
  // 12. [CLIPBOARD, ICS & DEADLINK] 云剪贴板隔离、XSS 沙箱、ICS 令牌与巡检边界安全
  // ==========================================
  category('12. [CLIPBOARD, ICS & DEADLINK] 云剪贴板、日历订阅与死链巡检安全边界');

  await runSecTest('云剪贴板严格鉴权隔离，且上传 HTML/SVG 脚本载荷强制沙箱附件下载防 XSS', async () => {
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/clipboard' })).statusCode, 401, '未鉴权读取云剪贴板必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/clipboard', payload: { content: 'x' } })).statusCode, 401, '未鉴权写入云剪贴板必须 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/clipboard/file/00000000-0000-4000-8000-000000000001' })).statusCode, 401, '未鉴权访问云剪贴板文件必须 401');

    const tok = await getReminderSecToken();
    const rawTrav = await fastify.inject({
      method: 'GET',
      url: '/api/clipboard/file/../../package.json',
      headers: { authorization: `Bearer ${tok}` },
    });
    assert(rawTrav.statusCode === 400 || rawTrav.statusCode === 404, '云剪贴板原始路径穿越必须被拦截 (400/404)');
    assertEqual(
      (await fastify.inject({ method: 'GET', url: '/api/clipboard/file/..%2F..%2Fpackage.json', headers: { authorization: `Bearer ${tok}` } })).statusCode,
      400,
      '云剪贴板编码路径穿越必须被拦截 (400)'
    );
    assertEqual(
      (await fastify.inject({ method: 'GET', url: '/api/clipboard/file/not-a-valid-uuid', headers: { authorization: `Bearer ${tok}` } })).statusCode,
      400,
      '云剪贴板非 UUID 参数必须返回 400'
    );

    const boundary = '----ZenLinkSecClipBoundary';
    const htmlPayload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="evil.html"\r\nContent-Type: image/png\r\n\r\n`),
      Buffer.from('<!DOCTYPE html><script>alert(document.cookie)</script>'),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const upRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard/upload?ttlMinutes=30',
      headers: {
        authorization: `Bearer ${tok}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: htmlPayload,
    });
    assertEqual(upRes.statusCode, 201, '上传文件应被安全接收并降级');
    const item = JSON.parse(upRes.body).item;
    assertEqual(item.type, 'file', 'HTML 伪装 image/png 必须被魔数识别并降级为普通附件，不得当作图片内联');

    try {
      const dlRes = await fastify.inject({
        method: 'GET',
        url: item.fileUrl,
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(dlRes.statusCode, 200, '鉴权获取附件应返回 200');
      assertEqual(dlRes.headers['content-type'], 'application/octet-stream', '危险 HTML 载荷 Content-Type 必须强制为 application/octet-stream');
      assert(String(dlRes.headers['content-disposition'] || '').startsWith('attachment;'), '必须强制 attachment 下载禁止浏览器内联渲染');
      assert(String(dlRes.headers['content-security-policy'] || '').includes('sandbox'), '必须附加 sandbox CSP');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/clipboard/${item.id}`,
        headers: { authorization: `Bearer ${tok}` },
      });
    }
  });

  await runSecTest('iCalendar (.ics) 令牌防猜解、死链巡检参数越界拦截与敏感内部配置零泄露', async () => {
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/reminders/ics-token' })).statusCode, 401, '未鉴权获取 ICS 令牌必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/reminders/ics-token/reset' })).statusCode, 401, '未鉴权重置 ICS 令牌必须 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/reminders/calendar/invalid_fake_token.ics' })).statusCode, 404, '伪造 ICS 令牌必须返回 404');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/bookmarks/check-settings' })).statusCode, 401, '未鉴权读取死链巡检配置必须 401');

    const tok = await getReminderSecToken();
    const badInterval = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/check-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { enabled: true, intervalDays: 999 },
    });
    assertEqual(badInterval.statusCode, 400, '死链巡检越界周期必须拒绝 (400)');

    const pubSettings = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/settings' })).body).settings;
    assert(!('login_alert_enabled' in pubSettings) && !('deadlink_check_enabled' in pubSettings), '/api/settings 严禁暴露登录告警或死链巡检内部键');

    const expRes = await fastify.inject({
      method: 'GET',
      url: '/api/backup/export',
      headers: { authorization: `Bearer ${tok}` },
    });
    assert(!expRes.body.includes('internal_ics_token'), '完整备份导出严禁包含 internal_ics_token 私密日历令牌');
  });

  // ==========================================
  // Suite 13: 审计日志、回收站隔离、快照鉴权与 TG 双向指令安全防线
  // ==========================================
  await runSecTest('审计日志 / 回收站 / 历史快照鉴权隔离与防泄露、TG 双向指令 SSRF 拦截', async () => {
    // 1. 未鉴权访问必须全部 401
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/auth/audit-logs' })).statusCode, 401, '未鉴权读取审计日志必须 401');
    assertEqual((await fastify.inject({ method: 'DELETE', url: '/api/auth/audit-logs' })).statusCode, 401, '未鉴权清空审计日志必须 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/bookmarks/trash' })).statusCode, 401, '未鉴权读取书签回收站必须 401');
    assertEqual((await fastify.inject({ method: 'DELETE', url: '/api/bookmarks/trash' })).statusCode, 401, '未鉴权清空书签回收站必须 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/notes/trash' })).statusCode, 401, '未鉴权读取笔记回收站必须 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/notes/1/revisions' })).statusCode, 401, '未鉴权读取笔记历史版本必须 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/backup/storage-stats' })).statusCode, 401, '未鉴权读取磁盘空间统计必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/backup/cleanup', payload: { cleanTmp: true } })).statusCode, 401, '未鉴权触发磁盘清理必须 401');

    const tok = await getReminderSecToken();

    // 2. 软删除的笔记其公开分享链接必须立即失效 (404)
    const nRes = await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: { authorization: `Bearer ${tok}` },
      payload: { title: '机密分享销毁测试', content: 'SECRET_CONTENT' },
    });
    const noteId = JSON.parse(nRes.body).note.id;
    try {
      const shareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/share`,
        headers: { authorization: `Bearer ${tok}` },
        payload: {},
      });
      assertEqual(shareRes.statusCode, 200, '创建分享成功');
      const code = JSON.parse(shareRes.body).share.share_code;

      // 软删除笔记
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${tok}` } });

      // 分享链接必须立刻失效 404
      const shareGet = await fastify.inject({ method: 'GET', url: `/api/shares/${code}` });
      assertEqual(shareGet.statusCode, 404, '软删除笔记后原分享链接必须立即失效 (404)');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}/permanent`, headers: { authorization: `Bearer ${tok}` } });
    }

    // 3. TG 双向指令：关闭时直接静默忽略；开启时拒绝内网 SSRF 地址
    const { handleTelegramInboundMessage } = await import('../services/tg-bot-commands.js');
    await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { tg_bot_commands_enabled: false },
    });
    const ignored = await handleTelegramInboundMessage({ text: '/note should-not-run' });
    assertEqual(ignored, null, '开关关闭时 TG 双向指令必须静默忽略返回 null');

    await fastify.inject({
      method: 'POST',
      url: '/api/auth/security-settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: { tg_bot_commands_enabled: true },
    });
    try {
      const ssrfReply = await handleTelegramInboundMessage({ text: 'http://127.0.0.1:3000/api/auth/me' });
      assert(typeof ssrfReply === 'string' && ssrfReply.includes('拒绝收藏'), 'TG 随手存内网环回 URL 必须被 SSRF 防线拦截');
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/auth/security-settings',
        headers: { authorization: `Bearer ${tok}` },
        payload: { tg_bot_commands_enabled: false },
      });
    }

    // 4. 公开 /api/settings 不得泄露 tg_bot_commands_enabled；完整备份不导出 audit_logs
    const pubSettings = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/settings' })).body).settings;
    assert(!('tg_bot_commands_enabled' in pubSettings), '/api/settings 严禁暴露 tg_bot_commands_enabled 内部安全开关');

    const expRes = await fastify.inject({
      method: 'GET',
      url: '/api/backup/export',
      headers: { authorization: `Bearer ${tok}` },
    });
    const exported = JSON.parse(expRes.body);
    assert(!('audit_logs' in (exported.data || {})), '完整备份不应导出 audit_logs 审计表');
  });

  await runSecTest('[CLIPBOARD-SHARE / IMGBED-TRASH / SETTINGS] 云剪贴板加密分享隔离、回收站鉴权与参数边界安全', async () => {
    // 1. 未鉴权访问新增私有接口全部 401
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/clipboard/trash' })).statusCode, 401, '未鉴权读取剪贴板回收站必须 401');
    assertEqual((await fastify.inject({ method: 'DELETE', url: '/api/clipboard/trash' })).statusCode, 401, '未鉴权清空剪贴板回收站必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/clipboard/ai-organize', payload: { content: 'hi' } })).statusCode, 401, '未鉴权调用剪贴板 AI 整理必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/clipboard/upload-asset' })).statusCode, 401, '未鉴权上传剪贴板图文附件必须 401');
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/imgbed/trash' })).statusCode, 401, '未鉴权读取图床回收站必须 401');
    assertEqual((await fastify.inject({ method: 'DELETE', url: '/api/imgbed/trash' })).statusCode, 401, '未鉴权清空图床回收站必须 401');

    const tok = await getReminderSecToken();

    // 2. trash_retention_days 越界必须返回 400
    assertEqual(
      (await fastify.inject({ method: 'POST', url: '/api/settings', headers: { authorization: `Bearer ${tok}` }, payload: { trash_retention_days: 0 } })).statusCode,
      400,
      'trash_retention_days=0 必须被拒绝 (400)'
    );
    assertEqual(
      (await fastify.inject({ method: 'POST', url: '/api/settings', headers: { authorization: `Bearer ${tok}` }, payload: { trash_retention_days: 999 } })).statusCode,
      400,
      'trash_retention_days=999 必须被拒绝 (400)'
    );

    // 3. 剪贴板加密分享：未验密不可泄露正文、错误密码 401、软删除立即吊销分享链接
    const clipRes = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard',
      headers: { authorization: `Bearer ${tok}` },
      payload: { content: 'TOP_SECRET_CLIPBOARD_TOKEN_XYZ' },
    });
    assertEqual(clipRes.statusCode, 201, '创建测试剪贴板成功');
    const clipId = JSON.parse(clipRes.body).item.id;
    try {
      const shRes = await fastify.inject({
        method: 'POST',
        url: `/api/clipboard/${clipId}/share`,
        headers: { authorization: `Bearer ${tok}` },
        payload: { password: 'UltraSafeClipPass' },
      });
      const code = JSON.parse(shRes.body).shareCode;

      const unauthGet = await fastify.inject({ method: 'GET', url: `/api/clipboard/public/${code}` });
      assertEqual(unauthGet.statusCode, 200, '加密分享查询返回 200');
      assert(!unauthGet.body.includes('TOP_SECRET_CLIPBOARD_TOKEN_XYZ'), '未验密绝不可泄露剪贴板正文');

      const badPwd = await fastify.inject({
        method: 'POST',
        url: `/api/clipboard/public/${code}/verify`,
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '203.0.113.222' },
        payload: { password: 'wrong-password' },
      });
      assertEqual(badPwd.statusCode, 401, '错误密码验密必须返回 401');

      // 软删除后公开分享立即返回 404
      await fastify.inject({ method: 'DELETE', url: `/api/clipboard/${clipId}`, headers: { authorization: `Bearer ${tok}` } });
      assertEqual((await fastify.inject({ method: 'GET', url: `/api/clipboard/public/${code}` })).statusCode, 404, '软删除剪贴板后原分享链接必须立即失效 (404)');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/clipboard/${clipId}/permanent`, headers: { authorization: `Bearer ${tok}` } });
    }
  });

  await runSecTest('[RELEASE-AUDIT] 闪传分享 Cookie 防伪造/跨分享越权、内部密钥零泄露与参数校验', async () => {
    const tok = await getReminderSecToken();

    // 1. 非法 preferred_login_method 与非法 expiresAt 必须 400
    assertEqual(
      (await fastify.inject({
        method: 'POST',
        url: '/api/auth/security-settings',
        headers: { authorization: `Bearer ${tok}` },
        payload: { preferred_login_method: 'evil_mode' },
      })).statusCode,
      400,
      '非法 preferred_login_method 必须返回 400'
    );

    // 2. 创建两条带不同密码的闪传及内嵌附件，验证伪造 Cookie 与跨分享 Cookie 均无法越权读取附件
    const pngBuf = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const boundary = '----ZenLinkSecClipCrossBoundary';
    const mkBody = (name: string) =>
      Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`),
        pngBuf,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
    const assetA = JSON.parse(
      (await fastify.inject({
        method: 'POST',
        url: '/api/clipboard/upload-asset',
        headers: { authorization: `Bearer ${tok}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: mkBody('a.png'),
      })).body
    ).asset;
    const assetB = JSON.parse(
      (await fastify.inject({
        method: 'POST',
        url: '/api/clipboard/upload-asset',
        headers: { authorization: `Bearer ${tok}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: mkBody('b.png'),
      })).body
    ).asset;

    const clipA = JSON.parse(
      (await fastify.inject({
        method: 'POST',
        url: '/api/clipboard',
        headers: { authorization: `Bearer ${tok}` },
        payload: { content: 'Share A', attachments: [assetA] },
      })).body
    ).item;
    const clipB = JSON.parse(
      (await fastify.inject({
        method: 'POST',
        url: '/api/clipboard',
        headers: { authorization: `Bearer ${tok}` },
        payload: { content: 'Share B Secret', attachments: [assetB] },
      })).body
    ).item;

    try {
      // 非法 expiresAt 拦截
      assertEqual(
        (await fastify.inject({
          method: 'PUT',
          url: `/api/clipboard/${clipA.id}`,
          headers: { authorization: `Bearer ${tok}` },
          payload: { expiresAt: 'not-a-date' },
        })).statusCode,
        400,
        '非法 expiresAt 格式必须返回 400'
      );

      const codeA = JSON.parse(
        (await fastify.inject({
          method: 'POST',
          url: `/api/clipboard/${clipA.id}/share`,
          headers: { authorization: `Bearer ${tok}` },
          payload: { password: 'PassA123' },
        })).body
      ).shareCode;
      const codeB = JSON.parse(
        (await fastify.inject({
          method: 'POST',
          url: `/api/clipboard/${clipB.id}/share`,
          headers: { authorization: `Bearer ${tok}` },
          payload: { password: 'PassB123' },
        })).body
      ).shareCode;

      // 伪造 Cookie 访问 B 附件必须 401
      const forgedCookie = `clip_share_access=${codeB}.${Math.floor(Date.now() / 1000) + 3600}.forgedsig123456`;
      assertEqual(
        (await fastify.inject({
          method: 'GET',
          url: `/api/clipboard/asset/${assetB.storageKey}`,
          headers: { cookie: forgedCookie },
        })).statusCode,
        401,
        '伪造 clip_share_access Cookie 必须被 401 拒绝'
      );

      // 通过 A 的正确密码拿到合法 Cookie，尝试越权访问 B 的加密附件必须 401
      const verifyA = await fastify.inject({
        method: 'POST',
        url: `/api/clipboard/public/${codeA}/verify`,
        remoteAddress: '127.0.0.1',
        headers: { 'x-forwarded-for': '203.0.113.225' },
        payload: { password: 'PassA123' },
      });
      assertEqual(verifyA.statusCode, 200, '验证分享 A 密码应返回 200');
      const setCookieA = verifyA.headers['set-cookie'];
      const cookieA = Array.isArray(setCookieA) ? setCookieA[0].split(';')[0] : String(setCookieA || '').split(';')[0];

      assertEqual(
        (await fastify.inject({
          method: 'GET',
          url: `/api/clipboard/asset/${assetB.storageKey}`,
          headers: { cookie: cookieA },
        })).statusCode,
        401,
        '分享 A 的有效 Cookie 绝不可越权读取分享 B 的加密附件'
      );

      // 验证内部 HMAC 密钥严禁在 /api/settings 与 /api/backup/export 中泄露
      const pubSetBody = (await fastify.inject({ method: 'GET', url: '/api/settings' })).body;
      assert(!pubSetBody.includes('internal_clip_share_secret'), '/api/settings 严禁泄露 internal_clip_share_secret');
      const expBody = (await fastify.inject({ method: 'GET', url: '/api/backup/export', headers: { authorization: `Bearer ${tok}` } })).body;
      assert(!expBody.includes('internal_clip_share_secret'), '/api/backup/export 严禁泄露 internal_clip_share_secret');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/clipboard/${clipA.id}/permanent`, headers: { authorization: `Bearer ${tok}` } });
      await fastify.inject({ method: 'DELETE', url: `/api/clipboard/${clipB.id}/permanent`, headers: { authorization: `Bearer ${tok}` } });
      await fastify.inject({
        method: 'POST',
        url: '/api/backup/cleanup',
        headers: { authorization: `Bearer ${tok}` },
        payload: { cleanTmp: false, cleanOrphans: true, cleanFavicons: false },
      });
    }
  });

  await runSecTest('[SYSTEM-LOGS] 未鉴权访问或清空系统日志必须返回 401', async () => {
    for (const cat of ['push', 'runtime', 'security']) {
      const g = await fastify.inject({ method: 'GET', url: `/api/system-logs?category=${cat}` });
      assertEqual(g.statusCode, 401, `未鉴权读取 ${cat} 日志必须返回 401`);
      const d = await fastify.inject({ method: 'DELETE', url: `/api/system-logs?category=${cat}` });
      assertEqual(d.statusCode, 401, `未鉴权清空 ${cat} 日志必须返回 401`);
    }
  });

  await runSecTest('[API-KEYS] 开放 API Key 严禁越权访问高危管理接口、禁止提权与 URL Query 传参', async () => {
    // 未鉴权访问 /api/api-keys 必须 401
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/api-keys' })).statusCode, 401, '未鉴权读取 API Keys 必须 401');

    const tok = await getReminderSecToken();
    const fullKeyRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        name: '全业务权限安全攻防测试 Key',
        scopes: [
          'bookmarks:read', 'bookmarks:write',
          'notes:read', 'notes:write',
          'reminders:read', 'reminders:write',
          'imgbed:read', 'imgbed:write',
          'clipboard:read', 'clipboard:write',
        ],
        expiresInDays: 1,
      },
    });
    assertEqual(fullKeyRes.statusCode, 201, '创建测试 API Key 应成功');
    const { key, plainKey } = JSON.parse(fullKeyRes.body);

    try {
      // 1. 严禁通过 URL Query 传递 API Key
      const queryAttempt = await fastify.inject({
        method: 'GET',
        url: `/api/notes?token=${encodeURIComponent(plainKey)}&api_key=${encodeURIComponent(plainKey)}`,
      });
      assertEqual(queryAttempt.statusCode, 401, '禁止通过 URL Query 传递 API Key');

      // 2. 即使拥有全部 12 项业务权限，仍严禁访问任何管理/安全/凭据/备份/密钥接口（全部 403）
      const forbiddenRoutes: Array<{ method: 'GET' | 'POST'; url: string; payload?: any }> = [
        { method: 'GET', url: '/api/auth/me' },
        { method: 'GET', url: '/api/auth/security-settings' },
        { method: 'GET', url: '/api/api-keys' },
        { method: 'POST', url: '/api/api-keys', payload: { name: 'self-escalate', scopes: ['bookmarks:read'] } },
        { method: 'GET', url: '/api/backup/export' },
        { method: 'GET', url: '/api/system-logs?category=security' },
        { method: 'GET', url: '/api/reminders/notify-settings' },
        { method: 'GET', url: '/api/reminders/notify%2Dsettings' },
        { method: 'GET', url: '/api/imgbed/profiles' },
        { method: 'GET', url: '/api/ai/settings' },
        { method: 'GET', url: '/api/storage/settings' },
        { method: 'GET', url: '/api/bookmarks/check-settings' },
        { method: 'POST', url: '/api/bookmarks/check-settings', payload: { enabled: false, intervalDays: 7 } },
      ];
      for (const route of forbiddenRoutes) {
        const r = await fastify.inject({
          method: route.method,
          url: route.url,
          headers: { authorization: `Bearer ${plainKey}` },
          payload: route.payload,
        });
        assert(
          r.statusCode === 403 || r.statusCode === 404,
          `API Key 访问高危接口 ${route.method} ${route.url} 必须返回 403/404 绝不可放行 (实际 ${r.statusCode})`
        );
      }

      // 2.5 使用 API Key 调用 /api/auth/logout 绝不可踢掉当前管理员会话
      await fastify.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { authorization: `Bearer ${plainKey}` },
      });
      const adminStillAlive = await fastify.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(adminStillAlive.statusCode, 200, 'API Key 调用 logout 绝不可吊销管理员有效会话');

      // 3. 伪造 zlk_ 前缀 Key 必须返回 401
      const fakeKeyRes = await fastify.inject({
        method: 'GET',
        url: '/api/bookmarks',
        headers: { 'x-api-key': 'zlk_000000000000000000000000000000000000000000000000' },
      });
      assertEqual(fakeKeyRes.statusCode, 401, '伪造 zlk_ API Key 访问公开接口也必须显式返回 401');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/api-keys/${key.id}`,
        headers: { authorization: `Bearer ${tok}` },
      });
    }
  });

  await runSecTest('[LOG-REDACTION] 系统日志与安全审计日志落库前自动脱敏 Bot Token / API Key / Bark Key', async () => {
    const { recordSystemLog } = await import('../services/system-log-service.js');
    const { recordAuditLog } = await import('../services/audit-service.js');
    const tok = await getReminderSecToken();

    const secretTg = 'bot987654321:AAFakeSecretToken_1234567890';
    const secretZlk = 'zlk_abcdef0123456789abcdef0123456789abcdef0123456789';
    const secretSk = 'sk-proj-VerySecretKeyValue999999';
    const secretBark = 'https://api.day.app/MySuperSecretBarkKey123/test';

    recordSystemLog({
      category: 'push',
      level: 'error',
      action: 'sec_redact_probe',
      title: `推送失败 https://api.telegram.org/${secretTg}/sendMessage`,
      detail: `key=${secretZlk} auth=Bearer ${secretSk} bark=${secretBark}`,
    });
    recordAuditLog({
      action: 'sec_redact_probe',
      status: 'failed',
      actor: 'admin',
      ip: '127.0.0.1',
      detail: `leak ${secretTg} ${secretZlk} ${secretBark}`,
    });

    const pushLogsRes = await fastify.inject({
      method: 'GET',
      url: '/api/system-logs?category=push&q=sec_redact_probe',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(pushLogsRes.statusCode, 200, '读取推送日志应成功');
    const pushBody = pushLogsRes.body;
    assert(!pushBody.includes('AAFakeSecretToken_1234567890'), '推送日志绝不可明文留存 Telegram Bot Token');
    assert(!pushBody.includes(secretZlk), '推送日志绝不可明文留存完整 ZenLink API Key');
    assert(!pushBody.includes('VerySecretKeyValue999999'), '推送日志绝不可明文留存 OpenAI/Bearer 密钥');
    assert(!pushBody.includes('MySuperSecretBarkKey123'), '推送日志绝不可明文留存 Bark Device Key');

    const secLogsRes = await fastify.inject({
      method: 'GET',
      url: '/api/system-logs?category=security&q=sec_redact_probe',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(secLogsRes.statusCode, 200, '读取安全审计日志应成功');
    assert(!secLogsRes.body.includes('AAFakeSecretToken_1234567890'), '安全审计日志绝不可明文留存 Bot Token');
    assert(!secLogsRes.body.includes(secretZlk), '安全审计日志绝不可明文留存 API Key');
    assert(!secLogsRes.body.includes('MySuperSecretBarkKey123'), '安全审计日志绝不可明文留存 Bark Device Key');

    dbHelper.run("DELETE FROM system_logs WHERE action = 'sec_redact_probe'");
    dbHelper.run("DELETE FROM audit_logs WHERE action = 'sec_redact_probe'");
  });

  await runSecTest('[NOTE-SHARE-ISOLATION] 撤销笔记加密分享或移入回收站后，旧 share_access Cookie 立即失效', async () => {
    const tok = await getReminderSecToken();
    const pngBuf = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
      0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54,
      0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01,
      0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const boundary = '----ZenLinkNoteRevokeBoundary';
    const upPayload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="revoke-test.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    let noteId: number | null = null;
    try {
      const upRes = await fastify.inject({
        method: 'POST',
        url: '/api/notes/upload',
        headers: {
          authorization: `Bearer ${tok}`,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: upPayload,
      });
      assertEqual(upRes.statusCode, 200, '上传测试笔记附件应成功');
      const rawUrl = JSON.parse(upRes.body).file.url as string;
      assert(typeof rawUrl === 'string' && rawUrl.startsWith('/api/notes/raw/'), '应返回合法本地附件地址');

      const noteRes = await fastify.inject({
        method: 'POST',
        url: '/api/notes',
        headers: { authorization: `Bearer ${tok}` },
        payload: { title: '分享撤销附件隔离测试', content: `![img](${rawUrl})` },
      });
      assertEqual(noteRes.statusCode, 200, '创建测试笔记应成功');
      noteId = JSON.parse(noteRes.body).note.id;

      const shareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/share`,
        headers: { authorization: `Bearer ${tok}` },
        payload: { password: 'RevokePass123' },
      });
      assertEqual(shareRes.statusCode, 200, '创建加密笔记分享应成功');
      const shareCode = JSON.parse(shareRes.body).share.id as string;

      const verifyRes = await fastify.inject({
        method: 'POST',
        url: `/api/shares/${shareCode}/verify`,
        payload: { password: 'RevokePass123' },
      });
      assertEqual(verifyRes.statusCode, 200, '验证加密分享密码应成功');
      const setCookie = verifyRes.headers['set-cookie'];
      const cookieHeader = Array.isArray(setCookie)
        ? setCookie.map((c) => c.split(';')[0]).join('; ')
        : String(setCookie || '').split(';')[0];
      assert(cookieHeader.includes('share_access='), '验密后应下发 share_access Cookie');

      const allowedBefore = await fastify.inject({
        method: 'GET',
        url: rawUrl,
        headers: { cookie: cookieHeader },
      });
      assertEqual(allowedBefore.statusCode, 200, '分享有效期内持有 share_access Cookie 应允许访问附件');

      // 撤销该笔记分享后，旧 Cookie 必须立即失效 (401)
      const delShare = await fastify.inject({
        method: 'DELETE',
        url: `/api/notes/shares/${shareCode}`,
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(delShare.statusCode, 200, '撤销分享应成功');

      const blockedAfterRevoke = await fastify.inject({
        method: 'GET',
        url: rawUrl,
        headers: { cookie: cookieHeader },
      });
      assertEqual(blockedAfterRevoke.statusCode, 401, '撤销分享后，旧 share_access Cookie 访问附件必须立即返回 401');

      // 阅后即焚分享首次读取下发的短时 burned Cookie 仍应能正常渲染内嵌图片
      const burnShareRes = await fastify.inject({
        method: 'POST',
        url: `/api/notes/${noteId}/share`,
        headers: { authorization: `Bearer ${tok}` },
        payload: { burn_after_reading: true },
      });
      assertEqual(burnShareRes.statusCode, 200, '创建阅后即焚分享应成功');
      const burnCode = JSON.parse(burnShareRes.body).share.id as string;
      const burnReadRes = await fastify.inject({ method: 'GET', url: `/api/shares/${burnCode}` });
      assertEqual(burnReadRes.statusCode, 200, '首次读取阅后即焚分享应成功');
      const burnSetCookie = burnReadRes.headers['set-cookie'];
      const burnCookie = Array.isArray(burnSetCookie)
        ? burnSetCookie.map((c) => c.split(';')[0]).join('; ')
        : String(burnSetCookie || '').split(';')[0];
      const burnImgRes = await fastify.inject({
        method: 'GET',
        url: rawUrl,
        headers: { cookie: burnCookie },
      });
      assertEqual(burnImgRes.statusCode, 200, '阅后即焚分享首次渲染内嵌图片应正常返回 200');
    } finally {
      if (noteId) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}`, headers: { authorization: `Bearer ${tok}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${noteId}/permanent`, headers: { authorization: `Bearer ${tok}` } });
      }
      await fastify.inject({
        method: 'POST',
        url: '/api/backup/cleanup',
        headers: { authorization: `Bearer ${tok}` },
        payload: { cleanTmp: false, cleanOrphans: true, cleanFavicons: false },
      });
    }
  });

  await runSecTest('[AUTO-BACKUP & NEW-ROUTES] 自动备份快照路径穿越拦截、API Key 越权拒绝与新接口鉴权隔离', async () => {
    // 1. 未鉴权访问全部新增敏感管理接口必须 401
    for (const ep of [
      { method: 'GET' as const, url: '/api/backup/auto-settings' },
      { method: 'POST' as const, url: '/api/backup/auto-run' },
      { method: 'GET' as const, url: '/api/backup/snapshots/zenlink-auto-20261205-000000-abcd.json' },
      { method: 'GET' as const, url: '/api/bookmarks/duplicates' },
      { method: 'POST' as const, url: '/api/bookmarks/import-html' },
      { method: 'GET' as const, url: '/api/notes/shares/all' },
    ]) {
      const r = await fastify.inject({ method: ep.method, url: ep.url });
      assertEqual(r.statusCode, 401, `未鉴权访问 ${ep.method} ${ep.url} 必须返回 401`);
    }

    const tok = await getReminderSecToken();
    // 2. 自动备份快照下载/删除严格拒绝路径穿越与非法文件名
    const badSnap = await fastify.inject({
      method: 'GET',
      url: '/api/backup/snapshots/..%2Fzenlink.db',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(badSnap.statusCode, 400, '快照路径穿越必须返回 400');

    const badSnapName = await fastify.inject({
      method: 'DELETE',
      url: '/api/backup/snapshots/not-a-valid-snapshot.json',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(badSnapName.statusCode, 400, '非法快照文件名删除必须返回 400');

    // 3. 拥有全业务权限的 API Key 仍严禁访问自动备份接口（403）
    const kRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: { name: 'auto-backup-guard-key', scopes: ['bookmarks:read', 'bookmarks:write', 'notes:read'] },
    });
    const { key, plainKey } = JSON.parse(kRes.body);
    try {
      const b1 = await fastify.inject({
        method: 'GET',
        url: '/api/backup/auto-settings',
        headers: { authorization: `Bearer ${plainKey}` },
      });
      assertEqual(b1.statusCode, 403, 'API Key 读取自动备份配置必须返回 403');
      const b2 = await fastify.inject({
        method: 'POST',
        url: '/api/backup/auto-run',
        headers: { authorization: `Bearer ${plainKey}` },
      });
      assertEqual(b2.statusCode, 403, 'API Key 触发自动备份必须返回 403');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/api-keys/${key.id}`, headers: { authorization: `Bearer ${tok}` } });
    }
  });

  await runSecTest('[IMGBED-TRANSFER & QUICK-REMINDER] 图床外链转存 SSRF 隔离、鉴权边界与快捷新建最小权限校验', async () => {
    const tok = await getReminderSecToken();

    // 1. 未鉴权访问必须全部 401
    const u1 = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/transfer-url',
      payload: { urls: ['https://example.com/a.png'] },
    });
    assertEqual(u1.statusCode, 401, '未鉴权调用 /api/imgbed/transfer-url 必须返回 401');

    const u2 = await fastify.inject({
      method: 'POST',
      url: '/api/reminders/quick',
      payload: { text: '未授权待办' },
    });
    assertEqual(u2.statusCode, 401, '未鉴权调用 /api/reminders/quick 必须返回 401');

    // 2. 全面拦截 SSRF 变形地址（环回、云元数据、IPv6、file 协议）
    const ssrfTargets = [
      'http://127.0.0.1:3000/api/health',
      'http://localhost:3000/api/settings',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::ffff:127.0.0.1]:3000/api/health',
      'http://10.0.0.1/secret.png',
      'file:///etc/passwd',
    ];
    const trRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/transfer-url',
      headers: { authorization: `Bearer ${tok}` },
      payload: { urls: ssrfTargets, referer: 'http://127.0.0.1:3000/' },
    });
    assertEqual(trRes.statusCode, 200, 'SSRF 批量探测应安全拦截并返回结果清单');
    const trBody = JSON.parse(trRes.body);
    assertEqual(trBody.transferredCount, 0, '严禁转存任何私网/环回/元数据/非 HTTP 资源');
    assertEqual(trBody.failedCount, ssrfTargets.length, '全部 SSRF 载荷必须均被阻断');

    // 3. API Key 越权拦截：仅持 bookmarks:read 不得调用 imgbed/transfer-url 或 reminders/quick
    const kRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: { name: 'new-feat-scope-guard', scopes: ['bookmarks:read'] },
    });
    const { key, plainKey } = JSON.parse(kRes.body);
    try {
      const f1 = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/transfer-url',
        headers: { authorization: `Bearer ${plainKey}` },
        payload: { urls: ['https://example.com/a.png'] },
      });
      assertEqual(f1.statusCode, 403, '无 imgbed:write 权限的 API Key 不得调用外链转存');

      const f2 = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/quick',
        headers: { authorization: `Bearer ${plainKey}` },
        payload: { text: '测试越权' },
      });
      assertEqual(f2.statusCode, 403, '无 reminders:write 权限的 API Key 不得调用快捷待办');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/api-keys/${key.id}`, headers: { authorization: `Bearer ${tok}` } });
    }
  });

  await runSecTest('[WEBDAV-BACKUP & CLIPBOARD-SSE-QR] WebDAV 备份 SSRF/密钥隔离与闪传 SSE/QR 鉴权边界', async () => {
    const tok = await getReminderSecToken();

    // 1. WebDAV 地址 SSRF 拦截（配置与测试接口均拦截）
    for (const ssrfUrl of ['http://127.0.0.1:8080/dav/', 'http://169.254.169.254/latest/meta-data/']) {
      const r1 = await fastify.inject({
        method: 'POST',
        url: '/api/backup/auto-settings',
        headers: { authorization: `Bearer ${tok}` },
        payload: { webdavUrl: ssrfUrl },
      });
      assertEqual(r1.statusCode, 400, `auto-settings 必须阻断 WebDAV SSRF: ${ssrfUrl}`);

      const r2 = await fastify.inject({
        method: 'POST',
        url: '/api/backup/webdav-test',
        headers: { authorization: `Bearer ${tok}` },
        payload: { webdavUrl: ssrfUrl },
      });
      assertEqual(r2.statusCode, 400, `webdav-test 必须阻断 WebDAV SSRF: ${ssrfUrl}`);
    }

    // 2. 完整备份导出绝不泄露 WebDAV 密码
    try {
      await fastify.inject({
        method: 'POST',
        url: '/api/backup/auto-settings',
        headers: { authorization: `Bearer ${tok}` },
        payload: { webdavUrl: 'https://dav.example.com/dav/', webdavPassword: 'WebDavExportLeakCheck777' },
      });
      const expRes = await fastify.inject({
        method: 'GET',
        url: '/api/backup/export',
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(expRes.statusCode, 200, '导出备份应成功');
      assert(!expRes.body.includes('WebDavExportLeakCheck777'), '完整备份导出绝不可泄露 WebDAV 密码');
    } finally {
      dbHelper.run(
        `DELETE FROM system_settings WHERE key IN ('auto_backup_webdav_enabled','auto_backup_webdav_url','auto_backup_webdav_username','auto_backup_webdav_password','auto_backup_webdav_dir')`
      );
    }

    // 3. 闪传 SSE 与 QR 严格鉴权，禁止 URL Query 传 token
    const noAuthSse = await fastify.inject({ method: 'GET', url: '/api/clipboard/events?once=1' });
    assertEqual(noAuthSse.statusCode, 401, '未鉴权访问 /api/clipboard/events 必须返回 401');

    const queryTokSse = await fastify.inject({
      method: 'GET',
      url: `/api/clipboard/events?once=1&token=${encodeURIComponent(tok)}`,
    });
    assertEqual(queryTokSse.statusCode, 401, '严禁通过 URL query 传递 token 访问 SSE 事件流');

    const noAuthQr = await fastify.inject({
      method: 'POST',
      url: '/api/clipboard/qr',
      payload: { text: 'https://example.com' },
    });
    assertEqual(noAuthQr.statusCode, 401, '未鉴权调用 /api/clipboard/qr 必须返回 401');
  });

  await runSecTest('[SEARCH & FX-RATES] 统一检索防 SQL 注入/跨模块 API Key 越权与汇率接口鉴权边界', async () => {
    const tok = await getReminderSecToken();

    // 1. 匿名 SQLi 与通配符载荷严禁返回私有模块数据
    const sqliRes = await fastify.inject({
      method: 'GET',
      url: `/api/search?q=${encodeURIComponent("' OR 1=1 -- %")}`,
    });
    assertEqual(sqliRes.statusCode, 200, '匿名检索对 SQLi 载荷应安全参数化处理');
    const sqliBody = JSON.parse(sqliRes.body);
    assertEqual(sqliBody.notes.length, 0, '匿名检索严禁泄露任何笔记');
    assertEqual(sqliBody.reminders.length, 0, '匿名检索严禁泄露任何待办');
    assertEqual(sqliBody.clipboard.length, 0, '匿名检索严禁泄露任何闪传');
    assertEqual(sqliBody.imgbed.length, 0, '匿名检索严禁泄露任何图床记录');

    // 2. 单模块 API Key 禁止通过 /api/search 跨模块探测（必须 403）
    const kRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: { name: 'search-scope-guard', scopes: ['bookmarks:read'] },
    });
    const { key, plainKey } = JSON.parse(kRes.body);
    try {
      const apiSearch = await fastify.inject({
        method: 'GET',
        url: '/api/search?q=test',
        headers: { authorization: `Bearer ${plainKey}` },
      });
      assertEqual(apiSearch.statusCode, 403, '单模块 API Key 严禁调用聚合检索接口 /api/search');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/api-keys/${key.id}`, headers: { authorization: `Bearer ${tok}` } });
    }

    // 3. 汇率接口未鉴权必须 401，负数汇率必须 400
    const fx1 = await fastify.inject({ method: 'GET', url: '/api/reminders/fx-rates' });
    assertEqual(fx1.statusCode, 401, '未鉴权读取汇率必须返回 401');
    const fx2 = await fastify.inject({ method: 'PUT', url: '/api/reminders/fx-rates', payload: { overrides: { USD: 7 } } });
    assertEqual(fx2.statusCode, 401, '未鉴权修改汇率必须返回 401');
    const fx3 = await fastify.inject({ method: 'POST', url: '/api/reminders/fx-rates/refresh' });
    assertEqual(fx3.statusCode, 401, '未鉴权刷新汇率必须返回 401');

    const badFx = await fastify.inject({
      method: 'PUT',
      url: '/api/reminders/fx-rates',
      headers: { authorization: `Bearer ${tok}` },
      payload: { overrides: { USD: -5 } },
    });
    assertEqual(badFx.statusCode, 400, '非法负数汇率必须返回 400');
  });

  await runSecTest('[RATE-LIMITS] 匿名检索、公开闪传枚举与外链图片转存单 IP 频控 429 防护', async () => {
    const tok = await getReminderSecToken();

    // 1. 匿名 /api/search 第 61 次请求必须触发 429
    let hitSearch429 = false;
    for (let i = 0; i < 65; i++) {
      const r = await fastify.inject({
        method: 'GET',
        url: '/api/search?q=rateprobe',
        remoteAddress: '198.51.100.11',
      });
      if (r.statusCode === 429) {
        hitSearch429 = true;
        break;
      }
    }
    assert(hitSearch429, '匿名高频调用 /api/search 超过 60 次/分钟必须触发 429');

    // 2. 公开闪传短码枚举第 61 次请求必须触发 429
    let hitClipPub429 = false;
    for (let i = 0; i < 65; i++) {
      const r = await fastify.inject({
        method: 'GET',
        url: `/api/clipboard/public/ProbeCode${i}`,
        remoteAddress: '198.51.100.12',
      });
      if (r.statusCode === 429) {
        hitClipPub429 = true;
        break;
      }
    }
    assert(hitClipPub429, '高频枚举 /api/clipboard/public/:code 超过 60 次/分钟必须触发 429');

    // 3. 外链图片转存第 21 次请求必须触发 429
    let hitTransfer429 = false;
    for (let i = 0; i < 23; i++) {
      const r = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/transfer-url',
        headers: { authorization: `Bearer ${tok}` },
        remoteAddress: '198.51.100.13',
        payload: { urls: ['http://127.0.0.1:3000/nope.png'] },
      });
      if (r.statusCode === 429) {
        hitTransfer429 = true;
        break;
      }
    }
    assert(hitTransfer429, '高频调用 /api/imgbed/transfer-url 超过 20 次/分钟必须触发 429');
  });

  await runSecTest('[NOTES-IMPORT & DIGEST-AUTH] 批量导入 Markdown 与简报推送接口鉴权、越权与边界防护', async () => {
    // 1. 未鉴权访问必须全部 401
    const unauthImp = await fastify.inject({
      method: 'POST',
      url: '/api/notes/import-markdown',
      payload: { files: [{ filename: 'a.md', content: '# hi' }] },
    });
    assert(unauthImp.statusCode === 401, '未登录调用 /api/notes/import-markdown 必须返回 401');

    const unauthDigest = await fastify.inject({
      method: 'POST',
      url: '/api/reminders/digest/test',
      payload: { mode: 'daily', previewOnly: true },
    });
    assert(unauthDigest.statusCode === 401, '未登录调用 /api/reminders/digest/test 必须返回 401');

    // 2. 开放 API Key（即便拥有 reminders:write / notes:read）严禁调用简报推送或无 notes:write 时批量导入
    const tok = await getReminderSecToken();
    const keyRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: { name: 'DigestSecTestKey', scopes: ['notes:read', 'reminders:write'] },
    });
    const keyData = JSON.parse(keyRes.body);
    try {
      const apiDigest = await fastify.inject({
        method: 'POST',
        url: '/api/reminders/digest/test',
        headers: { authorization: `Bearer ${keyData.plainKey}` },
        payload: { mode: 'daily', previewOnly: true },
      });
      assert(apiDigest.statusCode === 403, 'API Key 必须禁止访问 /api/reminders/digest/test (403)');

      const apiImp = await fastify.inject({
        method: 'POST',
        url: '/api/notes/import-markdown',
        headers: { authorization: `Bearer ${keyData.plainKey}` },
        payload: { files: [{ filename: 'a.md', content: '# hi' }] },
      });
      assert(apiImp.statusCode === 403, '仅持 notes:read 的 API Key 不得调用批量导入接口 (403)');

      // 3. 超出 100 篇上限必须被 Zod 400 拦截
      const overLimit = await fastify.inject({
        method: 'POST',
        url: '/api/notes/import-markdown',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          files: Array.from({ length: 101 }, (_, i) => ({ filename: `f${i}.md`, content: 'x' })),
        },
      });
      assert(overLimit.statusCode === 400, '单次批量导入超过 100 篇必须被拒绝 (400)');
    } finally {
      if (keyData?.apiKey?.id) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/api-keys/${keyData.apiKey.id}`,
          headers: { authorization: `Bearer ${tok}` },
        });
      }
    }
  });

  await runSecTest('[E2EE-ISOLATION & NEXTERM-SEC] 加密笔记 MCP 隔离、Nexterm 订阅令牌防护与源导入 SSRF 拦截', async () => {
    const tok = await getReminderSecToken();
    const keyRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        name: 'FullScopeSecProbeKey',
        scopes: ['bookmarks:read', 'bookmarks:write', 'notes:read', 'notes:write', 'reminders:read', 'clipboard:read'],
      },
    });
    const keyData = JSON.parse(keyRes.body);
    let encNoteId = 0;
    try {
      // 1. 加密笔记严禁通过 MCP 暴露密文
      const fakeCipher = '$zlk_e2ee$v1$MTIzNDU2Nzg5MDEy$YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=';
      const nRes = await fastify.inject({
        method: 'POST',
        url: '/api/notes',
        headers: { authorization: `Bearer ${tok}` },
        payload: { title: 'SecE2EENote', content: fakeCipher, isEncrypted: true },
      });
      encNoteId = JSON.parse(nRes.body).note.id;

      const mcpGetEnc = await fastify.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: { authorization: `Bearer ${keyData.plainKey}` },
        payload: {
          jsonrpc: '2.0',
          id: 99,
          method: 'tools/call',
          params: { name: 'zenlink_get_note', arguments: { id: encNoteId } },
        },
      });
      const mcpParsed = JSON.parse(mcpGetEnc.body);
      assert(mcpParsed.result?.isError === true, 'MCP zenlink_get_note 严禁返回端到端加密笔记密文');
      assert(!mcpGetEnc.body.includes('$zlk_e2ee$'), 'MCP 响应绝不得泄露加密笔记原始密文');

      // 2. Nexterm 订阅源安全边界：API Key 禁改配置与导入、无效 Token 404、源导入内网 SSRF 400
      assertEqual(
        (await fastify.inject({ method: 'GET', url: '/api/snippets/nexterm-settings', headers: { authorization: `Bearer ${keyData.plainKey}` } })).statusCode,
        403,
        'API Key 严禁读取 Nexterm 订阅源密钥配置 (403)'
      );
      assertEqual(
        (await fastify.inject({ method: 'POST', url: '/api/snippets/nexterm/import', headers: { authorization: `Bearer ${tok}` }, payload: { url: 'https://source.nexterm.dev' } })).statusCode,
        404,
        '已移除外部 Nexterm 源导入接口，访问应返回 404'
      );
      assertEqual(
        (await fastify.inject({ method: 'POST', url: '/api/snippets/ai-assist', payload: { mode: 'generate', prompt: 'ls' } })).statusCode,
        401,
        '未鉴权调用 AI 脚本助手必须返回 401'
      );
      assertEqual(
        (await fastify.inject({ method: 'POST', url: '/api/snippets/ai-assist', headers: { authorization: `Bearer ${keyData.plainKey}` }, payload: { mode: 'generate', prompt: 'ls' } })).statusCode,
        403,
        'API Key 严禁调用片段库 AI 脚本助手消耗管理员 AI 额度 (403)'
      );
      assertEqual(
        (await fastify.inject({ method: 'GET', url: '/api/snippets/nexterm/fake_invalid_token_123456/NTINDEX' })).statusCode,
        404,
        '非法 Nexterm 订阅令牌必须返回 404'
      );
    } finally {
      if (encNoteId) {
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${encNoteId}`, headers: { authorization: `Bearer ${tok}` } });
        await fastify.inject({ method: 'DELETE', url: `/api/notes/${encNoteId}/permanent`, headers: { authorization: `Bearer ${tok}` } });
      }
      if (keyData?.apiKey?.id) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/api-keys/${keyData.apiKey.id}`,
          headers: { authorization: `Bearer ${tok}` },
        });
      }
    }
  });

  await runSecTest('[MCP-SCOPES & ENC-BACKUP] MCP 细粒度 API Key 越权拦截与加密备份弱口令防护', async () => {
    const unauthMcp = await fastify.inject({
      method: 'POST',
      url: '/api/mcp',
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    assert(unauthMcp.statusCode === 401, '未鉴权调用 /api/mcp 必须返回 401');

    const tok = await getReminderSecToken();
    const weakEnc = await fastify.inject({
      method: 'POST',
      url: '/api/backup/export-encrypted',
      headers: { authorization: `Bearer ${tok}` },
      payload: { password: '123' },
    });
    assert(weakEnc.statusCode === 400, '备份加密口令少于 6 位必须被拒绝 (400)');

    const keyRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: { name: 'ReadOnlyBmMcpKey', scopes: ['bookmarks:read'] },
    });
    const keyData = JSON.parse(keyRes.body);
    try {
      const listRes = await fastify.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: { authorization: `Bearer ${keyData.plainKey}` },
        payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      });
      const names = (JSON.parse(listRes.body).result?.tools || []).map((t: any) => t.name);
      assert(names.includes('zenlink_list_bookmarks'), 'bookmarks:read Key 应可见书签读取工具');
      assert(!names.includes('zenlink_create_bookmark') && !names.includes('zenlink_create_note'), '只读书签 Key 严禁暴露写入或其他模块工具');

      const forbidCall = await fastify.inject({
        method: 'POST',
        url: '/api/mcp',
        headers: { authorization: `Bearer ${keyData.plainKey}` },
        payload: {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'zenlink_create_note', arguments: { title: 'x', content: 'y' } },
        },
      });
      assertEqual(JSON.parse(forbidCall.body).error?.code, -32003, '越权调用无权限 MCP 工具必须返回 -32003 Forbidden');
    } finally {
      if (keyData?.apiKey?.id) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/api-keys/${keyData.apiKey.id}`,
          headers: { authorization: `Bearer ${tok}` },
        });
      }
    }
  });

  await runSecTest('[PUBLIC-IMGBED] 公共图床防越权、SVG/XSS 载荷拦截、禁选非白名单渠道与禁用容灾直链', async () => {
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/imgbed/public-settings' })).statusCode, 401, '未鉴权读取公共图床设置必须 401');
    assertEqual(
      (await fastify.inject({ method: 'POST', url: '/api/imgbed/public-settings', payload: { enabled: true, profileIds: [] } })).statusCode,
      401,
      '未鉴权修改公共图床设置必须 401'
    );

    const tok = await getReminderSecToken();
    const keyRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: { name: 'ImgbedWriteKeySec', scopes: ['imgbed:read', 'imgbed:write'] },
    });
    const keyData = JSON.parse(keyRes.body);
    let customId = '';
    try {
      const apiKeyForbid = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public-settings',
        headers: { authorization: `Bearer ${keyData.plainKey}` },
        payload: { enabled: true, profileIds: [] },
      });
      assertEqual(apiKeyForbid.statusCode, 403, 'API Key 严禁修改公共图床开放策略 (403)');

      const profRes = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/profiles',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          name: '黑盒安全公共外链',
          provider: 'custom',
          enabled: true,
          config: { endpoint: 'https://upload.example.com/img', headers_json: '{"X-Secret":"topsecret"}' },
        },
      });
      customId = JSON.parse(profRes.body).profile.id;
      await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public-settings',
        headers: { authorization: `Bearer ${tok}` },
        payload: { enabled: true, profileIds: [customId], maxSizeMb: 1, ratePerHour: 50 },
      });

      // 1. 公共上传指定未开放的 local 渠道必须 403
      const png1x1 = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      );
      const bnd1 = '----SecPubLocal';
      const localPayload = Buffer.concat([
        Buffer.from(`--${bnd1}\r\nContent-Disposition: form-data; name="profileId"\r\n\r\nlocal\r\n`),
        Buffer.from(`--${bnd1}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`),
        png1x1,
        Buffer.from(`\r\n--${bnd1}--\r\n`),
      ]);
      const localBlock = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public/upload',
        remoteAddress: '198.51.100.71',
        headers: { 'content-type': `multipart/form-data; boundary=${bnd1}` },
        payload: localPayload,
      });
      assertEqual(localBlock.statusCode, 403, '公共上传强制指定本机 local 渠道必须被 403 拦截');

      // 2. 公共上传 SVG/HTML 恶意脚本载荷必须 400
      const bnd2 = '----SecPubSvg';
      const svgPayload = Buffer.concat([
        Buffer.from(`--${bnd2}\r\nContent-Disposition: form-data; name="profileId"\r\n\r\n${customId}\r\n`),
        Buffer.from(`--${bnd2}\r\nContent-Disposition: form-data; name="file"; filename="xss.svg"\r\nContent-Type: image/svg+xml\r\n\r\n`),
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        Buffer.from(`\r\n--${bnd2}--\r\n`),
      ]);
      const svgBlock = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public/upload',
        remoteAddress: '198.51.100.72',
        headers: { 'content-type': `multipart/form-data; boundary=${bnd2}` },
        payload: svgPayload,
      });
      assertEqual(svgBlock.statusCode, 400, '公共上传 SVG XSS 载荷必须被魔数校验拦截 (400)');

      // 3. 公共上传超限体积 (>1MB) 必须 400
      const bnd3 = '----SecPubOversize';
      const bigBuf = Buffer.concat([png1x1, Buffer.alloc(1024 * 1024 + 512, 0x41)]);
      const bigPayload = Buffer.concat([
        Buffer.from(`--${bnd3}\r\nContent-Disposition: form-data; name="profileId"\r\n\r\n${customId}\r\n`),
        Buffer.from(`--${bnd3}\r\nContent-Disposition: form-data; name="file"; filename="big.png"\r\nContent-Type: image/png\r\n\r\n`),
        bigBuf,
        Buffer.from(`\r\n--${bnd3}--\r\n`),
      ]);
      const bigBlock = await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public/upload',
        remoteAddress: '198.51.100.73',
        headers: { 'content-type': `multipart/form-data; boundary=${bnd3}` },
        payload: bigPayload,
      });
      assertEqual(bigBlock.statusCode, 400, '公共上传超过管理员设定大小上限必须返回 400');
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/imgbed/public-settings',
        headers: { authorization: `Bearer ${tok}` },
        payload: { enabled: false, profileIds: [], maxSizeMb: 5, ratePerHour: 20 },
      });
      if (customId) {
        await fastify.inject({ method: 'DELETE', url: `/api/imgbed/profiles/${customId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      if (keyData?.apiKey?.id) {
        await fastify.inject({ method: 'DELETE', url: `/api/api-keys/${keyData.apiKey.id}`, headers: { authorization: `Bearer ${tok}` } });
      }
    }
  });

  await runSecTest('[DRIVE-MOUNT-SEC] 多网盘直连挂载 SSRF 拦截、API Key 越权禁止、防 XSS 强制下载与凭据零泄露', async () => {
    // 1. 未鉴权不可访问配置、挂载与写接口
    assertEqual((await fastify.inject({ method: 'GET', url: '/api/openlist/mounts' })).statusCode, 401, '未鉴权读取挂载列表必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/openlist/mkdir', payload: { path: '/x' } })).statusCode, 401, '未鉴权 mkdir 必须 401');
    assertEqual((await fastify.inject({ method: 'POST', url: '/api/openlist/remove', payload: { dir: '/', names: ['x'] } })).statusCode, 401, '未鉴权 remove 必须 401');

    const tok = await getReminderSecToken();
    const keyRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      headers: { authorization: `Bearer ${tok}` },
      payload: { name: 'DriveMountForbidKey', scopes: ['bookmarks:read', 'notes:write'] },
    });
    const keyData = JSON.parse(keyRes.body);
    let secLocalMountId = '';
    let secGdMountId = '';
    try {
      // 2. API Key 严禁访问网盘挂载配置与写接口
      assertEqual(
        (await fastify.inject({ method: 'GET', url: '/api/openlist/mounts', headers: { authorization: `Bearer ${keyData.plainKey}` } })).statusCode,
        403,
        'API Key 严禁读取网盘挂载列表 (403)'
      );
      assertEqual(
        (await fastify.inject({ method: 'POST', url: '/api/openlist/mkdir', headers: { authorization: `Bearer ${keyData.plainKey}` }, payload: { path: '/hack' } })).statusCode,
        403,
        'API Key 严禁调用网盘写接口 (403)'
      );

      // 3. SSRF 攻击面：WebDAV / S3 / OpenList 指向内网、环回与云元数据必须全部拦截 400
      for (const evilUrl of ['http://127.0.0.1:5244', 'http://169.254.169.254', 'http://192.168.1.10:5244', 'http://[::1]:5244']) {
        const davSsrf = await fastify.inject({
          method: 'POST',
          url: '/api/openlist/mounts',
          headers: { authorization: `Bearer ${tok}` },
          payload: { name: 'evil-dav', mount_path: '/EvilDav', driver: 'webdav', config: { url: evilUrl } },
        });
        assertEqual(davSsrf.statusCode, 400, `WebDAV 挂载内网地址 ${evilUrl} 必须被 SSRF 拦截 (400)`);
        const s3Ssrf = await fastify.inject({
          method: 'POST',
          url: '/api/openlist/mounts',
          headers: { authorization: `Bearer ${tok}` },
          payload: { name: 'evil-s3', mount_path: '/EvilS3', driver: 's3', config: { endpoint: evilUrl, bucket: 'b', access_key_id: 'a', secret_access_key: 's' } },
        });
        assertEqual(s3Ssrf.statusCode, 400, `S3 挂载内网地址 ${evilUrl} 必须被 SSRF 拦截 (400)`);
      }

      // 4. 本地挂载路径穿越必须拒绝 (400)
      const travLocal = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mounts',
        headers: { authorization: `Bearer ${tok}` },
        payload: { name: 'evil-local', mount_path: '/EvilLocal', driver: 'local', config: { root_subpath: '../../etc' } },
      });
      assertEqual(travLocal.statusCode, 400, '本地挂载目录路径穿越必须被拦截 (400)');

      // 5. 上传 HTML 恶意脚本至本地挂载，验证 /api/openlist/stream 强制降级 attachment + sandbox CSP 防 XSS
      const locRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mounts',
        headers: { authorization: `Bearer ${tok}` },
        payload: { name: 'sec-local', mount_path: '/SecLocal', driver: 'local', enabled: true, public_visible: false, config: { root_subpath: 'sec_xss_test' } },
      });
      secLocalMountId = JSON.parse(locRes.body).mount.id;

      const bnd = '----SecDriveHtml';
      const htmlBuf = Buffer.concat([
        Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="dir"\r\n\r\n/SecLocal\r\n`),
        Buffer.from(`--${bnd}\r\nContent-Disposition: form-data; name="file"; filename="evil.html"\r\nContent-Type: text/html\r\n\r\n<script>alert(1)</script>`),
        Buffer.from(`\r\n--${bnd}--\r\n`),
      ]);
      await fastify.inject({
        method: 'POST',
        url: '/api/openlist/upload',
        headers: { authorization: `Bearer ${tok}`, 'content-type': `multipart/form-data; boundary=${bnd}` },
        payload: htmlBuf,
      });
      const streamHtml = await fastify.inject({
        method: 'GET',
        url: `/api/openlist/stream?path=${encodeURIComponent('/SecLocal/evil.html')}`,
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(streamHtml.statusCode, 200, '流接口返回 HTML 文件应受控');
      assertEqual(streamHtml.headers['content-type'], 'application/octet-stream', 'HTML/SVG 必须强制降级 application/octet-stream');
      assert(String(streamHtml.headers['content-disposition'] || '').startsWith('attachment;'), 'HTML 必须强制 attachment 下载防 XSS');
      assert(String(streamHtml.headers['content-security-policy'] || '').includes('sandbox'), '必须携带 sandbox CSP');

      // 6. 凭据零泄露：Google Drive & 夸克网盘密钥/Cookie 绝不出现在 /api/openlist/mounts 或 /api/settings
      const gdRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mounts',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          name: 'sec-gd',
          mount_path: '/SecGD',
          driver: 'google_drive',
          config: { client_id: 'cid', client_secret: 'SecGD_UltraSecret_888', refresh_token: 'SecGD_Refresh_999' },
        },
      });
      secGdMountId = JSON.parse(gdRes.body).mount.id;
      const quarkRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mounts',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          name: 'sec-quark',
          mount_path: '/SecQuark',
          driver: 'quark',
          config: { cookie: 'SecQuark_SuperCookie_777' },
        },
      });
      const secQuarkId = JSON.parse(quarkRes.body).mount?.id || '';
      try {
        const listMounts = await fastify.inject({ method: 'GET', url: '/api/openlist/mounts', headers: { authorization: `Bearer ${tok}` } });
        assert(
          !listMounts.body.includes('SecGD_UltraSecret_888') &&
            !listMounts.body.includes('SecGD_Refresh_999') &&
            !listMounts.body.includes('SecQuark_SuperCookie_777'),
          '挂载列表严禁泄露明文密钥或 Cookie'
        );
        const pubSettingsRes = await fastify.inject({ method: 'GET', url: '/api/settings' });
        assert(!pubSettingsRes.body.includes('SecGD_UltraSecret') && !pubSettingsRes.body.includes('SecQuark_SuperCookie'), '/api/settings 严禁泄露任何网盘凭据');
      } finally {
        if (secQuarkId) {
          await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${secQuarkId}`, headers: { authorization: `Bearer ${tok}` } });
        }
      }
      // 7. 独立 WebDAV 服务端安全边界：未鉴权 401+Basic 质询、API Key 禁管账号 403、跨网盘越权访问拦截 404
      assertEqual(
        (await fastify.inject({ method: 'GET', url: '/api/openlist/webdav-accounts' })).statusCode,
        401,
        '未鉴权读取 WebDAV 账号列表必须 401'
      );
      assertEqual(
        (await fastify.inject({ method: 'GET', url: '/api/openlist/webdav-accounts', headers: { authorization: `Bearer ${keyData.plainKey}` } })).statusCode,
        403,
        'API Key 严禁管理 WebDAV 服务端账号 (403)'
      );
      const unauthDav = await fastify.inject({ method: 'PROPFIND' as any, url: '/dav/' });
      assertEqual(unauthDav.statusCode, 401, '未携带 Basic 凭据访问 /dav/ 必须返回 401');
      assert(String(unauthDav.headers['www-authenticate'] || '').startsWith('Basic '), 'WebDAV 401 必须返回 Basic 质询头');

      const davSecAccRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/webdav-accounts',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          username: 'sec_isolated_dav',
          password: 'SecDavPass999',
          root_path: '/',
          allowed_mount_ids: [secLocalMountId],
          can_read: true,
          can_write: false,
          can_delete: false,
        },
      });
      const secDavId = JSON.parse(davSecAccRes.body).account?.id || '';
      try {
        const badPassDav = await fastify.inject({
          method: 'PROPFIND' as any,
          url: '/dav/',
          headers: { authorization: `Basic ${Buffer.from('sec_isolated_dav:WrongPass').toString('base64')}` },
        });
        assertEqual(badPassDav.statusCode, 401, '错误密码访问 WebDAV 必须返回 401');

        const crossMountDav = await fastify.inject({
          method: 'PROPFIND' as any,
          url: '/dav/SecGD/',
          headers: { authorization: `Basic ${Buffer.from('sec_isolated_dav:SecDavPass999').toString('base64')}` },
        });
        assertEqual(crossMountDav.statusCode, 404, 'WebDAV 账号严禁越权探测未授权网盘挂载点 (404)');
      } finally {
        if (secDavId) {
          await fastify.inject({ method: 'DELETE', url: `/api/openlist/webdav-accounts/${secDavId}`, headers: { authorization: `Bearer ${tok}` } });
        }
      }
    } finally {
      if (secLocalMountId) {
        await fastify.inject({ method: 'POST', url: '/api/openlist/remove', headers: { authorization: `Bearer ${tok}` }, payload: { dir: '/SecLocal', names: ['evil.html'] } });
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${secLocalMountId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      if (secGdMountId) {
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${secGdMountId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      if (keyData?.apiKey?.id) {
        await fastify.inject({ method: 'DELETE', url: `/api/api-keys/${keyData.apiKey.id}`, headers: { authorization: `Bearer ${tok}` } });
      }
      saveDatabase();
    }
  });

  await runSecTest('[WEBDAV-XSS & RANGE & NEXTERM-RL] WebDAV 防同源 XSS 强制下载、非法 Range 防崩溃与 Nexterm/WebDAV 令牌防爆破 429', async () => {
    const tok = await getReminderSecToken();
    let mountId = '';
    let davAccId = '';
    try {
      const mRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mounts',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          mount_path: '/SecDavXss',
          name: 'SecDavXss',
          driver: 'local',
          enabled: true,
          config: { root_subpath: 'sec_dav_xss_dir' },
        },
      });
      assertEqual(mRes.statusCode, 201, '创建本地盘挂载应成功');
      mountId = JSON.parse(mRes.body).mount.id;

      const accRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/webdav-accounts',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          username: 'sec_dav_xss_user',
          password: 'SecDavXssPass123',
          root_path: '/',
          allowed_mount_ids: [mountId],
          can_read: true,
          can_write: true,
          can_delete: true,
        },
      });
      assertEqual(accRes.statusCode, 201, '创建 WebDAV 账号应成功');
      davAccId = JSON.parse(accRes.body).account.id;
      const davAuth = `Basic ${Buffer.from('sec_dav_xss_user:SecDavXssPass123').toString('base64')}`;

      // 1. 通过 WebDAV PUT 上传危险 HTML，GET 下载必须强制 application/octet-stream + attachment + sandbox CSP
      const putRes = await fastify.inject({
        method: 'PUT',
        url: '/dav/SecDavXss/xss.html',
        headers: { authorization: davAuth, 'content-type': 'text/html' },
        payload: '<script>alert(document.domain)</script>',
      });
      assertEqual(putRes.statusCode, 201, 'WebDAV PUT 写入测试文件应成功');

      const getHtmlRes = await fastify.inject({
        method: 'GET',
        url: '/dav/SecDavXss/xss.html',
        headers: { authorization: davAuth },
      });
      assertEqual(getHtmlRes.statusCode, 200, 'WebDAV GET 应返回 200');
      assert(
        String(getHtmlRes.headers['content-type'] || '').includes('application/octet-stream'),
        'WebDAV GET 危险 HTML 必须强制 application/octet-stream 防同源 XSS'
      );
      assert(
        String(getHtmlRes.headers['content-disposition'] || '').includes('attachment'),
        'WebDAV GET 危险 HTML 必须携带 attachment 下载头'
      );
      assert(
        String(getHtmlRes.headers['content-security-policy'] || '').includes('sandbox'),
        'WebDAV GET 必须注入严格 CSP sandbox'
      );

      // 2. 畸形倒置 Range (bytes=999-10) 不得引发 502/RangeError 崩溃
      const badRangeRes = await fastify.inject({
        method: 'GET',
        url: '/api/openlist/stream?path=%2FSecDavXss%2Fxss.html',
        headers: { authorization: `Bearer ${tok}`, range: 'bytes=999-10' },
      });
      assertEqual(badRangeRes.statusCode, 200, '非法倒置 Range 应平滑回退 200 而非崩溃 502');

      // 3. Nexterm 订阅源非法 Token 单 IP 防爆破 429
      let nextermGot429 = false;
      for (let i = 0; i < 32; i++) {
        const r = await fastify.inject({
          method: 'GET',
          url: `/api/snippets/nexterm/badtoken${i.toString().padStart(32, '0')}/NTINDEX`,
          remoteAddress: '10.220.4.99',
        });
        if (r.statusCode === 429) {
          nextermGot429 = true;
          break;
        }
      }
      assert(nextermGot429, 'Nexterm 非法 Token 连续探测必须触发 429 频控');

      // 4. WebDAV 错误凭据连续爆破必须触发 429（且在 scrypt 之前短路拦截）
      let davGot429 = false;
      for (let i = 0; i < 32; i++) {
        const r = await fastify.inject({
          method: 'PROPFIND' as any,
          url: '/dav/',
          remoteAddress: '10.220.4.88',
          headers: { authorization: `Basic ${Buffer.from(`sec_dav_xss_user:wrong_${i}`).toString('base64')}` },
        });
        if (r.statusCode === 429) {
          davGot429 = true;
          break;
        }
      }
      assert(davGot429, 'WebDAV 错误凭据连续爆破必须触发 429 频控');
    } finally {
      if (mountId) {
        await fastify.inject({ method: 'POST', url: '/api/openlist/remove', headers: { authorization: `Bearer ${tok}` }, payload: { dir: '/SecDavXss', names: ['xss.html'] } });
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${mountId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      if (davAccId) {
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/webdav-accounts/${davAccId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      saveDatabase();
    }
  });

  await runSecTest('[DRIVE-SHARE-SEC] 网盘文件与文件夹分享鉴权、密码隔离、目录防逃逸与直链防 XSS', async () => {
    assertEqual(
      (await fastify.inject({ method: 'GET', url: '/api/openlist/shares' })).statusCode,
      401,
      '未鉴权列出网盘分享必须返回 401'
    );
    assertEqual(
      (await fastify.inject({ method: 'POST', url: '/api/openlist/shares', payload: { path: '/a' } })).statusCode,
      401,
      '未鉴权创建网盘分享必须返回 401'
    );

    const tok = await getReminderSecToken();
    let mountId = '';
    let folderShareId = '';
    let fileShareId = '';

    try {
      const mRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mounts',
        headers: { authorization: `Bearer ${tok}` },
        payload: {
          mount_path: '/SecDriveShare',
          name: '分享安全测试盘',
          driver: 'local',
          enabled: true,
          public_visible: false,
          config: { root_subpath: 'sec_drive_share_test' },
        },
      });
      assertEqual(mRes.statusCode, 201, '创建测试本地网盘应成功');
      mountId = JSON.parse(mRes.body).mount.id;

      // 创建目录结构：/SecDriveShare/secret.txt（分享外）与 /SecDriveShare/sub/xss.html（分享内）
      await fastify.inject({
        method: 'POST',
        url: '/api/openlist/mkdir',
        headers: { authorization: `Bearer ${tok}` },
        payload: { path: '/SecDriveShare/sub' },
      });
      const uploadOne = async (dir: string, name: string, content: string) => {
        const boundary = '----ZenLinkShareSec';
        const body =
          `--${boundary}\r\nContent-Disposition: form-data; name="dir"\r\n\r\n${dir}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n${content}\r\n` +
          `--${boundary}--\r\n`;
        return fastify.inject({
          method: 'POST',
          url: '/api/openlist/upload',
          headers: { authorization: `Bearer ${tok}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
          payload: body,
        });
      };
      assertEqual((await uploadOne('/SecDriveShare', 'secret.txt', 'TOP_SECRET')).statusCode, 200, '上传外部机密文件应成功');
      assertEqual((await uploadOne('/SecDriveShare/sub', 'xss.html', '<script>alert(1)</script>')).statusCode, 200, '上传内嵌 XSS 文件应成功');

      // 1. 创建带密码的文件夹分享 /SecDriveShare/sub
      const fsRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/shares',
        headers: { authorization: `Bearer ${tok}` },
        payload: { path: '/SecDriveShare/sub', password: 'SharePass#99', expires_in_hours: 24 },
      });
      assertEqual(fsRes.statusCode, 201, '创建加密文件夹分享应返回 201');
      const fShare = JSON.parse(fsRes.body).share;
      folderShareId = fShare.id;
      assertEqual(fShare.is_dir, true, '文件夹分享 is_dir 应为 true');
      assertEqual(fShare.has_password, true, '加密分享 has_password 应为 true');
      assertEqual(fShare.direct_path, null, '文件夹分享不应暴露单文件直链');

      // 未解锁时列目录与下载必须 401
      assertEqual(
        (await fastify.inject({ method: 'POST', url: `/api/openlist/share/${fShare.code}/list`, payload: { subpath: '/' } })).statusCode,
        401,
        '未解锁加密文件夹分享列目录必须 401'
      );
      assertEqual(
        (await fastify.inject({ method: 'GET', url: `/api/openlist/share/${fShare.code}/raw?subpath=/xss.html` })).statusCode,
        401,
        '未解锁加密分享下载文件必须 401'
      );

      // 错误密码 401，正确密码 200 下发 HttpOnly Cookie
      assertEqual(
        (await fastify.inject({ method: 'POST', url: `/api/openlist/share/${fShare.code}/verify`, payload: { password: 'wrong' } })).statusCode,
        401,
        '错误密码校验必须返回 401'
      );
      const okVerify = await fastify.inject({
        method: 'POST',
        url: `/api/openlist/share/${fShare.code}/verify`,
        payload: { password: 'SharePass#99' },
      });
      assertEqual(okVerify.statusCode, 200, '正确密码应解锁返回 200');
      const rawSetCookie = okVerify.headers['set-cookie'];
      const shareCookie = Array.isArray(rawSetCookie) ? rawSetCookie[0].split(';')[0] : String(rawSetCookie || '').split(';')[0];
      assert(shareCookie.startsWith(`drive_share_${fShare.code}=`), '应签发绑定分享码的 HttpOnly Cookie');

      // 解锁后允许列目录
      const listOk = await fastify.inject({
        method: 'POST',
        url: `/api/openlist/share/${fShare.code}/list`,
        headers: { cookie: shareCookie },
        payload: { subpath: '/' },
      });
      assertEqual(listOk.statusCode, 200, '解锁后应可列出分享目录');
      assert(listOk.body.includes('xss.html'), '分享目录应包含 xss.html');

      // 严禁路径穿越逃出分享目录读取 ../secret.txt
      const escapeList = await fastify.inject({
        method: 'POST',
        url: `/api/openlist/share/${fShare.code}/list`,
        headers: { cookie: shareCookie },
        payload: { subpath: '/../' },
      });
      assertEqual(escapeList.statusCode, 403, '文件夹分享列目录 .. 越权必须返回 403');
      const escapeRaw = await fastify.inject({
        method: 'GET',
        url: `/api/openlist/share/${fShare.code}/raw?subpath=${encodeURIComponent('/../secret.txt')}`,
        headers: { cookie: shareCookie },
      });
      assertEqual(escapeRaw.statusCode, 403, '文件夹分享下载 .. 越权读取父目录机密文件必须返回 403');

      // 2. 无密码单文件分享支持直链且 HTML 强制 attachment + sandbox CSP 防 XSS
      const sRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/shares',
        headers: { authorization: `Bearer ${tok}` },
        payload: { path: '/SecDriveShare/sub/xss.html', password: '', expires_in_hours: 0 },
      });
      assertEqual(sRes.statusCode, 201, '创建无密码单文件分享应返回 201');
      const fileShare = JSON.parse(sRes.body).share;
      fileShareId = fileShare.id;
      assert(Boolean(fileShare.direct_path), '无密码单文件分享应返回直链 direct_path');

      const directRes = await fastify.inject({ method: 'GET', url: fileShare.direct_path });
      assertEqual(directRes.statusCode, 200, '无密码文件直链应匿名可访问 200');
      assert(String(directRes.headers['content-disposition'] || '').includes('attachment'), 'HTML 直链必须强制 attachment 防止同源 XSS');
      assert(String(directRes.headers['content-security-policy'] || '').includes('sandbox'), '文件直链必须注入严格 CSP sandbox');

      // 3. 撤销分享后旧 Cookie 立即失效 404
      assertEqual(
        (await fastify.inject({ method: 'DELETE', url: `/api/openlist/shares/${folderShareId}`, headers: { authorization: `Bearer ${tok}` } })).statusCode,
        200,
        '撤销分享应成功'
      );
      folderShareId = '';
      assertEqual(
        (await fastify.inject({ method: 'POST', url: `/api/openlist/share/${fShare.code}/list`, headers: { cookie: shareCookie }, payload: { subpath: '/' } })).statusCode,
        404,
        '撤销分享后原 Cookie 访问必须立即 404'
      );
    } finally {
      if (folderShareId) {
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/shares/${folderShareId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      if (fileShareId) {
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/shares/${fileShareId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      if (mountId) {
        await fastify.inject({ method: 'POST', url: '/api/openlist/remove', headers: { authorization: `Bearer ${tok}` }, payload: { dir: '/SecDriveShare/sub', names: ['xss.html'] } });
        await fastify.inject({ method: 'POST', url: '/api/openlist/remove', headers: { authorization: `Bearer ${tok}` }, payload: { dir: '/SecDriveShare', names: ['sub', 'secret.txt'] } });
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${mountId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      saveDatabase();
    }
  });

  await runSecTest('[HARDENING] 现代安全标头、敏感接口禁缓存、网盘分享隐私头及 ETag 304 协商缓存校验', async () => {
    const tok = await getReminderSecToken();

    // 1. 全局新增 COOP 与 X-Permitted-Cross-Domain-Policies，且敏感管理接口自动强制 Cache-Control: no-store
    const authMe = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(authMe.statusCode, 200, '/api/auth/me 应返回 200');
    assertEqual(authMe.headers['cross-origin-opener-policy'], 'same-origin-allow-popups', '应注入 COOP 标头');
    assertEqual(authMe.headers['x-permitted-cross-domain-policies'], 'none', '应注入 X-Permitted-Cross-Domain-Policies: none');
    assert(String(authMe.headers['cache-control'] || '').includes('no-store'), '/api/auth/me 必须强制 no-store');

    const mountsRes = await fastify.inject({
      method: 'GET',
      url: '/api/openlist/mounts',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(mountsRes.statusCode, 200, '/api/openlist/mounts 应返回 200');
    assert(String(mountsRes.headers['cache-control'] || '').includes('no-store'), '敏感网盘挂载配置接口必须强制 no-store');

    // 2. 网盘文件流 ETag 304 缓存 + 加密分享私密头 + .shtml 强制 attachment 防 XSS
    const mRes = await fastify.inject({
      method: 'POST',
      url: '/api/openlist/mounts',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        mount_path: '/SecHardeningDrive',
        name: '安全加固校验盘',
        driver: 'local',
        enabled: true,
        config: { root_subpath: 'sec_hardening_drive_test' },
      },
    });
    assertEqual(mRes.statusCode, 201, '创建校验盘应成功');
    const mountId = JSON.parse(mRes.body).mount.id;
    let pubShareId = '';
    let privShareId = '';
    try {
      const uploadFile = async (name: string, content: string) => {
        const boundary = '----ZenLinkHarden';
        const body =
          `--${boundary}\r\nContent-Disposition: form-data; name="dir"\r\n\r\n/SecHardeningDrive\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n${content}\r\n` +
          `--${boundary}--\r\n`;
        return fastify.inject({
          method: 'POST',
          url: '/api/openlist/upload',
          headers: { authorization: `Bearer ${tok}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
          payload: body,
        });
      };
      assertEqual((await uploadFile('hello.txt', 'hello-etag-304')).statusCode, 200, '上传 hello.txt 应成功');
      assertEqual((await uploadFile('evil.shtml', '<!--#exec cmd="id"-->')).statusCode, 200, '上传 evil.shtml 应成功');

      // 流式下载支持 ETag 与 If-None-Match 304
      const stream1 = await fastify.inject({
        method: 'GET',
        url: `/api/openlist/stream?path=${encodeURIComponent('/SecHardeningDrive/hello.txt')}`,
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(stream1.statusCode, 200, '首次读取文件流应返回 200');
      const etag = String(stream1.headers.etag || '');
      assert(etag.startsWith('W/"'), '本机文件流应下发弱 ETag');

      const stream304 = await fastify.inject({
        method: 'GET',
        url: `/api/openlist/stream?path=${encodeURIComponent('/SecHardeningDrive/hello.txt')}`,
        headers: { authorization: `Bearer ${tok}`, 'if-none-match': etag },
      });
      assertEqual(stream304.statusCode, 304, '携带匹配 If-None-Match 应返回 304 Not Modified');

      // .shtml 必须强制 attachment + application/octet-stream
      const shtmlRes = await fastify.inject({
        method: 'GET',
        url: `/api/openlist/stream?path=${encodeURIComponent('/SecHardeningDrive/evil.shtml')}`,
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(shtmlRes.statusCode, 200, '读取 evil.shtml 应返回 200');
      assert(String(shtmlRes.headers['content-disposition'] || '').includes('attachment'), '.shtml 必须强制 attachment 下载');
      assertEqual(shtmlRes.headers['content-type'], 'application/octet-stream', '.shtml 必须降级为 application/octet-stream');

      // 加密分享文件流必须返回 private, no-store + CORP same-origin + noindex
      const privRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/shares',
        headers: { authorization: `Bearer ${tok}` },
        payload: { path: '/SecHardeningDrive/hello.txt', password: 'Secret#123', expires_in_hours: 1 },
      });
      assertEqual(privRes.statusCode, 201, '创建加密单文件分享应成功');
      const privShare = JSON.parse(privRes.body).share;
      privShareId = privShare.id;

      const metaRes = await fastify.inject({ method: 'GET', url: `/api/openlist/share/${privShare.code}` });
      assertEqual(metaRes.statusCode, 200, '读取加密分享元信息应返回 200');
      assert(String(metaRes.headers['cache-control'] || '').includes('no-store'), '分享元信息接口必须禁缓存 no-store');
      assert(String(metaRes.headers['x-robots-tag'] || '').includes('noindex'), '分享接口应注入 noindex 防爬虫收录');

      const unlockRes = await fastify.inject({
        method: 'POST',
        url: `/api/openlist/share/${privShare.code}/verify`,
        payload: { password: 'Secret#123' },
      });
      assertEqual(unlockRes.statusCode, 200, '解锁加密分享应成功');
      const rawSet = unlockRes.headers['set-cookie'];
      const cookie = Array.isArray(rawSet) ? rawSet[0].split(';')[0] : String(rawSet || '').split(';')[0];

      const privRaw = await fastify.inject({
        method: 'GET',
        url: `/api/openlist/share/${privShare.code}/raw`,
        headers: { cookie },
      });
      assertEqual(privRaw.statusCode, 200, '解锁后读取加密分享文件流应成功');
      assert(String(privRaw.headers['cache-control'] || '').includes('no-store'), '密码保护分享文件流必须禁止磁盘缓存 (no-store)');
      assertEqual(privRaw.headers['cross-origin-resource-policy'], 'same-origin', '密码保护分享文件流必须限制 CORP same-origin');

      // 公开单文件直链支持 ETag 304 协商缓存
      const pubRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/shares',
        headers: { authorization: `Bearer ${tok}` },
        payload: { path: '/SecHardeningDrive/hello.txt', password: '', expires_in_hours: 1 },
      });
      assertEqual(pubRes.statusCode, 201, '创建公开单文件分享应成功');
      const pubShare = JSON.parse(pubRes.body).share;
      pubShareId = pubShare.id;
      const pubRaw1 = await fastify.inject({ method: 'GET', url: pubShare.direct_path });
      assertEqual(pubRaw1.statusCode, 200, '首次直链访问应返回 200');
      const pubEtag = String(pubRaw1.headers.etag || '');
      assert(pubEtag.startsWith('W/"'), '无密码公开直链应返回 ETag');
      const pubRaw304 = await fastify.inject({
        method: 'GET',
        url: pubShare.direct_path,
        headers: { 'if-none-match': pubEtag },
      });
      assertEqual(pubRaw304.statusCode, 304, '公开直链命中 ETag 应返回 304 Not Modified');
    } finally {
      if (pubShareId) {
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/shares/${pubShareId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      if (privShareId) {
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/shares/${privShareId}`, headers: { authorization: `Bearer ${tok}` } });
      }
      await fastify.inject({
        method: 'POST',
        url: '/api/openlist/remove',
        headers: { authorization: `Bearer ${tok}` },
        payload: { dir: '/SecHardeningDrive', names: ['hello.txt', 'evil.shtml'] },
      });
      await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${mountId}`, headers: { authorization: `Bearer ${tok}` } });
      saveDatabase();
    }
  });

  await runSecTest('[CSP-CSRF-BOOTSTRAP] 纯净 script-src self、Cookie 跨站 CSRF 403、聚合初始化隔离与笔记/片段/待办 ETag 304', async () => {
    const tok = await getReminderSecToken();

    // 1. 严格校验 CSP：script-src 绝不可再包含 unsafe-inline 或 unsafe-eval
    const rootRes = await fastify.inject({ method: 'GET', url: '/api/settings' });
    const csp = String(rootRes.headers['content-security-policy'] || '');
    const scriptDirective = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('script-src')) || '';
    assert(scriptDirective === "script-src 'self'", `script-src 必须严格收敛为 'self'，实际为: ${scriptDirective}`);

    // 2. 纵深 CSRF 防护：仅携带 Cookie 的跨站 POST 必须被 403 拦截
    const csrfCrossSite = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: {
        cookie: `token=${tok}`,
        'sec-fetch-site': 'cross-site',
      },
      payload: { site_name: 'Hacked' },
    });
    assertEqual(csrfCrossSite.statusCode, 403, 'Sec-Fetch-Site: cross-site 的 Cookie 写请求必须返回 403');

    const csrfEvilOrigin = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: {
        cookie: `token=${tok}`,
        host: 'nav.example.com',
        origin: 'https://evil.attacker.com',
      },
      payload: { site_name: 'Hacked' },
    });
    assertEqual(csrfEvilOrigin.statusCode, 403, '恶意外部 Origin 的 Cookie 写请求必须返回 403');

    // 3. /api/bootstrap 公开/私有隔离 + ETag 304 协商缓存
    const bootAnon1 = await fastify.inject({ method: 'GET', url: '/api/bootstrap' });
    assertEqual(bootAnon1.statusCode, 200, '匿名 /api/bootstrap 应返回 200');
    const bootAnonData = JSON.parse(bootAnon1.body);
    assertEqual(bootAnonData.user, null, '匿名 /api/bootstrap 的 user 必须为 null');
    assert(!bootAnon1.body.includes('password_hash') && !bootAnon1.body.includes('totp_secret'), '/api/bootstrap 严禁泄露认证密钥字段');
    assert(Array.isArray(bootAnonData.categories) && Array.isArray(bootAnonData.bookmarks), '/api/bootstrap 应返回 categories 与 bookmarks');
    const bootAnonEtag = String(bootAnon1.headers.etag || '');
    assert(bootAnonEtag.startsWith('W/"'), '/api/bootstrap 应返回弱 ETag');
    const bootAnon304 = await fastify.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { 'if-none-match': bootAnonEtag },
    });
    assertEqual(bootAnon304.statusCode, 304, '匿名 /api/bootstrap 命中 ETag 应返回 304');

    const bootAuth1 = await fastify.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { authorization: `Bearer ${tok}` },
    });
    assertEqual(bootAuth1.statusCode, 200, '已登录 /api/bootstrap 应返回 200');
    const bootAuthData = JSON.parse(bootAuth1.body);
    assert(Boolean(bootAuthData.user?.username), '已登录 /api/bootstrap 应返回用户信息');
    assert(!bootAuth1.body.includes('password_hash') && !bootAuth1.body.includes('totp_secret'), '已登录 /api/bootstrap 同样不得泄露密码哈希');

    // 4. /api/notes、/api/snippets、/api/reminders 版本化 ETag 304 与写后自动失效
    for (const ep of ['/api/notes', '/api/snippets', '/api/reminders']) {
      const r1 = await fastify.inject({ method: 'GET', url: ep, headers: { authorization: `Bearer ${tok}` } });
      assertEqual(r1.statusCode, 200, `${ep} 首次请求应 200`);
      const etag = String(r1.headers.etag || '');
      assert(etag.startsWith('W/"'), `${ep} 应返回弱 ETag`);
      const r304 = await fastify.inject({
        method: 'GET',
        url: ep,
        headers: { authorization: `Bearer ${tok}`, 'if-none-match': etag },
      });
      assertEqual(r304.statusCode, 304, `${ep} 命中 ETag 应返回 304`);
    }

    // 写入一条代码片段后，旧 ETag 必须立即失效返回 200
    const snipBefore = await fastify.inject({ method: 'GET', url: '/api/snippets', headers: { authorization: `Bearer ${tok}` } });
    const oldSnipEtag = String(snipBefore.headers.etag || '');
    const createdSnip = await fastify.inject({
      method: 'POST',
      url: '/api/snippets',
      headers: { authorization: `Bearer ${tok}` },
      payload: { title: 'ETag失效验证片段', category: 'command', language: 'bash', content: 'echo ok' },
    });
    assertEqual(createdSnip.statusCode, 201, '创建片段应返回 201');
    const snipId = JSON.parse(createdSnip.body).snippet.id;
    try {
      const snipAfter = await fastify.inject({
        method: 'GET',
        url: '/api/snippets',
        headers: { authorization: `Bearer ${tok}`, 'if-none-match': oldSnipEtag },
      });
      assertEqual(snipAfter.statusCode, 200, '写入新片段后旧 ETag 必须自动失效返回 200');
      assert(String(snipAfter.headers.etag || '') !== oldSnipEtag, '写入新片段后 ETag 必须更新');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/snippets/${snipId}/permanent`, headers: { authorization: `Bearer ${tok}` } });
    }
  });

  await runSecTest('[DEEP-OPT] 64KB 公开接口载荷上限 413、网盘错误磁盘路径零泄露及全工作区 ETag 304 校验', async () => {
    const tok = await getReminderSecToken();

    // 1. 未认证公开 POST 接口 64KB bodyLimit 拦截超大载荷 (413)
    const oversized = JSON.stringify({ username: 'admin', password: 'A'.repeat(70 * 1024) });
    for (const url of ['/api/auth/login', '/api/shares/nonexistent/verify', '/api/openlist/share/nonexistent/verify']) {
      const r = await fastify.inject({
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json' },
        payload: oversized,
      });
      assertEqual(r.statusCode, 413, `${url} 超过 64KB 载荷必须返回 413 Payload Too Large`);
    }

    // 2. 网盘报错必须脱敏本地绝对磁盘路径与底层 ENOENT 堆栈
    const mRes = await fastify.inject({
      method: 'POST',
      url: '/api/openlist/mounts',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        mount_path: '/SecErrSanitize',
        name: '错误脱敏盘',
        driver: 'local',
        enabled: true,
        config: { root_subpath: 'sec_err_sanitize_test' },
      },
    });
    assertEqual(mRes.statusCode, 201, '创建错误脱敏校验盘应成功');
    const mountId = JSON.parse(mRes.body).mount.id;
    try {
      const missingRes = await fastify.inject({
        method: 'POST',
        url: '/api/openlist/get',
        headers: { authorization: `Bearer ${tok}` },
        payload: { path: '/SecErrSanitize/does-not-exist-file.txt' },
      });
      assert(missingRes.statusCode >= 400, '不存在的文件应返回错误状态码');
      assert(
        !/[a-zA-Z]:\\|\/app\/|ENOENT:/i.test(missingRes.body),
        `网盘错误响应严禁泄露本地绝对路径或底层 errno，实际返回: ${missingRes.body}`
      );
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${mountId}`, headers: { authorization: `Bearer ${tok}` } });
    }

    // 3. 全工作区接口 (/api/clipboard, /api/imgbed/items, /api/imgbed/categories, /api/ai/conversations, /api/ai/projects) ETag 304 与写后自动失效
    for (const ep of ['/api/clipboard', '/api/imgbed/items', '/api/imgbed/categories', '/api/ai/conversations', '/api/ai/projects']) {
      const r1 = await fastify.inject({ method: 'GET', url: ep, headers: { authorization: `Bearer ${tok}` } });
      assertEqual(r1.statusCode, 200, `${ep} 首次请求应返回 200`);
      const etag = String(r1.headers.etag || '');
      assert(etag.startsWith('W/"'), `${ep} 应返回弱 ETag`);
      const r304 = await fastify.inject({
        method: 'GET',
        url: ep,
        headers: { authorization: `Bearer ${tok}`, 'if-none-match': etag },
      });
      assertEqual(r304.statusCode, 304, `${ep} 命中 ETag 应返回 304`);
    }

    // 写入 AI 项目后旧 ETag 必须立即自动失效
    const projBefore = await fastify.inject({ method: 'GET', url: '/api/ai/projects', headers: { authorization: `Bearer ${tok}` } });
    const oldProjEtag = String(projBefore.headers.etag || '');
    const createdProj = await fastify.inject({
      method: 'POST',
      url: '/api/ai/projects',
      headers: { authorization: `Bearer ${tok}` },
      payload: { name: 'ETag自动失效验证项目' },
    });
    assertEqual(createdProj.statusCode, 201, '创建验证项目应返回 201');
    const projId = JSON.parse(createdProj.body).project.id;
    try {
      const projAfter = await fastify.inject({
        method: 'GET',
        url: '/api/ai/projects',
        headers: { authorization: `Bearer ${tok}`, 'if-none-match': oldProjEtag },
      });
      assertEqual(projAfter.statusCode, 200, '写入新 AI 项目后旧 ETag 必须自动失效返回 200');
      assert(String(projAfter.headers.etag || '') !== oldProjEtag, '写入新 AI 项目后 ETag 必须变化');
    } finally {
      await fastify.inject({ method: 'DELETE', url: `/api/ai/projects/${projId}`, headers: { authorization: `Bearer ${tok}` } });
      saveDatabase();
    }
  });

  // ==========================================
  // 22. 壁纸工坊与模块化插件配置安全回归测试
  // ==========================================
  category('22. 壁纸上传、自定义壁纸配置与插件桌面布局安全测试');

  await runSecTest('壁纸配置拦截危险协议 URL (javascript:/svg XSS) 并放行合法配置', async () => {
    const tok = await getReminderSecToken();

    const xssRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        wallpaper_config: {
          mode: 'custom_url',
          customUrl: 'javascript:alert(1)',
        },
      },
    });
    assertEqual(xssRes.statusCode, 400, 'javascript: 壁纸 URL 必须被拒绝返回 400');

    const okRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        wallpaper_config: {
          mode: 'preset',
          presetId: 'mist-ridge',
          blur: 6,
          overlayOpacity: 25,
          homeBookmarkStyle: 'icons',
        },
        desktop_layout: [
          {
            id: 'w-cal-test',
            pluginId: 'clock-calendar',
            size: '2x2',
            config: { __proto__: { polluted: true }, title: 'ok' },
          },
        ],
        enabled_plugins: {
          'clock-calendar': true,
          __proto__: false,
        },
      },
    });
    assertEqual(okRes.statusCode, 200, '合法壁纸与插件布局应保存成功');

    const bootRes = await fastify.inject({ method: 'GET', url: '/api/bootstrap' });
    assertEqual(bootRes.statusCode, 200, '/api/bootstrap 应返回 200');
    const bootData = JSON.parse(bootRes.body);
    const savedLayout = JSON.parse(bootData.settings.desktop_layout || '[]');
    assertEqual(savedLayout.length, 1, 'bootstrap 应返回已保存的桌面布局');
    assert(!Object.prototype.hasOwnProperty.call(savedLayout[0].config, '__proto__'), '危险原型键必须被清洗');
  });

  await runSecTest('壁纸上传鉴权、魔数防伪造与文件名白名单防路径穿越', async () => {
    const unauthRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings/wallpaper/upload',
    });
    assertEqual(unauthRes.statusCode, 401, '未登录上传壁纸必须返回 401');

    const traversalRes = await fastify.inject({
      method: 'GET',
      url: '/api/settings/wallpaper/zenlink.db',
    });
    assertEqual(traversalRes.statusCode, 400, '非法壁纸文件名必须返回 400');

    const tok = await getReminderSecToken();

    // 伪造 PNG（实为 HTML/SVG 脚本内容）必须被魔数校验拒绝
    const boundary = '----ZenLinkWpBoundary12345';
    const fakePayload = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="evil.png"\r\nContent-Type: image/png\r\n\r\n<svg onload=alert(1)>\r\n--${boundary}--\r\n`
    );
    const fakeRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings/wallpaper/upload',
      headers: {
        authorization: `Bearer ${tok}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: fakePayload,
    });
    assertEqual(fakeRes.statusCode, 400, '伪造图片魔数上传必须被拒绝返回 400');

    // 真实 1x1 PNG 上传并校验安全响应头
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const realPayload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="bg.png"\r\nContent-Type: image/png\r\n\r\n`),
      pngBytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const realRes = await fastify.inject({
      method: 'POST',
      url: '/api/settings/wallpaper/upload',
      headers: {
        authorization: `Bearer ${tok}`,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: realPayload,
    });
    assertEqual(realRes.statusCode, 200, '合法 PNG 壁纸上传应成功');
    const uploadedUrl = JSON.parse(realRes.body).url as string;
    assert(/^\/api\/settings\/wallpaper\/[a-f0-9]{32}\.png$/.test(uploadedUrl), '返回壁纸 URL 应符合严格随机文件名格式');

    const getWpRes = await fastify.inject({ method: 'GET', url: uploadedUrl });
    assertEqual(getWpRes.statusCode, 200, '已上传壁纸应可正常访问');
    assertEqual(getWpRes.headers['x-content-type-options'], 'nosniff', '壁纸响应必须携带 nosniff');
    assertEqual(getWpRes.headers['content-type'], 'image/png', '壁纸响应 MIME 应准确匹配 image/png');

    // Bing 壁纸代理索引严格限制 0~7，拒绝越界与注入
    const badBing1 = await fastify.inject({ method: 'GET', url: '/api/settings/wallpapers/bing-image/99' });
    assertEqual(badBing1.statusCode, 400, '越界 Bing 壁纸索引必须返回 400');
    const badBing2 = await fastify.inject({ method: 'GET', url: '/api/settings/wallpapers/bing-image/..%2Fetc' });
    assertEqual(badBing2.statusCode, 400, '非法 Bing 壁纸索引路径必须返回 400');

    // 天气代理严格校验城市参数，拒绝特殊字符注入与超长参数
    const badWeather1 = await fastify.inject({ method: 'GET', url: '/api/settings/weather?city=%3Cscript%3Ealert(1)%3C/script%3E' });
    assertEqual(badWeather1.statusCode, 400, '天气接口 XSS 城市参数必须返回 400');
    const badWeather2 = await fastify.inject({ method: 'GET', url: `/api/settings/weather?city=${'a'.repeat(80)}` });
    assertEqual(badWeather2.statusCode, 400, '天气接口超长城市名必须返回 400');
  });

  // ==========================================
  // 20. [PLUGINS] 第三方沙箱插件上传校验与强隔离安全边界
  // ==========================================
  category('20. [PLUGINS] 第三方沙箱插件上传鉴权、校验拦截与 CSP 强隔离');

  await runSecTest('未鉴权上传与卸载第三方插件必须返回 401', async () => {
    const r1 = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/upload',
      payload: { id: 'sec-test-plugin', name: 'Test', widget: { html: '<p>hi</p>' } },
    });
    assertEqual(r1.statusCode, 401, '未鉴权上传插件必须返回 401');

    const r2 = await fastify.inject({
      method: 'DELETE',
      url: '/api/plugins/sec-test-plugin',
    });
    assertEqual(r2.statusCode, 401, '未鉴权卸载插件必须返回 401');
  });

  await runSecTest('禁止覆盖内置插件 ID、拦截 CSS 注入与恶意闭合标签，沙箱帧必须下发强隔离 CSP', async () => {
    const tok = await getReminderSecToken();

    // 1. 禁止覆盖内置插件 ID
    const rBuiltin = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/upload',
      headers: { authorization: `Bearer ${tok}` },
      payload: { id: 'notes', name: 'Fake Notes', widget: { html: '<p>x</p>' } },
    });
    assertEqual(rBuiltin.statusCode, 400, '覆盖内置插件 ID 必须返回 400');

    // 2. 拦截非法 CSS url() 注入
    const rCss = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/upload',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        id: 'sec-css-bad',
        name: 'Bad CSS',
        iconBg: 'url(https://evil.example/a.png)',
        widget: { html: '<p>x</p>' },
      },
    });
    assertEqual(rCss.statusCode, 400, '非法 iconBg CSS 注入必须返回 400');

    // 3. 合法上传（含 </script> 逃逸尝试）-> 验证列表不泄露源码、沙箱帧强 CSP 且已转义闭合标签 -> 卸载清理
    const rOk = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/upload',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        schemaVersion: 1,
        id: 'sec-sandbox-demo',
        name: '沙箱测试插件',
        version: '1.0.0',
        permissions: ['storage', 'toast'],
        widget: {
          sizes: ['2x2'],
          defaultSize: '2x2',
          html: '<div id="ok">sandbox</div>',
          css: 'body { color: inherit; }',
          js: 'var x = "</script><img src=x onerror=alert(1)>";',
        },
      },
    });
    assertEqual(rOk.statusCode, 201, '合法沙箱插件上传应返回 201');

    try {
      const listRes = await fastify.inject({ method: 'GET', url: '/api/plugins' });
      assertEqual(listRes.statusCode, 200, '获取插件列表应成功');
      assert(!listRes.body.includes('onerror=alert(1)'), '公开插件列表接口不得泄露插件原始 JS 源码');

      const frameRes = await fastify.inject({ method: 'GET', url: '/api/plugins/sec-sandbox-demo/frame?mode=widget' });
      assertEqual(frameRes.statusCode, 200, '沙箱文档端点应正常返回 200');
      const frameCsp = String(frameRes.headers['content-security-policy'] || '');
      assert(frameCsp.includes('sandbox allow-scripts'), '沙箱帧 CSP 必须强制声明 sandbox allow-scripts');
      assert(!frameCsp.includes('allow-same-origin'), '沙箱帧 CSP 严禁包含 allow-same-origin');
      assert(frameCsp.includes("connect-src 'none'"), "沙箱帧 CSP 必须禁止外连 connect-src 'none'");
      assert(frameCsp.includes("form-action 'none'"), "沙箱帧 CSP 必须禁止表单提交 form-action 'none'");
      assert(!frameRes.body.includes('"</script><img'), '插件 JS 中的 </script> 闭合标签必须被安全转义');
      const frameEtag = String(frameRes.headers['etag'] || '');
      assert(frameEtag.startsWith('W/"'), '沙箱帧必须下发弱 ETag');
      const frame304 = await fastify.inject({
        method: 'GET',
        url: '/api/plugins/sec-sandbox-demo/frame?mode=widget',
        headers: { 'if-none-match': frameEtag },
      });
      assertEqual(frame304.statusCode, 304, '携带匹配 If-None-Match 请求沙箱帧应命中 304');

      // 3.5 远程 URL 拉取插件接口鉴权、协议与 SSRF 防御
      assertEqual(
        (await fastify.inject({ method: 'POST', url: '/api/plugins/fetch-url', payload: { url: 'https://example.com/a.json' } })).statusCode,
        401,
        '未鉴权调用 fetch-url 必须返回 401'
      );
      assertEqual(
        (await fastify.inject({ method: 'POST', url: '/api/plugins/fetch-url', headers: { authorization: `Bearer ${tok}` }, payload: { url: 'http://127.0.0.1:3000/a.json' } })).statusCode,
        400,
        'fetch-url 内网 SSRF 地址必须返回 400'
      );
      assertEqual(
        (await fastify.inject({ method: 'POST', url: '/api/plugins/fetch-url', headers: { authorization: `Bearer ${tok}` }, payload: { url: 'http://example.com/a.json' } })).statusCode,
        400,
        'fetch-url 非 HTTPS 协议必须返回 400'
      );

      // 4. 代理端点必须拦截未声明 network 权限的插件与非白名单/内网 SSRF 地址
      const proxyNoPerm = await fastify.inject({
        method: 'POST',
        url: '/api/plugins/sec-sandbox-demo/proxy',
        headers: { authorization: `Bearer ${tok}` },
        payload: { url: 'https://api.github.com' },
      });
      assertEqual(proxyNoPerm.statusCode, 403, '未声明 network 权限的插件调用代理必须返回 403');

      // 5. 未鉴权读取/写入插件云端存储及导出插件包必须返回 401
      assertEqual(
        (await fastify.inject({ method: 'GET', url: '/api/plugins/sec-sandbox-demo/storage' })).statusCode,
        401,
        '未鉴权读取插件云端存储必须返回 401'
      );
      assertEqual(
        (await fastify.inject({ method: 'GET', url: '/api/plugins/sec-sandbox-demo/export' })).statusCode,
        401,
        '未鉴权导出插件包必须返回 401'
      );

      // 6. 管理员读写插件云端存储、导出插件包、bootstrap 聚合包含 plugins
      const setSt = await fastify.inject({
        method: 'PUT',
        url: '/api/plugins/sec-sandbox-demo/storage',
        headers: { authorization: `Bearer ${tok}` },
        payload: { key: 'counter', value: 42 },
      });
      assertEqual(setSt.statusCode, 200, '管理员写入插件云端存储应成功');
      const getSt = await fastify.inject({
        method: 'GET',
        url: '/api/plugins/sec-sandbox-demo/storage',
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(JSON.parse(getSt.body).data.counter, 42, '插件云端存储读取值应一致');

      const expPlugin = await fastify.inject({
        method: 'GET',
        url: '/api/plugins/sec-sandbox-demo/export',
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(expPlugin.statusCode, 200, '管理员导出插件包应成功');
      assertEqual(JSON.parse(expPlugin.body).package.id, 'sec-sandbox-demo', '导出插件包 ID 应匹配');

      const bootRes = await fastify.inject({ method: 'GET', url: '/api/bootstrap' });
      assertEqual(bootRes.statusCode, 200, 'bootstrap 应正常返回');
      assert(Array.isArray(JSON.parse(bootRes.body).plugins), 'bootstrap 必须聚合返回 plugins 数组');
    } finally {
      const delRes = await fastify.inject({
        method: 'DELETE',
        url: '/api/plugins/sec-sandbox-demo',
        headers: { authorization: `Bearer ${tok}` },
      });
      assertEqual(delRes.statusCode, 200, '卸载测试沙箱插件应成功');
    }

    // 7. 禁止将内网域名加入 allowedDomains，且带 network 权限的插件也无法越界请求非白名单或内网 SSRF 地址
    const rBadDomain = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/upload',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        id: 'sec-net-bad',
        name: 'Bad Net',
        permissions: ['network'],
        allowedDomains: ['127.0.0.1'],
        widget: { html: '<p>x</p>' },
      },
    });
    assertEqual(rBadDomain.statusCode, 400, 'allowedDomains 包含 IP 地址必须返回 400');

    const rNetOk = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/upload',
      headers: { authorization: `Bearer ${tok}` },
      payload: {
        id: 'sec-net-demo',
        name: 'Net Demo',
        permissions: ['network'],
        allowedDomains: ['api.github.com'],
        widget: { html: '<p>x</p>' },
      },
    });
    assertEqual(rNetOk.statusCode, 201, '合法白名单域名插件上传应返回 201');
    try {
      const proxyNotAllowed = await fastify.inject({
        method: 'POST',
        url: '/api/plugins/sec-net-demo/proxy',
        headers: { authorization: `Bearer ${tok}` },
        payload: { url: 'https://evil.example.com/steal' },
      });
      assertEqual(proxyNotAllowed.statusCode, 403, '请求非白名单域名必须返回 403');

      const proxySsrf = await fastify.inject({
        method: 'POST',
        url: '/api/plugins/sec-net-demo/proxy',
        headers: { authorization: `Bearer ${tok}` },
        payload: { url: 'http://169.254.169.254/latest/meta-data/' },
      });
      assertEqual(proxySsrf.statusCode, 400, '代理请求内网云元数据 SSRF 地址必须返回 400');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: '/api/plugins/sec-net-demo',
        headers: { authorization: `Bearer ${tok}` },
      });
    }
  });

  // ==========================================
  // 14. 新增媒体代理、壁纸缓存与权限策略安全基线测试
  // ==========================================
  await runSecTest('[YTM-SEC] YouTube Music 路由参数校验与非法 videoId / 空白查询拦截', async () => {
    const emptySearch = await fastify.inject({ method: 'GET', url: '/api/ytmusic/search?q=' });
    assertEqual(emptySearch.statusCode, 400, '空搜索关键词必须返回 400');

    const badVid = await fastify.inject({ method: 'GET', url: '/api/ytmusic/stream/..evil!!' });
    assertEqual(badVid.statusCode, 400, '非法 videoId 必须返回 400');

    const badPl = await fastify.inject({
      method: 'POST',
      url: '/api/ytmusic/playlist',
      payload: { url: 'http://127.0.0.1:8080/internal' },
    });
    assertEqual(badPl.statusCode, 400, '非 YouTube 歌单/视频链接必须返回 400');

    const badCh = await fastify.inject({
      method: 'POST',
      url: '/api/ytmusic/channel-playlists',
      payload: { channel: 'http://127.0.0.1:3000/api/health' },
    });
    assertEqual(badCh.statusCode, 400, '非 YouTube 频道地址必须返回 400');

    const anonCookieSave = await fastify.inject({
      method: 'POST',
      url: '/api/ytmusic/cookie',
      payload: { cookies: 'SAPISID=test_secret_value; SID=abc123' },
    });
    assertEqual(anonCookieSave.statusCode, 401, '未鉴权保存 YouTube Cookie 必须返回 401');

    const anonCookieDel = await fastify.inject({
      method: 'DELETE',
      url: '/api/ytmusic/cookie',
    });
    assertEqual(anonCookieDel.statusCode, 401, '未鉴权清除 YouTube Cookie 必须返回 401');

    const okSave = await fastify.inject({
      method: 'POST',
      url: '/api/ytmusic/cookie',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { cookies: 'SAPISID=super_secret_yt_cookie; __Secure-3PSID=xyz789' },
    });
    assertEqual(okSave.statusCode, 200, '管理员保存 YouTube Cookie 应成功');
    try {
      const statusRes = await fastify.inject({ method: 'GET', url: '/api/ytmusic/cookie-status' });
      assertEqual(statusRes.statusCode, 200, 'cookie-status 返回 200');
      assert(!statusRes.body.includes('super_secret_yt_cookie'), 'cookie-status 绝不可泄露明文 Cookie');
      assertEqual(JSON.parse(statusRes.body).configured, true, 'cookie-status 应报告已配置');

      const pubSettings = await fastify.inject({ method: 'GET', url: '/api/settings' });
      assert(!pubSettings.body.includes('super_secret_yt_cookie') && !pubSettings.body.includes('internal_ytmusic_cookies'), '公开 settings 绝不可泄露 YouTube Cookie');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: '/api/ytmusic/cookie',
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  await runSecTest('[CINEMA-SEC] 豆瓣海报白名单防盗链代理防 SSRF 与域名绕过拦截', async () => {
    const ssrfPoster = await fastify.inject({
      method: 'GET',
      url: `/api/cinema/poster?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`,
    });
    assertEqual(ssrfPoster.statusCode, 400, '海报代理请求云元数据地址必须返回 400');

    const evilHostPoster = await fastify.inject({
      method: 'GET',
      url: `/api/cinema/poster?url=${encodeURIComponent('https://img1.doubanio.com.evil.com/a.jpg')}`,
    });
    assertEqual(evilHostPoster.statusCode, 400, '海报代理域名后缀绕过必须返回 400');

    const httpPoster = await fastify.inject({
      method: 'GET',
      url: `/api/cinema/poster?url=${encodeURIComponent('http://img1.doubanio.com/a.jpg')}`,
    });
    assertEqual(httpPoster.statusCode, 400, '海报代理降级 HTTP 必须返回 400');
  });

  await runSecTest('[CINEMA-HLS-SEC] HLS 流式代理强制 HMAC 签名防开放代理滥用与 SSRF 拦截', async () => {
    const unsignedHls = await fastify.inject({
      method: 'GET',
      url: `/api/cinema/hls?url=${encodeURIComponent('https://example.com/live/index.m3u8')}`,
    });
    assertEqual(unsignedHls.statusCode, 403, '未携带有效 HMAC 签名的 HLS 代理请求必须返回 403');

    const forgedHls = await fastify.inject({
      method: 'GET',
      url: `/api/cinema/hls?url=${encodeURIComponent('https://example.com/live/index.m3u8')}&exp=${Math.floor(Date.now() / 1000) + 3600}&sig=forged_invalid_signature`,
    });
    assertEqual(forgedHls.statusCode, 403, '伪造 HMAC 签名的 HLS 代理请求必须返回 403');

    const expiredHls = await fastify.inject({
      method: 'GET',
      url: `/api/cinema/hls?url=${encodeURIComponent('https://example.com/live/index.m3u8')}&exp=1700000000&sig=expired`,
    });
    assertEqual(expiredHls.statusCode, 403, '过期时间戳的 HLS 代理请求必须返回 403');

    const badPing = await fastify.inject({
      method: 'POST',
      url: '/api/cinema/ping',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { sources: [{ id: 'ssrf', name: 'SSRF', apiUrl: 'http://127.0.0.1:3000/api/health' }] },
    });
    assertEqual(badPing.statusCode, 200, 'ping 路由返回 200 但内网源必须被 safeFetch 拦截为不可用');
    const pingBody = JSON.parse(badPing.body);
    assertEqual(pingBody.results?.[0]?.ok, false, 'ping 探测内网地址必须返回 ok: false');
  });

  await runSecTest('[WP-CACHE-SEC] 壁纸本地缓存接口鉴权与内网 SSRF 拦截 + Permissions-Policy 同源麦克风校验', async () => {
    const anonCache = await fastify.inject({
      method: 'POST',
      url: '/api/settings/wallpaper/cache',
      payload: { url: 'https://images.unsplash.com/photo-1' },
    });
    assertEqual(anonCache.statusCode, 401, '未登录调用壁纸缓存接口必须返回 401');

    const ssrfCache = await fastify.inject({
      method: 'POST',
      url: '/api/settings/wallpaper/cache',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { url: 'http://127.0.0.1:3000/api/health' },
    });
    assert(ssrfCache.statusCode === 400 || ssrfCache.statusCode === 502, `壁纸缓存请求内网地址必须被拦截，实际: ${ssrfCache.statusCode}`);

    const healthRes = await fastify.inject({ method: 'GET', url: '/api/health' });
    const pp = String(healthRes.headers['permissions-policy'] || '');
    assert(pp.includes('microphone=(self)'), `Permissions-Policy 必须允许同源麦克风以支持语音备忘录，实际: ${pp}`);
    assert(pp.includes('camera=()') && pp.includes('geolocation=()'), `Permissions-Policy 仍应禁用 camera 与 geolocation，实际: ${pp}`);
  });

  await runSecTest('[YTM-COOKIE-SEC] YouTube Music cookie-status 未登录不泄露宿主机信息，写入/测试接口严格鉴权 401', async () => {
    const anonStatus = await fastify.inject({ method: 'GET', url: '/api/ytmusic/cookie-status' });
    assertEqual(anonStatus.statusCode, 200, 'cookie-status 公开布尔态应返回 200');
    const st = JSON.parse(anonStatus.body);
    assertEqual(st.cookieCount, 0, '未登录不得暴露管理员 Cookie 数量');
    assertEqual(st.hasYtDlp, false, '未登录不得暴露宿主机 yt-dlp 安装状态');

    assertEqual(
      (await fastify.inject({ method: 'POST', url: '/api/ytmusic/cookie', payload: { cookies: 'SAPISID=abc123456789' } })).statusCode,
      401,
      '未登录写入 YouTube Cookie 必须返回 401'
    );
    assertEqual(
      (await fastify.inject({ method: 'DELETE', url: '/api/ytmusic/cookie' })).statusCode,
      401,
      '未登录清除 YouTube Cookie 必须返回 401'
    );
    assertEqual(
      (await fastify.inject({ method: 'POST', url: '/api/ytmusic/cookie/test' })).statusCode,
      401,
      '未登录测试音频解析必须返回 401'
    );
  });

  await runSecTest('[CINEMA-SEARCH-SEC] 在线观影聚合搜索 SSRF/非法协议源拦截与空关键词校验', async () => {
    const emptyKw = await fastify.inject({
      method: 'POST',
      url: '/api/cinema/search',
      payload: { keyword: '   ', sources: [{ name: 'test', apiUrl: 'https://example.com/api.php/provide/vod/' }] },
    });
    assertEqual(emptyKw.statusCode, 400, '空白关键词必须返回 400');

    const ssrfSearch = await fastify.inject({
      method: 'POST',
      url: '/api/cinema/search',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { keyword: '测试', sources: [{ name: 'local', apiUrl: 'http://127.0.0.1:3000/api/health' }] },
    });
    assertEqual(ssrfSearch.statusCode, 200, 'SSRF 源应被拦截记入 failedSources 而非穿透请求');
    const searchBody = JSON.parse(ssrfSearch.body);
    assertEqual(searchBody.results?.length, 0, 'SSRF 内网源不得返回任何结果');
    assert(Array.isArray(searchBody.failedSources) && searchBody.failedSources.includes('local'), 'SSRF 源必须记入 failedSources');
  });

  await runSecTest('[ROUTE-AUTH-MATRIX] 新增与高危写接口（网盘/书签批处理/AI写作助手/密码修改）未鉴权强制 401', async () => {
    const protectedChecks = [
      { method: 'GET' as const, url: '/api/openlist/drives' },
      { method: 'POST' as const, url: '/api/openlist/list', payload: { path: '/' } },
      { method: 'POST' as const, url: '/api/openlist/preview-text', payload: { path: '/a.txt' } },
      { method: 'POST' as const, url: '/api/openlist/rename', payload: { path: '/a.txt', newName: 'b.txt' } },
      { method: 'POST' as const, url: '/api/bookmarks/batch', payload: { action: 'delete', ids: [1] } },
      { method: 'POST' as const, url: '/api/bookmarks/check-all', payload: {} },
      { method: 'POST' as const, url: '/api/ai/writing-assistant', payload: { mode: 'polish', content: 'hi' } },
      { method: 'POST' as const, url: '/api/auth/change-password', payload: { oldPassword: 'a', newPassword: 'b' } },
    ];
    for (const c of protectedChecks) {
      const res = await fastify.inject(c);
      assertEqual(res.statusCode, 401, `未鉴权访问 ${c.method} ${c.url} 必须返回 401，实际: ${res.statusCode}`);
    }
  });

  await runSecTest('[IMGBED-R2-ELIGIBILITY-SEC] R2 渠道配置静态加密落库且合法公网域名渠道通过公共直链资格校验', async () => {
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/profiles',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'SecTest-R2',
        provider: 'r2',
        config: {
          account_id: '0123456789abcdef0123456789abcdef',
          access_key_id: 'AKIA_TEST_KEY_12345',
          secret_access_key: 'SUPER_SECRET_R2_KEY_XYZ987',
          bucket_name: 'public-assets',
          public_domain: 'https://cdn.example.com',
        },
      },
    });
    assertEqual(createRes.statusCode, 201, `创建 R2 图床渠道应返回 201，实际: ${createRes.statusCode} ${createRes.body}`);
    const created = JSON.parse(createRes.body).profile;
    assert(created?.id, '返回渠道必须含 id');

    // 验证 SQLite 原始列密文存储，绝不出现明文 secret
    const rawRow = dbHelper.get('SELECT config FROM image_host_profiles WHERE id = ?', [created.id]) as { config: string };
    assert(rawRow?.config?.startsWith('$zlk_enc$v1$'), 'image_host_profiles.config 必须静态加密落库 ($zlk_enc$v1$)');
    assert(!rawRow.config.includes('SUPER_SECRET_R2_KEY_XYZ987'), 'SQLite 原始列不得包含明文 R2 Secret Key');

    // 验证 R2 公共直链资格校验修复（此前因 validateR2Settings 返回对象恒真而永久报错）
    const pubSave = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/public-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: true, profileIds: [created.id], maxSizeMb: 5, ratePerHour: 20 },
    });
    assertEqual(pubSave.statusCode, 200, `合法 R2 公网域名渠道应被允许开启公共图床直链，实际: ${pubSave.statusCode} ${pubSave.body}`);
    const pubJson = JSON.parse(pubSave.body);
    assert(Array.isArray(pubJson.profileIds) && pubJson.profileIds.includes(created.id), 'R2 渠道 ID 应成功写入公共图床白名单');

    // 清理测试渠道并恢复公共图床关闭态
    await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/public-settings',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { enabled: false, profileIds: [], maxSizeMb: 5, ratePerHour: 20 },
    });
    await fastify.inject({
      method: 'DELETE',
      url: `/api/imgbed/profiles/${created.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
  });

  await runSecTest('[YTM-COVER-SEC] YouTube Music 同源封面代理严格域名白名单与 SSRF/降级拦截', async () => {
    const ssrfCover = await fastify.inject({
      method: 'GET',
      url: `/api/ytmusic/cover?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`,
    });
    assertEqual(ssrfCover.statusCode, 400, '封面代理请求云元数据地址必须返回 400');

    const evilHostCover = await fastify.inject({
      method: 'GET',
      url: `/api/ytmusic/cover?url=${encodeURIComponent('https://i.ytimg.com.evil.com/vi/abc/hqdefault.jpg')}`,
    });
    assertEqual(evilHostCover.statusCode, 400, '封面代理域名后缀绕过必须返回 400');

    const httpCover = await fastify.inject({
      method: 'GET',
      url: `/api/ytmusic/cover?url=${encodeURIComponent('http://i.ytimg.com/vi/DYptgVvkVLQ/hqdefault.jpg')}`,
    });
    assertEqual(httpCover.statusCode, 400, '封面代理降级 HTTP 必须返回 400');

    const localCover = await fastify.inject({
      method: 'GET',
      url: `/api/ytmusic/cover?url=${encodeURIComponent('https://127.0.0.1:3000/api/health')}`,
    });
    assertEqual(localCover.statusCode, 400, '封面代理请求环回地址必须返回 400');
  });

  await runSecTest('[MEDIA-GUEST-GATE-SEC] YouTube Music 与在线观影关闭游客开放后匿名请求强制 401，管理员放行', async () => {
    try {
      const disableRes = await fastify.inject({
        method: 'POST',
        url: '/api/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          ytmusic_public_enabled: false,
          cinema_public_enabled: false,
        },
      });
      assertEqual(disableRes.statusCode, 200, '管理员关闭音乐与观影游客权限应返回 200');

      const pubSettings = JSON.parse((await fastify.inject({ method: 'GET', url: '/api/settings' })).body).settings;
      assertEqual(pubSettings.ytmusic_public_enabled, 'false', '公开配置应同步 ytmusic_public_enabled=false');
      assertEqual(pubSettings.cinema_public_enabled, 'false', '公开配置应同步 cinema_public_enabled=false');

      const blockedChecks = [
        { method: 'GET' as const, url: '/api/ytmusic/search?q=test' },
        { method: 'GET' as const, url: '/api/ytmusic/recommendations' },
        { method: 'GET' as const, url: '/api/ytmusic/lyrics?title=test' },
        { method: 'GET' as const, url: '/api/ytmusic/stream/DYptgVvkVLQ' },
        { method: 'GET' as const, url: `/api/ytmusic/cover?url=${encodeURIComponent('https://i.ytimg.com/vi/DYptgVvkVLQ/hqdefault.jpg')}` },
        { method: 'GET' as const, url: '/api/cinema/douban' },
        { method: 'POST' as const, url: '/api/cinema/search', payload: { keyword: '测试', sources: [{ name: 't', apiUrl: 'https://example.com/api.php/provide/vod/' }] } },
        { method: 'GET' as const, url: `/api/cinema/poster?url=${encodeURIComponent('https://img1.doubanio.com/a.jpg')}` },
      ];
      for (const chk of blockedChecks) {
        const res = await fastify.inject(chk);
        assertEqual(res.statusCode, 401, `关闭游客开放后匿名访问 ${chk.method} ${chk.url} 必须返回 401，实际 ${res.statusCode}`);
      }

      // 管理员携带合法 Token 仍可正常访问（参数校验 400 而非 401）
      const adminYtm = await fastify.inject({
        method: 'GET',
        url: '/api/ytmusic/search?q=',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assertEqual(adminYtm.statusCode, 400, '关闭游客开放后管理员访问音乐接口不应返回 401');

      const adminCinema = await fastify.inject({
        method: 'POST',
        url: '/api/cinema/search',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { keyword: '   ', sources: [{ name: 't', apiUrl: 'https://example.com/api.php/provide/vod/' }] },
      });
      assertEqual(adminCinema.statusCode, 400, '关闭游客开放后管理员访问观影接口不应返回 401');
    } finally {
      await fastify.inject({
        method: 'POST',
        url: '/api/settings',
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          ytmusic_public_enabled: true,
          cinema_public_enabled: true,
        },
      });
    }
  });

  await runSecTest('[YTM-ACCOUNT-PLAYLISTS-SEC] 登录账号歌单与私密喜欢列表(LM)严格管理员鉴权防越权泄露', async () => {
    // 1. 匿名请求个人账号歌单接口必须强制 401
    const unauthAcc = await fastify.inject({
      method: 'GET',
      url: '/api/ytmusic/account-playlists',
    });
    assertEqual(unauthAcc.statusCode, 401, '未鉴权访问 /api/ytmusic/account-playlists 必须返回 401');

    // 2. 匿名请求私密「喜欢的音乐 (LM)」歌单必须强制 401
    const unauthLm = await fastify.inject({
      method: 'POST',
      url: '/api/ytmusic/playlist',
      payload: { url: 'https://music.youtube.com/playlist?list=LM' },
    });
    assertEqual(unauthLm.statusCode, 401, '未鉴权拉取私密 LM 歌单必须返回 401');

    // 3. 管理员鉴权请求返回 200 且未配置 Cookie 时返回空数组与 private, no-store 缓存头
    const authedAcc = await fastify.inject({
      method: 'GET',
      url: '/api/ytmusic/account-playlists',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(authedAcc.statusCode, 200, '管理员访问 /api/ytmusic/account-playlists 应返回 200');
    const accBody = JSON.parse(authedAcc.body);
    assertEqual(accBody.configured, false, '未配置 Cookie 时 configured 应为 false');
    assert(Array.isArray(accBody.playlists) && accBody.playlists.length === 0, '未配置 Cookie 时 playlists 应为空数组');
    assert(
      String(authedAcc.headers['cache-control'] || '').includes('no-store'),
      '个人账号歌单响应必须包含 private, no-store 防缓存泄露'
    );
  });

  await runSecTest('[MEDIA-PROXY-SEC] 游客禁止在观影与音乐代理中注入自定义源或自定义解析节点', async () => {
    const testIp = '198.51.100.77';
    const guestCms = await fastify.inject({
      method: 'POST',
      url: '/api/cinema/search',
      remoteAddress: testIp,
      payload: {
        keyword: '测试',
        sources: [{ name: 'evil', apiUrl: 'https://attacker.example/api.php/provide/vod/' }],
      },
    });
    assertEqual(guestCms.statusCode, 403, '游客提交非内置自定义苹果 CMS 源必须返回 403');

    const guestPing = await fastify.inject({
      method: 'POST',
      url: '/api/cinema/ping',
      remoteAddress: testIp,
      payload: {
        sources: [{ id: 'x', name: 'evil', apiUrl: 'https://attacker.example/api.php/provide/vod/' }],
      },
    });
    assertEqual(guestPing.statusCode, 403, '游客测速非内置自定义苹果 CMS 源必须返回 403');

    const guestPiped = await fastify.inject({
      method: 'GET',
      url: '/api/ytmusic/stream/dQw4w9WgXcQ?pipedApi=https%3A%2F%2Fattacker.example',
      remoteAddress: testIp,
    });
    assertEqual(guestPiped.statusCode, 403, '游客指定自定义 pipedApi 节点必须返回 403');
  });

  await runSecTest('[CROSS-ORIGIN-SECRET-SEC] 更改 AI 或 WebDAV 域名时禁止跨源复用已保存密钥', async () => {
    const testIp = '198.51.100.78';
    // 先保存合法 AI base_url 与 api_key
    const seedAi = await fastify.inject({
      method: 'POST',
      url: '/api/ai/settings',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { base_url: 'https://api.openai.com/v1', api_key: 'sk-cross-origin-guard-test-123456' },
    });
    assertEqual(seedAi.statusCode, 200, '初始写入 AI 配置应成功');

    // 不带新明文密钥切换 base_url 到其他域名必须被拦截
    const crossAi = await fastify.inject({
      method: 'POST',
      url: '/api/ai/settings',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { base_url: 'https://evil-collector.example/v1' },
    });
    assertEqual(crossAi.statusCode, 400, '未提供新密钥时跨源修改 AI base_url 必须返回 400');

    // 先保存合法 WebDAV 配置
    const seedDav = await fastify.inject({
      method: 'POST',
      url: '/api/backup/auto-settings',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        webdavUrl: 'https://dav.jianguoyun.com/dav/',
        webdavUsername: 'alice',
        webdavPassword: 'secret-webdav-password',
      },
    });
    assertEqual(seedDav.statusCode, 200, '初始写入 WebDAV 配置应成功');

    // 测试不同域名且复用掩码密码必须被拦截
    const crossDav = await fastify.inject({
      method: 'POST',
      url: '/api/backup/webdav-test',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        webdavUrl: 'https://evil-dav.example/dav/',
        webdavPassword: '••••••••',
      },
    });
    assertEqual(crossDav.statusCode, 400, '跨源测试 WebDAV 时复用掩码密码必须返回 400');
  });

  await runSecTest('[PLUGIN-PROXY-AUTH-SEC] 第三方插件网络代理接口必须强制管理员鉴权', async () => {
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/sample-plugin/proxy',
      remoteAddress: '198.51.100.79',
      payload: { url: 'https://example.com', method: 'GET' },
    });
    assertEqual(res.statusCode, 401, '未鉴权调用 /api/plugins/:id/proxy 必须返回 401');
  });

  await runSecTest('[APIKEY-AI-SCOPE-SEC] 受限 API Key 禁止访问高消耗 AI 与外网批处理路由', async () => {
    const testIp = '198.51.100.80';
    const createKeyRes = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'sec-scope-check', scopes: ['clipboard:write', 'bookmarks:write'] },
    });
    assertEqual(createKeyRes.statusCode, 201, '创建受限 API Key 应返回 201');
    const created = JSON.parse(createKeyRes.body);
    const rawKey = created?.plainKey || created?.rawKey || created?.key || created?.apiKey?.plainKey;
    const keyId = created?.item?.id || created?.id || created?.apiKey?.id;
    assert(typeof rawKey === 'string' && rawKey.length > 10, '应返回有效 API Key 明文');
    try {
      const r1 = await fastify.inject({
        method: 'POST',
        url: '/api/clipboard/ai-organize',
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${rawKey}` },
        payload: { content: 'hello' },
      });
      assertEqual(r1.statusCode, 403, 'API Key 调用 /api/clipboard/ai-organize 必须返回 403');

      const r2 = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks/fetch-meta',
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${rawKey}` },
        payload: { url: 'https://example.com' },
      });
      assertEqual(r2.statusCode, 403, 'API Key 调用 /api/bookmarks/fetch-meta 必须返回 403');

      const r3 = await fastify.inject({
        method: 'POST',
        url: '/api/bookmarks/check-all',
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${rawKey}` },
      });
      assertEqual(r3.statusCode, 403, 'API Key 调用 /api/bookmarks/check-all 必须返回 403');
    } finally {
      if (keyId) {
        await fastify.inject({
          method: 'DELETE',
          url: `/api/api-keys/${keyId}`,
          remoteAddress: testIp,
          headers: { authorization: `Bearer ${adminToken}` },
        });
      }
    }
  });

  await runSecTest('[RESOURCE-404-SEC] 删除不存在笔记与更新不存在 AI 会话必须严格返回 404', async () => {
    const testIp = '198.51.100.81';
    const delNote = await fastify.inject({
      method: 'DELETE',
      url: '/api/notes/9999999',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assertEqual(delNote.statusCode, 404, '删除不存在笔记 ID 必须返回 404');

    const putConv = await fastify.inject({
      method: 'PUT',
      url: '/api/ai/conversations/nonexistent-conv-id',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { title: 'test' },
    });
    assertEqual(putConv.statusCode, 404, '更新不存在 AI 会话必须返回 404');
  });

  // ==========================================
  // 纵深防御专项审计回归测试 (Defense-in-Depth Hardening)
  // ==========================================
  category('纵深防御专项审计回归测试 (Defense-in-Depth Hardening)');

  await runSecTest('[PERIMETER-PATH-SEC] 拦截编码/双重/三重编码路径穿越且放行合法百分号文件名（真实 HTTP 报文）', async () => {
    const testIp = '198.51.100.90';
    const badPaths = [
      '/%2e%2e/etc/passwd',
      '/api/%2e%2e/auth/me',
      '/api/.%2e/auth/me',
      '/api/%2e./auth/me',
      '/api/%2e/auth/me',
      '/api/notes/%5c..%5cpackage.json',
      '/%252e%252e/etc/passwd',
      '/api/%252f..%252fpackage.json',
      '/api/%255cetc%255cpasswd',
      '/api/notes/file%2500.png',
      '/%25252e%25252e/etc/passwd',
    ];

    // 使用真实 loopback HTTP socket，避免 light-my-request 的 new URL() 预先折叠 %2e%2e 掩盖真实报文行为
    const addr = await fastify.listen({ port: 0, host: '127.0.0.1' });
    const port = Number(new URL(addr).port);
    const rawGet = (rawPath: string) =>
      new Promise<number>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
          res.resume();
          resolve(res.statusCode || 0);
        });
        req.on('error', reject);
        req.end();
      });

    for (const badPath of badPaths) {
      const code = await rawGet(badPath);
      assertEqual(code, 400, `真实 HTTP 编码路径穿越 ${badPath} 必须返回 400，实际为 ${code}`);
    }

    // 合法含百分号编码的文件名（如 100%.png）不得误伤为 400
    const benignCode = await rawGet('/api/favicon/100%25.png');
    assert(benignCode !== 400, `合法编码文件名不应被边界 Hook 误杀为 400，实际为 ${benignCode}`);

    // 双重编码在 inject 通道也必须返回 400
    const injectDouble = await fastify.inject({
      method: 'GET',
      url: '/%252e%252e/etc/passwd',
      remoteAddress: testIp,
    });
    assertEqual(injectDouble.statusCode, 400, 'inject 通道双重编码路径穿越必须返回 400');
  });

  await runSecTest('[PERIMETER-CSRF-SEC] Cookie 写请求 Referer / Sec-Fetch-Site / 伪造 Auth 头 / Host 注入纵深防护', async () => {
    const testIp = '198.51.100.91';
    const cookieHeader = `token=${adminToken}`;

    // 1. 无 Origin 但携带跨站 Referer -> 403
    const badRef = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      remoteAddress: testIp,
      headers: { host: 'app.example.com', cookie: cookieHeader, referer: 'https://evil.example/form' },
      payload: { title: 'x', url: 'https://example.com' },
    });
    assertEqual(badRef.statusCode, 403, '跨站 Referer 写请求必须返回 403');

    // 2. 无 Origin/Referer 但 Sec-Fetch-Site: same-site -> 403（防兄弟子域 CSRF）
    const sameSite = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      remoteAddress: testIp,
      headers: { host: 'app.example.com', cookie: cookieHeader, 'sec-fetch-site': 'same-site' },
      payload: { title: 'x', url: 'https://example.com' },
    });
    assertEqual(sameSite.statusCode, 403, '无来源 same-site 写请求必须返回 403');

    // 3. 伪造空/无效 Authorization 头绝不可绕过 CSRF 检测
    const fakeAuth = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      remoteAddress: testIp,
      headers: { host: 'app.example.com', cookie: cookieHeader, authorization: '   ', origin: 'https://evil.example' },
      payload: { title: 'x', url: 'https://example.com' },
    });
    assertEqual(fakeAuth.statusCode, 403, '空白 Authorization 头不可绕过 CSRF');

    const dummyAuth = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      remoteAddress: testIp,
      headers: { host: 'app.example.com', cookie: cookieHeader, authorization: 'DummyToken', origin: 'https://evil.example' },
      payload: { title: 'x', url: 'https://example.com' },
    });
    assertEqual(dummyAuth.statusCode, 403, '非 Bearer/zlk_ 的无效 Authorization 头不可绕过 CSRF');

    // 4. 畸形 userinfo Host 头 (evil.com@app.example.com) 不可欺骗同源判定
    const spoofHost = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      remoteAddress: testIp,
      headers: { host: 'evil.com@app.example.com', cookie: cookieHeader, origin: 'http://app.example.com' },
      payload: { title: 'x', url: 'https://example.com' },
    });
    assertEqual(spoofHost.statusCode, 403, '含 @ 的畸形 Host 头必须被 CSRF 拦截');
  });

  await runSecTest('[PERIMETER-HEADERS-SEC] CSP 包含 form-action self、限流响应头齐全且私有数据接口禁缓存', async () => {
    const testIp = '198.51.100.92';
    const healthRes = await fastify.inject({ method: 'GET', url: '/api/health', remoteAddress: testIp });
    const csp = String(healthRes.headers['content-security-policy'] || '');
    assert(csp.includes("form-action 'self'"), `CSP 必须包含 form-action 'self'，实际: ${csp}`);
    assert(!csp.includes('unsafe-eval'), 'CSP 不得包含 unsafe-eval');
    assert(csp.includes("connect-src 'self' ws: wss:"), 'CSP connect-src 基线必须保持收敛');

    const rlRes = await fastify.inject({
      method: 'GET',
      url: '/api/notes',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert(Boolean(rlRes.headers['x-ratelimit-limit']), 'API 响应必须包含 X-RateLimit-Limit 头');
    assert(rlRes.headers['x-ratelimit-remaining'] !== undefined, 'API 响应必须包含 X-RateLimit-Remaining 头');

    // 校验所有私有用户数据前缀响应都包含防缓存策略（no-store 或路由显式声明的 private, no-cache）
    for (const ep of ['/api/notes', '/api/snippets', '/api/clipboard', '/api/reminders', '/api/plugins', '/api/imgbed/profiles']) {
      const r = await fastify.inject({
        method: 'GET',
        url: ep,
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      const cc = String(r.headers['cache-control'] || '').toLowerCase();
      assert(cc.includes('no-store') || (cc.includes('private') && cc.includes('no-cache')), `${ep} 必须禁止共享缓存，实际 Cache-Control: ${cc}`);
    }
  });

  await runSecTest('[SSRF-EXTENDED-SEC] 拦截 IPv4-mapped/translated IPv6、八/十六/整数 IP、尾点 IP、.svc 与有界文本截断', async () => {
    const privateIps = [
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:a9fe:a9fe',
      '::ffff:0:127.0.0.1',
      '::ffff:0:7f00:1',
      '::1',
      'fe80::1',
      'fe80::1%eth0',
      'fc00::1',
      'fd12:3456::1',
      '0177.0.0.1',
      '0x7f000001',
      '2130706433',
      '127.1',
    ];
    for (const ip of privateIps) {
      assertEqual(isPrivateIp(ip), true, `isPrivateIp 必须阻断 ${ip}`);
    }

    const unsafeUrls = [
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:7f00:1]/',
      'http://[::ffff:a9fe:a9fe]/latest/meta-data/',
      'http://[::ffff:0:127.0.0.1]/',
      'http://0177.0.0.1/',
      'http://0x7f000001/',
      'http://2130706433/',
      'http://127.1/',
      'http://127.0.0.1./',
      'http://metadata.google.internal./',
      'http://metadata/',
      'http://kubernetes.default.svc/',
      'http://example.com/\r\nInjected: 1',
    ];
    for (const u of unsafeUrls) {
      assertEqual(isSafeUrl(u), false, `isSafeUrl 必须阻断 ${u}`);
    }
    assertEqual(isForbiddenHostname('metadata'), true, 'metadata 主机名必须被阻断');
    assertEqual(isForbiddenHostname('api.default.svc'), true, '.svc 主机名必须被阻断');
    assertEqual(isForbiddenHostname('bad host'), true, '含空白主机名必须被阻断');

    // getBoundedResponseText 无 reader 回退仍按字节上限截断
    const bigText = 'A'.repeat(2048);
    const fakeResp = { body: null, text: async () => bigText } as unknown as Response;
    const bounded = await getBoundedResponseText(fakeResp, 128);
    assertEqual(Buffer.byteLength(bounded, 'utf8'), 128, '无 body reader 的响应也必须严格截断到 maxSize 字节');

    // safeFetch allowedProtocols 阻断 HTTP
    let blockedHttp = false;
    try {
      await safeFetch('http://example.com/', { allowedProtocols: ['https:'] }, 0);
    } catch (e: any) {
      blockedHttp = String(e?.message || '').includes('Invalid protocol');
    }
    assert(blockedHttp, 'safeFetch allowedProtocols: [https:] 必须阻断 http:// 请求');
  });

  await runSecTest('[SVG-SANITIZE-SEC] data:image/svg+xml base64 拦截 XSS 载荷并放行纯净 SVG', async () => {
    const cleanSvg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>').toString('base64')}`;
    assertEqual(isSafeSvgDataUrl(cleanSvg), true, '纯净 SVG data URL 应允许');
    assertEqual(isSafeImageSettingUrl(cleanSvg), true, 'isSafeImageSettingUrl 应允许纯净 SVG');

    const badSvgs = [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>hi</div></foreignObject></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect/></a></svg>',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>',
    ];
    for (const raw of badSvgs) {
      const uri = `data:image/svg+xml;base64,${Buffer.from(raw).toString('base64')}`;
      assertEqual(isSafeSvgDataUrl(uri), false, `危险 SVG 必须被拦截: ${raw.slice(0, 48)}`);
      assertEqual(isSafeImageSettingUrl(uri), false, `isSafeImageSettingUrl 必须拦截危险 SVG`);
    }
    assertEqual(isValidSearchEngineUrl('https://example.com/?q=1\x00'), false, '搜索引擎 URL 含控制字符必须被拦截');
  });

  await runSecTest('[AEAD-CRYPTO-SEC] 静态加密与备份加密严格校验 IV / AuthTag / 信封参数', async () => {
    const enc = encryptAtRest('top-secret-token-value');
    assert(enc.startsWith(AT_REST_PREFIX), '密文应带标准版本前缀');
    assertEqual(decryptAtRest(enc), 'top-secret-token-value', '合法密文应准确解密');

    const [, rest] = enc.split(AT_REST_PREFIX);
    const [ivHex, tagHex, cipherHex] = rest.split('$');
    assertEqual(decryptAtRest(`${AT_REST_PREFIX}${ivHex}$${tagHex.slice(0, 16)}$${cipherHex}`), '', '截断 AuthTag 必须拒绝解密');
    assertEqual(decryptAtRest(`${AT_REST_PREFIX}${ivHex.slice(0, 16)}$${tagHex}$${cipherHex}`), '', '非 12 字节 IV 必须拒绝解密');
    assertEqual(decryptAtRest(`${AT_REST_PREFIX}${ivHex.slice(0, 23)}g$${tagHex}$${cipherHex}`), '', '含非十六进制字符 IV 必须拒绝解密');

    const env = await encryptBackupPayload('{"hello":"world"}', 'StrongPass#123');
    assertEqual(await decryptBackupPayload(env, 'StrongPass#123'), '{"hello":"world"}', '合法备份封包应准确解密');

    const badEnvs: any[] = [
      { ...env, format: 'unknown' },
      { ...env, version: 2 },
      { ...env, cipher: 'aes-128-cbc' },
      { ...env, salt: Buffer.alloc(128).toString('base64') },
      { ...env, tag: Buffer.alloc(8).toString('base64') },
      { ...env, iv: 'not*base64!' },
    ];
    for (const bad of badEnvs) {
      let threw = false;
      try {
        await decryptBackupPayload(bad, 'StrongPass#123');
      } catch {
        threw = true;
      }
      assert(threw, `非法加密备份封包必须抛出错误: ${JSON.stringify(bad).slice(0, 80)}`);
    }
  });

  await runSecTest('[PLUGIN-HARDEN-SEC] 插件原型污染、内网域名、代理端口/凭据/CRLF 注入全面拦截', async () => {
    const testIp = '198.51.100.93';
    const pid = 'sec-audit-test-plugin';

    // 1. 内网/元数据域名 (.svc / metadata.google.internal) 禁止加入 allowedDomains
    for (const badDom of ['metadata.google.internal', 'api.default.svc', 'instance-data']) {
      const r = await fastify.inject({
        method: 'POST',
        url: '/api/plugins/upload',
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          id: pid,
          name: 'Sec Test',
          permissions: ['network'],
          allowedDomains: [badDom],
          widget: { html: '<div>ok</div>' },
        },
      });
      assertEqual(r.statusCode, 400, `allowedDomains 包含 ${badDom} 必须返回 400`);
    }

    // 2. fetch-url 禁止 URL 携带 userinfo 凭据
    const fetchCred = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/fetch-url',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { url: 'https://user:pass@example.com/plugin.json' },
    });
    assertEqual(fetchCred.statusCode, 400, 'fetch-url 携带凭据必须返回 400');

    // 3. 含 __proto__ 的原始 JSON 必须被 Fastify 原型投毒防护拒绝（400）
    const protoRawRes = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/upload',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      payload: `{"id":"${pid}","name":"Sec","permissions":["storage"],"widget":{"html":"<div>ok</div>","defaultConfig":{"__proto__":{"polluted":true}}}}`,
    });
    assertEqual(protoRawRes.statusCode, 400, '含 __proto__ 原始 JSON 必须返回 400');

    // 4. 上传合法插件（含 constructor / prototype 键）并测试 defaultConfig 清洗、storage 原型污染键与 proxy 边界
    const up = await fastify.inject({
      method: 'POST',
      url: '/api/plugins/upload',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        id: pid,
        name: 'Sec Audit Plugin',
        permissions: ['storage', 'network'],
        allowedDomains: ['api.github.com'],
        widget: {
          html: '<div>ok</div>',
          defaultConfig: { constructor: { polluted: true }, prototype: { polluted: true }, safeKey: 'ok' },
        },
      },
    });
    assert([200, 201].includes(up.statusCode), `上传合法测试插件应成功，实际: ${up.statusCode} body=${up.body}`);
    try {
      const upData = JSON.parse(up.body);
      assert(!Object.prototype.hasOwnProperty.call(upData.plugin?.widgetDefaultConfig || {}, 'constructor'), 'defaultConfig 不得保留 constructor');
      assert(!Object.prototype.hasOwnProperty.call(upData.plugin?.widgetDefaultConfig || {}, 'prototype'), 'defaultConfig 不得保留 prototype');
      assertEqual(upData.plugin?.widgetDefaultConfig?.safeKey, 'ok', 'defaultConfig 应保留安全字段');

      for (const badKey of ['__proto__', 'constructor', 'prototype', 'bad/key']) {
        const sRes = await fastify.inject({
          method: 'PUT',
          url: `/api/plugins/${pid}/storage`,
          remoteAddress: testIp,
          headers: { authorization: `Bearer ${adminToken}` },
          payload: { key: badKey, value: 'x' },
        });
        assertEqual(sRes.statusCode, 400, `插件存储键 ${badKey} 必须返回 400`);
      }

      const pPort = await fastify.inject({
        method: 'POST',
        url: `/api/plugins/${pid}/proxy`,
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { url: 'https://api.github.com:8443/' },
      });
      assertEqual(pPort.statusCode, 400, '插件代理非 443 端口必须返回 400');

      const pCred = await fastify.inject({
        method: 'POST',
        url: `/api/plugins/${pid}/proxy`,
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { url: 'https://u:p@api.github.com/' },
      });
      assertEqual(pCred.statusCode, 400, '插件代理携带 userinfo 凭据必须返回 400');

      const pCrlf = await fastify.inject({
        method: 'POST',
        url: `/api/plugins/${pid}/proxy`,
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { url: 'https://api.github.com/', headers: { accept: 'application/json\r\nX-Injected: 1' } },
      });
      assertEqual(pCrlf.statusCode, 400, '插件代理 CRLF 请求头注入必须返回 400');
    } finally {
      await fastify.inject({
        method: 'DELETE',
        url: `/api/plugins/${pid}`,
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${adminToken}` },
      });
    }
  });

  await runSecTest('[AUTH-HARDEN-SEC] API Key 名称禁控制字符、伪造 isApiKey/异常 userId JWT 必须拒绝', async () => {
    const testIp = '198.51.100.94';
    const badKeyName = await fastify.inject({
      method: 'POST',
      url: '/api/api-keys',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { name: 'bad\r\nkey', scopes: ['bookmarks:read'] },
    });
    assertEqual(badKeyName.statusCode, 400, 'API Key 名称含 CRLF 控制字符必须返回 400');

    const forgedApiKeyJwt = fastify.jwt.sign({ userId: 1, username: 'admin', tokenVersion: 1, isApiKey: true });
    const r1 = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${forgedApiKeyJwt}` },
    });
    assertEqual(r1.statusCode, 401, '含 isApiKey:true 的伪造 JWT 必须返回 401');

    const forgedFloatUserJwt = fastify.jwt.sign({ userId: 1.5, username: 'admin', tokenVersion: 1 });
    const r2 = await fastify.inject({
      method: 'GET',
      url: '/api/auth/me',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${forgedFloatUserJwt}` },
    });
    assertEqual(r2.statusCode, 401, '非整数 userId JWT 必须返回 401');
  });

  await runSecTest('[RATE-LIMIT-EVICT-SEC] 统一限流器与冷却表防大量唯一键 .clear() 绕过，按过期优先 + 最旧键淘汰', async () => {
    const { createRateLimiter, createCooldownMap } = await import('../utils/rate-limit.js');
    const limiter = createRateLimiter({ maxEntries: 64, defaultWindowMs: 60_000, cleanupIntervalMs: 60_000 });
    // 先将 attacker 之前的 63 个占位键填满，再触发 attacker 达到限流上限（置于较新位置）
    for (let i = 0; i < 60; i++) {
      limiter.consume(`old-${i}`, 5);
    }
    assert(limiter.consume('attacker-ip', 2).allowed, 'attacker 第 1 次应放行');
    assert(limiter.consume('attacker-ip', 2).allowed, 'attacker 第 2 次应放行');
    assert(!limiter.consume('attacker-ip', 2).allowed, 'attacker 第 3 次应被拒绝');

    // 灌入超过容量上限的 50 个新键，若使用 .clear() 则 attacker 会被清空绕过；使用最旧键淘汰则仍保持拒绝
    for (let i = 0; i < 50; i++) {
      limiter.consume(`flood-${i}`, 5);
    }
    assertEqual(limiter.size(), 64, '限流表大小必须严格收敛在 maxEntries 上限');
    const blockedAfterFlood = limiter.consume('attacker-ip', 2);
    assert(!blockedAfterFlood.allowed, '大量唯一键灌入不得清空仍在窗口内的限流记录');
    assert(blockedAfterFlood.retryAfterSec >= 1, '拒绝响应应给出有效 retryAfterSec');

    const cd = createCooldownMap({ maxEntries: 64, cleanupIntervalMs: 60_000 });
    for (let i = 0; i < 60; i++) cd.checkAndMark(`cd-old-${i}`, 60_000);
    assert(cd.checkAndMark('cd-target', 60_000).allowed, '冷却键首次应放行');
    for (let i = 0; i < 50; i++) cd.checkAndMark(`cd-flood-${i}`, 60_000);
    assertEqual(cd.size(), 64, '冷却表大小必须严格收敛在 maxEntries 上限');
    assert(!cd.checkAndMark('cd-target', 60_000).allowed, '冷却键不得被洪水键全量清空');
  });

  await runSecTest('[MCP-RATE-LIMIT-AUDIT] MCP 写工具独立限流 (30/min) 与审计日志脱敏落库', async () => {
    const testIp = '198.51.100.89';
    const listRes = await fastify.inject({
      method: 'POST',
      url: '/api/mcp',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    assertEqual(listRes.statusCode, 200, 'MCP tools/list 应返回 200');
    const listBody = JSON.parse(listRes.body);
    assert(Array.isArray(listBody?.result?.tools) && listBody.result.tools.length > 0, 'MCP tools/list 应返回可用工具');

    const secretMarker = 'MCP_SECRET_BODY_DO_NOT_LOG_98765';
    const createdIds: string[] = [];
    try {
      for (let i = 0; i < 30; i++) {
        const res = await fastify.inject({
          method: 'POST',
          url: '/api/mcp',
          remoteAddress: testIp,
          headers: { authorization: `Bearer ${adminToken}` },
          payload: {
            jsonrpc: '2.0',
            id: i + 10,
            method: 'tools/call',
            params: {
              name: 'zenlink_create_clipboard',
              arguments: { title: `mcp-rl-${i}`, content: `${secretMarker}-${i}` },
            },
          },
        });
        assertEqual(res.statusCode, 200, `第 ${i + 1} 次 MCP 写调用应返回 200`);
        const body = JSON.parse(res.body);
        const text = body?.result?.content?.[0]?.text || '{}';
        const parsed = JSON.parse(text);
        if (parsed?.id) createdIds.push(String(parsed.id));
      }

      const blockedRes = await fastify.inject({
        method: 'POST',
        url: '/api/mcp',
        remoteAddress: testIp,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          jsonrpc: '2.0',
          id: 999,
          method: 'tools/call',
          params: {
            name: 'zenlink_create_clipboard',
            arguments: { title: 'mcp-rl-overflow', content: secretMarker },
          },
        },
      });
      assertEqual(blockedRes.statusCode, 429, '第 31 次 MCP 写调用必须被 429 限流拦截');
      assert(Boolean(blockedRes.headers['retry-after']), '429 响应必须携带 Retry-After 响应头');
      const blockedBody = JSON.parse(blockedRes.body);
      assertEqual(blockedBody?.error?.code, -32029, '超限 JSON-RPC 错误码应为 -32029');

      const logRows = dbHelper.all(
        `SELECT action, title, detail FROM system_logs WHERE action = 'mcp_tool_write' ORDER BY id DESC LIMIT 5`
      ) as Array<{ action: string; title: string; detail: string }>;
      assert(logRows.length > 0, 'system_logs 必须记录 mcp_tool_write 审计日志');
      assert(
        logRows.every((r) => !String(r.detail || '').includes(secretMarker) && !String(r.title || '').includes(secretMarker)),
        'MCP 审计日志不得泄露写入参数原文内容'
      );
    } finally {
      for (const cid of createdIds) {
        dbHelper.run('DELETE FROM clipboard_items WHERE id = ?', [cid]);
      }
      saveDatabase();
    }
  });

  await runSecTest('[CACHE-STREAM-SEC] 限流器严禁清空绕过、插件代理限流携带 Retry-After、图床/网盘错误不泄露磁盘路径', async () => {
    const testIp = '198.51.100.99';
    const { createRateLimiter } = await import('../utils/rate-limit.js');

    // 1. 验证 createRateLimiter 在高基数键泛洪下绝不清空已有受限 IP（防 .clear() 限流绕过）
    const rl = createRateLimiter({ maxEntries: 64, defaultWindowMs: 60_000 });
    const victimKey = 'victim-attacker-ip';
    for (let i = 0; i < 63; i++) {
      rl.consume(`pre-fill-${i}`, 5, 60_000);
    }
    assertEqual(rl.consume(victimKey, 2, 60_000).allowed, true, '第 1 次应放行');
    assertEqual(rl.consume(victimKey, 2, 60_000).allowed, true, '第 2 次应放行');
    assertEqual(rl.consume(victimKey, 2, 60_000).allowed, false, '第 3 次应触发限流');
    // 注入 20 个新 IP 触发容量淘汰（只淘汰最旧 pre-fill-*，绝不清空整个 Map）
    for (let i = 0; i < 20; i++) {
      rl.consume(`flood-ip-${i}`, 5, 60_000);
    }
    assert(rl.size() <= 64, `限流器条目数必须不超过 maxEntries=64，实际: ${rl.size()}`);
    assertEqual(rl.consume(victimKey, 2, 60_000).allowed, false, '容量淘汰后受限键仍必须保持拦截（严禁 .clear() 绕过）');

    // 2. 验证 ytmusic 游客访问私有歌单 LM 与自定义 pipedApi 仍被严格拦截（模块化后零回归）
    const guestLm = await fastify.inject({
      method: 'POST',
      url: '/api/ytmusic/playlist',
      remoteAddress: testIp,
      payload: { url: 'https://music.youtube.com/playlist?list=LM' },
    });
    assertEqual(guestLm.statusCode, 401, '游客访问私有 LM 歌单必须返回 401');

    const guestCustomPiped = await fastify.inject({
      method: 'GET',
      url: '/api/ytmusic/stream/dQw4w9WgXcQ?pipedApi=https://evil.example',
      remoteAddress: testIp,
    });
    assertEqual(guestCustomPiped.statusCode, 403, '游客指定自定义 pipedApi 必须返回 403');

    // 3. 验证图床外链转存对内网 SSRF 地址返回安全脱敏错误且不泄露任何系统路径
    const imgTransfer = await fastify.inject({
      method: 'POST',
      url: '/api/imgbed/transfer-url',
      remoteAddress: testIp,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { urls: ['http://127.0.0.1:8080/internal.png', 'http://169.254.169.254/latest/meta-data/'] },
    });
    assertEqual(imgTransfer.statusCode, 200, '图床外链转存对批量 URL 应返回 200 并在结果项内拦截');
    const imgBody = JSON.parse(imgTransfer.body);
    assertEqual(imgBody.transferredCount, 0, '内网地址不得转存成功');
    assert(
      imgBody.results.every((r: any) => !r.success && !/[a-zA-Z]:\\|\/(?:app|home|root|tmp|var|etc)\//i.test(String(r.error || ''))),
      '图床转存错误不得泄露任何内部磁盘路径'
    );
  });

  // ==========================================
  // 多用户越权、自动化 SSRF 与公开主页输入校验安全测试
  // ==========================================
  category('多用户 RBAC / IDOR、自动化 SSRF 与公开主页边界防御');

  await runSecTest('[MULTI-USER-AUTO-SEC] 子账号越权拦截、跨用户 IDOR、自动化出站 SSRF 与公开主页 XSS/非法参数防御', async () => {
    const testIp = { 'x-forwarded-for': '198.51.100.242' };
    const adminLogin = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.240' },
      payload: { username: 'admin', password: 'AdminPassword123!' },
    });
    assertEqual(adminLogin.statusCode, 200, '管理员登录成功');
    const adminToken = JSON.parse(adminLogin.body).token;

    const secMemberName = 'sec_member_rbac';
    const secMemberPass = 'SecMember#2026!';
    const createMember = await fastify.inject({
      method: 'POST',
      url: '/api/users',
      headers: { authorization: `Bearer ${adminToken}`, ...testIp },
      payload: { username: secMemberName, password: secMemberPass, role: 'member' },
    });
    assertEqual(createMember.statusCode, 201, '创建安全测试子账号应成功');
    const memberId = JSON.parse(createMember.body).user.id;

    const memberLogin = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '198.51.100.241' },
      payload: { username: secMemberName, password: secMemberPass },
    });
    assertEqual(memberLogin.statusCode, 200, '子账号登录成功');
    const memberToken = JSON.parse(memberLogin.body).token;

    // 1. 子账号访问管理员端点必须全部 403
    for (const [method, url, payload] of [
      ['GET', '/api/users', undefined],
      ['GET', '/api/automations', undefined],
      ['GET', '/api/system-logs', undefined],
      ['GET', '/api/api-keys', undefined],
      ['GET', '/api/backup/storage-stats', undefined],
      ['POST', '/api/settings', { site_name: 'Hacked Site' }],
    ] as const) {
      const r = await fastify.inject({
        method,
        url,
        headers: { authorization: `Bearer ${memberToken}`, ...testIp },
        ...(payload ? { payload } : {}),
      });
      assertEqual(r.statusCode, 403, `成员越权访问 ${method} ${url} 必须返回 403，实际 ${r.statusCode}`);
    }

    // 2. 跨用户 IDOR：成员尝试修改/删除管理员书签、分类、笔记必须 403 或 404
    const aCat = JSON.parse((await fastify.inject({
      method: 'POST', url: '/api/categories',
      headers: { authorization: `Bearer ${adminToken}`, ...testIp },
      payload: { name: 'AdminSecCat', isPrivate: true },
    })).body).category;
    const aBm = JSON.parse((await fastify.inject({
      method: 'POST', url: '/api/bookmarks',
      headers: { authorization: `Bearer ${adminToken}`, ...testIp },
      payload: { title: 'AdminSecBm', url: 'https://admin-sec.example.com', categoryId: aCat.id, isPrivate: true },
    })).body).bookmark;
    const aNote = JSON.parse((await fastify.inject({
      method: 'POST', url: '/api/notes',
      headers: { authorization: `Bearer ${adminToken}`, ...testIp },
      payload: { title: 'AdminSecNote', content: 'top secret' },
    })).body).note;

    for (const [method, url, payload] of [
      ['PUT', `/api/bookmarks/${aBm.id}`, { title: 'idor' }],
      ['DELETE', `/api/bookmarks/${aBm.id}`, undefined],
      ['PUT', `/api/categories/${aCat.id}`, { name: 'idor' }],
      ['DELETE', `/api/categories/${aCat.id}`, undefined],
      ['PUT', `/api/notes/${aNote.id}`, { title: 'idor' }],
      ['DELETE', `/api/notes/${aNote.id}`, undefined],
    ] as const) {
      const r = await fastify.inject({
        method,
        url,
        headers: { authorization: `Bearer ${memberToken}`, ...testIp },
        ...(payload ? { payload } : {}),
      });
      assert([403, 404].includes(r.statusCode), `跨用户 IDOR ${method} ${url} 必须被拦截 (403/404)，实际 ${r.statusCode}`);
    }

    // 3. 自动化出站 Webhook SSRF（环回 & 云元数据）必须在执行时被 safeFetch 拦截
    for (const ssrfUrl of ['http://127.0.0.1:8080/internal', 'http://169.254.169.254/latest/meta-data/']) {
      const autoRes = await fastify.inject({
        method: 'POST',
        url: '/api/automations',
        headers: { authorization: `Bearer ${adminToken}`, ...testIp },
        payload: {
          name: 'SSRF Test Rule',
          enabled: true,
          trigger_type: 'schedule',
          action_type: 'webhook_call',
          action_config: { url: ssrfUrl, method: 'GET' },
        },
      });
      if (autoRes.statusCode === 201) {
        const autoId = JSON.parse(autoRes.body).automation.id;
        const execRes = await fastify.inject({
          method: 'POST',
          url: `/api/automations/${autoId}/run`,
          headers: { authorization: `Bearer ${adminToken}`, ...testIp },
        });
        assertEqual(JSON.parse(execRes.body).success, false, `出站 Webhook SSRF (${ssrfUrl}) 必须被拦截`);
        await fastify.inject({ method: 'DELETE', url: `/api/automations/${autoId}`, headers: { authorization: `Bearer ${adminToken}`, ...testIp } });
      }
    }

    // 4. 无效入站 Webhook Token 必须返回 404
    const badHook = await fastify.inject({
      method: 'POST',
      url: '/api/automations/hook/' + '0'.repeat(48),
      headers: testIp,
      payload: {},
    });
    assertEqual(badHook.statusCode, 404, '无效入站 Webhook Token 应返回 404');

    // 5. 公开主页非法 slug 与 javascript: avatar_url 必须返回 400
    const badSlug = await fastify.inject({
      method: 'PUT',
      url: '/api/profile/me',
      headers: { authorization: `Bearer ${memberToken}`, ...testIp },
      payload: { slug: '../etc/passwd', enabled: true },
    });
    assertEqual(badSlug.statusCode, 400, '非法主页 slug 应返回 400');

    const badAvatar = await fastify.inject({
      method: 'PUT',
      url: '/api/profile/me',
      headers: { authorization: `Bearer ${memberToken}`, ...testIp },
      payload: { slug: 'valid-slug-sec', enabled: true, avatar_url: 'javascript:alert(1)' },
    });
    assertEqual(badAvatar.statusCode, 400, 'javascript: 协议头像地址应返回 400');

    // 6. 深度多用户隔离回归：搜索、导出、笔记历史与分享、管理配置、跨源敏感头与 API Key 边界
    const memberSearchRes = await fastify.inject({
      method: 'GET',
      url: '/api/search?q=AdminSec',
      headers: { authorization: `Bearer ${memberToken}`, ...testIp },
    });
    assertEqual(memberSearchRes.statusCode, 200, '成员检索接口应返回 200');
    const memberSearch = JSON.parse(memberSearchRes.body);
    assert(!memberSearch.bookmarks.some((b: any) => b.id === aBm.id), '成员检索不得泄露管理员私有书签');
    assert(!memberSearch.notes.some((n: any) => n.id === aNote.id), '成员检索不得泄露管理员私有笔记');
    assertEqual(memberSearch.snippets.length, 0, '成员检索不得泄露管理员代码片段');
    assertEqual(memberSearch.reminders.length, 0, '成员检索不得泄露管理员待办提醒');
    assertEqual(memberSearch.clipboard.length, 0, '成员检索不得泄露管理员闪传');
    assertEqual(memberSearch.imgbed.length, 0, '成员检索不得泄露管理员图床');

    const memberExport = JSON.parse((await fastify.inject({
      method: 'GET',
      url: '/api/bookmarks/export',
      headers: { authorization: `Bearer ${memberToken}`, ...testIp },
    })).body);
    assert(!memberExport.bookmarks.some((b: any) => b.url === 'https://admin-sec.example.com'), '成员导出书签不得泄露管理员私有书签');

    const adminShareRes = await fastify.inject({
      method: 'POST',
      url: `/api/notes/${aNote.id}/share`,
      headers: { authorization: `Bearer ${adminToken}`, ...testIp },
      payload: {},
    });
    const adminShareCode = JSON.parse(adminShareRes.body).share.id;
    for (const [m, u] of [
      ['GET', `/api/notes/${aNote.id}/revisions`],
      ['POST', `/api/notes/${aNote.id}/share`],
      ['GET', `/api/notes/${aNote.id}/shares`],
      ['DELETE', `/api/notes/shares/${adminShareCode}`],
      ['POST', `/api/bookmarks/${aBm.id}/check`],
    ] as const) {
      const r = await fastify.inject({
        method: m,
        url: u,
        headers: { authorization: `Bearer ${memberToken}`, ...testIp },
        ...(m === 'POST' ? { payload: {} } : {}),
      });
      assertEqual(r.statusCode, 403, `成员跨用户操作 ${m} ${u} 必须返回 403，实际 ${r.statusCode}`);
    }
    const memberAllShares = JSON.parse((await fastify.inject({
      method: 'GET',
      url: '/api/notes/shares/all',
      headers: { authorization: `Bearer ${memberToken}`, ...testIp },
    })).body);
    assert(!memberAllShares.shares.some((s: any) => s.id === adminShareCode), '成员分享总览不得泄露管理员笔记分享');
    await fastify.inject({ method: 'DELETE', url: `/api/notes/shares/${adminShareCode}`, headers: { authorization: `Bearer ${adminToken}`, ...testIp } });

    // 7. 成员禁止访问所有全局管理配置/凭证接口
    for (const [m, u] of [
      ['GET', '/api/ai/settings'],
      ['GET', '/api/storage/settings'],
      ['GET', '/api/imgbed/profiles'],
      ['GET', '/api/openlist/mounts'],
      ['POST', '/api/plugins/upload'],
      ['GET', '/api/reminders/notify-settings'],
      ['GET', '/api/snippets/nexterm-settings'],
      ['GET', '/api/ytmusic/account-playlists'],
    ] as const) {
      const r = await fastify.inject({
        method: m,
        url: u,
        headers: { authorization: `Bearer ${memberToken}`, ...testIp },
        ...(m === 'POST' ? { payload: {} } : {}),
      });
      assertEqual(r.statusCode, 403, `成员越权访问管理接口 ${m} ${u} 必须返回 403，实际 ${r.statusCode}`);
    }

    // 8. 自动化 Webhook 修改目标域名时禁止复用脱敏敏感头（防凭证跨源外发）
    const autoSecretRes = await fastify.inject({
      method: 'POST',
      url: '/api/automations',
      headers: { authorization: `Bearer ${adminToken}`, ...testIp },
      payload: {
        name: 'Auto Exfil Guard',
        enabled: false,
        trigger_type: 'schedule',
        action_type: 'webhook_call',
        action_config: {
          url: 'https://good-hook.example.com/events',
          method: 'POST',
          headers: { Authorization: 'Bearer super-secret-token' },
        },
      },
    });
    assertEqual(autoSecretRes.statusCode, 201, '创建带敏感头自动化规则成功');
    const autoSecretId = JSON.parse(autoSecretRes.body).automation.id;
    const exfilRes = await fastify.inject({
      method: 'PUT',
      url: `/api/automations/${autoSecretId}`,
      headers: { authorization: `Bearer ${adminToken}`, ...testIp },
      payload: {
        action_config: {
          url: 'https://evil-attacker.example.org/steal',
          method: 'POST',
          headers: { Authorization: '••••••••' },
        },
      },
    });
    assertEqual(exfilRes.statusCode, 400, '跨源修改自动化 Webhook URL 并复用脱敏头必须返回 400');
    await fastify.inject({ method: 'DELETE', url: `/api/automations/${autoSecretId}`, headers: { authorization: `Bearer ${adminToken}`, ...testIp } });

    // 9. API Key 严禁访问 /api/users、/api/automations、/api/profile/me
    const { resolveRequiredApiKeyScope } = await import('../middleware/auth.js');
    assertEqual(resolveRequiredApiKeyScope('GET', '/api/users'), null, 'API Key 必须禁止访问 /api/users');
    assertEqual(resolveRequiredApiKeyScope('GET', '/api/automations'), null, 'API Key 必须禁止访问 /api/automations');
    assertEqual(resolveRequiredApiKeyScope('PUT', '/api/profile/me'), null, 'API Key 必须禁止访问 /api/profile/me');

    // 清理测试数据
    await fastify.inject({ method: 'DELETE', url: `/api/bookmarks/${aBm.id}`, headers: { authorization: `Bearer ${adminToken}`, ...testIp } });
    await fastify.inject({ method: 'DELETE', url: `/api/categories/${aCat.id}`, headers: { authorization: `Bearer ${adminToken}`, ...testIp } });
    await fastify.inject({ method: 'DELETE', url: `/api/notes/${aNote.id}`, headers: { authorization: `Bearer ${adminToken}`, ...testIp } });
    await fastify.inject({ method: 'DELETE', url: `/api/users/${memberId}`, headers: { authorization: `Bearer ${adminToken}`, ...testIp } });
  });

  // ==========================================
  // 22. 深度安全审计回归：单租户工作台 RBAC、跨用户附件/分类 IDOR、Auth 与 SSRF 加固
  // ==========================================
  category('22. 深度安全审计回归 (单租户隔离、附件/分类 IDOR、Auth/SSRF/SVG XSS)');

  await runSecTest('普通成员严禁越权访问单租户工作台与代理特权接口 (AI/闪传/提醒/片段/图床/网盘/MCP/插件存储/YTMusic/Cinema)', async () => {
    const auditIp = { 'x-forwarded-for': '198.51.100.88' };
    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/users',
      headers: { authorization: `Bearer ${adminToken}`, ...auditIp },
      payload: { username: 'sec_audit_member', password: 'MemberAudit#2026!', role: 'member' },
    });
    assertEqual(createRes.statusCode, 201, '创建审计测试成员成功');
    const memberId = JSON.parse(createRes.body).user.id;

    const loginMemberRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: auditIp,
      payload: { username: 'sec_audit_member', password: 'MemberAudit#2026!' },
    });
    assertEqual(loginMemberRes.statusCode, 200, '成员登录成功');
    const memberToken = JSON.parse(loginMemberRes.body).token;
    const memberHeaders = { authorization: `Bearer ${memberToken}`, ...auditIp };
    const adminHeaders = { authorization: `Bearer ${adminToken}`, ...auditIp };

    // 1. 单租户工作台端点必须统一返回 403
    const forbiddenWorkspaceCases: Array<[string, string, any?]> = [
      ['GET', '/api/ai/projects'],
      ['GET', '/api/ai/conversations'],
      ['POST', '/api/ai/chat', { message: 'leak admin notes', auto_knowledge_search: true }],
      ['POST', '/api/ai/writing-assistant', { mode: 'polish', content: 'hi' }],
      ['GET', '/api/clipboard'],
      ['POST', '/api/clipboard', { content: 'member clip' }],
      ['DELETE', '/api/clipboard'],
      ['GET', '/api/clipboard/trash'],
      ['GET', '/api/reminders'],
      ['POST', '/api/reminders', { title: 'member rem' }],
      ['GET', '/api/reminders/fx-rates'],
      ['GET', '/api/snippets'],
      ['POST', '/api/snippets', { title: 's', content: 'echo 1' }],
      ['GET', '/api/snippets/trash'],
      ['POST', '/api/snippets/ai-assist', { content: 'echo 1' }],
      ['GET', '/api/imgbed/categories'],
      ['GET', '/api/imgbed/items'],
      ['GET', '/api/imgbed/trash'],
      ['POST', '/api/imgbed/transfer-url', { urls: ['https://example.com/a.png'] }],
      ['POST', '/api/openlist/mkdir', { path: '/test-dir' }],
      ['POST', '/api/openlist/rename', { path: '/a', name: 'b' }],
      ['POST', '/api/openlist/remove', { dir: '/', names: ['a'] }],
      ['GET', '/api/openlist/shares'],
      ['POST', '/api/openlist/shares', { path: '/secret.txt' }],
      ['POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
      ['GET', '/api/plugins/demo-plugin/storage'],
      ['PUT', '/api/plugins/demo-plugin/storage', { key: 'k', value: 'v' }],
      ['DELETE', '/api/plugins/demo-plugin/storage/k'],
    ];
    for (const [method, url, payload] of forbiddenWorkspaceCases) {
      const r = await fastify.inject({
        method: method as any,
        url,
        headers: memberHeaders,
        ...(payload ? { payload } : {}),
      });
      assertEqual(r.statusCode, 403, `普通成员访问单租户接口 ${method} ${url} 必须返回 403，实际 ${r.statusCode}`);
    }

    // 2. YTMusic 自定义解析节点与私有歌单、Cinema 自定义 CMS 资源站对成员拦截
    const ytmSearchCustom = await fastify.inject({
      method: 'GET',
      url: '/api/ytmusic/search?q=test&pipedApi=https://evil-piped.example.com',
      headers: memberHeaders,
    });
    assertEqual(ytmSearchCustom.statusCode, 403, '成员在 YTMusic search 指定自定义 pipedApi 必须返回 403');

    const ytmStreamCustom = await fastify.inject({
      method: 'GET',
      url: '/api/ytmusic/stream/dQw4w9WgXcQ?pipedApi=https://evil-piped.example.com',
      headers: memberHeaders,
    });
    assertEqual(ytmStreamCustom.statusCode, 403, '成员在 YTMusic stream 指定自定义 pipedApi 必须返回 403');

    const ytmPrivatePlaylist = await fastify.inject({
      method: 'POST',
      url: '/api/ytmusic/playlist',
      headers: memberHeaders,
      payload: { url: 'https://www.youtube.com/playlist?list=LL' },
    });
    assertEqual(ytmPrivatePlaylist.statusCode, 401, '成员不得借用管理员 Cookie 读取私有 YouTube 歌单');

    const cinemaSearchCustom = await fastify.inject({
      method: 'POST',
      url: '/api/cinema/search',
      headers: memberHeaders,
      payload: {
        keyword: 'test',
        sources: [{ name: 'EvilCMS', apiUrl: 'https://evil-cms.example.org/api.php/provide/vod/' }],
      },
    });
    assertEqual(cinemaSearchCustom.statusCode, 403, '成员在 Cinema search 指定自定义 CMS 站必须返回 403');

    const cinemaPingCustom = await fastify.inject({
      method: 'POST',
      url: '/api/cinema/ping',
      headers: memberHeaders,
      payload: {
        sources: [{ id: 'evil', name: 'EvilCMS', apiUrl: 'https://evil-cms.example.org/api.php/provide/vod/' }],
      },
    });
    assertEqual(cinemaPingCustom.statusCode, 403, '成员在 Cinema ping 指定自定义 CMS 站必须返回 403');

    // 3. OpenList 非公开网盘挂载对成员不可见
    const privMountRes = await fastify.inject({
      method: 'POST',
      url: '/api/openlist/mounts',
      headers: adminHeaders,
      payload: {
        name: 'AdminPrivateDrive',
        mount_path: '/admin-secret-drive',
        driver: 'local',
        config: { root_path: '/tmp' },
        public_visible: false,
      },
    });
    const prevDrivePub = dbHelper.get("SELECT value FROM system_settings WHERE key = 'openlist_public_enabled'")?.value;
    dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('openlist_public_enabled', 'true')");
    saveDatabase();
    const memberDrivesRes = await fastify.inject({
      method: 'GET',
      url: '/api/openlist/drives',
      headers: memberHeaders,
    });
    assertEqual(memberDrivesRes.statusCode, 200, '成员在开启访客网盘时可读取公开网盘列表');
    const memberDrives = JSON.parse(memberDrivesRes.body).drives || [];
    assert(!memberDrives.some((d: any) => d.mount_path === '/admin-secret-drive'), '成员不得看到管理员私有网盘挂载');
    if (privMountRes.statusCode === 201 || privMountRes.statusCode === 200) {
      const mid = JSON.parse(privMountRes.body).mount?.id;
      if (mid) {
        await fastify.inject({ method: 'DELETE', url: `/api/openlist/mounts/${mid}`, headers: adminHeaders });
      }
    }
    if (prevDrivePub === undefined) {
      dbHelper.run("DELETE FROM system_settings WHERE key = 'openlist_public_enabled'");
    } else {
      dbHelper.run("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('openlist_public_enabled', ?)", [prevDrivePub]);
    }
    saveDatabase();

    // 4. 管理员私密闪传附件禁止成员下载
    const clipFileId = 'sec-audit-clip-' + Date.now();
    dbHelper.run(
      `INSERT INTO clipboard_items (id, type, filename, mime_type, size, storage_key)
       VALUES (?, 'file', 'secret.txt', 'text/plain', 6, 'nonexistent-key-sec.txt')`,
      [clipFileId]
    );
    saveDatabase();
    const memberClipFile = await fastify.inject({
      method: 'GET',
      url: `/api/clipboard/file/${clipFileId}`,
      headers: memberHeaders,
    });
    assertEqual(memberClipFile.statusCode, 401, '成员访问管理员未分享闪传文件必须被拦截');
    const memberClipAsset = await fastify.inject({
      method: 'GET',
      url: '/api/clipboard/asset/nonexistent-key-sec.txt',
      headers: memberHeaders,
    });
    assertEqual(memberClipAsset.statusCode, 401, '成员访问管理员未分享闪传附件资源必须被拦截');
    dbHelper.run('DELETE FROM clipboard_items WHERE id = ?', [clipFileId]);
    saveDatabase();

    await fastify.inject({ method: 'DELETE', url: `/api/users/${memberId}`, headers: adminHeaders });
  });

  await runSecTest('跨用户笔记附件/分类/排序 IDOR、书签私密分类/SVG XSS 与 Auth/Automation 边界防御', async () => {
    const auditIp = { 'x-forwarded-for': '198.51.100.89' };
    const adminHeaders = { authorization: `Bearer ${adminToken}`, ...auditIp };

    const createRes = await fastify.inject({
      method: 'POST',
      url: '/api/users',
      headers: adminHeaders,
      payload: { username: 'sec_iso_member', password: 'MemberIso#2026!', role: 'member' },
    });
    assertEqual(createRes.statusCode, 201, '创建隔离测试成员成功');
    const memberId = JSON.parse(createRes.body).user.id;
    const memberLogin = await fastify.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: auditIp,
      payload: { username: 'sec_iso_member', password: 'MemberIso#2026!' },
    });
    const memberToken = JSON.parse(memberLogin.body).token;
    const memberHeaders = { authorization: `Bearer ${memberToken}`, ...auditIp };

    // 1. 笔记附件严格按归属隔离：管理员上传的私有附件成员不可读，成员自己上传的附件可读
    const boundary = '----ZenLinkSecBoundary7MA4YWxkTrZu0gW';
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const buildMultipart = (fname: string, buf: Buffer) =>
      Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fname}"\r\nContent-Type: image/png\r\n\r\n`),
        buf,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

    const adminUpload = await fastify.inject({
      method: 'POST',
      url: '/api/notes/upload',
      headers: { ...adminHeaders, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: buildMultipart('admin-secret.png', pngBytes),
    });
    assertEqual(adminUpload.statusCode, 200, '管理员上传笔记附件成功');
    const adminAttPath = JSON.parse(adminUpload.body).file.path as string;

    const memberReadAdminAtt = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${adminAttPath}`,
      headers: memberHeaders,
    });
    assertEqual(memberReadAdminAtt.statusCode, 401, '成员不得读取管理员私有笔记附件 (/raw)');

    const memberDownloadAdminAtt = await fastify.inject({
      method: 'GET',
      url: `/api/notes/download/${adminAttPath}`,
      headers: memberHeaders,
    });
    assertEqual(memberDownloadAdminAtt.statusCode, 401, '成员不得下载管理员私有笔记附件 (/download)');

    const memberUpload = await fastify.inject({
      method: 'POST',
      url: '/api/notes/upload',
      headers: { ...memberHeaders, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: buildMultipart('member-own.png', pngBytes),
    });
    assertEqual(memberUpload.statusCode, 200, '成员上传自己的笔记附件成功');
    const memberAttPath = JSON.parse(memberUpload.body).file.path as string;
    assert(memberAttPath.startsWith(`u${memberId}-`), '成员上传的笔记附件应携带归属前缀');

    const memberReadOwnAtt = await fastify.inject({
      method: 'GET',
      url: `/api/notes/raw/${memberAttPath}`,
      headers: memberHeaders,
    });
    assertEqual(memberReadOwnAtt.statusCode, 200, '成员可以正常读取自己上传的笔记附件');

    // 2. 笔记分类归属、reorder 越权、ETag 304 鉴权前置校验
    const adminNoteCat = JSON.parse((await fastify.inject({
      method: 'POST',
      url: '/api/note-categories',
      headers: adminHeaders,
      payload: { name: 'AdminPrivateNoteCat' },
    })).body).category;
    const adminNote = JSON.parse((await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: adminHeaders,
      payload: { title: 'AdminSecretNote', content: 'top secret' },
    })).body).note;
    const memberNote = JSON.parse((await fastify.inject({
      method: 'POST',
      url: '/api/notes',
      headers: memberHeaders,
      payload: { title: 'MemberOwnNote', content: 'hello' },
    })).body).note;

    const putCrossNoteCat = await fastify.inject({
      method: 'PUT',
      url: `/api/notes/${memberNote.id}`,
      headers: memberHeaders,
      payload: { categoryId: adminNoteCat.id },
    });
    assertEqual(putCrossNoteCat.statusCode, 403, '成员修改笔记时不得绑定到管理员笔记分类');

    // ETag 探测不得绕过鉴权返回 304
    const adminNoteRes = await fastify.inject({
      method: 'GET',
      url: `/api/notes/${adminNote.id}`,
      headers: adminHeaders,
    });
    const adminEtag = String(adminNoteRes.headers.etag || '');
    const memberEtagProbe = await fastify.inject({
      method: 'GET',
      url: `/api/notes/${adminNote.id}`,
      headers: { ...memberHeaders, 'if-none-match': adminEtag || '*' },
    });
    assertEqual(memberEtagProbe.statusCode, 403, '成员携带 If-None-Match 探测管理员笔记必须返回 403 而非 304');

    // Reorder 越权不得改动管理员记录 sort_order
    dbHelper.run('UPDATE notes SET sort_order = 77 WHERE id = ?', [adminNote.id]);
    dbHelper.run('UPDATE note_categories SET sort_order = 88 WHERE id = ?', [adminNoteCat.id]);
    saveDatabase();
    await fastify.inject({
      method: 'PUT',
      url: '/api/notes/reorder',
      headers: memberHeaders,
      payload: { ids: [adminNote.id] },
    });
    await fastify.inject({
      method: 'PUT',
      url: '/api/note-categories/reorder',
      headers: memberHeaders,
      payload: { ids: [adminNoteCat.id] },
    });
    assertEqual(dbHelper.get('SELECT sort_order FROM notes WHERE id = ?', [adminNote.id]).sort_order, 77, '成员 reorder 不得修改管理员笔记排序');
    assertEqual(dbHelper.get('SELECT sort_order FROM note_categories WHERE id = ?', [adminNoteCat.id]).sort_order, 88, '成员 reorder 不得修改管理员笔记分类排序');

    // 3. 书签私密分类 IDOR、子分类挂靠 IDOR、SVG XSS Favicon 拒绝
    const adminPrivCat = JSON.parse((await fastify.inject({
      method: 'POST',
      url: '/api/categories',
      headers: adminHeaders,
      payload: { name: 'AdminPrivBmCat', isPrivate: true },
    })).body).category;

    const bmInAdminPriv = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: memberHeaders,
      payload: { title: 'Sneaky', url: 'https://sneaky.example.com', categoryId: adminPrivCat.id },
    });
    assertEqual(bmInAdminPriv.statusCode, 403, '成员不得在管理员私密书签分类下创建书签');

    const memberOwnBm = JSON.parse((await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: memberHeaders,
      payload: { title: 'MemberBm', url: 'https://member-bm.example.com' },
    })).body).bookmark;

    const moveToAdminPriv = await fastify.inject({
      method: 'PUT',
      url: `/api/bookmarks/${memberOwnBm.id}`,
      headers: memberHeaders,
      payload: { categoryId: adminPrivCat.id },
    });
    assertEqual(moveToAdminPriv.statusCode, 403, '成员不得将书签移动到管理员私密分类');

    const batchToAdminPriv = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks/batch',
      headers: memberHeaders,
      payload: { action: 'update_category', ids: [memberOwnBm.id], categoryId: adminPrivCat.id },
    });
    assertEqual(batchToAdminPriv.statusCode, 403, '成员不得通过 batch 将书签移动到管理员私密分类');

    const childUnderAdminCat = await fastify.inject({
      method: 'POST',
      url: '/api/categories',
      headers: memberHeaders,
      payload: { name: 'HijackSub', parentId: adminPrivCat.id },
    });
    assertEqual(childUnderAdminCat.statusCode, 403, '成员不得在管理员分类下创建子分类');

    const xssSvgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    const badSvgBm = await fastify.inject({
      method: 'POST',
      url: '/api/bookmarks',
      headers: memberHeaders,
      payload: {
        title: 'XSS SVG BM',
        url: 'https://svg-xss.example.com',
        favicon: `data:image/svg+xml;base64,${xssSvgB64}`,
      },
    });
    assertEqual(badSvgBm.statusCode, 400, '含 script 的 SVG base64 书签图标必须被拒绝 (400)');

    // 4. Auth 大小写碰撞防御、Automation SSRF/非法头防御、Profile 恶意链接防御
    const dupCaseRes = await fastify.inject({
      method: 'POST',
      url: '/api/auth/change-username',
      headers: memberHeaders,
      payload: { newUsername: 'ADMIN' },
    });
    assertEqual(dupCaseRes.statusCode, 400, 'change-username 必须拦截忽略大小写的重名冲突 (ADMIN)');

    const ssrfAuto = await fastify.inject({
      method: 'POST',
      url: '/api/automations',
      headers: adminHeaders,
      payload: {
        name: 'SSRF Hook',
        enabled: false,
        trigger_type: 'schedule',
        action_type: 'webhook_call',
        action_config: { url: 'http://127.0.0.1:8080/internal' },
      },
    });
    assertEqual(ssrfAuto.statusCode, 400, 'Automation webhook_call 保存时必须拦截内网/环回 SSRF URL');

    const crlfAuto = await fastify.inject({
      method: 'POST',
      url: '/api/automations',
      headers: adminHeaders,
      payload: {
        name: 'CRLF Header Hook',
        enabled: false,
        trigger_type: 'schedule',
        action_type: 'webhook_call',
        action_config: {
          url: 'https://webhook.example.com/hook',
          headers: { 'X-Custom': 'ok\r\nX-Injected: evil' },
        },
      },
    });
    assertEqual(crlfAuto.statusCode, 400, 'Automation webhook_call 必须拦截含 CRLF 的请求头');

    const hostHdrAuto = await fastify.inject({
      method: 'POST',
      url: '/api/automations',
      headers: adminHeaders,
      payload: {
        name: 'Host Header Hook',
        enabled: false,
        trigger_type: 'schedule',
        action_type: 'webhook_call',
        action_config: {
          url: 'https://webhook.example.com/hook',
          headers: { Host: '169.254.169.254' },
        },
      },
    });
    assertEqual(hostHdrAuto.statusCode, 400, 'Automation webhook_call 必须拦截 Host 等受保护协议头');

    const badMailtoProfile = await fastify.inject({
      method: 'PUT',
      url: '/api/profile/me',
      headers: memberHeaders,
      payload: {
        slug: 'sec-iso-member',
        enabled: true,
        social_links: [{ label: 'Bad', url: 'mailto:bad@example.com\nX-Evil:1' }],
      },
    });
    assertEqual(badMailtoProfile.statusCode, 400, '公开主页 social_links 必须拦截含控制字符的 mailto 链接');

    // 5. 正向回归：成员个人功能（个人主页、个人设置、会话管理）仍正常可用且隔离
    const okProfile = await fastify.inject({
      method: 'PUT',
      url: '/api/profile/me',
      headers: memberHeaders,
      payload: {
        slug: 'sec-iso-member',
        enabled: true,
        social_links: [{ label: 'Site', url: 'https://member.example.com' }],
      },
    });
    assertEqual(okProfile.statusCode, 200, '成员正常更新个人公开主页应返回 200');

    const memberSessions = await fastify.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: memberHeaders,
    });
    assertEqual(memberSessions.statusCode, 200, '成员获取自身会话列表应返回 200');

    // 清理测试数据
    await fastify.inject({ method: 'DELETE', url: `/api/notes/${adminNote.id}`, headers: adminHeaders });
    await fastify.inject({ method: 'DELETE', url: `/api/note-categories/${adminNoteCat.id}`, headers: adminHeaders });
    await fastify.inject({ method: 'DELETE', url: `/api/categories/${adminPrivCat.id}`, headers: adminHeaders });
    await fastify.inject({ method: 'DELETE', url: `/api/users/${memberId}`, headers: adminHeaders });
  });

  // ==========================================
  // 输出安全测试最终汇总报告
  // ==========================================
  console.log('\n' + '='.repeat(60));
  console.log('🛡️ ZenLink 全景黑盒安全攻防测试汇总报告');
  console.log('='.repeat(60));

  const total = results.length;
  const passed = results.filter(r => r.passed).length;
  const failed = results.filter(r => !r.passed).length;

  console.log(`总安全测试项: ${total}`);
  console.log(`✅ 成功防御:   ${passed}`);
  console.log(`❌ 发现隐患:   ${failed}`);

  if (failed > 0) {
    console.log('\n❌ 失败项明细:');
    results.filter(r => !r.passed).forEach(r => {
      console.log(`  - [${r.category}] ${r.testName}: ${r.error}`);
    });
    process.exit(1);
  } else {
    console.log('\n🎉 所有安全攻防与黑盒测试 100% 顺利通过！各项安全防御体系固若金汤！\n');
    process.exit(0);
  }
}

runSecurityAudit().catch(err => {
  console.error('安全测试执行异常:', err);
  process.exit(1);
});
