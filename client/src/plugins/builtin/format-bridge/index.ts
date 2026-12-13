import { ArrowLeftRight } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'format-bridge',
  name: '格式互转桥',
  description: '离线 JSON、YAML、.env 环境变量与 URL Query 参数双向无损互转',
  category: 'utility',
  version: '1.0.0',
  icon: ArrowLeftRight,
  accentColor: '#10b981',
  iconBg: 'linear-gradient(155deg, #34d399 0%, #059669 100%)',
  order: 97,
  capabilities: {
    app: {
      viewId: 'format-bridge',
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
