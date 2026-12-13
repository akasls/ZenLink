import { Timer } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'cron-lab',
  name: 'Cron 与状态码',
  description: '可视化 Cron 定时表达式生成、中文语义解析、未来触发时间推算与 HTTP 状态码速查',
  category: 'utility',
  version: '1.0.0',
  icon: Timer,
  accentColor: '#14b8a6',
  iconBg: 'linear-gradient(155deg, #2dd4bf 0%, #0f766e 100%)',
  order: 42,
  capabilities: {
    app: {
      viewId: 'cron-lab',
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
        title: 'Cron 与状态码',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: 'Cron 与状态码' },
      ],
    },
  },
});
