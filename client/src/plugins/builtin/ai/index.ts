import { Bot } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'ai',
  name: 'AI 助手',
  description: '多模型对话工作台，支持关联笔记上下文与项目分组',
  category: 'workspace',
  version: '1.0.0',
  icon: Bot,
  accentColor: '#3b82f6',
  iconBg: 'linear-gradient(155deg, #4f86f7 0%, #2563eb 100%)',
  order: 100,
  capabilities: {
    app: {
      viewId: 'ai',
      route: '/ai',
      shortcut: '2',
      enableSettingKey: 'enableAi',
      requiresAuth: true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '1x1',
      allowMultiple: false,
      requiresAuth: true,
      defaultConfig: { title: 'AI 助手' },
      configSchema: [{ key: 'title', label: '自定义标题', type: 'text', placeholder: 'AI 助手' }],
    },
  },
});
