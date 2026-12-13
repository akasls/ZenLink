import { Smile } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'symbol-picker',
  name: '符号与表情',
  description: '高频箭头、数学公式、星标徽章、货币与常用 Emoji 一键点击复制，自动记住最近使用',
  category: 'utility',
  version: '1.0.0',
  icon: Smile,
  accentColor: '#f59e0b',
  iconBg: 'linear-gradient(155deg, #fde047 0%, #f59e0b 100%)',
  order: 51,
  capabilities: {
    app: {
      viewId: 'symbol-picker',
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
        title: '符号与表情',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '符号与表情' },
      ],
    },
  },
});
