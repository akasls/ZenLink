import { CheckCircle2 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'habits',
  name: '习惯打卡',
  description: 'Apple Fitness 风格每日习惯追踪与 28 天热力图，桌面一键打卡、离线可用',
  category: 'productivity',
  version: '1.0.0',
  icon: CheckCircle2,
  accentColor: '#10b981',
  iconBg: 'linear-gradient(155deg, #34d399 0%, #059669 100%)',
  order: 24,
  capabilities: {
    app: {
      viewId: 'habits',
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
        title: '习惯打卡',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '习惯打卡' },
      ],
    },
  },
});
