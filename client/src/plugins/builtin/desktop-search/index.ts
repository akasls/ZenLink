import { Search } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'desktop-search',
  name: '聚合搜索',
  description: '支持多搜索引擎切换、网址直达、站内书签即时过滤与 Spotlight 唤起，可自由调整样式与宽度',
  category: 'utility',
  version: '1.0.0',
  icon: Search,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #818cf8 0%, #4f46e5 100%)',
  order: 6,
  capabilities: {
    app: {
      viewId: 'desktop-search',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['4x1', '6x1', '8x1', 'full'],
      defaultSize: '8x1',
      allowMultiple: false,
      defaultConfig: {
        searchStyle: 'pill',
        searchWidth: 'wide',
        borderless: true,
      },
      configSchema: [
        {
          key: 'searchStyle',
          label: '搜索框样式',
          type: 'select',
          options: [
            { label: '胶囊流线', value: 'pill' },
            { label: '现代圆角', value: 'rounded' },
            { label: '极简底线', value: 'minimal' },
          ],
        },
        {
          key: 'searchWidth',
          label: '通栏宽度',
          type: 'select',
          options: [
            { label: '紧凑', value: 'compact' },
            { label: '标准', value: 'normal' },
            { label: '宽屏', value: 'wide' },
          ],
        },
        { key: 'borderless', label: '无边框悬浮显示', type: 'switch', placeholder: '去除卡片与外框边框' },
      ],
    },
  },
});
