import { Landmark } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'finance-calc',
  name: '理财与房贷',
  description: '等额本息 vs 等额本金房贷对比测算，以及复利定投年度增长曲线可视化',
  category: 'utility',
  version: '1.0.0',
  icon: Landmark,
  accentColor: '#eab308',
  iconBg: 'linear-gradient(155deg, #facc15 0%, #ca8a04 100%)',
  order: 37,
  capabilities: {
    app: {
      viewId: 'finance-calc',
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
        title: '理财与房贷',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '理财与房贷' },
      ],
    },
  },
});
