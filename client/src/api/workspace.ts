import api, { withGuestFallback } from './client';
import { guestRemindersApi, guestSnippetsApi } from '@/utils/guest-storage';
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
  uploadAsset(file: File, onProgress?: (percent: number) => void) {
    const formData = new FormData();
    formData.append('file', file);
    return api.post<{ asset: ClipboardAttachment }>('/clipboard/upload-asset', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
      onUploadProgress: onProgress
        ? (ev) => {
            if (ev.total && ev.total > 0) {
              onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
            }
          }
        : undefined,
    });
  },
  uploadFile(file: File, ttlMinutes = 0, title = '', onProgress?: (percent: number) => void) {
    const formData = new FormData();
    formData.append('file', file);
    return api.post<{ item: ClipboardItem }>('/clipboard/upload', formData, {
      params: { ttlMinutes, title: title || undefined },
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
      onUploadProgress: onProgress
        ? (ev) => {
            if (ev.total && ev.total > 0) {
              onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
            }
          }
        : undefined,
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
  dbTables?: Array<{ table: string; rows: number }>;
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
  snippets?: Array<{ id: string; title: string; category: string; language: string; snippet: string; copyContent: string }>;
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
  cleanup(payload: { cleanTmp?: boolean; cleanOrphans?: boolean; cleanFavicons?: boolean; vacuumDb?: boolean }) {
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
        prunedSessions?: number;
        prunedNoteShares?: number;
        dbFreedBytes?: number;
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

// ==================== 多用户子账号 & 公开个人主页 API ====================

export interface UserAccountItem {
  id: number;
  username: string;
  display_name: string;
  role: 'admin' | 'member';
  disabled: boolean;
  totp_enabled: boolean;
  webauthn_enabled: boolean;
  created_at: string;
}

export type PublicProfileTheme = 'glass' | 'minimal' | 'gradient' | 'aurora';

export interface PublicProfileSocialLink {
  label: string;
  url: string;
  icon: string;
}

export interface PublicProfileData {
  slug: string;
  enabled: boolean;
  display_name: string;
  bio: string;
  avatar_url: string;
  theme: PublicProfileTheme;
  social_links: PublicProfileSocialLink[];
  featured_category_ids: number[];
  show_public_bookmarks: boolean;
}

export interface PublicProfileResponse {
  profile: Omit<PublicProfileData, 'enabled' | 'featured_category_ids' | 'show_public_bookmarks'>;
  categories: Array<{ id: number; name: string; icon?: string }>;
  bookmarks: Array<{
    id: number;
    title: string;
    description?: string;
    url: string;
    favicon?: string;
    category_id?: number | null;
  }>;
}

export const usersApi = {
  list() {
    return api.get<{ users: UserAccountItem[] }>('/users');
  },
  create(data: { username: string; password: string; displayName?: string; role?: 'member' | 'admin' }) {
    return api.post<{ user: UserAccountItem }>('/users', data);
  },
  update(
    id: number,
    data: { displayName?: string; role?: 'member' | 'admin'; disabled?: boolean; newPassword?: string }
  ) {
    return api.put<{ user: UserAccountItem }>(`/users/${encodeURIComponent(String(id))}`, data);
  },
  remove(id: number) {
    return api.delete<{ success: boolean }>(`/users/${encodeURIComponent(String(id))}`);
  },
};

export const profileApi = {
  getMe() {
    return api.get<{ profile: PublicProfileData }>('/profile/me');
  },
  updateMe(data: PublicProfileData) {
    return api.put<{ profile: PublicProfileData }>('/profile/me', data);
  },
  getPublic(slug: string) {
    return api.get<PublicProfileResponse>(`/public/profile/${encodeURIComponent(slug)}`);
  },
};

// ==================== 自动化规则中心 API ====================

export type AutomationTriggerType = 'schedule' | 'webhook';
export type AutomationScheduleDays = 'daily' | 'weekdays' | 'weekly';
export type AutomationActionType = 'daily_briefing' | 'auto_backup' | 'webhook_call' | 'notify_push';

export interface AutomationActionConfig {
  city?: string;
  includeFx?: boolean;
  includeReminders?: boolean;
  url?: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  bodyTemplate?: string;
  title?: string;
  message?: string;
  channels?: Array<'telegram' | 'bark'>;
}

export interface AutomationItem {
  id: string;
  name: string;
  enabled: boolean;
  trigger_type: AutomationTriggerType;
  schedule_time: string;
  schedule_days: AutomationScheduleDays;
  webhook_token: string | null;
  action_type: AutomationActionType;
  action_config: AutomationActionConfig;
  last_run_at: string | null;
  last_status: string | null;
  last_message: string;
  run_count: number;
  created_at: string;
  updated_at: string;
}

export const automationsApi = {
  list() {
    return api.get<{ automations: AutomationItem[] }>('/automations');
  },
  create(data: {
    name: string;
    enabled?: boolean;
    trigger_type: AutomationTriggerType;
    schedule_time?: string;
    schedule_days?: AutomationScheduleDays;
    action_type: AutomationActionType;
    action_config?: AutomationActionConfig;
  }) {
    return api.post<{ automation: AutomationItem }>('/automations', data);
  },
  update(
    id: string,
    data: Partial<{
      name: string;
      enabled: boolean;
      trigger_type: AutomationTriggerType;
      schedule_time: string;
      schedule_days: AutomationScheduleDays;
      action_type: AutomationActionType;
      action_config: AutomationActionConfig;
    }>
  ) {
    return api.put<{ automation: AutomationItem }>(`/automations/${encodeURIComponent(id)}`, data);
  },
  remove(id: string) {
    return api.delete<{ success: boolean }>(`/automations/${encodeURIComponent(id)}`);
  },
  run(id: string) {
    return api.post<{ success: boolean; message: string }>(`/automations/${encodeURIComponent(id)}/run`);
  },
  rotateToken(id: string) {
    return api.post<{ webhook_token: string }>(`/automations/${encodeURIComponent(id)}/rotate-token`);
  },
};

