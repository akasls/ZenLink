import { Timer } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'stopwatch-timer',
  name: '秒表计时',
  description: 'Apple Clock 风格毫秒级精密秒表（分圈最快/最慢高亮）与多组并行倒计时',
  category: 'utility',
  version: '1.0.0',
  icon: Timer,
  accentColor: '#f97316',
  iconBg: 'linear-gradient(155deg, #fb923c 0%, #c2410c 100%)',
  order: 36,
  capabilities: {
    app: {
      viewId: 'stopwatch-timer',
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
        title: '秒表计时',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '秒表计时' },
      ],
    },
  },
});
