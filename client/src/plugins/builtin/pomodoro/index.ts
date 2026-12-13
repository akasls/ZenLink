import { Timer } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'pomodoro',
  name: '番茄专注',
  description: '集成番茄专注计时、环境白噪音混音与 HIIT 间歇训练节奏器',
  category: 'productivity',
  version: '1.0.0',
  icon: Timer,
  accentColor: '#f43f5e',
  iconBg: 'linear-gradient(155deg, #fb7185 0%, #e11d48 100%)',
  order: 30,
  capabilities: {
    app: {
      viewId: 'pomodoro',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x1',
      allowMultiple: false,
      defaultConfig: {
        focusMinutes: 25,
        breakMinutes: 5,
      },
      configSchema: [
        { key: 'focusMinutes', label: '专注时长（分钟）', type: 'number', min: 5, max: 90 },
        { key: 'breakMinutes', label: '短休时长（分钟）', type: 'number', min: 1, max: 30 },
      ],
    },
  },
});
