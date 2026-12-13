import { ImageDown } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'image-tools',
  name: '本地图片工坊',
  description: '100% 浏览器离线图片压缩、WebP/JPG/PNG 格式转换、等比缩放、EXIF 隐私清除与 Base64 导出',
  category: 'media',
  version: '1.0.0',
  icon: ImageDown,
  accentColor: '#0ea5e9',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #2563eb 100%)',
  order: 34,
  capabilities: {
    app: {
      viewId: 'image-tools',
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
        title: '图片工坊',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '图片工坊' },
      ],
    },
  },
});
