import { Volume2 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'text-speech',
  name: '语音朗读',
  description: '调用系统本地语音引擎离线朗读中英文文章，支持语速、音调调节与段落暂停恢复',
  category: 'media',
  version: '1.0.0',
  icon: Volume2,
  accentColor: '#0ea5e9',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #2563eb 100%)',
  order: 107,
  capabilities: {
    app: {
      viewId: 'text-speech',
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
