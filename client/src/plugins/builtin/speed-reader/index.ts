import { BookOpen } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'speed-reader',
  name: '阅读与学习',
  description: '集成 RSVP 专注速读、演说提词器、浏览器语音朗读与间隔重复闪卡记忆',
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
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: {},
    },
  },
});
