import { CalendarClock } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'countdown',
  name: '倒数日',
  description: '纪念日、节日与目标倒计时卡片与三栏独立应用，支持分类管理、周期重复与置顶展示',
  category: 'productivity',
  version: '1.0.0',
  icon: CalendarClock,
  accentColor: '#3b82f6',
  iconBg: 'linear-gradient(155deg, #3b82f6 0%, #1d4ed8 100%)',
  order: 23,
  capabilities: {
    app: {
      viewId: 'countdown',
      route: '/countdown',
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x2',
      allowMultiple: false,
      defaultConfig: {
        title: '倒数日',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '倒数日' },
      ],
    },
  },
});
