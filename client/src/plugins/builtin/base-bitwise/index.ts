import { Binary } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'base-bitwise',
  name: '进制与位运算',
  description: '二进制/八进制/十进制/十六进制四向实时互转与 32 位可点击 Bit 矩阵实验室',
  category: 'utility',
  version: '1.0.0',
  icon: Binary,
  accentColor: '#0ea5e9',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #1d4ed8 100%)',
  order: 50,
  capabilities: {
    app: {
      viewId: 'base-bitwise',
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
        title: '进制位运算',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '进制位运算' },
      ],
    },
  },
});
