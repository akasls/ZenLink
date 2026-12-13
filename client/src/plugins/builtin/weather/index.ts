import { CloudSun } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'weather',
  name: '天气',
  description: '实时天气、空气质量、24 小时温度曲线与 7 日天气预报，支持切换全国及全球城市',
  category: 'utility',
  version: '1.0.0',
  icon: CloudSun,
  accentColor: '#3b82f6',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #2563eb 100%)',
  order: 22,
  capabilities: {
    app: {
      viewId: 'weather',
      route: '/weather',
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '2x2',
      allowMultiple: false,
      defaultConfig: {
        title: '天气',
        city: '',
      },
      configSchema: [
        { key: 'city', label: '默认城市', type: 'text', placeholder: '留空自动按 IP 定位，或输入城市名' },
      ],
    },
  },
});
