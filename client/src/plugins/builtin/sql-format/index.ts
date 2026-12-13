import { Database } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'sql-format',
  name: 'SQL 美化器',
  description: '离线 SQL 语句格式化、压缩与关键字大小写转换，支持 MySQL / PostgreSQL / SQLite',
  category: 'utility',
  version: '1.0.0',
  icon: Database,
  accentColor: '#3b82f6',
  iconBg: 'linear-gradient(155deg, #60a5fa 0%, #1d4ed8 100%)',
  order: 106,
  capabilities: {
    app: {
      viewId: 'sql-format',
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
