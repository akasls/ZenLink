import { isGuestMode } from '@/utils/guest-storage';

export interface ApiUploadProgressEvent {
  loaded: number;
  total?: number;
}

export interface ApiRequestConfig {
  url?: string;
  method?: string;
  baseURL?: string;
  params?: Record<string, any>;
  data?: any;
  headers?: Record<string, string | undefined>;
  timeout?: number;
  signal?: AbortSignal;
  responseType?: 'json' | 'text' | 'blob' | 'arraybuffer';
  onUploadProgress?: (ev: ApiUploadProgressEvent) => void;
}

export interface ApiResponse<T = any> {
  data: T;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  config: ApiRequestConfig;
}

export interface ApiError<T = any> extends Error {
  code?: string;
  status?: number;
  config?: ApiRequestConfig;
  response?: ApiResponse<T>;
  isAxiosError: boolean;
}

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

const DEFAULT_BASE_URL = '/api';
const DEFAULT_TIMEOUT_MS = 15000;

function safeStorageGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {}
}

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

function createApiError<T = any>(
  message: string,
  opts: {
    name?: string;
    code?: string;
    config?: ApiRequestConfig;
    response?: ApiResponse<T>;
  } = {}
): ApiError<T> {
  const err = new Error(message) as ApiError<T>;
  err.name = opts.name || 'ApiError';
  if (opts.code) err.code = opts.code;
  if (opts.config) err.config = opts.config;
  if (opts.response) {
    err.response = opts.response;
    err.status = opts.response.status;
  }
  err.isAxiosError = true;
  return err;
}

function getHeaderKey(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(headers).find((k) => k.toLowerCase() === lower);
}

function deleteHeader(headers: Record<string, string>, name: string): void {
  const lower = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) {
      delete headers[k];
    }
  }
}

function normalizeHeaders(input?: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined && v !== null) {
      out[k] = String(v);
    }
  }
  return out;
}

function serializeParams(params?: Record<string, any>): string {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item !== undefined && item !== null) sp.append(k, String(item));
      }
    } else {
      sp.append(k, String(v));
    }
  }
  return sp.toString();
}

function buildRequestUrl(rawUrl: string, baseURL: string, params?: Record<string, any>): string {
  let fullUrl: string;
  if (/^https?:\/\//i.test(rawUrl)) {
    fullUrl = rawUrl;
  } else {
    const base = baseURL.replace(/\/+$/, '');
    const path = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    fullUrl = `${base}${path}`;
  }
  const qs = serializeParams(params);
  if (!qs) return fullUrl;
  const hashIdx = fullUrl.indexOf('#');
  const hash = hashIdx >= 0 ? fullUrl.slice(hashIdx) : '';
  const basePart = hashIdx >= 0 ? fullUrl.slice(0, hashIdx) : fullUrl;
  const sep = basePart.includes('?') ? (basePart.endsWith('?') || basePart.endsWith('&') ? '' : '&') : '?';
  return `${basePart}${sep}${qs}${hash}`;
}

function isFormDataBody(data: unknown): boolean {
  return typeof FormData !== 'undefined' && data instanceof FormData;
}

function isRawBinaryOrTextBody(data: unknown): boolean {
  if (typeof data === 'string') return true;
  if (typeof Blob !== 'undefined' && data instanceof Blob) return true;
  if (typeof ArrayBuffer !== 'undefined' && (data instanceof ArrayBuffer || ArrayBuffer.isView(data))) return true;
  if (typeof URLSearchParams !== 'undefined' && data instanceof URLSearchParams) return true;
  return false;
}

function prepareBodyAndHeaders(
  method: string,
  data: unknown,
  headers: Record<string, string>
): BodyInit | undefined {
  if (data === undefined || method === 'GET' || method === 'HEAD') {
    if (isFormDataBody(data)) deleteHeader(headers, 'Content-Type');
    return undefined;
  }
  if (isFormDataBody(data)) {
    // CRITICAL: 让浏览器自动生成 multipart/form-data; boundary=...，绝不能手动覆盖 Content-Type
    deleteHeader(headers, 'Content-Type');
    return data as FormData;
  }
  if (isRawBinaryOrTextBody(data)) {
    return data as BodyInit;
  }
  if (!getHeaderKey(headers, 'Content-Type')) {
    headers['Content-Type'] = 'application/json';
  }
  return JSON.stringify(data);
}

function parseJsonOrText(rawText: string, contentType: string): any {
  if (!rawText) return '';
  const trimmed = rawText.trim();
  const looksJson =
    contentType.toLowerCase().includes('application/json') ||
    contentType.toLowerCase().includes('+json') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[');
  if (looksJson) {
    try {
      return JSON.parse(rawText);
    } catch {
      return rawText;
    }
  }
  return rawText;
}

function headersToObject(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

function parseXhrHeaders(rawHeaders: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawHeaders) return out;
  for (const line of rawHeaders.trim().split(/[\r\n]+/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    out[key] = out[key] ? `${out[key]}, ${val}` : val;
  }
  return out;
}

// 全局 GET 并发去重：同一时刻对相同 URL+参数 的并发 GET 请求共享 1 次网络 RTT
const inFlightGets = new Map<string, Promise<any>>();
let authEpoch = 0;

export function clearInFlightGets(): void {
  authEpoch += 1;
  inFlightGets.clear();
}

function handleUnauthorizedIfNeeded(
  status: number,
  headers: Record<string, string>,
  rawUrl: string
): void {
  const hasAuthHeader = Boolean(getHeaderKey(headers, 'Authorization'));
  if (status === 401 && hasAuthHeader && !isNonSession401(rawUrl)) {
    safeStorageRemove('zenlink_token');
    safeStorageRemove('zenlink_user');
    clearInFlightGets();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('zenlink:unauthorized'));
    }
  }
}

function buildGetDedupeKey(url: string, config?: ApiRequestConfig): string | null {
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

function executeWithXhr<T>(
  method: string,
  fullUrl: string,
  headers: Record<string, string>,
  body: BodyInit | undefined,
  timeoutMs: number,
  mergedConfig: ApiRequestConfig,
  rawUrl: string
): Promise<ApiResponse<T>> {
  return new Promise<ApiResponse<T>>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, fullUrl, true);
    xhr.withCredentials = false;
    if (timeoutMs > 0) xhr.timeout = timeoutMs;

    if (mergedConfig.responseType === 'blob') {
      xhr.responseType = 'blob';
    } else if (mergedConfig.responseType === 'arraybuffer') {
      xhr.responseType = 'arraybuffer';
    } else {
      xhr.responseType = 'text';
    }

    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }

    const cleanupSignal = () => {
      mergedConfig.signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      xhr.abort();
      cleanupSignal();
      reject(createApiError('canceled', { name: 'AbortError', code: 'ERR_CANCELED', config: mergedConfig }));
    };

    if (mergedConfig.signal) {
      if (mergedConfig.signal.aborted) {
        reject(createApiError('canceled', { name: 'AbortError', code: 'ERR_CANCELED', config: mergedConfig }));
        return;
      }
      mergedConfig.signal.addEventListener('abort', onAbort, { once: true });
    }

    if (typeof mergedConfig.onUploadProgress === 'function' && xhr.upload) {
      xhr.upload.onprogress = (ev) => {
        mergedConfig.onUploadProgress?.({
          loaded: ev.loaded,
          total: ev.lengthComputable ? ev.total : undefined,
        });
      };
    }

    xhr.onload = () => {
      cleanupSignal();
      const respHeaders = parseXhrHeaders(xhr.getAllResponseHeaders());
      const contentType = respHeaders['content-type'] || '';
      let data: any;
      if (mergedConfig.responseType === 'blob' || mergedConfig.responseType === 'arraybuffer') {
        data = xhr.response;
      } else if (mergedConfig.responseType === 'text') {
        data = xhr.responseText;
      } else {
        data = xhr.status === 204 ? '' : parseJsonOrText(xhr.responseText, contentType);
      }

      const response: ApiResponse<T> = {
        data,
        status: xhr.status,
        statusText: xhr.statusText || '',
        headers: respHeaders,
        config: mergedConfig,
      };

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(response);
        return;
      }

      handleUnauthorizedIfNeeded(xhr.status, headers, rawUrl);
      reject(
        createApiError(`Request failed with status code ${xhr.status}`, {
          code: xhr.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
          config: mergedConfig,
          response,
        })
      );
    };

    xhr.onerror = () => {
      cleanupSignal();
      reject(createApiError('Network Error', { code: 'ERR_NETWORK', config: mergedConfig }));
    };

    xhr.ontimeout = () => {
      cleanupSignal();
      reject(
        createApiError(`timeout of ${timeoutMs}ms exceeded`, {
          name: 'TimeoutError',
          code: 'ECONNABORTED',
          config: mergedConfig,
        })
      );
    };

    xhr.send(body as XMLHttpRequestBodyInit | null | undefined);
  });
}

async function executeRequest<T = any>(config: ApiRequestConfig): Promise<ApiResponse<T>> {
  const method = String(config.method || 'GET').toUpperCase();
  const rawUrl = String(config.url || '');
  const baseURL = config.baseURL ?? DEFAULT_BASE_URL;
  const timeoutMs = config.timeout ?? DEFAULT_TIMEOUT_MS;
  const headers = normalizeHeaders(config.headers);

  // 自动附加 JWT Token（不覆盖调用方显式传入的 Authorization）
  if (!getHeaderKey(headers, 'Authorization')) {
    const token = safeStorageGet('zenlink_token');
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const mergedConfig: ApiRequestConfig = {
    ...config,
    method,
    url: rawUrl,
    baseURL,
    timeout: timeoutMs,
    headers,
  };

  const fullUrl = buildRequestUrl(rawUrl, baseURL, config.params);
  const body = prepareBodyAndHeaders(method, config.data, headers);

  // 带上传进度回调时使用轻量 XHR 分支
  if (typeof config.onUploadProgress === 'function' && typeof XMLHttpRequest !== 'undefined') {
    return executeWithXhr<T>(method, fullUrl, headers, body, timeoutMs, mergedConfig, rawUrl);
  }

  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const onCallerAbort = () => controller.abort();
  if (config.signal) {
    if (config.signal.aborted) {
      throw createApiError('canceled', { name: 'AbortError', code: 'ERR_CANCELED', config: mergedConfig });
    }
    config.signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  try {
    const res = await fetch(fullUrl, {
      method,
      headers,
      body,
      signal: controller.signal,
      credentials: 'same-origin',
    });

    const respHeaders = headersToObject(res.headers);
    const contentType = respHeaders['content-type'] || '';
    let data: any;
    if (res.status === 204) {
      data = '';
    } else if (config.responseType === 'blob') {
      data = await res.blob();
    } else if (config.responseType === 'arraybuffer') {
      data = await res.arrayBuffer();
    } else if (config.responseType === 'text') {
      data = await res.text();
    } else {
      const rawText = await res.text();
      data = parseJsonOrText(rawText, contentType);
    }

    const response: ApiResponse<T> = {
      data,
      status: res.status,
      statusText: res.statusText || '',
      headers: respHeaders,
      config: mergedConfig,
    };

    if (res.ok) {
      return response;
    }

    handleUnauthorizedIfNeeded(res.status, headers, rawUrl);
    throw createApiError(`Request failed with status code ${res.status}`, {
      code: res.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
      config: mergedConfig,
      response,
    });
  } catch (err: any) {
    if (err?.isAxiosError) throw err;
    if (timedOut) {
      throw createApiError(`timeout of ${timeoutMs}ms exceeded`, {
        name: 'TimeoutError',
        code: 'ECONNABORTED',
        config: mergedConfig,
      });
    }
    if (config.signal?.aborted || err?.name === 'AbortError') {
      throw createApiError('canceled', { name: 'AbortError', code: 'ERR_CANCELED', config: mergedConfig });
    }
    throw createApiError(err?.message || 'Network Error', {
      code: 'ERR_NETWORK',
      config: mergedConfig,
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
    config.signal?.removeEventListener('abort', onCallerAbort);
  }
}

export const api = {
  request<T = any>(config: ApiRequestConfig): Promise<ApiResponse<T>> {
    return executeRequest<T>(config);
  },

  get<T = any>(url: string, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    const key = buildGetDedupeKey(url, config);
    const run = () => executeRequest<T>({ ...config, url, method: 'GET' });
    if (!key) return run();
    const existing = inFlightGets.get(key);
    if (existing) return existing;
    const promise = run().finally(() => {
      if (inFlightGets.get(key) === promise) {
        inFlightGets.delete(key);
      }
    });
    inFlightGets.set(key, promise);
    return promise;
  },

  delete<T = any>(url: string, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    return executeRequest<T>({ ...config, url, method: 'DELETE' });
  },

  post<T = any>(url: string, data?: any, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    return executeRequest<T>({ ...config, url, data, method: 'POST' });
  },

  put<T = any>(url: string, data?: any, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    return executeRequest<T>({ ...config, url, data, method: 'PUT' });
  },

  patch<T = any>(url: string, data?: any, config?: ApiRequestConfig): Promise<ApiResponse<T>> {
    return executeRequest<T>({ ...config, url, data, method: 'PATCH' });
  },
};

export default api;
