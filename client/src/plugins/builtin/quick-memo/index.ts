import { StickyNote } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'quick-memo',
  name: '备忘录',
  description: '多条备忘录双栏独立应用，左侧列表检索，右侧编辑与快速新建，点击直达对应条',
  category: 'productivity',
  version: '2.0.0',
  icon: StickyNote,
  accentColor: '#f59e0b',
  iconBg: 'linear-gradient(155deg, #fbbf24 0%, #f59e0b 100%)',
  order: 24,
  capabilities: {
    app: {
      viewId: 'memo',
      route: '/memo',
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x2',
      allowMultiple: false,
      defaultConfig: {
        title: '备忘录',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '备忘录' },
      ],
    },
  },
});
