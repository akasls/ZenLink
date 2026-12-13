import { Sparkles } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'icon-maker',
  name: '图标工坊',
  description: '离线制作 Apple 风格渐变圆角图标、网站 Favicon 与字母头像，支持 512px PNG / SVG 导出',
  category: 'media',
  version: '1.0.0',
  icon: Sparkles,
  accentColor: '#ec4899',
  iconBg: 'linear-gradient(155deg, #f43f5e 0%, #8b5cf6 100%)',
  order: 104,
  capabilities: {
    app: {
      viewId: 'icon-maker',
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
