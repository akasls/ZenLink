import { ReceiptText } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'split-bill',
  name: 'AA 分账',
  description: '聚餐、旅行、团建多人费用 AA 平摊，自动计算最少转账结算方案',
  category: 'utility',
  version: '1.0.0',
  icon: ReceiptText,
  accentColor: '#ec4899',
  iconBg: 'linear-gradient(155deg, #f472b6 0%, #db2777 100%)',
  order: 98,
  capabilities: {
    app: {
      viewId: 'split-bill',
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
