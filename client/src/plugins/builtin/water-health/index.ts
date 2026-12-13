import { Droplets } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'water-health',
  name: '饮水与健康',
  description: 'Apple Health 风格每日饮水追踪（水位动画一键补水）与 BMI / 基础代谢率计算器',
  category: 'productivity',
  version: '1.0.0',
  icon: Droplets,
  accentColor: '#0ea5e9',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #0284c7 100%)',
  order: 30,
  capabilities: {
    app: {
      viewId: 'water-health',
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
        title: '饮水追踪',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '饮水追踪' },
      ],
    },
  },
});
