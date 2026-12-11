import { Folder } from 'lucide-vue-next';
import { definePlugin } from '../../types';

export default definePlugin({
  id: 'plugin-folder',
  name: '插件文件夹',
  description: '将多个桌面插件图标收纳到一个 iOS 风格文件夹中',
  category: 'utility',
  version: '1.0.0',
  icon: Folder,
  accentColor: '#64748b',
  iconBg: 'linear-gradient(135deg, #64748b 0%, #334155 100%)',
  order: 95,
  capabilities: {
    widget: {
      component: () => import('./Widget.vue'),
      sizes: ['1x1'],
      defaultSize: '1x1',
      allowMultiple: true,
      defaultConfig: {
        title: '文件夹',
        items: [] as string[],
      },
      configSchema: [
        {
          key: 'title',
          label: '文件夹名称',
          type: 'text',
          placeholder: '如：效率工具',
        },
      ],
    },
  },
});
