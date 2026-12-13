import { Eye } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'eye-care',
  name: '护眼夜览',
  description: '20-20-20 科学护眼远眺提醒与全局 iOS Night Shift 暖色温滤镜',
  category: 'productivity',
  version: '1.0.0',
  icon: Eye,
  accentColor: '#f59e0b',
  iconBg: 'linear-gradient(155deg, #fbbf24 0%, #d97706 100%)',
  order: 32,
  capabilities: {
    app: {
      viewId: 'eye-care',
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
        title: '护眼夜览',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '护眼夜览' },
      ],
    },
  },
});
