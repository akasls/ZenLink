import { ImageDown } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'image-tools',
  name: '设计与图片工坊',
  description: '聚合本地图片压缩转换、调色工坊、CSS 毛玻璃与阴影、图标/SVG 波浪生成与屏幕检测',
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
        title: '设计与图片工坊',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '设计与图片工坊' },
      ],
    },
  },
});
