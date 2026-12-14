import api from './client';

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
