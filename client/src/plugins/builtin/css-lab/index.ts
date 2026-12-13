import { Sparkles } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'css-lab',
  name: '毛玻璃与阴影',
  description: 'iOS 风格 Glassmorphism 毛玻璃与柔和 box-shadow 可视化调试实验室，一键复制 CSS',
  category: 'utility',
  version: '1.0.0',
  icon: Sparkles,
  accentColor: '#06b6d4',
  iconBg: 'linear-gradient(155deg, #22d3ee 0%, #3b82f6 100%)',
  order: 48,
  capabilities: {
    app: {
      viewId: 'css-lab',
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
        title: 'CSS 实验室',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: 'CSS 实验室' },
      ],
    },
  },
});
