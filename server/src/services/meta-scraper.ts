import * as cheerio from 'cheerio';
import net from 'net';
import dns from 'dns/promises';
import { Agent, ProxyAgent } from 'undici';

export interface SiteMeta {
  title: string;
  description: string;
  favicon: string;
}

/**
 * 将 IPv6 字符串展开为 8 个 16 位整数数组，失败返回 null
 */
function parseIPv6Groups(ip: string): number[] | null {
  let clean = ip.toLowerCase().trim();
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);

  // 处理末尾嵌入的点分十进制 IPv4 (例如 ::ffff:127.0.0.1)
  if (clean.includes('.')) {
    const lastColon = clean.lastIndexOf(':');
    if (lastColon === -1) return null;
    const v4Part = clean.slice(lastColon + 1);
    if (net.isIP(v4Part) !== 4) return null;
    const octets = v4Part.split('.').map(Number);
    const hex1 = ((octets[0] << 8) | octets[1]).toString(16);
    const hex2 = ((octets[2] << 8) | octets[3]).toString(16);
    clean = clean.slice(0, lastColon + 1) + hex1 + ':' + hex2;
  }

  const doubleColonParts = clean.split('::');
  if (doubleColonParts.length > 2) return null;

  let groups: string[] = [];
  if (doubleColonParts.length === 2) {
    const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
    const right = doubleColonParts[1] ? doubleColonParts[1].split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    groups = clean.split(':');
  }

  if (groups.length !== 8) return null;
  const nums: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

/**
 * 校验 IP 是否属于受保护的私有网段、本地环回、云厂商元数据接口及保留地址
 */
export function isPrivateIp(ip: string): boolean {
  const cleanIp = ip.split('%')[0].trim();
  const ipType = net.isIP(cleanIp);
  if (ipType === 4) {
    const parts = cleanIp.split('.').map(Number);
    if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 127 || a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && parts[2] === 100) return true;
    if (a === 203 && b === 0 && parts[2] === 113) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  } else if (ipType === 6) {
    const groups = parseIPv6Groups(cleanIp);
    if (!groups) return true;

    const allZeroExceptLast = groups.slice(0, 7).every(g => g === 0);
    // :: (unspecified) and ::1 (loopback)
    if (allZeroExceptLast && (groups[7] === 0 || groups[7] === 1)) return true;
    // IPv4-compatible ::/96
    if (groups.slice(0, 6).every(g => g === 0)) {
      const v4 = [
        (groups[6] >> 8) & 0xff,
        groups[6] & 0xff,
        (groups[7] >> 8) & 0xff,
        groups[7] & 0xff,
      ].join('.');
      return isPrivateIp(v4);
    }
    // IPv4-mapped ::ffff:0:0/96
    if (groups.slice(0, 5).every(g => g === 0) && groups[5] === 0xffff) {
      const v4 = [
        (groups[6] >> 8) & 0xff,
        groups[6] & 0xff,
        (groups[7] >> 8) & 0xff,
        groups[7] & 0xff,
      ].join('.');
      return isPrivateIp(v4);
    }
    // IPv4-translated ::ffff:0:0:0/96 (RFC 2765)
    if (groups.slice(0, 4).every(g => g === 0) && groups[4] === 0xffff && groups[5] === 0) {
      const v4 = [
        (groups[6] >> 8) & 0xff,
        groups[6] & 0xff,
        (groups[7] >> 8) & 0xff,
        groups[7] & 0xff,
      ].join('.');
      return isPrivateIp(v4);
    }
    // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64)
    if (groups[0] === 0x0064 && groups[1] === 0xff9b) return true;
    // 100::/64 (Discard-only)
    if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true;
    // 2001::/32 (Teredo) & 2001:db8::/32 (Documentation)
    if (groups[0] === 0x2001 && (groups[1] === 0 || groups[1] === 0x0db8)) return true;
    // 2002::/16 (6to4) -> check embedded IPv4
    if (groups[0] === 0x2002) {
      const v4 = [
        (groups[1] >> 8) & 0xff,
        groups[1] & 0xff,
        (groups[2] >> 8) & 0xff,
        groups[2] & 0xff,
      ].join('.');
      if (isPrivateIp(v4)) return true;
    }
    // ULA fc00::/7
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    // Link-Local fe80::/10 & Site-Local fec0::/10
    if ((groups[0] & 0xffc0) === 0xfe80 || (groups[0] & 0xffc0) === 0xfec0) return true;
    // Multicast ff00::/8
    if ((groups[0] & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

const FORBIDDEN_HOSTNAMES = new Set([
  'localhost',
  'instance-data',
  'metadata',
  'metadata.google.internal',
]);

const FORBIDDEN_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.arpa',
  '.invalid',
  '.svc',
];

export function isForbiddenHostname(hostname: string): boolean {
  if (!hostname) return true;
  if (/[\x00-\x20\x7f]/.test(hostname)) return true;
  // 剥离末尾 FQDN 根点号（防范 localhost. / metadata.google.internal. 绕过）
  const h = hostname.toLowerCase().trim().replace(/\.+$/, '');
  if (!h) return true;
  if (FORBIDDEN_HOSTNAMES.has(h)) return true;
  for (const suffix of FORBIDDEN_SUFFIXES) {
    if (h.endsWith(suffix)) return true;
  }
  return false;
}

/**
 * 深度 SSRF 防御（异步 DNS 校验）：严格解析实际 IP 记录，抵御 DNS Rebinding 与私网映射
 */
export async function isSafeUrlAsync(targetUrl: string): Promise<boolean> {
  if (!targetUrl || typeof targetUrl !== 'string' || /[\x00-\x1f\x7f]/.test(targetUrl)) return false;
  try {
    const parsed = new URL(targetUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;

    let hostname = parsed.hostname.toLowerCase();
    if (hostname.startsWith('[') && hostname.endsWith(']')) {
      hostname = hostname.slice(1, -1);
    }
    hostname = hostname.replace(/\.+$/, '');

    if (!hostname || isForbiddenHostname(hostname)) {
      return false;
    }

    // 2. 直接 IP 地址检测
    if (net.isIP(hostname)) {
      return !isPrivateIp(hostname);
    }

    // 3. 解析真实 DNS A/AAAA 记录，彻底抵御 DNS Rebinding
    try {
      const addresses = await dns.lookup(hostname, { all: true });
      if (!addresses || addresses.length === 0) return false;
      for (const addr of addresses) {
        if (isPrivateIp(addr.address)) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

/**
 * 同步基础 URL 安全检查（快速初筛）
 */
export function isSafeUrl(targetUrl: string): boolean {
  if (!targetUrl || typeof targetUrl !== 'string' || /[\x00-\x1f\x7f]/.test(targetUrl)) return false;
  try {
    const parsed = new URL(targetUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;

    let hostname = parsed.hostname.toLowerCase();
    if (hostname.startsWith('[') && hostname.endsWith(']')) {
      hostname = hostname.slice(1, -1);
    }
    hostname = hostname.replace(/\.+$/, '');

    if (!hostname || isForbiddenHostname(hostname)) {
      return false;
    }
    if (net.isIP(hostname)) {
      return !isPrivateIp(hostname);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 流式按字节截断读取响应文本（默认上限 512KB），杜绝超大 HTML 响应导致的 OOM 内存炸弹
 */
export async function getBoundedResponseText(response: Response, maxSize = 512 * 1024): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    const buf = Buffer.from(text, 'utf8');
    return buf.byteLength > maxSize ? buf.subarray(0, maxSize).toString('utf8') : text;
  }

  const decoder = new TextDecoder('utf-8');
  let result = '';
  let bytesRead = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        result += decoder.decode();
        break;
      }
      bytesRead += value.byteLength;
      if (bytesRead > maxSize) {
        const remaining = Math.max(0, maxSize - (bytesRead - value.byteLength));
        if (remaining > 0) {
          result += decoder.decode(value.slice(0, remaining), { stream: false });
        } else {
          result += decoder.decode();
        }
        try { await reader.cancel(); } catch {}
        break;
      }
      result += decoder.decode(value, { stream: true });
    }
  } catch {
    // 捕获可能产生的 stream 中断
  } finally {
    try { reader.releaseLock(); } catch {}
  }

  return result;
}

/**
 * 流式按字节截断读取二进制响应（默认上限 2MB），防止超大响应导致 OOM 内存炸弹
 */
export async function getBoundedResponseBuffer(response: Response, maxSize = 2 * 1024 * 1024): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > maxSize) {
    try { await response.body?.cancel(); } catch {}
    throw new Error(`Response too large (${contentLength} bytes)`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxSize) {
      throw new Error(`Response too large (${ab.byteLength} bytes)`);
    }
    return Buffer.from(ab);
  }

  const chunks: Buffer[] = [];
  let bytesRead = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > maxSize) {
        try { await reader.cancel(); } catch {}
        throw new Error(`Response exceeded max size (${maxSize} bytes)`);
      }
      chunks.push(Buffer.from(value));
    }
  } catch (err) {
    try { await reader.cancel(); } catch {}
    throw err;
  }

  return Buffer.concat(chunks);
}

/**
 * 跨源重定向时剥离敏感认证头（防止 AI API Key / Cookie 随 302 跳转泄露至第三方）
 */
function stripSensitiveHeaders(headers: RequestInit['headers'] | undefined): RequestInit['headers'] | undefined {
  if (!headers) return undefined;
  const h = new Headers(headers);
  h.delete('authorization');
  h.delete('proxy-authorization');
  h.delete('cookie');
  h.delete('x-api-key');
  h.delete('api-key');
  h.delete('x-goog-api-key');
  h.delete('x-auth-token');
  h.delete('token');
  h.delete('secret');
  h.delete('x-token');
  h.delete('x-secret');
  return h;
}

/**
 * 读取运维通过环境变量显式配置的出站代理（遵循 NO_PROXY），仅在通过 SSRF 校验后使用
 */
function getConfiguredProxyUrl(target: URL): { url: string; isSocks: boolean } | null {
  const noProxyRaw = process.env.NO_PROXY || process.env.no_proxy || '';
  if (noProxyRaw.trim()) {
    const host = target.hostname.toLowerCase();
    const rules = noProxyRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const rule of rules) {
      if (rule === '*') return null;
      const cleanRule = rule.startsWith('.') ? rule.slice(1) : rule;
      if (host === cleanRule || host.endsWith(`.${cleanRule}`)) return null;
    }
  }
  const raw =
    target.protocol === 'https:'
      ? process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy || process.env.HTTP_PROXY || process.env.http_proxy
      : process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy;
  if (!raw || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return { url: u.toString(), isSocks: false };
    }
    if (['socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(u.protocol)) {
      return { url: u.toString(), isSocks: true };
    }
  } catch {}
  return null;
}

export interface SafeFetchOptions extends RequestInit {
  /** 强制直连（忽略环境变量代理，仍执行完整 DNS/私网 IP SSRF 防护），适合国内直连 CDN 避免被海外代理 403 */
  direct?: boolean;
  /** 可选协议白名单（如 ['https:'] 防止重定向降级至 HTTP） */
  allowedProtocols?: Array<'http:' | 'https:'>;
}

/**
 * 安全的 HTTP 抓取客户端：严格锁定解析后的 IP（防止 TOCTOU DNS Rebinding）并限制逐跳校验
 */
export async function safeFetch(url: string, options: SafeFetchOptions = {}, maxRedirects = 3): Promise<Response> {
  let currentUrl = url;
  const { direct = false, allowedProtocols, ...restOptions } = options;
  const protocolAllowlist = allowedProtocols?.length ? allowedProtocols : ['http:', 'https:'];
  let currentOptions: RequestInit = { ...restOptions };
  let redirectCount = 0;

  while (redirectCount <= maxRedirects) {
    if (/[\x00-\x1f\x7f]/.test(currentUrl)) {
      throw new Error('SSRF Blocked: control characters in URL');
    }
    const parsed = new URL(currentUrl);
    if (!protocolAllowlist.includes(parsed.protocol as 'http:' | 'https:')) {
      throw new Error(`Invalid protocol: ${parsed.protocol}`);
    }

    let hostname = parsed.hostname.toLowerCase();
    if (hostname.startsWith('[') && hostname.endsWith(']')) {
      hostname = hostname.slice(1, -1);
    }
    hostname = hostname.replace(/\.+$/, '');

    if (!hostname || isForbiddenHostname(hostname)) {
      throw new Error(`SSRF Blocked: forbidden hostname ${hostname}`);
    }

    const proxyCfg = direct ? null : getConfiguredProxyUrl(parsed);
    const directIpFamily = net.isIP(hostname);
    let addresses: { address: string; family: number }[] = [];
    if (directIpFamily) {
      if (isPrivateIp(hostname)) {
        throw new Error(`SSRF Blocked: forbidden private IP ${hostname}`);
      }
      addresses = [{ address: hostname, family: directIpFamily }];
    } else if (!proxyCfg) {
      // 无代理直连时严格解析 DNS 并逐一校验所有解析得到的 IP
      addresses = await dns.lookup(hostname, { all: true });
      if (!addresses || addresses.length === 0) {
        throw new Error(`SSRF Blocked: DNS resolution failed for ${hostname}`);
      }

      for (const addr of addresses) {
        if (isPrivateIp(addr.address)) {
          throw new Error(`SSRF Blocked: ${hostname} resolved to private IP ${addr.address}`);
        }
      }
    } else {
      // 启用出站代理时同样预解析 DNS，阻断任何指向私有/环回/云元数据网段的域名（如 nip.io / 重绑定域名）
      try {
        const resolved = await dns.lookup(hostname, { all: true });
        for (const addr of resolved) {
          if (isPrivateIp(addr.address)) {
            throw new Error(`SSRF Blocked: ${hostname} resolved to private IP ${addr.address}`);
          }
        }
      } catch (dnsErr: any) {
        if (String(dnsErr?.message || '').startsWith('SSRF Blocked:')) {
          throw dnsErr;
        }
        // 本地无法解析的纯外网域名交由出站代理继续解析
      }
    }

    let res: Response;
    if (proxyCfg?.isSocks) {
      // SOCKS 代理已通过协议/主机名/直接 IP SSRF 校验，交由 Node 原生代理栈发包
      res = await (globalThis.fetch as any)(currentUrl, {
        ...currentOptions,
        redirect: 'manual',
      });
    } else {
      // 锁定已验证通过的公网 IP 列表（IPv4 优先，兼顾双栈环境稳定性），杜绝底层二次解析遭受 TOCTOU DNS Rebinding 逃逸
      const validatedAddresses = [...addresses]
        .map((a) => ({
          address: a.address,
          family: net.isIP(a.address) === 6 ? 6 : 4,
        }))
        .sort((a, b) => a.family - b.family);
      const primaryAddr = validatedAddresses[0];

      const dispatcher = proxyCfg
        ? new ProxyAgent(proxyCfg.url)
        : new Agent({
            keepAliveTimeout: 1000,
            keepAliveMaxTimeout: 1000,
            connect: {
              lookup: (_h, opt: any, cb: any) => {
                if (opt && opt.all) {
                  cb(null, validatedAddresses);
                } else {
                  cb(null, primaryAddr.address, primaryAddr.family);
                }
              },
            },
          });

      try {
        res = await (globalThis.fetch as any)(currentUrl, {
          ...currentOptions,
          redirect: 'manual',
          dispatcher,
        });
      } finally {
        // 优雅释放连接池（不中断正在进行的响应流）
        dispatcher.close().catch(() => {});
      }
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      try { await res.body?.cancel(); } catch {}
      if (!location) {
        return res;
      }
      if (/[\x00-\x1f\x7f]/.test(location)) {
        throw new Error('SSRF Blocked: invalid redirect location');
      }
      const nextUrl = new URL(location, currentUrl);
      // 跨源重定向时剥离 Authorization / Cookie 等敏感头
      if (nextUrl.origin !== parsed.origin && currentOptions.headers) {
        currentOptions = {
          ...currentOptions,
          headers: stripSensitiveHeaders(currentOptions.headers),
        };
      }
      // 303 跳转降级为 GET 并清除 body
      if (res.status === 303 && currentOptions.method && currentOptions.method.toUpperCase() !== 'GET') {
        currentOptions = { ...currentOptions, method: 'GET', body: undefined };
      }
      currentUrl = nextUrl.toString();
      redirectCount++;
      continue;
    }

    return res;
  }

  throw new Error('Too many redirects');
}

/**
 * 自动抓取网站元信息（标题、描述、图标）
 * 处理各种网页 meta 结构和图标路径 fallback
 */
export async function fetchSiteMeta(url: string): Promise<SiteMeta> {
  const result: SiteMeta = {
    title: '',
    description: '',
    favicon: '',
  };

  if (!isSafeUrl(url)) {
    return result;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const parsedUrl = new URL(url);
    const baseUrl = `${parsedUrl.protocol}//${parsedUrl.host}`;

    // safeFetch 已内置完整 DNS + IP 锁定校验，避免二次冗余解析；超时覆盖完整响应体读取
    const response = await safeFetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });

    if (!response.ok) {
      try { await response.body?.cancel(); } catch {}
      throw new Error(`HTTP ${response.status}`);
    }

    const html = await getBoundedResponseText(response);
    const $ = cheerio.load(html);

    // 1. 提取标题（优先级：og:title > twitter:title > <title>）
    result.title =
      $('meta[property="og:title"]').attr('content') ||
      $('meta[name="twitter:title"]').attr('content') ||
      $('title').text() ||
      '';
    result.title = result.title.trim().substring(0, 200);

    // 2. 提取描述（优先级：og:description > meta description > twitter:description）
    result.description =
      $('meta[property="og:description"]').attr('content') ||
      $('meta[name="description"]').attr('content') ||
      $('meta[name="twitter:description"]').attr('content') ||
      '';
    result.description = result.description.trim().substring(0, 500);

    // 3. 提取 Favicon（多种 fallback 策略）
    result.favicon = extractFavicon($, baseUrl);

  } catch (error) {
    console.warn(`抓取元信息失败 [${url}]:`, (error as Error).message);
  } finally {
    clearTimeout(timeout);
  }

  return result;
}

/**
 * 提取网站图标，按优先级尝试多种来源
 */
function extractFavicon($: cheerio.CheerioAPI, baseUrl: string): string {
  // 高清优先选择器列表（180px+ Apple Touch Icon / SVG / Android HD > 普通小图标）
  const selectors = [
    'link[rel="apple-touch-icon"]',
    'link[rel="apple-touch-icon-precomposed"]',
    'link[rel="icon"][type="image/svg+xml"]',
    'link[rel="icon"][sizes="192x192"]',
    'link[rel="icon"][sizes="180x180"]',
    'link[rel="icon"][sizes="128x128"]',
    'link[rel="icon"][sizes="96x96"]',
    'link[rel="icon"][sizes="64x64"]',
    'link[rel="icon"][sizes="32x32"]',
    'link[rel="icon"]',
    'link[rel="shortcut icon"]',
    'link[rel*="icon"]',
    'meta[property="og:image"]',
  ];

  for (const selector of selectors) {
    const el = $(selector).first();
    const href = el.attr('href') || el.attr('content');
    if (href && typeof href === 'string') {
      const resolved = resolveUrl(href.trim(), baseUrl);
      if (resolved && isSafeUrl(resolved)) {
        return resolved;
      }
    }
  }

  return '';
}

/**
 * 将相对路径安全解析为绝对 HTTP(S) URL（拒绝 javascript:/data:/私网地址）
 */
function resolveUrl(href: string, baseUrl: string): string {
  if (!href) return '';
  try {
    const parsed = new URL(href, baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * 检测链接连通性
 */
export async function checkUrlStatus(url: string): Promise<'online' | 'offline'> {
  if (!isSafeUrl(url)) {
    return 'offline';
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await safeFetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      headers: {
        'User-Agent': 'ZenLink-Bot/1.0',
      },
    });
    try { await response.body?.cancel(); } catch {}
    return response.ok ? 'online' : 'offline';
  } catch {
    return 'offline';
  } finally {
    clearTimeout(timeout);
  }
}
