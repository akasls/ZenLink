import { Table2 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'data-viewer',
  name: '数据表格工坊',
  description: '粘贴 CSV 或 JSON 数组即时生成可检索排序表格，一键互转导出 JSON / CSV / Markdown 表格',
  category: 'utility',
  version: '1.0.0',
  icon: Table2,
  accentColor: '#10b981',
  iconBg: 'linear-gradient(155deg, #34d399 0%, #059669 100%)',
  order: 45,
  capabilities: {
    app: {
      viewId: 'data-viewer',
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
        title: '数据表格',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '数据表格' },
      ],
    },
  },
});
