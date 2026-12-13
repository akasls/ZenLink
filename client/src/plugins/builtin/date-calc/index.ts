import { CalendarRange } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'date-calc',
  name: '日期推算',
  description: '精准计算两日期间隔与工作日天数、±N 天公历农历推算及全年二十四节气速查',
  category: 'utility',
  version: '1.0.0',
  icon: CalendarRange,
  accentColor: '#ef4444',
  iconBg: 'linear-gradient(155deg, #f87171 0%, #dc2626 100%)',
  order: 49,
  capabilities: {
    app: {
      viewId: 'date-calc',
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
        title: '日期推算',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '日期推算' },
      ],
    },
  },
});
