import { ListTree } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'outliner',
  name: '大纲笔记',
  description: '幕布 / Workflowy 风格层级大纲树，支持 Tab 缩进、Shift+Tab 反缩进与一键导出 Markdown',
  category: 'productivity',
  version: '1.0.0',
  icon: ListTree,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #818cf8 0%, #4f46e5 100%)',
  order: 26,
  capabilities: {
    app: {
      viewId: 'outliner',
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
        title: '大纲笔记',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '大纲笔记' },
      ],
    },
  },
});
