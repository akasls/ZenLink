import { Wind } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'breathe',
  name: '正念呼吸',
  description: 'Apple Watch 风格花瓣呼吸引导（4-4-4-4 箱式减压 / 4-7-8 助眠 / 5-5 平衡），记录每日正念时长',
  category: 'productivity',
  version: '1.0.0',
  icon: Wind,
  accentColor: '#06b6d4',
  iconBg: 'linear-gradient(155deg, #22d3ee 0%, #0d9488 100%)',
  order: 29,
  capabilities: {
    app: {
      viewId: 'breathe',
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
        title: '正念呼吸',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '正念呼吸' },
      ],
    },
  },
});
