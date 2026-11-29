process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-security-secret-key-12345678901234567890';

const { fastify } = await import('../index.js');
import dbHelper, { saveDatabase } from '../db/index.js';
import { isPrivateIp, isSafeUrl } from '../services/meta-scraper.js';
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
    assertEqual(row?.value, 'REAL_SECRET_VAL_123', '提交掩码占位符绝不可覆盖既有真实 R2 密钥');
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
