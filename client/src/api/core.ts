import api, { withGuestFallback } from './client';
import { guestNoteApi, guestNoteCategoryApi } from '@/utils/guest-storage';
// ==================== Bootstrap 聚合初始化 API ====================

export interface BootstrapPayload {
  user: Record<string, any> | null;
  settings: Record<string, any>;
  categories: any[];
  bookmarks: any[];
}

let initialBootstrapPromise: Promise<BootstrapPayload | null> | null = null;
let initialBootstrapStartedAt = 0;
let initialBootstrapAuthKey = '';

function getBootstrapAuthKey(): string {
  try {
    return localStorage.getItem('zenlink_token') ? 'auth' : 'guest';
  } catch {
    return 'guest';
  }
}

export const bootstrapApi = {
  get() {
    return api.get<BootstrapPayload>('/bootstrap');
  },
  invalidateInitialShared() {
    initialBootstrapPromise = null;
    initialBootstrapStartedAt = 0;
    initialBootstrapAuthKey = '';
  },
  /**
   * 首屏单次共享聚合请求（5 秒窗口内复用同一 Promise，按登录态隔离防登录后命中旧访客缓存）
   */
  getInitialShared(): Promise<BootstrapPayload | null> {
    const now = Date.now();
    const authKey = getBootstrapAuthKey();
    if (
      !initialBootstrapPromise ||
      now - initialBootstrapStartedAt > 5000 ||
      initialBootstrapAuthKey !== authKey
    ) {
      initialBootstrapStartedAt = now;
      initialBootstrapAuthKey = authKey;
      const current = api
        .get<BootstrapPayload>('/bootstrap')
        .then((res) => res.data || null)
        .catch(() => {
          // 瞬时失败不缓存 null，允许后续调用立即重试
          if (initialBootstrapPromise === current) {
            initialBootstrapPromise = null;
            initialBootstrapStartedAt = 0;
            initialBootstrapAuthKey = '';
          }
          return null;
        });
      initialBootstrapPromise = current;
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
  cacheWallpaper(data: { url?: string; bingIndex?: number }) {
    return api.post<{ success: boolean; url: string; cached?: boolean }>('/settings/wallpaper/cache', data, {
      timeout: 30000,
    });
  },
  getBingWallpapers(force = false) {
    return api.get<{ items: BingWallpaperItem[] }>('/settings/wallpapers/bing', {
      params: force ? { _t: Date.now() } : undefined,
      timeout: 12000,
    });
  },
  getWeather(city?: string, force = false) {
    const params: Record<string, string | number> = {};
    if (city) params.city = city;
    if (force) params._t = Date.now();
    return api.get<WeatherData>('/settings/weather', {
      params: Object.keys(params).length > 0 ? params : undefined,
      timeout: 15000,
    });
  },
  getWeatherByCoords(lat: number, lon: number) {
    return api.get<WeatherData>('/settings/weather', {
      params: { lat: lat.toFixed(4), lon: lon.toFixed(4) },
      timeout: 15000,
    });
  },
  getWeatherByIp(force = false) {
    return api.get<WeatherData>('/settings/weather', {
      params: force ? { auto: '1', _t: Date.now() } : { auto: '1' },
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

