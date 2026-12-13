import { Globe } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'world-clock',
  name: '世界时钟',
  description: '实时对照全球主要城市时区，零外部请求、离线可用',
  category: 'utility',
  version: '1.0.0',
  icon: Globe,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #818cf8 0%, #4f46e5 100%)',
  order: 50,
  capabilities: {
    app: {
      viewId: 'world-clock',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x1',
      allowMultiple: false,
      defaultConfig: {
        zones: ['Asia/Shanghai', 'Asia/Tokyo', 'Europe/London', 'America/New_York'],
      },
    },
  },
});
