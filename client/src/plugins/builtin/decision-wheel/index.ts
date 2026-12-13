import { Dices } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'decision-wheel',
  name: '幸运决策',
  description: '治好选择困难症：自定义物理惯性转盘、今天吃什么随机抽签、抛硬币与掷骰子',
  category: 'utility',
  version: '1.0.0',
  icon: Dices,
  accentColor: '#f43f5e',
  iconBg: 'linear-gradient(155deg, #fb7185 0%, #e11d48 100%)',
  order: 41,
  capabilities: {
    app: {
      viewId: 'decision-wheel',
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
        title: '幸运决策',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '幸运决策' },
      ],
    },
  },
});
