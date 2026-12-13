import { Grid2x2 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'zen-2048',
  name: '极简 2048',
  description: 'iOS 风格离线益智数字合成小游戏，支持方向键/WASD 与触屏滑动、最高分自动保存',
  category: 'utility',
  version: '1.0.0',
  icon: Grid2x2,
  accentColor: '#f59e0b',
  iconBg: 'linear-gradient(155deg, #fbbf24 0%, #d97706 100%)',
  order: 115,
  capabilities: {
    app: {
      viewId: 'zen-2048',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: {},
    },
  },
});
