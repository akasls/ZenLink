import { Radio } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'morse-lab',
  name: '摩斯电码',
  description: '离线摩斯电码编解码与 Web Audio 650Hz 嘀嗒发报机，带信号灯同步闪烁',
  category: 'utility',
  version: '1.0.0',
  icon: Radio,
  accentColor: '#eab308',
  iconBg: 'linear-gradient(155deg, #facc15 0%, #ca8a04 100%)',
  order: 116,
  capabilities: {
    app: {
      viewId: 'morse-lab',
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
