import { TerminalSquare } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'curl-lab',
  name: 'cURL 解析器',
  description: '离线解析 cURL 命令为结构化请求头/参数，一键转换为 Fetch、Axios 与 Python Requests 代码',
  category: 'utility',
  version: '1.0.0',
  icon: TerminalSquare,
  accentColor: '#0ea5e9',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #0284c7 100%)',
  order: 95,
  capabilities: {
    app: {
      viewId: 'curl-lab',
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
