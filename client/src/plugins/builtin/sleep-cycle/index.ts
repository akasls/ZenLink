import { MoonStar } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'sleep-cycle',
  name: '睡眠周期',
  description: '基于 90 分钟睡眠周期计算最佳入睡与唤醒时刻，减少起床倦意',
  category: 'utility',
  version: '1.0.0',
  icon: MoonStar,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #4f46e5 0%, #1e1b4b 100%)',
  order: 99,
  capabilities: {
    app: {
      viewId: 'sleep-cycle',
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
