import { GitCompareArrows } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'json-diff',
  name: 'JSON 结构对比',
  description: '递归对比两份 JSON 配置或接口响应，精确列出新增、删除与变更的字段路径',
  category: 'utility',
  version: '1.0.0',
  icon: GitCompareArrows,
  accentColor: '#14b8a6',
  iconBg: 'linear-gradient(155deg, #2dd4bf 0%, #0d9488 100%)',
  order: 111,
  capabilities: {
    app: {
      viewId: 'json-diff',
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
