import { Braces } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'mock-data',
  name: '测试数据工坊',
  description: '离线批量生成开发测试数据（姓名、邮箱、UUID、IP、时间），一键导出 JSON / CSV / SQL',
  category: 'utility',
  version: '1.0.0',
  icon: Braces,
  accentColor: '#f97316',
  iconBg: 'linear-gradient(155deg, #fb923c 0%, #c2410c 100%)',
  order: 109,
  capabilities: {
    app: {
      viewId: 'mock-data',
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
