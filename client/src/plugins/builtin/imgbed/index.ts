import { Image as ImageIcon } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'imgbed',
  name: '图床管理',
  description: '多渠道图片托管、WebP 压缩与外链复制',
  category: 'media',
  version: '1.0.0',
  icon: ImageIcon,
  accentColor: '#ec4899',
  iconBg: 'linear-gradient(155deg, #f472b6 0%, #db2777 100%)',
  order: 120,
  capabilities: {
    app: {
      viewId: 'imgbed',
      route: '/imgbed',
      shortcut: '4',
      enableSettingKey: 'enableImgbed',
      requiresAuth: false,
      canGuestAccess: (siteStore) => Boolean(siteStore.publicImgbedEnabled),
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: { title: '图床管理' },
      configSchema: [{ key: 'title', label: '自定义标题', type: 'text', placeholder: '图床管理' }],
    },
  },
});
