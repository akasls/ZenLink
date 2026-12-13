import { CheckSquare } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'reminders',
  name: '待办与订阅',
  description: '管理待办事项、周期订阅与到期提醒，支持桌面快速勾选与新增',
  category: 'workspace',
  version: '1.0.0',
  icon: CheckSquare,
  accentColor: '#10b981',
  iconBg: 'linear-gradient(155deg, #34d399 0%, #059669 100%)',
  order: 70,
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
      defaultSize: '2x2',
      allowMultiple: false,
      requiresAuth: false,
      defaultConfig: { title: '待办提醒' },
      configSchema: [{ key: 'title', label: '自定义标题', type: 'text', placeholder: '待办提醒' }],
    },
  },
});
