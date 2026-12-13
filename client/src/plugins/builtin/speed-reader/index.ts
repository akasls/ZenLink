import { BookOpen } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'speed-reader',
  name: '专注速读',
  description: 'RSVP 视觉焦点速读训练，支持中英文分词、ORP 锚点高亮与无极调速',
  category: 'productivity',
  version: '1.0.0',
  icon: BookOpen,
  accentColor: '#f59e0b',
  iconBg: 'linear-gradient(155deg, #fbbf24 0%, #ea580c 100%)',
  order: 92,
  capabilities: {
    app: {
      viewId: 'speed-reader',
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
