import { Columns3 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'kanban',
  name: '极简看板',
  description: 'iOS 风格三栏轻量任务看板（待处理 / 进行中 / 已完成），优先级标签与一键流转',
  category: 'productivity',
  version: '1.0.0',
  icon: Columns3,
  accentColor: '#3b82f6',
  iconBg: 'linear-gradient(155deg, #60a5fa 0%, #2563eb 100%)',
  order: 25,
  capabilities: {
    app: {
      viewId: 'kanban',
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
        title: '极简看板',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '极简看板' },
      ],
    },
  },
});
