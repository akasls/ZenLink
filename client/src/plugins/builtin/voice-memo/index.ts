import { Mic } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'voice-memo',
  name: '语音备忘录',
  description: 'iOS 风格离线录音与本地音频播放器，实时波形可视化、倍速回放与导出',
  category: 'media',
  version: '1.0.0',
  icon: Mic,
  accentColor: '#ef4444',
  iconBg: 'linear-gradient(155deg, #27272a 0%, #09090b 100%)',
  order: 91,
  capabilities: {
    app: {
      viewId: 'voice-memo',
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
