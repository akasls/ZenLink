import { Palette } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'color-studio',
  name: '调色工坊',
  description: 'iOS 风格配色与渐变实验室：WCAG 对比度检测、和谐色板生成与 CSS 渐变编辑器',
  category: 'utility',
  version: '1.0.0',
  icon: Palette,
  accentColor: '#ec4899',
  iconBg: 'linear-gradient(155deg, #f472b6 0%, #8b5cf6 52%, #3b82f6 100%)',
  order: 40,
  capabilities: {
    app: {
      viewId: 'color-studio',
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
        title: '调色工坊',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '调色工坊' },
      ],
    },
  },
});
