import { Settings } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'settings',
  name: '系统设置',
  description: '管理站点配置、书签分类、AI 模型、存储挂载、安全会话与日志',
  category: 'workspace',
  version: '1.0.0',
  icon: Settings,
  accentColor: '#64748b',
  iconBg: 'linear-gradient(155deg, #94a3b8 0%, #475569 100%)',
  order: 140,
  capabilities: {
    app: {
      viewId: 'admin',
      route: '/admin/bookmarks',
      requiresAuth: true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1'],
      defaultSize: '1x1',
      allowMultiple: false,
      requiresAuth: true,
      defaultConfig: { title: '系统设置' },
      configSchema: [{ key: 'title', label: '自定义标题', type: 'text', placeholder: '系统设置' }],
    },
  },
});
