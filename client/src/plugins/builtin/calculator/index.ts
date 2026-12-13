import { Calculator } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'calculator',
  name: '全能计算器',
  description: '集成标准计算器、单位汇率换算、日期推算、理财房贷、薪资个税与 AA 分账',
  category: 'utility',
  version: '1.0.0',
  icon: Calculator,
  accentColor: '#f97316',
  iconBg: 'linear-gradient(155deg, #fb923c 0%, #ea580c 100%)',
  order: 60,
  defaultEnabled: true,
  capabilities: {
    app: {
      viewId: 'calculator',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: {},
    },
  },
});
