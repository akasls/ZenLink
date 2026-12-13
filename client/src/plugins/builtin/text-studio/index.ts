import { FileDiff } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'text-studio',
  name: '文本工坊',
  description: '逐行文本 Diff 差异对比、中英字数与阅读时长统计、一键去重排序与链接提取',
  category: 'utility',
  version: '1.0.0',
  icon: FileDiff,
  accentColor: '#0284c7',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #0369a1 100%)',
  order: 39,
  capabilities: {
    app: {
      viewId: 'text-studio',
      component: () => import('./App.vue'),
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x1',
      allowMultiple: false,
      defaultConfig: {
        title: '文本工坊',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '文本工坊' },
      ],
    },
  },
});
