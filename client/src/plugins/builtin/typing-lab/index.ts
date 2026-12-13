import { Keyboard } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'typing-lab',
  name: '键速实验室',
  description: 'WPM 实时中英文/代码打字测速与机械键盘按键触发检测器，离线零延迟',
  category: 'utility',
  version: '1.0.0',
  icon: Keyboard,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #818cf8 0%, #4338ca 100%)',
  order: 44,
  capabilities: {
    app: {
      viewId: 'typing-lab',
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
        title: '键速实验室',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '键速实验室' },
      ],
    },
  },
});
