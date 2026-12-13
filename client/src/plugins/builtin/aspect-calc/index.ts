import { Maximize } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'aspect-calc',
  name: '比例与屏幕计算',
  description: '画幅宽高比换算（16:9 / 黄金比例）、显示器 PPI 密度计算与 CSS clamp() 流体字号生成',
  category: 'utility',
  version: '1.0.0',
  icon: Maximize,
  accentColor: '#8b5cf6',
  iconBg: 'linear-gradient(155deg, #a78bfa 0%, #6d28d9 100%)',
  order: 102,
  capabilities: {
    app: {
      viewId: 'aspect-calc',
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
