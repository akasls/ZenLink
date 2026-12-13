import { Lock } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'crypto-vault',
  name: '加密与哈希',
  description: '浏览器原生 Web Crypto AES-256-GCM 端到端文本加解密与 SHA-256/512 文件哈希校验',
  category: 'utility',
  version: '1.0.0',
  icon: Lock,
  accentColor: '#334155',
  iconBg: 'linear-gradient(155deg, #475569 0%, #0f172a 100%)',
  order: 46,
  capabilities: {
    app: {
      viewId: 'crypto-vault',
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
        title: '加密与哈希',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '加密与哈希' },
      ],
    },
  },
});
