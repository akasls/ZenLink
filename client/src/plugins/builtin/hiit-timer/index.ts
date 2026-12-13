import { Activity } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'hiit-timer',
  name: 'HIIT 间歇训练',
  description: 'Apple Fitness 风格 Tabata / HIIT 间歇计时器，带 Web Audio 3-2-1 语音蜂鸣提示',
  category: 'productivity',
  version: '1.0.0',
  icon: Activity,
  accentColor: '#84cc16',
  iconBg: 'linear-gradient(155deg, #a3e635 0%, #16a34a 100%)',
  order: 108,
  capabilities: {
    app: {
      viewId: 'hiit-timer',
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
