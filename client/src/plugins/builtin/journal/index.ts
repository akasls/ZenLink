import { BookHeart } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'journal',
  name: '手记日记',
  description: 'Apple Journal 风格每日情绪与复盘手记，支持灵感提示、情绪追踪与 Markdown 导出',
  category: 'productivity',
  version: '1.0.0',
  icon: BookHeart,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #a78bfa 0%, #4f46e5 100%)',
  order: 94,
  capabilities: {
    app: {
      viewId: 'journal',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: {},
    },
  },
});
