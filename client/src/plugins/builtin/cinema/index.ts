import { Clapperboard } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'cinema',
  name: '在线观影',
  description: '热门电影与剧集推荐，多源苹果 CMS 聚合检索与高清流畅在线观影',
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
      requiresAuth: true,
      canGuestAccess: (siteStore) => Boolean(siteStore.cinemaPublicEnabled),
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x2',
      allowMultiple: false,
      defaultConfig: {
        title: '在线观影',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '在线观影' },
      ],
    },
  },
});
