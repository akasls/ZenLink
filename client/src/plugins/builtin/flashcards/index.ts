import { Layers } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'flashcards',
  name: '闪卡记忆',
  description: 'Anki 风格 3D 翻面记忆闪卡，内置编程/英语/Linux 牌组，支持自定义卡片与掌握进度追踪',
  category: 'productivity',
  version: '1.0.0',
  icon: Layers,
  accentColor: '#8b5cf6',
  iconBg: 'linear-gradient(155deg, #a78bfa 0%, #6d28d9 100%)',
  order: 33,
  capabilities: {
    app: {
      viewId: 'flashcards',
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
        title: '闪卡记忆',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '闪卡记忆' },
      ],
    },
  },
});
