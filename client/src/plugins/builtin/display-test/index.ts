import { MonitorCheck } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'display-test',
  name: '屏幕检测',
  description: '显示器坏点、漏光、灰阶色带与色彩均匀性全屏检测工具',
  category: 'utility',
  version: '1.0.0',
  icon: MonitorCheck,
  accentColor: '#14b8a6',
  iconBg: 'linear-gradient(155deg, #2dd4bf 0%, #0f766e 100%)',
  order: 96,
  capabilities: {
    app: {
      viewId: 'display-test',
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
