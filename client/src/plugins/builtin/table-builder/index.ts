import { Table2 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'table-builder',
  name: '表格工坊',
  description: '可视化电子表格编辑器，支持对齐设置、粘贴 Excel/CSV 并一键导出 Markdown / HTML / JSON',
  category: 'productivity',
  version: '1.0.0',
  icon: Table2,
  accentColor: '#22c55e',
  iconBg: 'linear-gradient(155deg, #4ade80 0%, #16a34a 100%)',
  order: 100,
  capabilities: {
    app: {
      viewId: 'table-builder',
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
