import { LayoutGrid } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'eisenhower',
  name: '四象限矩阵',
  description: '艾森豪威尔时间管理四象限，按重要与紧急程度清晰梳理待办优先级',
  category: 'productivity',
  version: '1.0.0',
  icon: LayoutGrid,
  accentColor: '#ef4444',
  iconBg: 'linear-gradient(155deg, #f87171 0%, #ef4444 100%)',
  order: 103,
  capabilities: {
    app: {
      viewId: 'eisenhower',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: {},
    },
  },
});
