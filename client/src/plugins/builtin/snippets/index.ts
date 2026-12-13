import { Terminal } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'snippets',
  name: '代码片段',
  description: '常用命令、脚本、SQL 与配置片段仓库，支持一键复制',
  category: 'workspace',
  version: '1.0.0',
  icon: Terminal,
  accentColor: '#334155',
  iconBg: 'linear-gradient(155deg, #475569 0%, #1e293b 100%)',
  order: 110,
  capabilities: {
    app: {
      viewId: 'snippets',
      route: '/snippets',
      shortcut: '8',
      enableSettingKey: 'enableSnippets',
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      requiresAuth: false,
      defaultConfig: { title: '代码片段' },
      configSchema: [{ key: 'title', label: '自定义标题', type: 'text', placeholder: '代码片段' }],
    },
  },
});
