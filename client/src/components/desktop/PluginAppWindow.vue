<script setup lang="ts">
import { ref, computed, watch, provide, onMounted, onUnmounted } from 'vue';
import {
  X,
  Maximize2,
  Minimize2,
  Plus,
  Upload,
  Search,
  PanelLeft,
  Trash2,
  MessageSquare,
  FileText,
  LogOut,
  Image as ImageIcon,
  Folder,
  Hash,
  Bookmark,
  Bot,
  Bell,
  Shield,
  KeyRound,
  ScrollText,
  Globe,
  Clipboard,
  FileCode2,
  CheckCircle2,
  Clock3,
  Repeat,
  ListTodo,
  Terminal,
  Sparkles,
  Database,
  SlidersHorizontal,
  Share2,
  Recycle,
  CalendarPlus,
  CalendarDays,
  Network,
  Settings,
} from 'lucide-vue-next';
import { getAppPluginByViewId } from '@/plugins/registry';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useAuthStore } from '@/stores/auth';
import { confirmBox } from '@/utils/confirm';
import { toast } from '@/components/ui/sonner';
import IosAppIcon from './IosAppIcon.vue';
import type {
  NoteSummary,
  NotesSidebarState,
  AiSidebarState,
  ImgbedSidebarState,
  ReminderSidebarState,
  ClipboardSidebarState,
  ClipboardFilterType,
  DriveSidebarState,
  SnippetSidebarState,
  SnippetCategoryFilter,
  SidebarNavOption,
} from '@/types/plugin-events';

const props = defineProps<{
  activeView: string;
  isLoggedIn: boolean;
  selectedAdminTab: string;
  notesData: NotesSidebarState;
  aiData: AiSidebarState;
  imgbedData: ImgbedSidebarState;
  reminderData: ReminderSidebarState;
  clipboardData: ClipboardSidebarState;
  driveData: DriveSidebarState;
  snippetData: SnippetSidebarState;
}>();

const emit = defineEmits<{
  close: [];
  selectAdminTab: [tab: string];
  createNote: [];
  selectNote: [note: NoteSummary];
  filterNoteCategory: [catId: number | null];
  filterNoteTag: [tag: string | null];
  searchNote: [q: string];
  openNoteGraph: [];
  openNoteShares: [];
  openNoteTrash: [];
  openNoteSettings: [];
  newAiChat: [];
  selectAiChat: [id: string];
  deleteAiChat: [id: string];
  selectImgbedCategory: [cid: string | number];
  uploadImgbed: [];
  createImgbedCategory: [];
  openImgbedTrash: [];
  openImgbedSettings: [];
  searchImgbed: [q: string];
  selectReminderFilter: [f: string];
  createReminder: [];
  openReminderIcs: [];
  searchReminder: [q: string];
  selectClipboardType: [t: ClipboardFilterType];
  createClipboard: [];
  openClipboardShares: [];
  openClipboardTrash: [];
  uploadClipboard: [];
  searchClipboard: [q: string];
  selectDriveMount: [mp: string];
  driveUpload: [];
  driveShares: [];
  driveTrash: [];
  driveSettings: [];
  searchDrive: [q: string];
  selectSnippetCategory: [c: SnippetCategoryFilter];
  createSnippet: [];
  openSnippetTrash: [];
  searchSnippet: [q: string];
}>();

const WINDOW_MAX_KEY = 'zl_window_maximized_v1';
function loadWindowMaximized(): boolean {
  try {
    return localStorage.getItem(WINDOW_MAX_KEY) === '1';
  } catch {
    return false;
  }
}

const wallpaperStore = useWallpaperStore();
const authStore = useAuthStore();
const useDarkSurface = computed(() => !wallpaperStore.isLightWallpaper);
const maximized = ref(loadWindowMaximized());
watch(maximized, (val) => {
  try {
    localStorage.setItem(WINDOW_MAX_KEY, val ? '1' : '0');
  } catch {}
});
const mobileListOpen = ref(false);
const customMobileSidebarToggle = ref<(() => void) | null>(null);
provide('zenWindowMobileSidebar', {
  register(fn: (() => void) | null) {
    customMobileSidebarToggle.value = fn;
  },
});
const showMobileSidebarBtn = computed(
  () => hasWindowSidebar.value || customMobileSidebarToggle.value !== null
);
function handleMobileSidebarClick() {
  if (hasWindowSidebar.value) {
    mobileListOpen.value = !mobileListOpen.value;
  } else {
    customMobileSidebarToggle.value?.();
  }
}
const sidebarSearch = ref('');
const asideRef = ref<HTMLElement | null>(null);

function focusSidebarSearch() {
  const input = asideRef.value?.querySelector<HTMLInputElement>('input[data-sidebar-search]');
  if (input) {
    input.focus();
    input.select();
  }
}

function handleSearchKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && sidebarSearch.value) {
    e.stopPropagation();
    sidebarSearch.value = '';
  }
}

// 关闭离场动画期间保留最后一次打开的视图标识，避免标题栏短暂闪现 "? · 应用"
const displayView = ref<string>(props.activeView && props.activeView !== 'home' ? props.activeView : '');
watch(
  () => props.activeView,
  (v) => {
    if (v && v !== 'home') {
      displayView.value = v;
    }
  }
);
const resolvedView = computed(() => (props.activeView && props.activeView !== 'home' ? props.activeView : displayView.value || props.activeView));

// 天气（天空渐变）、在线观影（黑曜影院）与 YouTube Music（暗色音乐工作台）采用全沉浸无通用顶栏窗口
const isImmersiveApp = computed(
  () =>
    resolvedView.value === 'weather' ||
    resolvedView.value === 'cinema' ||
    resolvedView.value === 'ytmusic'
);
// 这些应用自带完整原生布局，窗口外壳不再叠加左侧栏
const isSelfSplitApp = computed(() =>
  ['memo', 'countdown', 'weather', 'cinema', 'ytmusic', 'image-tools', 'plugins', 'wallpapers'].includes(resolvedView.value)
);
// 其余所有应用由窗口统一提供极简一致的原生左侧导航栏（顶栏彻底零分类堆砌！）
const hasWindowSidebar = computed(() => {
  if (isSelfSplitApp.value) return false;
  if (resolvedView.value === 'imgbed' && !props.isLoggedIn) return false;
  return ['notes', 'ai', 'clipboard', 'reminders', 'snippets', 'openlist', 'imgbed', 'admin'].includes(
    resolvedView.value
  );
});

async function handleWindowLogout() {
  try {
    await confirmBox('确定要退出管理员登录吗？', '退出登录', {
      confirmText: '退出',
      destructive: true,
    });
  } catch {
    return;
  }
  await authStore.logout();
  toast.success('已退出登录');
  emit('close');
}

function handleHeaderDblClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, input, a, select')) return;
  maximized.value = !maximized.value;
}

const activeBottomView = ref<string | null>(null);

const hasPluginSettingsBtn = computed(
  () =>
    ['cinema', 'ytmusic', 'decision-wheel', 'snippets'].includes(props.activeView) ||
    (props.isLoggedIn && ['notes', 'imgbed', 'openlist'].includes(props.activeView))
);

const isPluginSettingsActive = computed(
  () =>
    (props.activeView === 'notes' && activeBottomView.value === 'note-settings') ||
    (props.activeView === 'imgbed' && activeBottomView.value === 'img-settings') ||
    (props.activeView === 'openlist' && activeBottomView.value === 'drive-settings') ||
    (props.activeView === 'cinema' && activeBottomView.value === 'cinema-settings') ||
    (props.activeView === 'ytmusic' && activeBottomView.value === 'ytmusic-settings') ||
    (props.activeView === 'decision-wheel' && activeBottomView.value === 'decision-wheel-settings') ||
    (props.activeView === 'snippets' && activeBottomView.value === 'snippets-settings')
);

const pluginSettingsTitle = computed(() => {
  if (props.activeView === 'notes') return '笔记设置';
  if (props.activeView === 'imgbed') return '图床配置';
  if (props.activeView === 'openlist') return '网盘挂载';
  if (props.activeView === 'cinema') return '播放源设置';
  if (props.activeView === 'ytmusic') return '音乐设置';
  if (props.activeView === 'decision-wheel') return '选项设置';
  if (props.activeView === 'snippets') return 'Nexterm 订阅源设置';
  return '插件设置';
});

function handleOpenPluginSettings() {
  mobileListOpen.value = false;
  if (props.activeView === 'notes') {
    activeBottomView.value = 'note-settings';
    emit('openNoteSettings');
  } else if (props.activeView === 'imgbed') {
    activeBottomView.value = 'img-settings';
    emit('openImgbedSettings');
  } else if (props.activeView === 'openlist') {
    activeBottomView.value = 'drive-settings';
    emit('driveSettings');
  } else if (
    props.activeView === 'cinema' ||
    props.activeView === 'ytmusic' ||
    props.activeView === 'decision-wheel' ||
    props.activeView === 'snippets'
  ) {
    const key = `${props.activeView}-settings`;
    activeBottomView.value = activeBottomView.value === key ? null : key;
    window.dispatchEvent(
      new CustomEvent('zenlink:plugin-settings-toggle', {
        detail: { viewId: props.activeView, open: activeBottomView.value === key },
      })
    );
  }
}

watch(
  () => props.activeView,
  () => {
    sidebarSearch.value = '';
    mobileListOpen.value = false;
    activeBottomView.value = null;
  }
);

watch(sidebarSearch, (q) => {
  if (q.trim()) activeBottomView.value = null;
  if (props.activeView === 'notes') emit('searchNote', q);
  else if (props.activeView === 'clipboard') emit('searchClipboard', q);
  else if (props.activeView === 'reminders') emit('searchReminder', q);
  else if (props.activeView === 'snippets') emit('searchSnippet', q);
  else if (props.activeView === 'openlist') emit('searchDrive', q);
  else if (props.activeView === 'imgbed') emit('searchImgbed', q);
});

const filteredAiConversations = computed(() => {
  const q = sidebarSearch.value.trim().toLowerCase();
  if (!q) return props.aiData.conversations;
  return props.aiData.conversations.filter((c) => String(c.title || '新对话').toLowerCase().includes(q));
});

const activePlugin = computed(() => getAppPluginByViewId(resolvedView.value));

const windowTitle = computed(() => {
  if (resolvedView.value === 'admin') return '系统设置';
  if (resolvedView.value === 'memo') return '备忘录';
  if (resolvedView.value === 'countdown') return '倒数日';
  if (resolvedView.value === 'weather') return '天气';
  if (resolvedView.value === 'plugins') return '插件中心';
  if (resolvedView.value === 'wallpapers') return '主题样式';
  return activePlugin.value?.name || '应用';
});

const ADMIN_TAB_GROUPS = [
  {
    label: '内容管理',
    tabs: [
      { id: 'bookmarks', label: '书签导航', icon: Bookmark },
    ],
  },
  {
    label: '智能与推送',
    tabs: [
      { id: 'ai', label: 'AI 模型', icon: Bot },
      { id: 'notify', label: '通知推送', icon: Bell },
    ],
  },
  {
    label: '系统与安全',
    tabs: [
      { id: 'site', label: '常规设置', icon: Globe },
      { id: 'security', label: '账号安全', icon: Shield },
      { id: 'api', label: '开放 API', icon: KeyRound },
      { id: 'logs', label: '系统日志', icon: ScrollText },
    ],
  },
];

const REMINDER_FILTERS = [
  { id: 'calendar', label: '日历视图', icon: CalendarDays },
  { id: 'todo', label: '全部待办', icon: ListTodo },
  { id: 'upcoming', label: '即将到期', icon: Clock3 },
  { id: 'subscription', label: '订阅续费', icon: Repeat },
  { id: 'completed', label: '已完成', icon: CheckCircle2 },
];

const CLIPBOARD_TYPES: Array<SidebarNavOption<ClipboardFilterType>> = [
  { id: 'all', label: '全部内容', icon: Clipboard },
  { id: 'text', label: '文本片段', icon: FileText },
  { id: 'image', label: '图片记录', icon: ImageIcon },
  { id: 'file', label: '文件传输', icon: Folder },
];

const SNIPPET_CATS: Array<SidebarNavOption<SnippetCategoryFilter>> = [
  { id: 'all', label: '全部片段', icon: FileCode2 },
  { id: 'command', label: '终端命令', icon: Terminal },
  { id: 'code', label: '代码模板', icon: FileCode2 },
  { id: 'prompt', label: 'AI Prompt', icon: Sparkles },
  { id: 'sql', label: 'SQL 查询', icon: Database },
  { id: 'config', label: '配置文件', icon: SlidersHorizontal },
];

function clipboardCount(id: 'all' | 'text' | 'image' | 'file'): number {
  if (id === 'all') return props.clipboardData.total || 0;
  if (id === 'text') return props.clipboardData.textCount || 0;
  if (id === 'image') return props.clipboardData.imageCount || 0;
  return props.clipboardData.fileCount || 0;
}

function onKeydown(e: KeyboardEvent) {
  if (props.activeView === 'home' || e.defaultPrevented) return;
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
    e.preventDefault();
    maximized.value = !maximized.value;
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && hasWindowSidebar.value) {
    const input = asideRef.value?.querySelector<HTMLInputElement>('input[data-sidebar-search]');
    if (input) {
      e.preventDefault();
      if (window.innerWidth < 768) {
        mobileListOpen.value = true;
        requestAnimationFrame(() => focusSidebarSearch());
      } else {
        focusSidebarSearch();
      }
      return;
    }
  }
  if (e.key === 'Escape') {
    if (mobileListOpen.value) {
      mobileListOpen.value = false;
      return;
    }
    // 若当前焦点在输入框/文本域内，先失焦保护编辑态，二次按 ESC 再关闭窗口
    const activeEl = document.activeElement as HTMLElement | null;
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)
    ) {
      activeEl.blur();
      return;
    }
    const hasVisibleSubDialog = Array.from(
      document.querySelectorAll<HTMLElement>('[role="dialog"]:not([data-zen-window-shell])')
    ).some((el) => el.offsetParent !== null);
    if (!hasVisibleSubDialog) {
      emit('close');
    }
  }
}

function onPluginSettingsState(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string; open?: boolean }>)?.detail;
  if (!detail?.viewId || detail.viewId !== props.activeView) return;
  const key = `${detail.viewId}-settings`;
  activeBottomView.value = detail.open ? key : null;
}

let previousFocusEl: HTMLElement | null = null;

onMounted(() => {
  previousFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('zenlink:plugin-settings-state', onPluginSettingsState);
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('zenlink:plugin-settings-state', onPluginSettingsState);
  if (previousFocusEl && document.contains(previousFocusEl)) {
    try {
      previousFocusEl.focus({ preventScroll: true });
    } catch {}
  }
  previousFocusEl = null;
});
</script>

<template>
  <div
    class="fixed inset-0 z-40 flex items-center justify-center bg-black/40 backdrop-blur-md p-2.5 sm:p-5"
    @mousedown.self="emit('close')"
  >
    <div
      :role="activeView !== 'home' ? 'dialog' : undefined"
      :aria-modal="activeView !== 'home' ? 'true' : undefined"
      :aria-label="windowTitle"
      data-zen-window-shell="true"
      class="zen-window-shell zen-os-surface relative flex flex-col backdrop-blur-2xl text-foreground border overflow-hidden shadow-2xl transition-[width,height,max-width,border-radius] duration-200"
      :class="[
        (useDarkSurface && !isImmersiveApp) || activeView === 'cinema' || activeView === 'ytmusic' ? 'dark' : '',
        activeView === 'cinema'
          ? '!border-white/10 !bg-[#111215]'
          : activeView === 'ytmusic'
            ? '!border-white/10 !bg-[#100e13]'
            : '',
        maximized
          ? 'w-full h-[92dvh] sm:h-full rounded-2xl sm:rounded-xl'
          : activeView === 'decision-wheel' || activeView === 'pomodoro' || activeView === 'countdown'
            ? 'w-full h-[86dvh] max-h-[86dvh] sm:max-w-[56rem] sm:h-[80vh] sm:max-h-[46rem] rounded-2xl'
            : activeView === 'weather'
              ? 'w-full h-[86dvh] max-h-[86dvh] sm:max-w-[60rem] sm:h-[84vh] sm:max-h-[84dvh] rounded-2xl'
              : activeView === 'memo' || activeView === 'plugins' || activeView === 'wallpapers'
                ? 'w-full h-[88dvh] max-h-[88dvh] sm:max-w-[64rem] sm:h-[84vh] sm:max-h-[84dvh] rounded-2xl'
                : 'w-full h-[88dvh] max-h-[88dvh] sm:max-w-[78rem] sm:h-[88vh] sm:max-h-[88dvh] rounded-2xl',
      ]"
    >
      <!-- Immersive App Floating Top-Right Controls (Weather & Cinema) -->
      <div
        v-if="isImmersiveApp"
        class="absolute top-3.5 right-4 z-30 flex items-center gap-2 select-none"
      >
        <button
          v-if="hasPluginSettingsBtn"
          type="button"
          class="size-7 rounded-full active:scale-95 backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
          :class="
            isPluginSettingsActive
              ? 'bg-white text-zinc-950'
              : 'bg-white/15 hover:bg-white/25 text-white/90 hover:text-white'
          "
          :title="pluginSettingsTitle"
          :aria-label="pluginSettingsTitle"
          @click="handleOpenPluginSettings"
        >
          <Settings class="size-3.5" />
        </button>
        <button
          type="button"
          class="hidden sm:flex size-7 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 text-white/90 hover:text-white backdrop-blur-md items-center justify-center transition-all cursor-pointer"
          :title="maximized ? '还原窗口' : '全屏展开'"
          :aria-label="maximized ? '还原窗口' : '全屏展开'"
          @click="maximized = !maximized"
        >
          <Minimize2 v-if="maximized" class="size-3.5" />
          <Maximize2 v-else class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-7 rounded-full bg-white/15 hover:bg-white/30 active:scale-95 text-white/90 hover:text-white backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
          title="关闭窗口 (ESC)"
          aria-label="关闭窗口"
          @click="emit('close')"
        >
          <X class="size-3.5" />
        </button>
      </div>

      <!-- Ultra-Clean Native App Header (Left: Icon + Title ONLY; Right: Maximize + Close ONLY) -->
      <header
        v-else
        class="h-12 px-4 sm:px-5 border-b backdrop-blur-xl flex items-center justify-between gap-3 shrink-0 select-none"
        :style="{
          backgroundColor: 'var(--zen-window-header)',
          borderColor: 'var(--zen-glass-border)',
        }"
        @dblclick="handleHeaderDblClick"
      >
        <!-- Left: Pure App Icon + App Name (on mobile, hide app icon when sidebar drawer button is shown) -->
        <div class="flex items-center gap-2.5 min-w-0 shrink-0">
          <button
            v-if="showMobileSidebarBtn"
            type="button"
            class="md:hidden size-7 rounded-lg hover:bg-foreground/10 active:scale-95 text-muted-foreground hover:text-foreground flex items-center justify-center transition-all cursor-pointer"
            title="展开导航栏"
            aria-label="展开导航栏"
            :aria-expanded="mobileListOpen"
            @click="handleMobileSidebarClick"
          >
            <PanelLeft class="size-4" />
          </button>

          <span
            class="zen-os-squircle size-7 rounded-[9px] overflow-hidden shrink-0 items-center justify-center"
            :class="showMobileSidebarBtn ? 'hidden md:flex' : 'flex'"
          >
            <IosAppIcon :plugin-id="activePlugin?.id || resolvedView" size="sm" class="!size-full !rounded-[inherit]" />
          </span>
          <span class="text-sm sm:text-[15px] font-semibold text-foreground truncate">
            {{ windowTitle }}
          </span>
        </div>

        <!-- Right: Plugin Settings (when applicable) + Maximize (desktop only) + Close Circular Controls -->
        <div class="flex items-center gap-2 shrink-0">
          <button
            v-if="hasPluginSettingsBtn"
            type="button"
            class="size-7 rounded-full active:scale-95 flex items-center justify-center transition-all cursor-pointer"
            :class="
              isPluginSettingsActive
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'bg-foreground/[0.08] hover:bg-foreground/15 text-muted-foreground hover:text-foreground'
            "
            :title="pluginSettingsTitle"
            :aria-label="pluginSettingsTitle"
            @click="handleOpenPluginSettings"
          >
            <Settings class="size-3.5" />
          </button>

          <button
            v-if="activeView === 'admin' && isLoggedIn"
            type="button"
            class="size-7 rounded-full bg-foreground/[0.08] hover:bg-destructive/15 active:scale-95 text-muted-foreground hover:text-destructive flex items-center justify-center transition-all cursor-pointer"
            title="退出登录"
            aria-label="退出登录"
            @click="handleWindowLogout"
          >
            <LogOut class="size-3.5" />
          </button>

          <button
            type="button"
            class="hidden sm:flex size-7 rounded-full bg-foreground/[0.08] hover:bg-foreground/15 active:scale-95 text-muted-foreground hover:text-foreground items-center justify-center transition-all cursor-pointer"
            :title="maximized ? '还原窗口 (双击顶栏)' : '全屏展开 (双击顶栏)'"
            :aria-label="maximized ? '还原窗口' : '全屏展开'"
            @click="maximized = !maximized"
          >
            <Minimize2 v-if="maximized" class="size-3.5" />
            <Maximize2 v-else class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full bg-foreground/[0.08] hover:bg-destructive/15 active:scale-95 text-muted-foreground hover:text-destructive flex items-center justify-center transition-all cursor-pointer"
            title="关闭并返回主页 (ESC)"
            aria-label="关闭窗口"
            @click="emit('close')"
          >
            <X class="size-3.5" />
          </button>
        </div>
      </header>

      <!-- Window Body: Unified Left Native Navigation Sidebar + Right Content Stage -->
      <div class="relative flex-1 min-h-0 flex overflow-hidden">
        <!-- Mobile Sidebar Backdrop -->
        <div
          v-if="hasWindowSidebar && mobileListOpen"
          class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px] transition-opacity"
          aria-hidden="true"
          @click="mobileListOpen = false"
        />

        <aside
          v-if="hasWindowSidebar"
          ref="asideRef"
          class="zen-window-aside w-52 sm:w-56 border-r flex-col shrink-0 overflow-hidden z-20 transition-all"
          :class="mobileListOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
          :style="{
            backgroundColor: 'var(--zen-window-header)',
            borderColor: 'var(--zen-glass-border)',
          }"
        >
          <!-- 1. 在线笔记：左边放分类 + 标签（清晰分区），右边显示笔记列表与编辑器！ -->
          <template v-if="activeView === 'notes'">
            <div class="p-3 flex items-center gap-2 shrink-0">
              <div class="relative flex-1 min-w-0">
                <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="sidebarSearch"
                  data-sidebar-search
                  type="text"
                  placeholder="搜索笔记..."
                  aria-label="搜索笔记"
                  class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
                  @keydown="handleSearchKeydown"
                />
                <button
                  v-if="sidebarSearch"
                  type="button"
                  aria-label="清空搜索"
                  class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  @click="sidebarSearch = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
              <button
                type="button"
                class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
                title="新建笔记"
                aria-label="新建笔记"
                @click="activeBottomView = null; emit('createNote'); mobileListOpen = false"
              >
                <Plus class="size-4 stroke-[2.2]" />
              </button>
            </div>

            <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-2">
              <!-- 分类目录（全站统一无分组标题风格） -->
              <div class="space-y-0.5">
                <button
                  type="button"
                  class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                  :class="
                    !activeBottomView && notesData.selectedCategoryId === null && !notesData.selectedTag
                      ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                      : 'text-foreground/85 hover:bg-foreground/[0.06]'
                  "
                  @click="activeBottomView = null; emit('filterNoteCategory', null); emit('filterNoteTag', null); mobileListOpen = false"
                >
                  <span class="flex items-center gap-2 min-w-0">
                    <FileText class="size-3.5 shrink-0 opacity-85" />
                    <span class="truncate">全部笔记</span>
                  </span>
                  <span class="text-[10px] font-mono opacity-80">{{ notesData.notes.length }}</span>
                </button>

                <button
                  v-for="cat in notesData.categories"
                  :key="cat.id"
                  type="button"
                  class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                  :class="
                    !activeBottomView && notesData.selectedCategoryId === cat.id
                      ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                      : 'text-foreground/85 hover:bg-foreground/[0.06]'
                  "
                  @click="activeBottomView = null; emit('filterNoteCategory', cat.id); mobileListOpen = false"
                >
                  <span class="flex items-center gap-2 min-w-0">
                    <Folder class="size-3.5 shrink-0 opacity-85" />
                    <span class="truncate">{{ cat.name }}</span>
                  </span>
                  <span v-if="(cat.count ?? cat.note_count) != null" class="text-[10px] font-mono opacity-80">
                    {{ cat.count ?? cat.note_count }}
                  </span>
                </button>
              </div>

              <!-- 标签目录 -->
              <div v-if="notesData.tags.length > 0" class="pt-2 border-t space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
                <button
                  v-for="t in notesData.tags"
                  :key="t.name"
                  type="button"
                  class="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs transition-colors cursor-pointer text-left"
                  :class="
                    !activeBottomView && notesData.selectedTag === t.name
                      ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                      : 'text-foreground/80 hover:bg-foreground/[0.06]'
                  "
                  @click="activeBottomView = null; emit('filterNoteTag', t.name); mobileListOpen = false"
                >
                  <span class="flex items-center gap-2 min-w-0">
                    <Hash class="size-3 shrink-0 opacity-75" />
                    <span class="truncate">{{ t.name }}</span>
                  </span>
                  <span class="text-[10px] font-mono opacity-75">{{ t.count }}</span>
                </button>
              </div>
            </div>
            <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'note-graph'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = 'note-graph'; emit('openNoteGraph'); mobileListOpen = false"
              >
                <Network class="size-3.5 opacity-80" />
                <span>知识图谱</span>
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'note-shares'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = 'note-shares'; emit('openNoteShares'); mobileListOpen = false"
              >
                <Share2 class="size-3.5 opacity-80" />
                <span>分享管理</span>
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'note-trash'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = 'note-trash'; emit('openNoteTrash'); mobileListOpen = false"
              >
                <Recycle class="size-3.5 opacity-80" />
                <span>回收站</span>
              </button>
            </div>
          </template>

          <!-- 2. AI 助手：左侧搜索 + 新建对话 + 会话列表 -->
          <template v-else-if="activeView === 'ai'">
            <div class="p-3 flex items-center gap-2 shrink-0">
              <div class="relative flex-1 min-w-0">
                <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="sidebarSearch"
                  data-sidebar-search
                  type="text"
                  placeholder="搜索对话..."
                  aria-label="搜索对话"
                  class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
                  @keydown="handleSearchKeydown"
                />
                <button
                  v-if="sidebarSearch"
                  type="button"
                  aria-label="清空搜索"
                  class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  @click="sidebarSearch = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
              <button
                type="button"
                class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
                title="开启新对话"
                aria-label="开启新对话"
                @click="emit('newAiChat'); mobileListOpen = false"
              >
                <Plus class="size-4 stroke-[2.2]" />
              </button>
            </div>

            <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
              <div
                v-for="c in filteredAiConversations"
                :key="c.id"
                role="button"
                tabindex="0"
                class="group flex items-center justify-between gap-1.5 px-3 py-2.5 rounded-xl text-xs transition-colors cursor-pointer"
                :class="aiData.activeConversationId === c.id ? 'bg-primary text-primary-foreground font-semibold shadow-sm' : 'text-foreground/85 hover:bg-foreground/[0.06]'"
                @click="emit('selectAiChat', c.id); mobileListOpen = false"
                @keydown.enter="emit('selectAiChat', c.id); mobileListOpen = false"
                @keydown.space.prevent="emit('selectAiChat', c.id); mobileListOpen = false"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <MessageSquare class="size-3.5 shrink-0 opacity-80" />
                  <span class="truncate">{{ c.title || '新对话' }}</span>
                </div>
                <button
                  type="button"
                  class="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 size-6 rounded-full hover:bg-black/15 flex items-center justify-center shrink-0 transition-opacity cursor-pointer"
                  title="删除对话"
                  aria-label="删除对话"
                  @click.stop="emit('deleteAiChat', c.id)"
                >
                  <Trash2 class="size-3" />
                </button>
              </div>
              <div v-if="filteredAiConversations.length === 0" class="py-10 px-3 text-center text-xs text-muted-foreground space-y-2">
                <div>{{ sidebarSearch.trim() ? '未找到匹配对话' : '暂无历史对话' }}</div>
                <button
                  v-if="sidebarSearch.trim()"
                  type="button"
                  class="px-2.5 py-1 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-[11px] text-foreground transition-colors cursor-pointer"
                  @click="sidebarSearch = ''"
                >
                  清空搜索
                </button>
              </div>
            </div>
          </template>

          <!-- 3. 云剪贴板：统一左侧顶部搜索 + 中部类型过滤 + 左下角分享管理与回收站 -->
          <template v-else-if="activeView === 'clipboard'">
            <div class="p-3 flex items-center gap-2 shrink-0">
              <div class="relative flex-1 min-w-0">
                <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="sidebarSearch"
                  data-sidebar-search
                  type="text"
                  placeholder="搜索闪传..."
                  aria-label="搜索闪传"
                  class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
                  @keydown="handleSearchKeydown"
                />
                <button
                  v-if="sidebarSearch"
                  type="button"
                  aria-label="清空搜索"
                  class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  @click="sidebarSearch = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
              <button
                type="button"
                class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
                title="新建闪传"
                aria-label="新建闪传"
                @click="emit('createClipboard'); mobileListOpen = false"
              >
                <Plus class="size-4 stroke-[2.2]" />
              </button>
            </div>
            <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
              <button
                v-for="t in CLIPBOARD_TYPES"
                :key="t.id"
                type="button"
                class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  !activeBottomView && clipboardData.activeType === t.id
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/85 hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = null; emit('selectClipboardType', t.id); mobileListOpen = false"
              >
                <span class="flex items-center gap-2">
                  <component :is="t.icon" class="size-3.5 opacity-85" />
                  <span>{{ t.label }}</span>
                </span>
                <span class="text-[10px] font-mono opacity-80">{{ clipboardCount(t.id) }}</span>
              </button>
            </div>
            <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'clip-shares'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = 'clip-shares'; emit('openClipboardShares'); mobileListOpen = false"
              >
                <Share2 class="size-3.5 opacity-80" />
                <span>分享管理</span>
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'clip-trash'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = 'clip-trash'; emit('openClipboardTrash'); mobileListOpen = false"
              >
                <Recycle class="size-3.5 opacity-80" />
                <span>回收站</span>
              </button>
            </div>
          </template>

          <!-- 4. 待办提醒：左侧视图导航 + 新建 -->
          <template v-else-if="activeView === 'reminders'">
            <div class="p-3 flex items-center gap-2 shrink-0">
              <div class="relative flex-1 min-w-0">
                <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="sidebarSearch"
                  data-sidebar-search
                  type="text"
                  placeholder="搜索待办..."
                  aria-label="搜索待办"
                  class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
                  @keydown="handleSearchKeydown"
                />
                <button
                  v-if="sidebarSearch"
                  type="button"
                  aria-label="清空搜索"
                  class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  @click="sidebarSearch = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
              <button
                type="button"
                class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
                title="新建待办"
                aria-label="新建待办"
                @click="emit('createReminder'); mobileListOpen = false"
              >
                <Plus class="size-4 stroke-[2.2]" />
              </button>
            </div>
            <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
              <button
                v-for="f in REMINDER_FILTERS"
                :key="f.id"
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  !activeBottomView && reminderData.activeFilter === f.id
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/85 hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = null; emit('selectReminderFilter', f.id); mobileListOpen = false"
              >
                <component :is="f.icon" class="size-3.5 opacity-85" />
                <span>{{ f.label }}</span>
              </button>
            </div>
            <div class="p-2 border-t shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'rem-ics'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                title="获取日历订阅地址 (.ics)"
                @click="activeBottomView = 'rem-ics'; emit('openReminderIcs'); mobileListOpen = false"
              >
                <CalendarPlus class="size-3.5 opacity-80" />
                <span>日历订阅 (.ics)</span>
              </button>
            </div>
          </template>

          <!-- 5. 代码片段：左侧分类导航 + 新建 -->
          <template v-else-if="activeView === 'snippets'">
            <div class="p-3 flex items-center gap-2 shrink-0">
              <div class="relative flex-1 min-w-0">
                <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="sidebarSearch"
                  data-sidebar-search
                  type="text"
                  placeholder="搜索片段..."
                  aria-label="搜索片段"
                  class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
                  @keydown="handleSearchKeydown"
                />
                <button
                  v-if="sidebarSearch"
                  type="button"
                  aria-label="清空搜索"
                  class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  @click="sidebarSearch = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
              <button
                type="button"
                class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
                title="新建片段"
                aria-label="新建片段"
                @click="emit('createSnippet'); mobileListOpen = false"
              >
                <Plus class="size-4 stroke-[2.2]" />
              </button>
            </div>
            <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
              <button
                v-for="c in SNIPPET_CATS"
                :key="c.id"
                type="button"
                class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  !activeBottomView && snippetData.categoryFilter === c.id
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/85 hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = null; emit('selectSnippetCategory', c.id); mobileListOpen = false"
              >
                <span class="flex items-center gap-2">
                  <component :is="c.icon" class="size-3.5 opacity-85" />
                  <span>{{ c.label }}</span>
                </span>
                <span v-if="snippetData.categoryCounts?.[c.id] != null" class="text-[10px] font-mono opacity-80">
                  {{ snippetData.categoryCounts[c.id] }}
                </span>
              </button>
            </div>
            <div class="p-2 border-t shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'snip-trash'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = 'snip-trash'; emit('openSnippetTrash'); mobileListOpen = false"
              >
                <Recycle class="size-3.5 opacity-80" />
                <span>回收站</span>
              </button>
            </div>
          </template>

          <!-- 6. 云盘文件：左侧搜索+上传 + 挂载点列表 + 左下角分享与回收站 -->
          <template v-else-if="activeView === 'openlist'">
            <div class="p-3 flex items-center gap-2 shrink-0">
              <div class="relative flex-1 min-w-0">
                <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="sidebarSearch"
                  data-sidebar-search
                  type="text"
                  placeholder="搜索当前目录..."
                  aria-label="搜索当前目录"
                  class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
                  @keydown="handleSearchKeydown"
                />
                <button
                  v-if="sidebarSearch"
                  type="button"
                  aria-label="清空搜索"
                  class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  @click="sidebarSearch = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
              <button
                v-if="driveData.canUpload"
                type="button"
                class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
                title="上传文件"
                aria-label="上传文件"
                @click="emit('driveUpload'); mobileListOpen = false"
              >
                <Upload class="size-3.5 stroke-[2.2]" />
              </button>
            </div>
            <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
              <button
                v-for="d in driveData.drives"
                :key="d.id"
                type="button"
                :aria-current="driveData.activeMountPath === d.mount_path ? 'page' : undefined"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  !activeBottomView && driveData.activeMountPath === d.mount_path
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/85 hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = null; emit('selectDriveMount', d.mount_path); mobileListOpen = false"
              >
                <Folder class="size-3.5 opacity-85 shrink-0" />
                <span class="truncate">{{ d.name }}</span>
              </button>
              <div v-if="driveData.drives.length === 0" class="py-10 text-center text-xs text-muted-foreground">
                暂无已挂载云盘
              </div>
            </div>
            <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'drive-shares'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = 'drive-shares'; emit('driveShares'); mobileListOpen = false"
              >
                <Share2 class="size-3.5 opacity-80" />
                <span>分享管理</span>
              </button>
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06] transition-colors cursor-pointer text-left"
                @click="emit('driveTrash'); mobileListOpen = false"
              >
                <Recycle class="size-3.5 opacity-80" />
                <span>回收站</span>
              </button>
            </div>
          </template>

          <!-- 7. 图床管理：左侧搜索+上传 + 相册分类 + 底部多选/回收站 -->
          <template v-else-if="activeView === 'imgbed'">
            <div class="p-3 flex items-center gap-2 shrink-0">
              <div class="relative flex-1 min-w-0">
                <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  v-model="sidebarSearch"
                  data-sidebar-search
                  type="text"
                  placeholder="搜索图片..."
                  aria-label="搜索图片"
                  class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
                  @keydown="handleSearchKeydown"
                />
                <button
                  v-if="sidebarSearch"
                  type="button"
                  aria-label="清空搜索"
                  class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  @click="sidebarSearch = ''"
                >
                  <X class="size-2.5" />
                </button>
              </div>
              <button
                type="button"
                class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 shadow-sm cursor-pointer transition-all"
                title="上传图片"
                aria-label="上传图片"
                @click="emit('uploadImgbed'); mobileListOpen = false"
              >
                <Plus class="size-4 stroke-[2.2]" />
              </button>
            </div>
            <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
              <button
                type="button"
                :aria-current="imgbedData.selectedCategoryId === 'all' ? 'page' : undefined"
                class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  !activeBottomView && imgbedData.selectedCategoryId === 'all'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/85 hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = null; emit('selectImgbedCategory', 'all'); mobileListOpen = false"
              >
                <span class="flex items-center gap-2">
                  <ImageIcon class="size-3.5 opacity-85" />
                  <span>全部图片</span>
                </span>
                <span class="text-[10px] font-mono opacity-80">{{ imgbedData.total }}</span>
              </button>
              <button
                v-for="cat in imgbedData.categories"
                :key="cat.id"
                type="button"
                class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  !activeBottomView && String(imgbedData.selectedCategoryId) === String(cat.id)
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/85 hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = null; emit('selectImgbedCategory', cat.id); mobileListOpen = false"
              >
                <span class="flex items-center gap-2 min-w-0">
                  <Folder class="size-3.5 shrink-0 opacity-85" />
                  <span class="truncate">{{ cat.name }}</span>
                </span>
                <span class="text-[10px] font-mono opacity-80">{{ cat.count }}</span>
              </button>
            </div>
            <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <button
                type="button"
                class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                :class="
                  activeBottomView === 'img-trash'
                    ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                    : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
                "
                @click="activeBottomView = 'img-trash'; emit('openImgbedTrash'); mobileListOpen = false"
              >
                <Recycle class="size-3.5 opacity-80" />
                <span>回收站</span>
              </button>
            </div>
          </template>

          <!-- 8. 系统设置：原生 macOS 分组左侧菜单 -->
          <template v-else-if="activeView === 'admin'">
            <nav class="flex-1 overflow-y-auto p-2.5 space-y-3.5">
              <div v-for="group in ADMIN_TAB_GROUPS" :key="group.label" class="space-y-0.5">
                <div class="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/75">
                  {{ group.label }}
                </div>
                <button
                  v-for="tab in group.tabs"
                  :key="tab.id"
                  type="button"
                  :aria-current="selectedAdminTab === tab.id ? 'page' : undefined"
                  class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer text-left"
                  :class="
                    selectedAdminTab === tab.id
                      ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
                      : 'text-foreground/85 hover:bg-foreground/[0.06]'
                  "
                  @click="emit('selectAdminTab', tab.id); mobileListOpen = false"
                >
                  <component :is="tab.icon" class="size-3.5 opacity-85 shrink-0" />
                  <span class="truncate">{{ tab.label }}</span>
                </button>
              </div>
            </nav>
          </template>
        </aside>

        <!-- Active Plugin App Body -->
        <div class="zen-plugin-stage flex-1 min-w-0 min-h-0 overflow-y-auto flex flex-col">
          <slot />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.zen-window-aside button:focus-visible,
.zen-window-aside [role='button']:focus-visible {
  outline: 2px solid hsl(var(--primary) / 0.65);
  outline-offset: -2px;
}
.zen-window-aside button:active {
  transform: scale(0.985);
}
.zen-window-aside .font-mono {
  font-variant-numeric: tabular-nums;
}
</style>
