import { Grid2x2 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'zen-2048',
  name: '休闲娱乐',
  description: '集成极简 2048、幸运决策转盘、键速打字测试与节拍器钢琴',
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
