import { AlignLeft } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'lorem-studio',
  name: '占位文本工坊',
  description: '离线生成自然流畅的中英文 UI 排版占位文案，支持段落数调节与一键复制',
  category: 'utility',
  version: '1.0.0',
  icon: AlignLeft,
  accentColor: '#8b5cf6',
  iconBg: 'linear-gradient(155deg, #a78bfa 0%, #6366f1 100%)',
  order: 118,
  capabilities: {
    app: {
      viewId: 'lorem-studio',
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
