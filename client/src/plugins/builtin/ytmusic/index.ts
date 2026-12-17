import { Music } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'ytmusic',
  name: 'YouTube Music',
  description: '无广告在线音乐播放器，支持曲目搜索、YouTube/YTM 歌单 URL 导入，并联动灵动岛与控制中心',
  category: 'media',
  version: '1.0.0',
  icon: Music,
  accentColor: '#ff2d55',
  iconBg: 'linear-gradient(155deg, #ff375f 0%, #c81d45 100%)',
  order: 36,
  capabilities: {
    app: {
      viewId: 'ytmusic',
      component: () => import('./App.vue'),
      requiresAuth: true,
      canGuestAccess: (siteStore) => Boolean(siteStore.ytmusicPublicEnabled),
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x2',
      allowMultiple: false,
      defaultConfig: {
        title: 'YouTube Music',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: 'YouTube Music' },
      ],
    },
  },
});
