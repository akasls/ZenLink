import { PenTool } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'sketchpad',
  name: '灵感画板',
  description: 'Apple Freeform 风格极简手绘白板，支持高清压感笔迹、荧光笔、点阵纸、撤销与 PNG 导出',
  category: 'media',
  version: '1.0.0',
  icon: PenTool,
  accentColor: '#f97316',
  iconBg: 'linear-gradient(155deg, #fb923c 0%, #ea580c 100%)',
  order: 33,
  capabilities: {
    app: {
      viewId: 'sketchpad',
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
        title: '灵感画板',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '灵感画板' },
      ],
    },
  },
});
