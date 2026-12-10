import { Clipboard } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'clipboard',
  name: '云剪贴板',
  description: '跨设备文本、图片与文件闪传，支持桌面一键复制最近条目',
  category: 'workspace',
  version: '1.0.0',
  icon: Clipboard,
  accentColor: '#14b8a6',
  iconBg: 'linear-gradient(155deg, #2dd4bf 0%, #0d9488 100%)',
  order: 90,
  capabilities: {
    app: {
      viewId: 'clipboard',
      route: '/clipboard',
      shortcut: '6',
      enableSettingKey: 'enableClipboard',
      requiresAuth: true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      requiresAuth: true,
      defaultConfig: { title: '云剪贴板' },
      configSchema: [{ key: 'title', label: '自定义标题', type: 'text', placeholder: '云剪贴板' }],
    },
  },
});
