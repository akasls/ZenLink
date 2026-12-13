import { Clock3 } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'desktop-clock',
  name: '时钟与计时',
  description: '桌面数字时钟，内置世界时钟、秒表倒计时、下班倒计时与时光进度',
  category: 'utility',
  version: '2.0.0',
  icon: Clock3,
  accentColor: '#0ea5e9',
  iconBg: 'linear-gradient(155deg, #38bdf8 0%, #0284c7 100%)',
  order: 5,
  capabilities: {
    app: {
      viewId: 'desktop-clock',
      component: () => import('./App.vue'),
      requiresAuth: false,
      canGuestAccess: () => true,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['2x1', '4x1', '2x2', '4x2', 'full'],
      defaultSize: '4x1',
      allowMultiple: false,
      defaultConfig: {
        clockStyle: 'classic',
        clockSize: 'md',
        clock24h: true,
        clockShowSeconds: false,
        clockShowDate: true,
        borderless: true,
      },
      configSchema: [
        {
          key: 'clockStyle',
          label: '时钟风格',
          type: 'select',
          options: [
            { label: '极简细体（瑞士风）', value: 'classic' },
            { label: '现代粗体（紧凑重心）', value: 'editorial' },
            { label: '极客等宽（机械数字）', value: 'mono' },
            { label: '横向分栏（时间日期并排）', value: 'split' },
          ],
        },
        {
          key: 'clockSize',
          label: '文字大小',
          type: 'select',
          options: [
            { label: '精致小号', value: 'sm' },
            { label: '标准中号', value: 'md' },
            { label: '沉浸大号', value: 'lg' },
          ],
        },
        { key: 'borderless', label: '无边框悬浮显示', type: 'switch', placeholder: '去掉外框直接悬浮在壁纸上' },
        { key: 'clock24h', label: '24 小时制', type: 'switch' },
        { key: 'clockShowSeconds', label: '显示秒数', type: 'switch' },
        { key: 'clockShowDate', label: '显示日期与星期', type: 'switch' },
      ],
    },
  },
});
