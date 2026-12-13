import { Headphones } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'ambience',
  name: '专注白噪',
  description: 'Web Audio 本地合成自然声景混音台（细雨/海浪/林风/炉火/钵音），零外链离线可用',
  category: 'media',
  version: '1.0.0',
  icon: Headphones,
  accentColor: '#0ea5e9',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #6366f1 100%)',
  order: 26,
  capabilities: {
    app: {
      viewId: 'ambience',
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
        title: '专注白噪',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '专注白噪' },
      ],
    },
  },
});
