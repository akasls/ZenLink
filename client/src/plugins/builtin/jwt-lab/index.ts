import { KeyRound } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'jwt-lab',
  name: 'JWT 解码器',
  description: '离线解析 JWT Header / Payload JSON，自动换算 iat/nbf/exp 时间戳与过期状态检测',
  category: 'utility',
  version: '1.0.0',
  icon: KeyRound,
  accentColor: '#d946ef',
  iconBg: 'linear-gradient(155deg, #e879f9 0%, #9333ea 100%)',
  order: 52,
  capabilities: {
    app: {
      viewId: 'jwt-lab',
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
        title: 'JWT 解码',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: 'JWT 解码' },
      ],
    },
  },
});
