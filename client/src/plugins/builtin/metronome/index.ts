import { Music } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'metronome',
  name: '节拍与钢琴',
  description: 'Web Audio 离线专业节拍器（40–220 BPM / Tap 测速 / 强弱拍）与可弹奏迷你电钢琴',
  category: 'media',
  version: '1.0.0',
  icon: Music,
  accentColor: '#ec4899',
  iconBg: 'linear-gradient(155deg, #f472b6 0%, #db2777 100%)',
  order: 35,
  capabilities: {
    app: {
      viewId: 'metronome',
      component: () => import('./App.vue'),
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x1',
      allowMultiple: false,
      defaultConfig: {
        title: '节拍与钢琴',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '节拍与钢琴' },
      ],
    },
  },
});
