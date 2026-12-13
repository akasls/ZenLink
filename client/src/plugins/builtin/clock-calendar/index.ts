import { CalendarDays } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'clock-calendar',
  name: '日历待办',
  description: '月历日程与待办事项深度融合，在日历上直接查看、勾选、新增并直达对应待办任务',
  category: 'productivity',
  version: '2.0.0',
  icon: CalendarDays,
  accentColor: '#ef4444',
  iconBg: 'linear-gradient(155deg, #f87171 0%, #dc2626 100%)',
  order: 21,
  capabilities: {
    app: {
      viewId: 'reminders',
      route: '/reminders',
      shortcut: '5',
      enableSettingKey: 'enableReminders',
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '4x2',
      allowMultiple: false,
      defaultConfig: {
        title: '日历待办',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '日历待办' },
      ],
    },
  },
});
