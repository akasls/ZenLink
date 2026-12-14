import { Columns3 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'kanban',
  name: '效率工作台',
  description: '集成三栏极简看板、艾森豪威尔四象限矩阵与工作日报助手',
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
        title: '效率工作台',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '效率工作台' },
      ],
    },
  },
});
