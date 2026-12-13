import { CaseSensitive } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'case-studio',
  name: '命名风格转换',
  description: '一键将标识符转换为 camelCase、PascalCase、snake_case、kebab-case 与常量命名',
  category: 'utility',
  version: '1.0.0',
  icon: CaseSensitive,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #818cf8 0%, #4338ca 100%)',
  order: 112,
  capabilities: {
    app: {
      viewId: 'case-studio',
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
