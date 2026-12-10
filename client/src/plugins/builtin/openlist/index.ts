import { HardDrive } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'openlist',
  name: '云盘文件',
  description: '统一挂载本地存储、S3/R2、WebDAV 与云盘目录浏览',
  category: 'media',
  version: '1.0.0',
  icon: HardDrive,
  accentColor: '#0ea5e9',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #0284c7 100%)',
  order: 130,
  capabilities: {
    app: {
      viewId: 'openlist',
      route: '/drive',
      shortcut: '7',
      enableSettingKey: 'enableOpenlist',
      requiresAuth: false,
      canGuestAccess: (siteStore) => Boolean(siteStore.openlistPublicEnabled),
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: { title: '云盘文件' },
      configSchema: [{ key: 'title', label: '自定义标题', type: 'text', placeholder: '云盘文件' }],
    },
  },
});
