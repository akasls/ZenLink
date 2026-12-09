import { Hourglass } from 'lucide-vue-next';
import { definePlugin } from '../../types';

const nextYear = new Date().getFullYear() + 1;

export default definePlugin({
  id: 'countdown',
  name: '倒数日',
  description: '追踪重要节点或纪念日，支持在桌面添加多个倒计时卡片',
  category: 'utility',
  version: '1.0.0',
  icon: Hourglass,
  accentColor: '#06b6d4',
  iconBg: 'linear-gradient(155deg, #22d3ee 0%, #0891b2 100%)',
  order: 40,
  capabilities: {
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1', '2x1'],
      defaultSize: '2x1',
      allowMultiple: true,
      defaultConfig: {
        title: `${nextYear} 新年`,
        targetDate: `${nextYear}-01-01`,
      },
      configSchema: [
        { key: 'title', label: '事件名称', type: 'text', placeholder: '例如：版本发布 / 假期' },
        { key: 'targetDate', label: '目标日期', type: 'date' },
      ],
    },
  },
});
