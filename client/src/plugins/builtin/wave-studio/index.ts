import { Waves } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'wave-studio',
  name: 'SVG 波浪工坊',
  description: '离线生成 Apple 风格多层流体 SVG 波浪背景，支持配色、起伏度调节与一键导出',
  category: 'media',
  version: '1.0.0',
  icon: Waves,
  accentColor: '#3b82f6',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #6366f1 100%)',
  order: 114,
  capabilities: {
    app: {
      viewId: 'wave-studio',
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
