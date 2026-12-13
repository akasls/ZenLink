import { ClipboardList } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'worklog',
  name: '日报助手',
  description: '快速记录今日完成、进行中与明日计划，一键生成整洁 Markdown 工作日报',
  category: 'productivity',
  version: '1.0.0',
  icon: ClipboardList,
  accentColor: '#3b82f6',
  iconBg: 'linear-gradient(155deg, #60a5fa 0%, #2563eb 100%)',
  order: 117,
  capabilities: {
    app: {
      viewId: 'worklog',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1'],
      defaultSize: '1x1',
      allowMultiple: false,
      defaultConfig: {},
    },
  },
});
