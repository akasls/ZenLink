import { CheckCircle2 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'habits',
  name: '健康与习惯',
  description: '集成每日习惯打卡、饮水健康追踪、正念呼吸、护眼夜览与睡眠周期建议',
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
        title: '健康与习惯',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '健康与习惯' },
      ],
    },
  },
});
