import { ScrollText } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'teleprompter',
  name: '演说提词器',
  description: '流畅平滑滚动的视频录制与演讲提词器，支持无极变速、字号调节与镜像翻转模式',
  category: 'media',
  version: '1.0.0',
  icon: ScrollText,
  accentColor: '#eab308',
  iconBg: 'linear-gradient(155deg, #27272a 0%, #09090b 100%)',
  order: 110,
  capabilities: {
    app: {
      viewId: 'teleprompter',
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
