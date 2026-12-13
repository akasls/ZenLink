import { SquarePen } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'notes',
  name: '在线笔记',
  description: 'Markdown 知识库、手写画板、大纲笔记、双链图谱与端到端加密笔记工作台',
  category: 'workspace',
  version: '1.0.0',
  icon: SquarePen,
  accentColor: '#f59e0b',
  iconBg: 'linear-gradient(155deg, #fbbf24 0%, #d97706 100%)',
  order: 80,
  capabilities: {
    app: {
      viewId: 'notes',
      route: '/notes',
      shortcut: '3',
      enableSettingKey: 'enableNotes',
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      requiresAuth: false,
      defaultConfig: { title: '在线笔记' },
      configSchema: [{ key: 'title', label: '自定义标题', type: 'text', placeholder: '在线笔记' }],
    },
  },
});
