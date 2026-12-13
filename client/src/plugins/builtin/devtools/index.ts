import { Wrench } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'devtools',
  name: '开发工具箱',
  description: '一站式离线开发者套件：聚合 JSON/SQL/JWT/格式互转、加密哈希、cURL/Cron/子网/Linux 与文本测试数据等 20+ 工具',
  category: 'utility',
  version: '1.0.0',
  icon: Wrench,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #6366f1 0%, #3730a3 100%)',
  order: 38,
  capabilities: {
    app: {
      viewId: 'devtools',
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
        title: '开发工具箱',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '开发工具箱' },
      ],
    },
  },
});
