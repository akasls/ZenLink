import { Hourglass } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'life-progress',
  name: '时光进度',
  description: '今日/本周/本月/今年实时进度条、365 天年度点阵日历与自定义目标追踪',
  category: 'productivity',
  version: '1.0.0',
  icon: Hourglass,
  accentColor: '#8b5cf6',
  iconBg: 'linear-gradient(155deg, #a78bfa 0%, #6d28d9 100%)',
  order: 31,
  capabilities: {
    app: {
      viewId: 'life-progress',
      component: () => import('./App.vue'),
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x2',
      allowMultiple: false,
      defaultConfig: {
        title: '时光进度',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '时光进度' },
      ],
    },
  },
});
