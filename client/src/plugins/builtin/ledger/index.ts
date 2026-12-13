import { Wallet } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'ledger',
  name: '极简记账',
  description: '轻量收支明细、月度预算进度与分类统计，纯本地存储、访客与管理员独立隔离',
  category: 'productivity',
  version: '1.0.0',
  icon: Wallet,
  accentColor: '#ec4899',
  iconBg: 'linear-gradient(155deg, #f472b6 0%, #db2777 100%)',
  order: 28,
  capabilities: {
    app: {
      viewId: 'ledger',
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
        title: '极简记账',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '极简记账' },
      ],
    },
  },
});
