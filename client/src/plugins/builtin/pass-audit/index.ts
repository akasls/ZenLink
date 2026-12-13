import { ShieldCheck } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'pass-audit',
  name: '密码安全实验室',
  description: '纯本地离线密码信息熵体检、破解耗时估算与高安全易记词组密码生成器',
  category: 'utility',
  version: '1.0.0',
  icon: ShieldCheck,
  accentColor: '#10b981',
  iconBg: 'linear-gradient(155deg, #34d399 0%, #047857 100%)',
  order: 43,
  capabilities: {
    app: {
      viewId: 'pass-audit',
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
        title: '密码安全',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '密码安全' },
      ],
    },
  },
});
