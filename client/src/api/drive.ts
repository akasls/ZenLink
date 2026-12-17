import api from './client';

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
  upload(file: File, dirPath: string, onProgress?: (percent: number) => void) {
    const formData = new FormData();
    formData.append('dir', dirPath);
    formData.append('file', file);
    return api.post<{ success: boolean; path: string }>('/openlist/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
      onUploadProgress: onProgress
        ? (ev) => {
            if (ev.total && ev.total > 0) {
              onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
            }
          }
        : undefined,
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

