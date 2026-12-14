import { Dices } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'decision-wheel',
  name: '幸运决策',
  description: 'iOS 风格幸运转盘、抛硬币与掷骰子，支持自定义场景选项与本地记录，专治选择困难症',
  category: 'utility',
  version: '2.0.0',
  icon: Dices,
  accentColor: '#ec4899',
  iconBg: 'linear-gradient(155deg, #f472b6 0%, #db2777 100%)',
  order: 55,
  capabilities: {
    app: {
      viewId: 'decision-wheel',
      component: () => import('./App.vue'),
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: {
        title: '幸运决策',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '幸运决策' },
      ],
    },
  },
});
