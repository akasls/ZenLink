import axios from 'axios';
import { isGuestMode } from '@/utils/guest-storage';

export function withGuestFallback<T extends Record<string, any>>(remote: T, guest: Record<string, any>): T {
  return new Proxy(remote, {
    get(target, prop, receiver) {
      if (isGuestMode() && typeof prop === 'string' && typeof guest[prop] === 'function') {
        return (...args: any[]) => guest[prop](...args);
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
});

function safeStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {}
}

// 请求拦截器：自动附加 JWT Token
api.interceptors.request.use((config) => {
  const token = safeStorageGet('zenlink_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// 这些端点返回的 401 代表业务二次密码/分享码错误，并非管理员登录会话失效，严禁误清空登录态
const NON_SESSION_401_PATTERNS = [
  /^\/?auth\/login(?:\?|$)/,
  /^\/?auth\/totp\/disable(?:\?|$)/,
  /^\/?auth\/telegram\/poll(?:\?|$)/,
  /^\/?shares\/[^/]+\/verify(?:\?|$)/,
  /^\/?clipboard\/public\/[^/]+\/verify(?:\?|$)/,
  /^\/?openlist\/share\/[^/]+\/(?:verify|list|preview-text)(?:\?|$)/,
];

function isNonSession401(rawUrl: unknown): boolean {
  const url = String(rawUrl || '').replace(/^\/api\//, '/');
  return NON_SESSION_401_PATTERNS.some((re) => re.test(url));
}

// 响应拦截器：处理 401 未授权（仅在身份令牌真正失效时同步清空登录态）
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (
      error.response?.status === 401 &&
      error.config?.headers?.Authorization &&
      !isNonSession401(error.config?.url)
    ) {
      safeStorageRemove('zenlink_token');
      safeStorageRemove('zenlink_user');
      clearInFlightGets();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('zenlink:unauthorized'));
      }
    }
    return Promise.reject(error);
  }
);

// 全局 GET 并发去重：同一时刻对相同 URL+参数 的并发 GET 请求共享 1 次网络 RTT
const inFlightGets = new Map<string, Promise<any>>();
const rawApiGet = api.get.bind(api);
let authEpoch = 0;

export function clearInFlightGets(): void {
  authEpoch += 1;
  inFlightGets.clear();
}

function buildGetDedupeKey(url: string, config?: any): string | null {
  if (config?.signal || config?.responseType || config?.headers?.['X-No-Dedupe']) {
    return null;
  }
  const token = safeStorageGet('zenlink_token') || '';
  const authSig = token ? `1:${token.slice(-12)}` : '0';
  let paramsKey = '';
  if (config?.params) {
    try {
      const entries = Object.entries(config.params)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b));
      paramsKey = JSON.stringify(entries);
    } catch {
      return null;
    }
  }
  return `${authEpoch}:${authSig}:${url}:${paramsKey}`;
}

api.get = ((url: string, config?: any) => {
  const key = buildGetDedupeKey(url, config);
  if (!key) return rawApiGet(url, config);
  const existing = inFlightGets.get(key);
  if (existing) return existing;
  const promise = rawApiGet(url, config).finally(() => {
    if (inFlightGets.get(key) === promise) {
      inFlightGets.delete(key);
    }
  });
  inFlightGets.set(key, promise);
  return promise;
}) as typeof api.get;

export default api;
export { api };
