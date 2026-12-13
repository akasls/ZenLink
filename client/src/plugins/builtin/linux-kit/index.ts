import { Terminal } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'linux-kit',
  name: 'Linux 工具箱',
  description: '可视化 chmod 权限位计算器（755/644）与 Docker / Git / Systemd / SSH 高频命令速查',
  category: 'utility',
  version: '1.0.0',
  icon: Terminal,
  accentColor: '#334155',
  iconBg: 'linear-gradient(155deg, #334155 0%, #0f172a 100%)',
  order: 101,
  capabilities: {
    app: {
      viewId: 'linux-kit',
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
