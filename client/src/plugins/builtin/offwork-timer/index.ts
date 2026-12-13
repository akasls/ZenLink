import { Briefcase } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'offwork-timer',
  name: '下班倒计时',
  description: '实时下班倒计时、发薪日与周末倒数、今日已赚实时跳动（支持隐私隐藏金额）',
  category: 'utility',
  version: '1.0.0',
  icon: Briefcase,
  accentColor: '#f59e0b',
  iconBg: 'linear-gradient(155deg, #fbbf24 0%, #f97316 100%)',
  order: 93,
  capabilities: {
    app: {
      viewId: 'offwork-timer',
      component: () => import('./App.vue'),
      requiresAuth: false,
    },
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1', '2x2', '4x2'],
      defaultSize: '4x2',
      allowMultiple: false,
      defaultConfig: {},
    },
  },
});
