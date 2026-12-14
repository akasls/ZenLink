import { Clapperboard } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'cinema',
  name: '豆瓣观影',
  description: '豆瓣高分影片与剧集推荐，点击影片直连苹果 CMS 资源站聚合检索并内置 HLS 在线播放',
  category: 'media',
  version: '1.0.0',
  icon: Clapperboard,
  accentColor: '#f97316',
  iconBg: 'linear-gradient(155deg, #fb923c 0%, #ea580c 100%)',
  order: 37,
  capabilities: {
    app: {
      viewId: 'cinema',
      component: () => import('./App.vue'),
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x2',
      allowMultiple: false,
      defaultConfig: {
        title: '豆瓣观影',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '豆瓣观影' },
      ],
    },
  },
});
