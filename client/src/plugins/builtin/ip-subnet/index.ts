import { Network } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'ip-subnet',
  name: '网络与子网',
  description: 'IPv4 CIDR 子网掩码/网段/可用主机计算器与常用 TCP/UDP 服务端口速查表',
  category: 'utility',
  version: '1.0.0',
  icon: Network,
  accentColor: '#0284c7',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #0369a1 100%)',
  order: 47,
  capabilities: {
    app: {
      viewId: 'ip-subnet',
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
        title: '网络与子网',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '网络与子网' },
      ],
    },
  },
});
