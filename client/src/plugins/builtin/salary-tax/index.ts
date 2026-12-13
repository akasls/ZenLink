import { Calculator } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'salary-tax',
  name: '薪资个税估算',
  description: '离线估算税前/税后实发月薪与年度综合个税、五险一金与专项附加扣除',
  category: 'utility',
  version: '1.0.0',
  icon: Calculator,
  accentColor: '#10b981',
  iconBg: 'linear-gradient(155deg, #34d399 0%, #059669 100%)',
  order: 113,
  capabilities: {
    app: {
      viewId: 'salary-tax',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: {},
    },
  },
});
