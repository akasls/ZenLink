import { Wrench } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'devtools',
  name: '开发工具箱',
  description: 'JSON 格式化、Base64/URL 编解码、时间戳、UUID/强密码、正则测试、色值转换一站式离线工具',
  category: 'utility',
  version: '1.0.0',
  icon: Wrench,
  accentColor: '#6366f1',
  iconBg: 'linear-gradient(155deg, #6366f1 0%, #3730a3 100%)',
  order: 38,
  capabilities: {
    app: {
      viewId: 'devtools',
      component: () => import('./App.vue'),
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x2',
      allowMultiple: false,
      defaultConfig: {
        title: '开发工具箱',
      },
      configSchema: [
        { key: 'title', label: '显示名称', type: 'text', placeholder: '开发工具箱' },
      ],
    },
  },
});
