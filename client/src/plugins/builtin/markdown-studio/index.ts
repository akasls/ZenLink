import { FileText } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'markdown-studio',
  name: 'Markdown 工坊',
  description: '离线双栏实时 Markdown 排版编辑器，支持快捷格式栏、多文档草稿与 HTML/MD 导出',
  category: 'productivity',
  version: '1.0.0',
  icon: FileText,
  accentColor: '#0f172a',
  iconBg: 'linear-gradient(155deg, #334155 0%, #0f172a 100%)',
  order: 27,
  capabilities: {
    app: {
      viewId: 'markdown-studio',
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
        title: 'Markdown 工坊',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: 'Markdown 工坊' },
      ],
    },
  },
});
