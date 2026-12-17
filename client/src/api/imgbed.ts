import api from './client';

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
  upload(
    file: File,
    options?: { profileId?: string; categoryId?: number | null; onProgress?: (percent: number) => void }
  ) {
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
      onUploadProgress: options?.onProgress
        ? (ev) => {
            if (ev.total && ev.total > 0) {
              options.onProgress!(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
            }
          }
        : undefined,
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
  publicUpload(file: File, profileId?: string, onProgress?: (percent: number) => void) {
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
      onUploadProgress: onProgress
        ? (ev) => {
            if (ev.total && ev.total > 0) {
              onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
            }
          }
        : undefined,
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

