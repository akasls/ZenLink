import { ArrowLeftRight } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'converter',
  name: '单位汇率',
  description: '汇率、长度、重量、温度、存储、面积、时间 7 大类即时双向换算，离线可用',
  category: 'utility',
  version: '1.0.0',
  icon: ArrowLeftRight,
  accentColor: '#f59e0b',
  iconBg: 'linear-gradient(155deg, #fbbf24 0%, #ea580c 100%)',
  order: 35,
  capabilities: {
    app: {
      viewId: 'converter',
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
        title: '单位汇率',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '单位汇率' },
      ],
    },
  },
});
