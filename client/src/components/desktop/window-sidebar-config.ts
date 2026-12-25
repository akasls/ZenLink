import {
  Bookmark,
  Bot,
  Bell,
  Globe,
  Shield,
  KeyRound,
  ScrollText,
  CalendarDays,
  ListTodo,
  Clock3,
  Repeat,
  CheckCircle2,
  Clipboard,
  FileText,
  Image as ImageIcon,
  Folder,
  FileCode2,
  Terminal,
  Sparkles,
  Database,
  SlidersHorizontal,
  Zap,
  Users,
} from 'lucide-vue-next';
import type {
  ClipboardFilterType,
  SnippetCategoryFilter,
  SidebarNavOption,
} from '@/types/plugin-events';

export const IMMERSIVE_VIEWS = new Set(['weather', 'cinema', 'ytmusic']);

export const SELF_SPLIT_VIEWS = new Set([
  'memo',
  'countdown',
  'weather',
  'cinema',
  'ytmusic',
  'image-tools',
  'plugins',
  'wallpapers',
]);

export const WINDOW_SIDEBAR_VIEWS = new Set([
  'notes',
  'ai',
  'clipboard',
  'reminders',
  'snippets',
  'openlist',
  'imgbed',
  'admin',
]);

export const STATIC_WINDOW_TITLES: Record<string, string> = {
  admin: '系统设置',
  memo: '备忘录',
  countdown: '倒数日',
  weather: '天气',
  plugins: '插件中心',
  wallpapers: '主题样式',
};

export const PLUGIN_SETTINGS_TITLES: Record<string, string> = {
  notes: '笔记设置',
  imgbed: '图床配置',
  openlist: '网盘挂载',
  cinema: '播放源设置',
  ytmusic: '音乐设置',
  'decision-wheel': '选项设置',
  snippets: 'Nexterm 订阅源设置',
};

export const ADMIN_TAB_GROUPS = [
  {
    label: '内容管理',
    tabs: [{ id: 'bookmarks', label: '书签导航', icon: Bookmark }],
  },
  {
    label: '智能与推送',
    tabs: [
      { id: 'ai', label: 'AI 模型', icon: Bot },
      { id: 'notify', label: '通知推送', icon: Bell },
      { id: 'automations', label: '自动化', icon: Zap },
    ],
  },
  {
    label: '系统与安全',
    tabs: [
      { id: 'site', label: '常规设置', icon: Globe },
      { id: 'users', label: '成员与主页', icon: Users },
      { id: 'security', label: '账号安全', icon: Shield },
      { id: 'api', label: '开放 API', icon: KeyRound },
      { id: 'logs', label: '系统日志', icon: ScrollText },
    ],
  },
];

export const REMINDER_FILTERS = [
  { id: 'calendar', label: '日历视图', icon: CalendarDays },
  { id: 'todo', label: '全部待办', icon: ListTodo },
  { id: 'upcoming', label: '即将到期', icon: Clock3 },
  { id: 'subscription', label: '订阅续费', icon: Repeat },
  { id: 'completed', label: '已完成', icon: CheckCircle2 },
];

export const CLIPBOARD_TYPES: Array<SidebarNavOption<ClipboardFilterType>> = [
  { id: 'all', label: '全部内容', icon: Clipboard },
  { id: 'text', label: '文本片段', icon: FileText },
  { id: 'image', label: '图片记录', icon: ImageIcon },
  { id: 'file', label: '文件传输', icon: Folder },
];

export const SNIPPET_CATS: Array<SidebarNavOption<SnippetCategoryFilter>> = [
  { id: 'all', label: '全部片段', icon: FileCode2 },
  { id: 'command', label: '终端命令', icon: Terminal },
  { id: 'code', label: '代码模板', icon: FileCode2 },
  { id: 'prompt', label: 'AI Prompt', icon: Sparkles },
  { id: 'sql', label: 'SQL 查询', icon: Database },
  { id: 'config', label: '配置文件', icon: SlidersHorizontal },
];
