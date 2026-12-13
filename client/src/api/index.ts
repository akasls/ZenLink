import axios from 'axios';
import {
  isGuestMode,
  guestNoteApi,
  guestNoteCategoryApi,
  guestRemindersApi,
  guestSnippetsApi,
} from '@/utils/guest-storage';

function withGuestFallback<T extends Record<string, any>>(remote: T, guest: Record<string, any>): T {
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

// 请求拦截器：自动附加 JWT Token
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('zenlink_token');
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
      localStorage.removeItem('zenlink_token');
      localStorage.removeItem('zenlink_user');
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

function buildGetDedupeKey(url: string, config?: any): string | null {
  if (config?.signal || config?.responseType || config?.headers?.['X-No-Dedupe']) {
    return null;
  }
  const hasAuth = Boolean(localStorage.getItem('zenlink_token'));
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
  return `${hasAuth ? '1' : '0'}:${url}:${paramsKey}`;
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

// ==================== Bootstrap 聚合初始化 API ====================

export interface BootstrapPayload {
  user: Record<string, any> | null;
  settings: Record<string, any>;
  categories: any[];
  bookmarks: any[];
}

let initialBootstrapPromise: Promise<BootstrapPayload | null> | null = null;
let initialBootstrapStartedAt = 0;

export const bootstrapApi = {
  get() {
    return api.get<BootstrapPayload>('/bootstrap');
  },
  /**
   * 首屏单次共享聚合请求（5 秒窗口内复用同一 Promise，将 settings + auth/me + categories + bookmarks 合并为 1 次 RTT）
   */
  getInitialShared(): Promise<BootstrapPayload | null> {
    const now = Date.now();
    if (!initialBootstrapPromise || now - initialBootstrapStartedAt > 5000) {
      initialBootstrapStartedAt = now;
      initialBootstrapPromise = api
        .get<BootstrapPayload>('/bootstrap')
        .then((res) => res.data || null)
        .catch(() => null);
    }
    return initialBootstrapPromise;
  },
};

// ==================== Auth API ====================

export type PreferredLoginMethod = 'password' | 'passkey' | 'telegram';

export interface AuthSecuritySettings {
  tg_login_enabled: boolean;
  tg_bot_commands_enabled: boolean;
  login_alert_enabled: boolean;
  temp_session_minutes: number;
  preferred_login_method: PreferredLoginMethod;
  tg_bot_configured: boolean;
  notify_any_configured: boolean;
}

export interface AuditLogItem {
  id: number;
  action: string;
  status: 'success' | 'failed' | 'blocked';
  actor: string;
  ip_address: string;
  device_name: string;
  detail: string;
  created_at: string;
}

export interface UserDeviceSession {
  id: string;
  loginMethod: 'password' | 'passkey' | 'telegram' | string;
  isTemporary: boolean;
  deviceName: string;
  userAgent: string;
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export const authApi = {
  login(data: { username: string; password: string; totpCode?: string; temporary?: boolean }) {
    return api.post('/auth/login', data);
  },
  getMe() {
    return api.get('/auth/me');
  },
  changePassword(data: { currentPassword: string; newPassword: string }) {
    return api.post('/auth/change-password', data);
  },
  changeUsername(data: { newUsername: string }) {
    return api.post('/auth/change-username', data);
  },
  setupTotp() {
    return api.post('/auth/totp/setup');
  },
  verifyTotp(code: string) {
    return api.post('/auth/totp/verify', { code });
  },
  disableTotp(password: string) {
    return api.post('/auth/totp/disable', { password });
  },
  getWebAuthnRegisterOptions() {
    return api.post('/auth/webauthn/register-options');
  },
  verifyWebAuthnRegister(data: any) {
    return api.post('/auth/webauthn/register-verify', data);
  },
  getWebAuthnLoginOptions() {
    return api.post('/auth/webauthn/login-options');
  },
  verifyWebAuthnLogin(data: any) {
    return api.post('/auth/webauthn/login-verify', data);
  },
  requestTelegramLogin(data: { username: string; temporary?: boolean }) {
    return api.post<{
      requestId: string;
      pollSecret: string;
      verifyCode: string;
      expiresIn: number;
      message: string;
    }>('/auth/telegram/request', data);
  },
  pollTelegramLogin(data: { requestId: string; pollSecret: string }) {
    return api.post<{
      status: 'pending' | 'approved' | 'rejected' | 'expired';
      remainingSeconds?: number;
      token?: string;
      user?: any;
      session?: any;
    }>('/auth/telegram/poll', data);
  },
  cancelTelegramLogin(data: { requestId: string; pollSecret: string }) {
    return api.post<{ success: boolean }>('/auth/telegram/cancel', data);
  },
  getSecuritySettings() {
    return api.get<{ settings: AuthSecuritySettings }>('/auth/security-settings');
  },
  saveSecuritySettings(data: {
    tg_login_enabled?: boolean;
    tg_bot_commands_enabled?: boolean;
    login_alert_enabled?: boolean;
    temp_session_minutes?: number;
    preferred_login_method?: PreferredLoginMethod;
  }) {
    return api.post<{ success: boolean; settings: AuthSecuritySettings }>('/auth/security-settings', data);
  },
  getAuditLogs(limit = 80) {
    return api.get<{ logs: AuditLogItem[] }>('/auth/audit-logs', { params: { limit } });
  },
  clearAuditLogs() {
    return api.delete<{ success: boolean }>('/auth/audit-logs');
  },
  getSessions() {
    return api.get<{ sessions: UserDeviceSession[]; currentSessionId: string | null }>('/auth/sessions');
  },
  revokeSession(id: string) {
    return api.delete<{ success: boolean; revokedCurrent: boolean }>(`/auth/sessions/${encodeURIComponent(id)}`);
  },
  revokeOtherSessions() {
    return api.post<{ success: boolean; revokedCount: number }>('/auth/sessions/revoke-others');
  },
  logout() {
    return api.post('/auth/logout');
  },
};

// ==================== Bookmarks API ====================

export const bookmarkApi = {
  getAll(params?: { categoryId?: number; search?: string; limit?: number; offset?: number }) {
    return api.get('/bookmarks', { params });
  },
  create(data: any) {
    return api.post('/bookmarks', data);
  },
  update(id: number, data: any) {
    return api.put(`/bookmarks/${id}`, data);
  },
  delete(id: number) {
    return api.delete(`/bookmarks/${id}`);
  },
  getTrash() {
    return api.get<{ bookmarks: any[] }>('/bookmarks/trash');
  },
  restore(id: number) {
    return api.post(`/bookmarks/${id}/restore`);
  },
  permanentDelete(id: number) {
    return api.delete(`/bookmarks/${id}/permanent`);
  },
  emptyTrash() {
    return api.delete('/bookmarks/trash');
  },
  fetchMeta(url: string) {
    return api.post('/bookmarks/fetch-meta', { url });
  },
  checkOne(id: number) {
    return api.post(`/bookmarks/${id}/check`);
  },
  checkAll() {
    return api.post('/bookmarks/check-all', {}, { timeout: 120000 });
  },
  getCheckSettings() {
    return api.get<{
      settings: { enabled: boolean; intervalDays: number; lastRunAt: string | null; offlineCount: number };
      checking: boolean;
    }>('/bookmarks/check-settings');
  },
  saveCheckSettings(data: { enabled?: boolean; intervalDays?: number }) {
    return api.post<{
      success: boolean;
      settings: { enabled: boolean; intervalDays: number; lastRunAt: string | null; offlineCount: number };
    }>('/bookmarks/check-settings', data);
  },
  reorder(ids: number[]) {
    return api.put('/bookmarks/reorder', { ids });
  },
  batch(data: { action: 'update_category' | 'set_private' | 'delete'; ids: number[]; categoryId?: number | null; isPrivate?: boolean }) {
    return api.post('/bookmarks/batch', data);
  },
  exportData() {
    return api.get('/bookmarks/export');
  },
  importData(data: { categories?: any[]; bookmarks: any[]; dedupe?: boolean }) {
    return api.post('/bookmarks/import', data);
  },
  getDuplicates() {
    return api.get<{
      groups: Array<{
        normalizedUrl: string;
        count: number;
        items: Array<{
          id: number;
          title: string;
          url: string;
          description: string;
          category_id: number | null;
          category_name: string | null;
          is_private: number;
          created_at: string;
        }>;
      }>;
      totalDuplicateItems: number;
    }>('/bookmarks/duplicates');
  },
  importHtml(data: { html: string; isPrivate?: boolean; dedupe?: boolean }) {
    return api.post<{
      success: boolean;
      summary: {
        parsed: number;
        categoriesCreated: number;
        bookmarksImported: number;
        bookmarksDeduplicated: number;
      };
    }>('/bookmarks/import-html', data, { timeout: 60000 });
  },
};

// ==================== Categories API ====================

export const categoryApi = {
  getAll() {
    return api.get('/categories');
  },
  create(data: any) {
    return api.post('/categories', data);
  },
  update(id: number, data: any) {
    return api.put(`/categories/${id}`, data);
  },
  reorder(ids: number[]) {
    return api.put('/categories/reorder', { ids });
  },
  delete(id: number) {
    return api.delete(`/categories/${id}`);
  },
};

// ==================== Shares API (公开分享与提取) ====================

export const shareApi = {
  getShare(code: string) {
    return api.get(`/shares/${code}`);
  },
  verifyShare(code: string, password?: string) {
    return api.post(`/shares/${code}/verify`, { password });
  },
};

// ==================== Notes API ====================

export const noteApi = withGuestFallback({
  uploadAttachment(file: File) {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/notes/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  getAll(params?: { categoryId?: number; tag?: string; search?: string; summary?: number | string }) {
    return api.get('/notes', { params });
  },
  getTags() {
    return api.get('/notes/tags');
  },
  getOne(id: number) {
    return api.get(`/notes/${id}`);
  },
  create(data: { title?: string; content?: string; categoryId?: number; tags?: string[]; isEncrypted?: boolean }) {
    return api.post('/notes', data);
  },
  importMarkdown(data: { categoryId?: number | null; files: Array<{ filename: string; content: string }> }) {
    return api.post<{ imported: number; skipped: number; notes: any[] }>('/notes/import-markdown', data, {
      timeout: 30000,
    });
  },
  update(id: number, data: { title?: string; content?: string; categoryId?: number | null; isPinned?: number; tags?: string[]; isEncrypted?: boolean }) {
    return api.put(`/notes/${id}`, data);
  },
  delete(id: number) {
    return api.delete(`/notes/${id}`);
  },
  getTrash() {
    return api.get<{ notes: any[] }>('/notes/trash');
  },
  restore(id: number) {
    return api.post(`/notes/${id}/restore`);
  },
  permanentDelete(id: number) {
    return api.delete(`/notes/${id}/permanent`);
  },
  emptyTrash() {
    return api.delete('/notes/trash');
  },
  getRevisions(id: number) {
    return api.get<{ revisions: Array<{ id: number; note_id: number; title: string; content: string; created_at: string }> }>(`/notes/${id}/revisions`);
  },
  restoreRevision(id: number, revId: number) {
    return api.post(`/notes/${id}/revisions/${revId}/restore`);
  },
  reorder(ids: number[]) {
    return api.put('/notes/reorder', { ids });
  },
  createShare(id: number, data: { password?: string; expire_hours?: number; burn_after_reading?: boolean }) {
    return api.post(`/notes/${id}/share`, data);
  },
  getShares(id: number) {
    return api.get(`/notes/${id}/shares`);
  },
  getAllShares() {
    return api.get<{
      shares: Array<{
        id: string;
        note_id: number;
        note_title: string;
        has_password: boolean;
        expires_at: string | null;
        burn_after_reading: boolean;
        views_count: number;
        created_at: string;
      }>;
    }>('/notes/shares/all');
  },
  deleteShare(code: string) {
    return api.delete(`/notes/shares/${code}`);
  },
}, guestNoteApi);

export const noteCategoryApi = withGuestFallback({
  getAll() {
    return api.get('/note-categories');
  },
  create(data: { name: string; icon?: string }) {
    return api.post('/note-categories', data);
  },
  update(id: number, data: { name?: string; icon?: string; sortOrder?: number }) {
    return api.put(`/note-categories/${id}`, data);
  },
  delete(id: number) {
    return api.delete(`/note-categories/${id}`);
  },
  reorder(ids: number[]) {
    return api.put('/note-categories/reorder', { ids });
  },
}, guestNoteCategoryApi);

// ==================== AI API ====================

export const aiApi = {
  getSettings() {
    return api.get('/ai/settings');
  },
  saveSettings(data: {
    api_key?: string;
    base_url?: string;
    model?: string;
    writing_model?: string;
    bookmark_model?: string;
    extension_model?: string;
    system_prompt?: string;
    available_models?: string[];
    all_models?: string[];
    temperature?: number;
    top_p?: number;
    max_tokens?: number;
    reasoning_mode?: boolean;
  }) {
    return api.post('/ai/settings', data);
  },
  fetchModels(data?: { base_url?: string; api_key?: string }) {
    return api.post('/ai/fetch-models', data || {});
  },
  getProjects() {
    return api.get('/ai/projects');
  },
  createProject(data: { name: string; icon?: string; description?: string }) {
    return api.post('/ai/projects', data);
  },
  updateProject(id: string, data: { name?: string; icon?: string; description?: string }) {
    return api.put(`/ai/projects/${id}`, data);
  },
  deleteProject(id: string) {
    return api.delete(`/ai/projects/${id}`);
  },
  getConversations(options?: { projectId?: string; isArchived?: number } | string) {
    const params: any = {};
    if (typeof options === 'string') {
      params.project_id = options;
    } else if (options) {
      if (options.projectId) params.project_id = options.projectId;
      if (options.isArchived !== undefined) params.is_archived = options.isArchived;
    }
    return api.get('/ai/conversations', { params: Object.keys(params).length ? params : undefined });
  },
  createConversation(data?: { title?: string; model?: string; role_id?: string; icon?: string; project_id?: string | null; is_pinned?: number; is_archived?: number }) {
    return api.post('/ai/conversations', data || {});
  },
  updateConversation(id: string, data: { title?: string; role_id?: string; model?: string; icon?: string; project_id?: string | null; is_pinned?: number; is_archived?: number }) {
    return api.put(`/ai/conversations/${id}`, data);
  },
  deleteConversation(id: string) {
    return api.delete(`/ai/conversations/${id}`);
  },
  generateConversationTitle(id: string) {
    return api.post<{ title: string }>(`/ai/conversations/${id}/generate-title`);
  },
  clearConversations() {
    return api.post('/ai/conversations/clear');
  },
  getMessages(conversationId: string) {
    return api.get(`/ai/conversations/${conversationId}/messages`);
  },
  updateMessage(id: number | string, data: { content: string }) {
    return api.put(`/ai/messages/${id}`, data);
  },
  deleteMessage(id: number | string) {
    return api.delete(`/ai/messages/${id}`);
  },
  truncateMessagesFrom(conversationId: string, messageId: number | string) {
    return api.delete(`/ai/conversations/${conversationId}/messages-from/${messageId}`);
  },
};

// ==================== Site Settings API ====================

export interface BingWallpaperItem {
  index: number;
  title: string;
  copyright: string;
  date: string;
  imageUrl: string;
  thumbUrl: string;
}

export const settingsApi = {
  get() {
    return api.get('/settings');
  },
  save(data: Record<string, any>) {
    return api.post('/settings', data);
  },
  uploadWallpaper(file: File) {
    const form = new FormData();
    form.append('file', file);
    return api.post<{ success: boolean; url: string; mime: string; size: number }>('/settings/wallpaper/upload', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 30000,
    });
  },
  getBingWallpapers() {
    return api.get<{ items: BingWallpaperItem[] }>('/settings/wallpapers/bing', { timeout: 12000 });
  },
  getWeather(city?: string) {
    return api.get<WeatherData>('/settings/weather', {
      params: city ? { city } : undefined,
      timeout: 15000,
    });
  },
  getWeatherByCoords(lat: number, lon: number) {
    return api.get<WeatherData>('/settings/weather', {
      params: { lat: lat.toFixed(4), lon: lon.toFixed(4) },
      timeout: 15000,
    });
  },
  getWeatherByIp() {
    return api.get<WeatherData>('/settings/weather', {
      params: { auto: '1' },
      timeout: 15000,
    });
  },
};

export interface WeatherData {
  city: string;
  region: string;
  updatedAt: string;
  current: {
    temp: number;
    feelsLike: number;
    humidity: number;
    pressure: number;
    precipitation: number;
    windSpeed: number;
    windDir: string;
    windScale: string;
    code: number;
    text: string;
    icon: string;
    isDay: boolean;
    tempMax: number;
    tempMin: number;
    sunrise: string;
    sunset: string;
    aqi: number;
    aqiLevel: string;
    advice: string;
  };
  hourly: Array<{
    time: string;
    temp: number;
    code: number;
    text: string;
    icon: string;
    precipProb: number;
    windSpeed: number;
  }>;
  daily: Array<{
    date: string;
    label: string;
    code: number;
    text: string;
    icon: string;
    tempMax: number;
    tempMin: number;
    precipProb: number;
  }>;
}

// ==================== Storage (Cloudflare R2) API ====================

export const storageApi = {
  getSettings() {
    return api.get('/storage/settings');
  },
  saveSettings(data: {
    storage_type?: string;
    r2_account_id?: string;
    r2_access_key_id?: string;
    r2_secret_access_key?: string;
    r2_bucket_name?: string;
    r2_public_domain?: string;
  }) {
    return api.post('/storage/settings', data);
  },
  testConnection(data: {
    r2_account_id?: string;
    r2_access_key_id?: string;
    r2_secret_access_key?: string;
    r2_bucket_name?: string;
  }) {
    return api.post('/storage/test', data);
  },
};

// ==================== Image Host (图床) API ====================

export type ImgbedProvider = 'local' | 'r2' | 'telegram' | 'custom';

export interface ImgbedProfile {
  id: string;
  name: string;
  provider: ImgbedProvider;
  is_default: boolean;
  enabled: boolean;
  sort_order: number;
  config: Record<string, any>;
  created_at?: string;
  updated_at?: string;
}

export interface ImgbedCategory {
  id: number;
  name: string;
  sort_order?: number;
  count: number;
}

export interface ImgbedReplica {
  profile_id: string;
  provider: ImgbedProvider;
  profile_name: string;
  storage_key: string;
  url: string;
}

export interface ImgbedItem {
  id: string;
  profile_id: string | null;
  profile_name?: string;
  provider: ImgbedProvider;
  category_id: number | null;
  category_name?: string | null;
  filename: string;
  storage_key: string;
  url: string;
  failover_url?: string;
  replicas?: ImgbedReplica[];
  mime_type: string;
  size: number;
  is_public_upload?: boolean;
  created_at: string;
}

export interface PublicImgbedProfileStatus {
  id: string;
  name: string;
  provider: ImgbedProvider;
  enabled: boolean;
  eligible: boolean;
  ineligibleReason: string;
}

export interface PublicImgbedSettings {
  enabled: boolean;
  profileIds: string[];
  maxSizeMb: number;
  ratePerHour: number;
  profiles: PublicImgbedProfileStatus[];
}

export interface PublicImgbedChannel {
  id: string;
  name: string;
  provider: ImgbedProvider;
}

export interface PublicImgbedUploadItem {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
  url: string;
  provider: ImgbedProvider;
  profile_name: string;
  created_at: string;
}

export const imgbedApi = {
  getProfiles() {
    return api.get<{ profiles: ImgbedProfile[] }>('/imgbed/profiles');
  },
  createProfile(data: {
    name: string;
    provider: ImgbedProvider;
    is_default?: boolean;
    enabled?: boolean;
    sort_order?: number;
    config: Record<string, any>;
  }) {
    return api.post<{ profile: ImgbedProfile }>('/imgbed/profiles', data);
  },
  updateProfile(
    id: string,
    data: {
      name?: string;
      provider?: ImgbedProvider;
      is_default?: boolean;
      enabled?: boolean;
      sort_order?: number;
      config?: Record<string, any>;
    }
  ) {
    return api.put<{ profile: ImgbedProfile }>(`/imgbed/profiles/${encodeURIComponent(id)}`, data);
  },
  reorderProfiles(ids: string[]) {
    return api.put('/imgbed/profiles/reorder', { ids });
  },
  setDefaultProfile(id: string) {
    return api.post(`/imgbed/profiles/${encodeURIComponent(id)}/default`);
  },
  deleteProfile(id: string) {
    return api.delete(`/imgbed/profiles/${encodeURIComponent(id)}`);
  },
  getCategories() {
    return api.get<{ categories: ImgbedCategory[]; total: number; uncategorized: number }>('/imgbed/categories');
  },
  createCategory(name: string) {
    return api.post<{ category: ImgbedCategory }>('/imgbed/categories', { name });
  },
  updateCategory(id: number, name: string) {
    return api.put<{ category: ImgbedCategory }>(`/imgbed/categories/${id}`, { name });
  },
  deleteCategory(id: number) {
    return api.delete(`/imgbed/categories/${id}`);
  },
  upload(file: File, options?: { profileId?: string; categoryId?: number | null }) {
    const formData = new FormData();
    if (options?.profileId) formData.append('profileId', options.profileId);
    if (options?.categoryId) formData.append('categoryId', String(options.categoryId));
    formData.append('file', file);
    return api.post<{
      item: ImgbedItem;
      url: string;
      failover_url: string;
      replicas: ImgbedReplica[];
      warnings?: string[];
      markdown: string;
      html: string;
      bbcode: string;
    }>('/imgbed/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    });
  },
  transferUrls(data: { urls: string[]; referer?: string; profileId?: string; categoryId?: number | null }) {
    return api.post<{
      results: Array<{ originalUrl: string; success: boolean; failoverUrl?: string; error?: string }>;
      transferredCount: number;
      failedCount: number;
    }>('/imgbed/transfer-url', data, { timeout: 60000 });
  },
  getItems(params?: { categoryId?: string | number; provider?: string; search?: string; limit?: number; offset?: number }) {
    return api.get<{ items: ImgbedItem[]; total: number }>('/imgbed/items', { params });
  },
  getPublicSettings() {
    return api.get<PublicImgbedSettings>('/imgbed/public-settings');
  },
  savePublicSettings(data: {
    enabled: boolean;
    profileIds: string[];
    maxSizeMb: number;
    ratePerHour: number;
  }) {
    return api.post<{
      success: boolean;
      enabled: boolean;
      profileIds: string[];
      maxSizeMb: number;
      ratePerHour: number;
    }>('/imgbed/public-settings', data);
  },
  getPublicChannels() {
    return api.get<{
      enabled: boolean;
      maxSizeMb: number;
      channels: PublicImgbedChannel[];
    }>('/imgbed/public/channels');
  },
  publicUpload(file: File, profileId?: string) {
    const formData = new FormData();
    if (profileId) formData.append('profileId', profileId);
    formData.append('file', file);
    return api.post<{
      item: PublicImgbedUploadItem;
      url: string;
      markdown: string;
      html: string;
      bbcode: string;
    }>('/imgbed/public/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    });
  },
  updateItem(id: string, data: { categoryId: number | null }) {
    return api.put(`/imgbed/items/${encodeURIComponent(id)}`, data);
  },
  batchItems(data: { action: 'move_category' | 'delete'; ids: string[]; categoryId?: number | null }) {
    return api.post<{ success: boolean; affected: number }>('/imgbed/items/batch', data);
  },
  deleteItem(id: string) {
    return api.delete(`/imgbed/items/${encodeURIComponent(id)}`);
  },
  getTrash() {
    return api.get<{ items: (ImgbedItem & { deleted_at?: string })[]; retentionDays: number }>('/imgbed/trash');
  },
  restoreItem(id: string) {
    return api.post(`/imgbed/items/${encodeURIComponent(id)}/restore`);
  },
  permanentDeleteItem(id: string) {
    return api.delete(`/imgbed/items/${encodeURIComponent(id)}/permanent`);
  },
  emptyTrash() {
    return api.delete<{ success: boolean; cleared: number }>('/imgbed/trash');
  },
};

// ==================== 待办提醒与订阅续费 API ====================

export type ReminderType = 'todo' | 'subscription';
export type ReminderStatus = 'pending' | 'completed';
export type ReminderPriority = 'low' | 'medium' | 'high';
export type BillingCycle = 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'once';
export type NotifyChannel = 'telegram' | 'bark';

export interface ReminderItem {
  id: string;
  type: ReminderType;
  title: string;
  notes: string;
  status: ReminderStatus;
  priority: ReminderPriority;
  due_at: string | null;
  remind_at: string | null;
  advance_days: number;
  billing_cycle: BillingCycle;
  price: number | null;
  currency: string;
  auto_renew: boolean;
  notify_channels: NotifyChannel[];
  last_notified_at: string | null;
  source: 'manual' | 'ai';
  created_at: string;
  updated_at: string;
}

export interface ReminderCurrencySpend {
  currency: string;
  count: number;
  monthly: number;
  yearly: number;
  monthlyCny: number | null;
}

export interface ReminderTopSubscription {
  id: string;
  title: string;
  price: number;
  currency: string;
  billing_cycle: BillingCycle;
  monthlyCny: number | null;
  due_at: string | null;
}

export interface ReminderStats {
  totalPending: number;
  pendingTodos: number;
  activeSubscriptions: number;
  pricedSubscriptions?: number;
  upcomingCount: number;
  completedCount: number;
  monthlySpendCny: number;
  monthlySpendTotalCny?: number;
  yearlySpendTotalCny?: number;
  upcoming30dCount?: number;
  upcoming30dSpendCny?: number;
  hasForeignCurrency?: boolean;
  spendByCurrency?: ReminderCurrencySpend[];
  topSubscriptions?: ReminderTopSubscription[];
}

export interface ReminderNotifySettings {
  tg_enabled: boolean;
  tg_bot_token: string;
  tg_chat_id: string;
  tg_api_base: string;
  bark_enabled: boolean;
  bark_url: string;
  bark_group: string;
  bark_sound: string;
  public_base_url: string;
  daily_digest_enabled?: boolean;
  daily_digest_time?: string;
  weekly_digest_enabled?: boolean;
  weekly_digest_day?: number;
  weekly_digest_time?: string;
  has_tg_token?: boolean;
  has_bark_url?: boolean;
}

export const remindersApi = withGuestFallback({
  getAll(params?: { filter?: string; type?: string; status?: string; search?: string }) {
    return api.get<{ reminders: ReminderItem[]; stats: ReminderStats }>('/reminders', { params });
  },
  create(data: {
    type?: ReminderType;
    title: string;
    notes?: string;
    priority?: ReminderPriority;
    due_at?: string | null;
    remind_at?: string | null;
    advance_days?: number;
    billing_cycle?: BillingCycle;
    price?: number | null;
    currency?: string;
    auto_renew?: boolean;
    notify_channels?: NotifyChannel[];
  }) {
    return api.post<{ reminder: ReminderItem }>('/reminders', data);
  },
  quickCreate(data: { text: string; type?: ReminderType }) {
    return api.post<{ reminder: ReminderItem }>('/reminders/quick', data);
  },
  getFxRates() {
    return api.get<{
      rates: Record<string, number>;
      defaults: Record<string, number>;
      overrides: Record<string, number>;
      updatedAt: string | null;
    }>('/reminders/fx-rates');
  },
  updateFxRates(overrides: Record<string, number>) {
    return api.put<{
      success: boolean;
      rates: Record<string, number>;
      defaults: Record<string, number>;
      overrides: Record<string, number>;
      updatedAt: string | null;
    }>('/reminders/fx-rates', { overrides });
  },
  refreshFxRates() {
    return api.post<{
      success: boolean;
      rates: Record<string, number>;
      defaults: Record<string, number>;
      overrides: Record<string, number>;
      updatedAt: string | null;
    }>('/reminders/fx-rates/refresh');
  },
  update(
    id: string,
    data: Partial<{
      type: ReminderType;
      title: string;
      notes: string;
      status: ReminderStatus;
      priority: ReminderPriority;
      due_at: string | null;
      remind_at: string | null;
      advance_days: number;
      billing_cycle: BillingCycle;
      price: number | null;
      currency: string;
      auto_renew: boolean;
      notify_channels: NotifyChannel[];
    }>
  ) {
    return api.put<{ reminder: ReminderItem }>(`/reminders/${encodeURIComponent(id)}`, data);
  },
  renew(id: string) {
    return api.post<{ reminder: ReminderItem }>(`/reminders/${encodeURIComponent(id)}/renew`);
  },
  notifyNow(id: string) {
    return api.post<{ success: boolean; sent: NotifyChannel[]; warnings: string[] }>(`/reminders/${encodeURIComponent(id)}/notify`);
  },
  delete(id: string) {
    return api.delete(`/reminders/${encodeURIComponent(id)}`);
  },
  getNotifySettings() {
    return api.get<{ settings: ReminderNotifySettings }>('/reminders/notify-settings');
  },
  saveNotifySettings(data: Partial<ReminderNotifySettings>) {
    return api.post<{ settings: ReminderNotifySettings }>('/reminders/notify-settings', data);
  },
  testNotify(channel: NotifyChannel) {
    return api.post<{ success: boolean }>('/reminders/notify-settings/test', { channel });
  },
  testDigest(mode: 'daily' | 'weekly', previewOnly = false) {
    return api.post<{
      success: boolean;
      sent: NotifyChannel[];
      warnings: string[];
      summary: {
        mode: 'daily' | 'weekly';
        title: string;
        body: string;
        hasItems: boolean;
        stats: { overdueCount: number; dueTodosCount: number; upcomingSubsCount: number };
      };
    }>('/reminders/digest/test', { mode, previewOnly });
  },
  getIcsToken() {
    return api.get<{ token: string; path: string }>('/reminders/ics-token');
  },
  resetIcsToken() {
    return api.post<{ token: string; path: string }>('/reminders/ics-token/reset');
  },
}, guestRemindersApi);

export interface ClipboardAttachment {
  id: string;
  filename: string;
  storageKey: string;
  mimeType: string;
  size: number;
  isImage: boolean;
  url: string;
}

export interface ClipboardItem {
  id: string;
  type: 'text' | 'image' | 'file';
  title: string;
  content: string;
  filename: string;
  mimeType: string;
  size: number;
  isPinned: boolean;
  expiresAt: string | null;
  deletedAt?: string | null;
  createdAt: string;
  fileUrl: string | null;
  attachments?: ClipboardAttachment[];
  shareCode?: string | null;
  hasSharePassword?: boolean;
}

export const clipboardApi = {
  getAll(params?: { type?: 'all' | 'text' | 'image' | 'file'; search?: string }) {
    return api.get<{ items: ClipboardItem[] }>('/clipboard', { params });
  },
  createText(data: {
    content?: string;
    title?: string;
    ttlMinutes?: number;
    isPinned?: boolean;
    attachments?: ClipboardAttachment[];
  }) {
    return api.post<{ item: ClipboardItem }>('/clipboard', data);
  },
  generateQr(text: string) {
    return api.post<{ dataUrl: string }>('/clipboard/qr', { text });
  },
  uploadAsset(file: File) {
    const formData = new FormData();
    formData.append('file', file);
    return api.post<{ asset: ClipboardAttachment }>('/clipboard/upload-asset', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    });
  },
  uploadFile(file: File, ttlMinutes = 0, title = '') {
    const formData = new FormData();
    formData.append('file', file);
    return api.post<{ item: ClipboardItem }>('/clipboard/upload', formData, {
      params: { ttlMinutes, title: title || undefined },
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    });
  },
  aiOrganize(content: string) {
    return api.post<{ source: 'ai' | 'fallback'; content: string }>(
      '/clipboard/ai-organize',
      { content },
      { timeout: 30000 }
    );
  },
  share(id: string, password = '') {
    return api.post<{ shareCode: string; hasPassword: boolean }>(
      `/clipboard/${encodeURIComponent(id)}/share`,
      { password }
    );
  },
  unshare(id: string) {
    return api.delete<{ success: boolean }>(`/clipboard/${encodeURIComponent(id)}/share`);
  },
  getPublicShare(code: string) {
    return api.get<{ needPassword: boolean; createdAt?: string; item?: ClipboardItem }>(
      `/clipboard/public/${encodeURIComponent(code)}`
    );
  },
  verifyPublicShare(code: string, password: string) {
    return api.post<{ item: ClipboardItem }>(
      `/clipboard/public/${encodeURIComponent(code)}/verify`,
      { password }
    );
  },
  update(
    id: string,
    data: {
      title?: string;
      content?: string;
      isPinned?: boolean;
      ttlMinutes?: number | null;
      expiresAt?: string | null;
      attachments?: ClipboardAttachment[];
    }
  ) {
    return api.put<{ item: ClipboardItem }>(`/clipboard/${encodeURIComponent(id)}`, data);
  },
  remove(id: string) {
    return api.delete<{ success: boolean }>(`/clipboard/${encodeURIComponent(id)}`);
  },
  getTrash() {
    return api.get<{ items: ClipboardItem[]; retentionDays: number }>('/clipboard/trash');
  },
  restore(id: string) {
    return api.post<{ success: boolean; item: ClipboardItem }>(`/clipboard/${encodeURIComponent(id)}/restore`);
  },
  permanentDelete(id: string) {
    return api.delete<{ success: boolean }>(`/clipboard/${encodeURIComponent(id)}/permanent`);
  },
  emptyTrash() {
    return api.delete<{ success: boolean; cleared: number }>('/clipboard/trash');
  },
  clearUnpinned() {
    return api.delete<{ success: boolean; cleared: number }>('/clipboard');
  },
};

export interface StorageStats {
  dbBytes: number;
  totalBytes: number;
  staleTmpCount: number;
  staleTmpBytes: number;
  faviconsCount: number;
  faviconsBytes: number;
  uploadsCount: number;
  uploadsBytes: number;
  uploadsOrphanCount: number;
  uploadsOrphanBytes: number;
  imgbedCount: number;
  imgbedBytes: number;
  imgbedOrphanCount: number;
  imgbedOrphanBytes: number;
  clipboardCount: number;
  clipboardBytes: number;
  clipboardOrphanCount: number;
  clipboardOrphanBytes: number;
  reclaimableOrphanCount: number;
  reclaimableOrphanBytes: number;
}

export type SystemLogCategory = 'push' | 'runtime' | 'security';
export type SystemLogLevel = 'info' | 'warn' | 'error';

export interface SystemLogEntry {
  id: number;
  category: SystemLogCategory;
  level: SystemLogLevel;
  action: string;
  title: string;
  detail: string;
  actor?: string;
  ip_address?: string;
  device_name?: string;
  status?: string;
  created_at: string;
}

export const systemLogsApi = {
  list(params: { category: SystemLogCategory; level?: 'all' | SystemLogLevel; q?: string; limit?: number }) {
    return api.get<{
      logs: SystemLogEntry[];
      counts: { push: number; runtime: number; security: number };
    }>('/system-logs', { params });
  },
  clear(category: SystemLogCategory) {
    return api.delete<{ success: boolean; category: SystemLogCategory }>('/system-logs', {
      params: { category },
    });
  },
};

export type ApiKeyScope =
  | 'bookmarks:read'
  | 'bookmarks:write'
  | 'notes:read'
  | 'notes:write'
  | 'reminders:read'
  | 'reminders:write'
  | 'imgbed:read'
  | 'imgbed:write'
  | 'clipboard:read'
  | 'clipboard:write';

export interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: ApiKeyScope[];
  isActive: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string;
  createdAt: string;
  updatedAt: string;
}

export const apiKeysApi = {
  list() {
    return api.get<{ keys: ApiKeyItem[]; availableScopes: ApiKeyScope[] }>('/api-keys');
  },
  create(data: { name: string; scopes: ApiKeyScope[]; expiresInDays?: number | null }) {
    return api.post<{ key: ApiKeyItem; plainKey: string }>('/api-keys', data);
  },
  update(id: string, data: { name?: string; scopes?: ApiKeyScope[]; isActive?: boolean; expiresInDays?: number | null }) {
    return api.put<{ key: ApiKeyItem }>(`/api-keys/${encodeURIComponent(id)}`, data);
  },
  remove(id: string) {
    return api.delete<{ success: boolean }>(`/api-keys/${encodeURIComponent(id)}`);
  },
};

export interface GlobalSearchResult {
  query: string;
  bookmarks: Array<{ id: number; title: string; url: string; description: string; snippet: string }>;
  notes: Array<{ id: number; title: string; snippet: string; category_id: number | null; updated_at: string }>;
  reminders: Array<{ id: string; title: string; type: 'todo' | 'subscription'; status: 'pending' | 'completed'; snippet: string; due_at: string | null }>;
  clipboard: Array<{ id: string; type: 'text' | 'image' | 'file'; title: string; filename: string; snippet: string; copyContent: string }>;
  imgbed: Array<{ id: string; filename: string; category_name: string; failover_url: string }>;
}

export const searchApi = {
  query(q: string, limit = 6, signal?: AbortSignal) {
    return api.get<GlobalSearchResult>('/search', { params: { q, limit }, signal });
  },
};

export const backupApi = {
  exportFull() {
    return api.get('/backup/export');
  },
  exportEncrypted(password: string) {
    return api.post('/backup/export-encrypted', { password }, { timeout: 60000 });
  },
  importFull(data: any, decryptPassword?: string) {
    return api.post<{
      success: boolean;
      summary: {
        categories: number;
        bookmarks: number;
        noteCategories: number;
        notes: number;
        aiConversations: number;
        aiMessages: number;
        imgbedItems: number;
        reminders: number;
        filesRestored: number;
      };
      warnings: string[];
    }>('/backup/import', data, {
      timeout: 120000,
      headers: decryptPassword ? { 'X-Backup-Password': encodeURIComponent(decryptPassword) } : undefined,
    });
  },
  getStorageStats() {
    return api.get<{ stats: StorageStats }>('/backup/storage-stats');
  },
  cleanup(payload: { cleanTmp?: boolean; cleanOrphans?: boolean; cleanFavicons?: boolean }) {
    return api.post<{
      success: boolean;
      removedCount: number;
      freedBytes: number;
      detail: {
        tmpRemoved: number;
        uploadsOrphansRemoved: number;
        imgbedOrphansRemoved: number;
        clipboardOrphansRemoved: number;
        faviconsRemoved: number;
      };
    }>('/backup/cleanup', payload);
  },
  getAutoSettings() {
    return api.get<{
      settings: {
        enabled: boolean;
        intervalDays: number;
        keepCount: number;
        target: 'local' | 'r2' | 'both';
        lastRunAt: string | null;
        webdavEnabled?: boolean;
        webdavUrl?: string;
        webdavUsername?: string;
        webdavDir?: string;
        webdavHasPassword?: boolean;
        encryptEnabled?: boolean;
        encryptHasPassword?: boolean;
      };
      snapshots: Array<{ filename: string; size: number; createdAt: string }>;
    }>('/backup/auto-settings');
  },
  saveAutoSettings(data: {
    enabled?: boolean;
    intervalDays?: number;
    keepCount?: number;
    target?: 'local' | 'r2' | 'both';
    webdavEnabled?: boolean;
    webdavUrl?: string;
    webdavUsername?: string;
    webdavPassword?: string;
    webdavDir?: string;
    encryptEnabled?: boolean;
    encryptPassword?: string;
  }) {
    return api.post<{
      success: boolean;
      settings: {
        enabled: boolean;
        intervalDays: number;
        keepCount: number;
        target: 'local' | 'r2' | 'both';
        lastRunAt: string | null;
        webdavEnabled?: boolean;
        webdavUrl?: string;
        webdavUsername?: string;
        webdavDir?: string;
        webdavHasPassword?: boolean;
        encryptEnabled?: boolean;
        encryptHasPassword?: boolean;
      };
      snapshots: Array<{ filename: string; size: number; createdAt: string }>;
    }>('/backup/auto-settings', data);
  },
  testWebDav(data: { webdavUrl: string; webdavUsername?: string; webdavPassword?: string }) {
    return api.post<{ success: boolean; status: number }>('/backup/webdav-test', data);
  },
  runAutoBackup() {
    return api.post<{
      success: boolean;
      result: {
        filename: string;
        size: number;
        savedLocal: boolean;
        uploadedR2Key: string | null;
        uploadedWebDavPath?: string | null;
        prunedLocal: number;
        prunedR2: number;
        prunedWebDav?: number;
      };
      settings: {
        enabled: boolean;
        intervalDays: number;
        keepCount: number;
        target: 'local' | 'r2' | 'both';
        lastRunAt: string | null;
        webdavEnabled?: boolean;
        webdavUrl?: string;
        webdavUsername?: string;
        webdavDir?: string;
        webdavHasPassword?: boolean;
      };
      snapshots: Array<{ filename: string; size: number; createdAt: string }>;
    }>('/backup/auto-run', {}, { timeout: 120000 });
  },
  deleteSnapshot(filename: string) {
    return api.delete<{
      success: boolean;
      snapshots: Array<{ filename: string; size: number; createdAt: string }>;
    }>(`/backup/snapshots/${encodeURIComponent(filename)}`);
  },
};

// ==================== 参数化代码 / 命令 / Prompt 片段库 API ====================

export interface SnippetItem {
  id: string;
  title: string;
  category: 'command' | 'code' | 'prompt' | 'sql' | 'config' | 'other';
  language: string;
  description: string;
  content: string;
  tags: string[];
  is_pinned: boolean;
  nexterm_type?: 'auto' | 'snippet' | 'script' | 'none';
  nexterm_effective_kind?: 'script' | 'snippet' | null;
  os_filter?: string;
  source_url?: string;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface NextermSourceSettings {
  enabled: boolean;
  token: string;
  sourcePath: string;
  scriptCount: number;
  snippetCount: number;
}

export interface SnippetAiAssistResult {
  title?: string;
  description?: string;
  language?: string;
  category?: SnippetItem['category'];
  os_filter?: string;
  nexterm_type?: 'auto' | 'snippet' | 'script' | 'none';
  content: string;
}

export const snippetsApi = withGuestFallback({
  getAll(params?: { category?: string; search?: string; nextermKind?: string }) {
    return api.get<{ snippets: SnippetItem[]; trashCount?: number }>('/snippets', { params });
  },
  create(data: {
    title: string;
    category?: SnippetItem['category'];
    language?: string;
    description?: string;
    content: string;
    tags?: string[];
    is_pinned?: boolean;
    nexterm_type?: 'auto' | 'snippet' | 'script' | 'none';
    os_filter?: string;
  }) {
    return api.post<{ snippet: SnippetItem }>('/snippets', data);
  },
  update(
    id: string,
    data: Partial<{
      title: string;
      category: SnippetItem['category'];
      language: string;
      description: string;
      content: string;
      tags: string[];
      is_pinned: boolean;
      nexterm_type: 'auto' | 'snippet' | 'script' | 'none';
      os_filter: string;
    }>
  ) {
    return api.put<{ snippet: SnippetItem }>(`/snippets/${encodeURIComponent(id)}`, data);
  },
  remove(id: string) {
    return api.delete<{ success: boolean }>(`/snippets/${encodeURIComponent(id)}`);
  },
  getTrash() {
    return api.get<{ snippets: SnippetItem[]; retentionDays: number }>('/snippets/trash');
  },
  restore(id: string) {
    return api.post<{ snippet: SnippetItem }>(`/snippets/${encodeURIComponent(id)}/restore`);
  },
  permanentDelete(id: string) {
    return api.delete<{ success: boolean }>(`/snippets/${encodeURIComponent(id)}/permanent`);
  },
  emptyTrash() {
    return api.delete<{ success: boolean; deleted: number }>('/snippets/trash');
  },
  aiAssist(data: {
    mode: 'generate' | 'optimize' | 'nexterm';
    prompt?: string;
    content?: string;
    title?: string;
    category?: SnippetItem['category'];
    language?: string;
  }) {
    return api.post<{ success: boolean; model: string; result: SnippetAiAssistResult }>('/snippets/ai-assist', data, {
      timeout: 55000,
    });
  },
  getNextermSettings() {
    return api.get<NextermSourceSettings>('/snippets/nexterm-settings');
  },
  saveNextermSettings(data: { enabled?: boolean; resetToken?: boolean }) {
    return api.post<{ success: boolean; enabled: boolean; token: string; sourcePath: string }>(
      '/snippets/nexterm-settings',
      data
    );
  },
}, guestSnippetsApi);

// ==================== 多网盘直连挂载（Google Drive / OneDrive / Dropbox / 阿里云盘 / 百度网盘 / 123云盘 / 夸克网盘 / S3 / WebDAV / Local / OpenList） API ====================

export type OpenListAuthMode = 'token' | 'password' | 'guest';
export type DriveDriverType =
  | 'google_drive'
  | 'onedrive'
  | 'dropbox'
  | 'aliyundrive'
  | 'baidu_netdisk'
  | 'pan123'
  | 'quark'
  | 's3'
  | 'webdav'
  | 'local'
  | 'openlist';

export interface DriveMountItem {
  id: string;
  mount_path: string;
  name: string;
  remark?: string;
  driver: DriveDriverType;
  driver_label: string;
  enabled: boolean;
  public_visible: boolean;
  public_download: boolean;
  public_upload: boolean;
  sort_order: number;
  config: Record<string, any>;
  created_at?: string;
  updated_at?: string;
}

export interface DriveSummaryItem {
  id: string;
  mount_path: string;
  name: string;
  remark: string;
  driver: DriveDriverType;
  driver_label: string;
  public_visible: boolean;
  public_download: boolean;
  public_upload: boolean;
}

export interface WebDavAccountItem {
  id: string;
  username: string;
  remark: string;
  root_path: string;
  allowed_mount_ids: string[];
  can_read: boolean;
  can_write: boolean;
  can_delete: boolean;
  enabled: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface OpenListSettings {
  configured: boolean;
  public_enabled: boolean;
  mount_count: number;
  enabled_mount_count: number;
}

export interface OpenListEntry {
  name: string;
  display_name?: string;
  remark?: string;
  size: number;
  is_dir: boolean;
  modified: string;
  created?: string;
  sign?: string;
  thumb?: string;
  type: number;
  driver?: string;
  hashinfo?: string;
}

export interface OpenListFileDetail {
  name: string;
  size: number;
  is_dir: boolean;
  modified: string;
  created?: string;
  sign?: string;
  thumb?: string;
  type: number;
  raw_url: string;
  readme?: string;
  provider?: string;
}

export interface OpenListSearchHit {
  parent: string;
  name: string;
  is_dir: boolean;
  size: number;
  type: number;
}

export const openlistApi = {
  getSettings() {
    return api.get<OpenListSettings>('/openlist/settings');
  },
  saveSettings(data: { public_enabled: boolean }) {
    return api.post<{ success: boolean; public_enabled: boolean }>('/openlist/settings', data);
  },
  getDrives() {
    return api.get<{
      configured: boolean;
      is_admin: boolean;
      public_enabled: boolean;
      drives: DriveSummaryItem[];
    }>('/openlist/drives');
  },
  getMounts() {
    return api.get<{ mounts: DriveMountItem[]; public_enabled: boolean }>('/openlist/mounts');
  },
  createMount(data: {
    mount_path: string;
    name: string;
    remark?: string;
    driver: DriveDriverType;
    enabled?: boolean;
    public_visible?: boolean;
    public_download?: boolean;
    public_upload?: boolean;
    sort_order?: number;
    config: Record<string, any>;
  }) {
    return api.post<{ mount: DriveMountItem }>('/openlist/mounts', data);
  },
  updateMount(
    id: string,
    data: Partial<{
      mount_path: string;
      name: string;
      remark: string;
      driver: DriveDriverType;
      enabled: boolean;
      public_visible: boolean;
      public_download: boolean;
      public_upload: boolean;
      sort_order: number;
      config: Record<string, any>;
    }>
  ) {
    return api.put<{ mount: DriveMountItem }>(`/openlist/mounts/${encodeURIComponent(id)}`, data);
  },
  deleteMount(id: string) {
    return api.delete<{ success: boolean }>(`/openlist/mounts/${encodeURIComponent(id)}`);
  },
  testMount(id: string) {
    return api.post<{ ok: boolean; total?: number; provider?: string; message?: string }>(
      `/openlist/mounts/${encodeURIComponent(id)}/test`
    );
  },
  getWebDavAccounts() {
    return api.get<{ accounts: WebDavAccountItem[]; davPath: string }>('/openlist/webdav-accounts');
  },
  createWebDavAccount(data: {
    username: string;
    password: string;
    remark?: string;
    root_path?: string;
    allowed_mount_ids?: string[];
    can_read?: boolean;
    can_write?: boolean;
    can_delete?: boolean;
    enabled?: boolean;
  }) {
    return api.post<{ account: WebDavAccountItem }>('/openlist/webdav-accounts', data);
  },
  updateWebDavAccount(
    id: string,
    data: Partial<{
      username: string;
      password: string;
      remark: string;
      root_path: string;
      allowed_mount_ids: string[];
      can_read: boolean;
      can_write: boolean;
      can_delete: boolean;
      enabled: boolean;
    }>
  ) {
    return api.put<{ account: WebDavAccountItem }>(`/openlist/webdav-accounts/${encodeURIComponent(id)}`, data);
  },
  deleteWebDavAccount(id: string) {
    return api.delete<{ success: boolean }>(`/openlist/webdav-accounts/${encodeURIComponent(id)}`);
  },
  exchangeOAuthCode(data: {
    provider: 'google_drive' | 'onedrive' | 'dropbox';
    client_id: string;
    client_secret?: string;
    redirect_uri: string;
    code: string;
    tenant?: string;
    region?: 'global' | 'cn';
  }) {
    return api.post<{ ok: boolean; refresh_token: string }>('/openlist/oauth/exchange', data);
  },
  list(data: { path?: string; password?: string; page?: number; per_page?: number; refresh?: boolean }) {
    return api.post<{
      configured: boolean;
      path: string;
      content: OpenListEntry[];
      total: number;
      readme: string;
      write: boolean;
      can_upload?: boolean;
      can_download?: boolean;
      provider: string;
      remark?: string;
      is_admin: boolean;
      drives?: DriveSummaryItem[];
    }>('/openlist/list', data);
  },
  getFile(data: { path: string; password?: string }) {
    return api.post<{ file: OpenListFileDetail }>('/openlist/get', data);
  },
  search(data: { parent?: string; keywords: string; scope?: number; page?: number; per_page?: number; password?: string }) {
    return api.post<{ content: OpenListSearchHit[]; total: number }>('/openlist/search', data);
  },
  previewText(data: { path: string; password?: string }) {
    return api.post<{ content: string; truncated: boolean; size: number; name: string }>('/openlist/preview-text', data);
  },
  mkdir(data: { path: string }) {
    return api.post<{ success: boolean }>('/openlist/mkdir', data);
  },
  rename(data: { path: string; name: string }) {
    return api.post<{ success: boolean }>('/openlist/rename', data);
  },
  remove(data: { dir: string; names: string[] }) {
    return api.post<{ success: boolean }>('/openlist/remove', data);
  },
  upload(file: File, dirPath: string) {
    const formData = new FormData();
    formData.append('dir', dirPath);
    formData.append('file', file);
    return api.post<{ success: boolean; path: string }>('/openlist/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    });
  },
  listShares() {
    return api.get<{ shares: DriveShareItem[] }>('/openlist/shares');
  },
  createShare(data: { path: string; password?: string; expires_in_hours?: number }) {
    return api.post<{ share: DriveShareItem }>('/openlist/shares', data);
  },
  deleteShare(id: string) {
    return api.delete<{ success: boolean }>(`/openlist/shares/${encodeURIComponent(id)}`);
  },
  getPublicShare(code: string) {
    return api.get<{
      share: DrivePublicShareInfo;
      file?: { name: string; size: number; is_dir: boolean; modified: string; raw_url: string };
    }>(`/openlist/share/${encodeURIComponent(code)}`);
  },
  verifyPublicShare(code: string, password: string) {
    return api.post<{ unlocked: boolean }>(`/openlist/share/${encodeURIComponent(code)}/verify`, { password });
  },
  listPublicShare(code: string, data: { subpath?: string; page?: number; per_page?: number }) {
    return api.post<{ subpath: string; content: OpenListEntry[]; total: number }>(
      `/openlist/share/${encodeURIComponent(code)}/list`,
      data
    );
  },
  previewPublicShareText(code: string, subpath?: string) {
    return api.post<{ content: string; truncated: boolean; size: number; name: string }>(
      `/openlist/share/${encodeURIComponent(code)}/preview-text`,
      { subpath: subpath || '' }
    );
  },
};

export interface DriveShareItem {
  id: string;
  code: string;
  target_path: string;
  target_name: string;
  is_dir: boolean;
  has_password: boolean;
  expires_at: string | null;
  created_at: string;
  share_path: string;
  direct_path: string | null;
}

export interface DrivePublicShareInfo {
  code: string;
  target_name: string;
  is_dir: boolean;
  has_password: boolean;
  unlocked: boolean;
  expires_at: string | null;
  created_at: string;
  direct_path: string | null;
}

export interface RemoteCustomPluginMeta {
  id: string;
  name: string;
  description: string;
  version: string;
  category: 'workspace' | 'productivity' | 'utility' | 'media';
  accentColor: string;
  iconBg: string;
  iconText: string;
  author: string;
  permissions: Array<'storage' | 'toast' | 'network' | 'clipboard'>;
  allowedDomains?: string[];
  hasWidget: boolean;
  hasApp: boolean;
  widgetSizes: Array<'1x1' | '2x1' | '2x2' | '4x2'>;
  widgetDefaultSize: '1x1' | '2x1' | '2x2' | '4x2';
  widgetDefaultConfig?: Record<string, any>;
  widgetConfigSchema?: Array<{
    key: string;
    label: string;
    type: 'text' | 'textarea' | 'number' | 'select' | 'switch';
    placeholder?: string;
    options?: Array<{ label: string; value: string }>;
    min?: number;
    max?: number;
  }>;
  updatedAt: string;
}

export const pluginsApi = {
  list() {
    return api.get<{ plugins: RemoteCustomPluginMeta[] }>('/plugins');
  },
  exportPlugin(id: string) {
    return api.get<{ package: Record<string, any> }>(`/plugins/${encodeURIComponent(id)}/export`);
  },
  fetchFromUrl(url: string) {
    return api.post<{ package: Record<string, any> }>('/plugins/fetch-url', { url });
  },
  uploadFile(file: File) {
    const formData = new FormData();
    formData.append('file', file);
    return api.post<{ plugin: RemoteCustomPluginMeta }>('/plugins/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  uploadJson(pkg: Record<string, any>) {
    return api.post<{ plugin: RemoteCustomPluginMeta }>('/plugins/upload', pkg);
  },
  uninstall(id: string) {
    return api.delete<{ success: boolean }>(`/plugins/${encodeURIComponent(id)}`);
  },
  getStorage(id: string) {
    return api.get<{ data: Record<string, unknown> }>(`/plugins/${encodeURIComponent(id)}/storage`);
  },
  setStorage(id: string, key: string, value: unknown) {
    return api.put<{ ok: boolean }>(`/plugins/${encodeURIComponent(id)}/storage`, { key, value });
  },
  deleteStorage(id: string, key: string) {
    return api.delete<{ ok: boolean }>(`/plugins/${encodeURIComponent(id)}/storage/${encodeURIComponent(key)}`);
  },
  proxyFetch(id: string, payload: { url: string; method?: string; headers?: Record<string, string>; body?: string }) {
    return api.post<{ status: number; ok: boolean; contentType: string; text: string }>(
      `/plugins/${encodeURIComponent(id)}/proxy`,
      payload
    );
  },
};
