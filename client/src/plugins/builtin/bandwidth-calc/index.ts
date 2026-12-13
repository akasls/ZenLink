import { Gauge } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'bandwidth-calc',
  name: '传输速度估算',
  description: '文件下载、NAS 备份与跨网传输耗时估算，一键对比 100M / 千兆 / 2.5G / 万兆带宽',
  category: 'utility',
  version: '1.0.0',
  icon: Gauge,
  accentColor: '#06b6d4',
  iconBg: 'linear-gradient(155deg, #22d3ee 0%, #0284c7 100%)',
  order: 105,
  capabilities: {
    app: {
      viewId: 'bandwidth-calc',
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
