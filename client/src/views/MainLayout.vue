<script setup lang="ts">
import { ref, reactive, computed, defineAsyncComponent, onMounted, onUnmounted, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { usePluginStore } from '@/stores/plugins';
import { bookmarkApi, categoryApi, bootstrapApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { defineAsyncApp } from '@/utils/async-app';
import { getAppPlugins, getAppPluginByViewId, getDynamicAppPlugins, resolvePluginAppComponent } from '@/plugins/registry';
import { hydrateRemoteCustomPlugins, loadRemoteCustomPlugins } from '@/plugins/sandbox-runtime';
import type { Bookmark, CategoryItem } from '@/types/bookmark';
import type {
  PluginOpenPayload,
  NotesPanelHandle,
  SnippetsPanelHandle,
  AiChatPanelHandle,
  ImageHostPanelHandle,
  OpenListPanelHandle,
  RemindersPanelHandle,
  ClipboardPanelHandle,
  MemoAppHandle,
  CountdownAppHandle,
  NotesSidebarState,
  AiSidebarState,
  ImgbedSidebarState,
  ReminderSidebarState,
  ClipboardSidebarState,
  DriveSidebarState,
  SnippetSidebarState,
} from '@/types/plugin-events';

import DesktopHome from '@/components/desktop/DesktopHome.vue';

// 所有插件窗口、抽屉与重型弹窗均按需异步懒加载（内置核心应用统一具备加载态与 Chunk 过期一键恢复）
const PluginAppWindow = defineAsyncComponent(() => import('@/components/desktop/PluginAppWindow.vue'));
const PluginCenterApp = defineAsyncApp(() => import('@/components/desktop/PluginCenterApp.vue'));
const WallpaperCenterApp = defineAsyncApp(() => import('@/components/desktop/WallpaperCenterApp.vue'));
const IosShortcutsOverlay = defineAsyncComponent(() => import('@/components/desktop/IosShortcutsOverlay.vue'));
import IosDynamicIsland from '@/components/desktop/IosDynamicIsland.vue';
const AddBookmarkDialog = defineAsyncComponent(() => import('@/components/AddBookmarkDialog.vue'));
const EditBookmarkDialog = defineAsyncComponent(() => import('@/components/EditBookmarkDialog.vue'));
const LoginDialog = defineAsyncComponent(() => import('@/components/LoginDialog.vue'));
const AdminPanel = defineAsyncApp(() => import('@/components/AdminPanel.vue'));
const NotesPanel = defineAsyncApp(() => import('@/components/NotesPanel.vue'));
const SnippetsPanel = defineAsyncApp(() => import('@/components/SnippetsPanel.vue'));
const AIChatPanel = defineAsyncApp(() => import('@/components/AIChatPanel.vue'));
const ImageHostPanel = defineAsyncApp(() => import('@/components/ImageHostPanel.vue'));
const PublicImgbedPanel = defineAsyncApp(() => import('@/components/PublicImgbedPanel.vue'));
const OpenListPanel = defineAsyncApp(() => import('@/components/OpenListPanel.vue'));
const RemindersPanel = defineAsyncApp(() => import('@/components/RemindersPanel.vue'));
const ClipboardPanel = defineAsyncApp(() => import('@/components/ClipboardPanel.vue'));
const MemoApp = defineAsyncApp(() => import('@/plugins/builtin/quick-memo/MemoApp.vue'));
const CountdownApp = defineAsyncApp(() => import('@/plugins/builtin/countdown/CountdownApp.vue'));
const WeatherApp = defineAsyncApp(() => import('@/plugins/builtin/weather/WeatherApp.vue'));
const CommandPalette = defineAsyncComponent(() => import('@/components/CommandPalette.vue'));

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();
const siteStore = useSiteStore();
const pluginStore = usePluginStore();

const showLoginDialog = ref(false);
const showCommandPalette = ref(false);
const showShortcutsOverlay = ref(false);
const pendingTargetView = ref<string>('');

type AppViewId =
  | 'home'
  | 'admin'
  | 'notes'
  | 'snippets'
  | 'ai'
  | 'imgbed'
  | 'openlist'
  | 'reminders'
  | 'clipboard'
  | 'memo'
  | 'countdown'
  | 'weather'
  | 'plugins'
  | 'wallpapers'
  | (string & {});

const currentView = ref<AppViewId>(((route.meta.view as AppViewId) || 'home'));

const ADMIN_ONLY_WORKSPACE_VIEWS = new Set(['ai', 'clipboard', 'reminders', 'snippets']);

function canGuestAccessView(v: string): boolean {
  if (v === 'home' || v === 'memo' || v === 'countdown' || v === 'weather' || v === 'plugins' || v === 'wallpapers') return true;
  const plugin = getAppPluginByViewId(v);
  if (plugin?.capabilities.app) {
    if (plugin.capabilities.app.canGuestAccess) {
      return plugin.capabilities.app.canGuestAccess(siteStore);
    }
    if (plugin.capabilities.app.requiresAuth === false) return true;
  }
  return false;
}

function canCurrentUserAccessView(v: string): boolean {
  if (authStore.isAdmin) return true;
  if (!authStore.token) return canGuestAccessView(v);
  if (ADMIN_ONLY_WORKSPACE_VIEWS.has(v)) return false;
  if ((v === 'imgbed' || v === 'openlist') && !canGuestAccessView(v)) return false;
  return true;
}

const visitedViews = reactive<Record<string, boolean>>({
  notes: currentView.value === 'notes' && canCurrentUserAccessView('notes'),
  snippets: currentView.value === 'snippets' && canCurrentUserAccessView('snippets'),
  ai: currentView.value === 'ai' && canCurrentUserAccessView('ai'),
  imgbed: currentView.value === 'imgbed' && canCurrentUserAccessView('imgbed'),
  openlist: currentView.value === 'openlist' && canCurrentUserAccessView('openlist'),
  reminders: currentView.value === 'reminders' && canCurrentUserAccessView('reminders'),
  clipboard: currentView.value === 'clipboard' && canCurrentUserAccessView('clipboard'),
  memo: currentView.value === 'memo',
  countdown: currentView.value === 'countdown',
  weather: currentView.value === 'weather',
  plugins: currentView.value === 'plugins',
  wallpapers: currentView.value === 'wallpapers',
});

const dynamicAppPlugins = computed(() => getDynamicAppPlugins());
const recentViews = ref<string[]>([]);
const hasOpenedWindow = computed(
  () => currentView.value !== 'home' || Object.values(visitedViews).some(Boolean)
);

function markViewVisited(v: string) {
  if (v && v !== 'home' && v !== 'admin') {
    visitedViews[v] = true;
    if (v !== 'plugins' && v !== 'wallpapers') {
      recentViews.value = [v, ...recentViews.value.filter((x) => x !== v)].slice(0, 6);
    }
  }
}

function onOpenLogin(targetView?: string) {
  pendingTargetView.value = targetView || 'admin';
  showLoginDialog.value = true;
}

function onLoginSuccess(targetView?: string) {
  showLoginDialog.value = false;
  const target = targetView || pendingTargetView.value || 'admin';
  pendingTargetView.value = '';
  onChangeAppView(target);
}

export type AdminTabKey =
  | 'bookmarks'
  | 'ai'
  | 'notify'
  | 'automations'
  | 'site'
  | 'users'
  | 'security'
  | 'api'
  | 'logs';

function normalizeAdminTab(raw: unknown): { tab: AdminTabKey; bookmarkSub?: 'list' | 'categories' } {
  const s = String(raw || '').trim().toLowerCase();
  switch (s) {
    case 'categories':
      return { tab: 'bookmarks', bookmarkSub: 'categories' };
    case 'ai':
      return { tab: 'ai' };
    case 'notify':
      return { tab: 'notify' };
    case 'automations':
      return { tab: 'automations' };
    case 'site':
      return { tab: 'site' };
    case 'users':
      return { tab: 'users' };
    case 'security':
      return { tab: 'security' };
    case 'api':
      return { tab: 'api' };
    case 'logs':
      return { tab: 'logs' };
    case 'bookmarks':
    default:
      return { tab: 'bookmarks' };
  }
}

const initialAdminRoute = normalizeAdminTab(route.params.tab);
const selectedAdminTab = ref<AdminTabKey>(initialAdminRoute.tab);
const selectedBookmarkSubTab = ref<'list' | 'categories'>(
  route.query.sub === 'categories' || initialAdminRoute.bookmarkSub === 'categories' ? 'categories' : 'list'
);

function getAdminCanonicalQuery(tab: AdminTabKey): Record<string, string> {
  if (tab === 'bookmarks' && selectedBookmarkSubTab.value === 'categories') {
    return { sub: 'categories' };
  }
  return {};
}

function navigateAdminTab(tabRaw: string, sub?: string) {
  const norm = normalizeAdminTab(tabRaw);
  selectedAdminTab.value = norm.tab;
  if (norm.tab === 'bookmarks') {
    const targetSub = (sub === 'categories' || sub === 'list' ? sub : norm.bookmarkSub) || 'list';
    selectedBookmarkSubTab.value = targetSub;
  }
  if (!authStore.token) {
    onOpenLogin('admin');
    return;
  }
  currentView.value = 'admin';
  const targetPath = `/admin/${norm.tab}`;
  const targetQuery = getAdminCanonicalQuery(norm.tab);
  if (route.path !== targetPath || (route.query.sub || '') !== (targetQuery.sub || '')) {
    router.push({ path: targetPath, query: targetQuery });
  }
}

let payloadDispatchTimer: ReturnType<typeof setTimeout> | null = null;
let payloadDispatchSeq = 0;

function cancelPendingPayloadDispatch() {
  payloadDispatchSeq++;
  if (payloadDispatchTimer) {
    clearTimeout(payloadDispatchTimer);
    payloadDispatchTimer = null;
  }
}

const APP_VIEW_ROUTES: Record<string, string> = (() => {
  const routes: Record<string, string> = {
    home: '/',
    memo: '/memo',
    countdown: '/countdown',
    weather: '/weather',
    plugins: '/plugins',
    wallpapers: '/wallpapers',
  };
  for (const p of getAppPlugins()) {
    if (p.capabilities.app?.route) {
      routes[p.capabilities.app.viewId] = p.capabilities.app.route;
    }
  }
  return routes;
})();

function dispatchAppPayload(viewId: string, payload?: PluginOpenPayload, attempt = 0, seq = ++payloadDispatchSeq) {
  if (!payload || attempt > 14 || seq !== payloadDispatchSeq || currentView.value !== viewId) return;
  const retry = () => {
    payloadDispatchTimer = setTimeout(() => {
      payloadDispatchTimer = null;
      dispatchAppPayload(viewId, payload, attempt + 1, seq);
    }, 90);
  };

  if (viewId === 'notes') {
    if (!notesPanelRef.value) return retry();
    if (payload.createNew) {
      notesPanelRef.value.createNote?.();
    } else if (payload.note) {
      notesPanelRef.value.selectNote?.(payload.note);
    } else if (payload.noteId) {
      notesPanelRef.value.selectNoteById?.(payload.noteId);
    }
    return;
  }

  if (viewId === 'memo') {
    if (!memoAppRef.value) return retry();
    if (payload.createNew) {
      memoAppRef.value.createNew?.();
    } else if (payload.memoId) {
      memoAppRef.value.selectMemo?.(payload.memoId);
    }
    return;
  }

  if (viewId === 'countdown') {
    if (!countdownAppRef.value) return retry();
    if (payload.createNew) {
      countdownAppRef.value.openCreate?.();
    } else if (typeof payload.countdownId === 'string') {
      countdownAppRef.value.selectCountdown?.(payload.countdownId);
    }
    return;
  }

  if (viewId === 'ai') {
    if (!aiChatPanelRef.value) return retry();
    if (payload.createNew) {
      aiChatPanelRef.value.createNewConversation?.();
    } else if (payload.conversationId) {
      aiChatPanelRef.value.selectConversation?.(payload.conversationId);
    }
    return;
  }

  if (viewId === 'reminders') {
    if (!remindersPanelRef.value) return retry();
    if (payload.createNew) {
      remindersPanelRef.value.openCreate?.();
    } else if (payload.query) {
      remindersPanelRef.value.setSearchQuery?.(payload.query);
    }
    return;
  }

  if (viewId === 'imgbed') {
    if (!imageHostPanelRef.value) return retry();
    if (payload.createNew) {
      imageHostPanelRef.value.triggerUpload?.();
    } else if (payload.query) {
      imageHostPanelRef.value.setSearchQuery?.(payload.query);
    }
    return;
  }

  if (viewId === 'openlist') {
    if (!openListPanelRef.value) return retry();
    if (payload.path) {
      openListPanelRef.value.navigateTo?.(payload.path);
    }
    return;
  }

  if (viewId === 'snippets') {
    if (!snippetsPanelRef.value) return retry();
    if (payload.createNew) {
      snippetsPanelRef.value.openCreate?.();
    } else if (payload.query) {
      snippetsPanelRef.value.setSearchQuery?.(payload.query);
    }
    return;
  }

  if (viewId === 'clipboard') {
    if (!clipboardPanelRef.value) return retry();
    if (payload.createNew) {
      clipboardPanelRef.value.openCreateEditor?.();
    } else if (payload.query) {
      clipboardPanelRef.value.setSearchQuery?.(payload.query);
    }
  }
}

let skipNextHomeRouteSync = false;

function onChangeAppView(v: string, payload?: PluginOpenPayload) {
  if (!v) return;
  cancelPendingPayloadDispatch();
  if (!authStore.token && !canGuestAccessView(v)) {
    onOpenLogin(v);
    return;
  }
  if (authStore.token && !canCurrentUserAccessView(v)) {
    toast.error('该工作台模块仅限管理员使用');
    return;
  }
  markViewVisited(v);
  currentView.value = v as AppViewId;

  if (v === 'admin') {
    const targetPath = `/admin/${selectedAdminTab.value}`;
    const targetQuery = getAdminCanonicalQuery(selectedAdminTab.value);
    if (route.path !== targetPath || (route.query.sub || '') !== (targetQuery.sub || '')) {
      router.push({ path: targetPath, query: targetQuery });
    }
    return;
  }

  const mappedPath = APP_VIEW_ROUTES[v];
  if (mappedPath) {
    if (route.path !== mappedPath) {
      router.push(mappedPath);
    }
  } else if (v === 'home') {
    if (route.path !== '/') {
      router.push('/');
    }
  } else if (route.path !== '/') {
    // 动态插件无独立 URL 路由：重置地址栏为 '/' 时不触发 home 覆盖当前弹窗
    skipNextHomeRouteSync = true;
    router.replace('/');
  }
  if (payload) {
    dispatchAppPayload(v, payload);
  }
}

function closePluginWindow() {
  const closingView = currentView.value;
  onChangeAppView('home');
  if (closingView && closingView !== 'home') {
    window.dispatchEvent(new CustomEvent('zenlink:window-closed', { detail: { viewId: closingView } }));
  }
}

// 快捷键：⌘K (Spotlight), ⌘1 (桌面), ⌘2-8 (插件应用动态映射), ⌘, (系统设置), ? (快捷键速查)
function handleGlobalShortcuts(e: KeyboardEvent) {
  const targetEl = e.target as HTMLElement | null;
  const isTyping =
    targetEl &&
    (targetEl.tagName === 'INPUT' || targetEl.tagName === 'TEXTAREA' || targetEl.isContentEditable);

  if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === '?') {
    e.preventDefault();
    showShortcutsOverlay.value = !showShortcutsOverlay.value;
    return;
  }

  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
    if (e.key.toLowerCase() === 'k') {
      e.preventDefault();
      showCommandPalette.value = !showCommandPalette.value;
    } else if (e.key === '1') {
      e.preventDefault();
      onChangeAppView('home');
    } else if (e.key === ',') {
      e.preventDefault();
      onChangeAppView('admin');
    } else {
      const targetPlugin = getAppPlugins().find(
        (p) => p.capabilities.app?.shortcut === e.key && pluginStore.isPluginEnabled(p.id)
      );
      if (targetPlugin?.capabilities.app) {
        e.preventDefault();
        onChangeAppView(targetPlugin.capabilities.app.viewId);
      }
    }
  }
}

// 路由同步（刷新或直链访问 /notes /ai /drive /admin 等自动打开对应插件窗口）
let settingsResolvedForGuest = false;
let routeSyncSeq = 0;
watch(
  [() => route.meta.view, () => route.params.tab, () => route.query.sub],
  async ([newView, rawTab, rawSub]) => {
    const syncSeq = ++routeSyncSeq;
    const viewName = (newView as string) || 'home';
    if (viewName === 'home' && skipNextHomeRouteSync) {
      skipNextHomeRouteSync = false;
      return;
    }
    if (viewName === 'admin') {
      const norm = normalizeAdminTab(rawTab);
      selectedAdminTab.value = norm.tab;
      if (norm.tab === 'bookmarks') {
        selectedBookmarkSubTab.value =
          rawSub === 'categories' || norm.bookmarkSub === 'categories' ? 'categories' : 'list';
      }
    }
    if (!authStore.token && !canGuestAccessView(viewName)) {
      if ((viewName === 'imgbed' || viewName === 'openlist' || viewName === 'ytmusic' || viewName === 'cinema') && !settingsResolvedForGuest) {
        settingsResolvedForGuest = true;
        await siteStore.fetchSettings();
        if (syncSeq !== routeSyncSeq) return;
        if (canGuestAccessView(viewName)) {
          markViewVisited(viewName);
          currentView.value = viewName as AppViewId;
          return;
        }
      }
      if (syncSeq !== routeSyncSeq) return;
      currentView.value = 'home';
      if (route.path !== '/') router.replace('/');
      onOpenLogin(viewName);
    } else if (authStore.token && !canCurrentUserAccessView(viewName)) {
      currentView.value = 'home';
      if (route.path !== '/') router.replace('/');
      toast.error('该工作台模块仅限管理员使用');
    } else {
      markViewVisited(viewName);
      currentView.value = viewName as AppViewId;
      if (viewName === 'admin') {
        const canonicalPath = `/admin/${selectedAdminTab.value}`;
        const canonicalQuery = getAdminCanonicalQuery(selectedAdminTab.value);
        if (route.path !== canonicalPath || (route.query.sub || '') !== (canonicalQuery.sub || '')) {
          router.replace({ path: canonicalPath, query: canonicalQuery });
        }
      }
    }
  },
  { immediate: true }
);

// ==================== Bookmarks & Categories ====================
const bookmarks = ref<Bookmark[]>([]);
const categories = ref<CategoryItem[]>([]);
const searchQuery = ref('');
const loading = ref(false);
const showAddDialog = ref(false);
const showEditDialog = ref(false);
const editingBookmark = ref<Bookmark | null>(null);

const topCategories = computed(() => categories.value.filter((c) => !c.parent_id));

let categoriesReqSeq = 0;
let bookmarksReqSeq = 0;

async function loadCategories() {
  const seq = ++categoriesReqSeq;
  try {
    const { data } = await categoryApi.getAll();
    if (seq !== categoriesReqSeq) return;
    categories.value = data.categories || [];
  } catch (e) {
    if (seq === categoriesReqSeq) console.error(e);
  }
}

async function loadBookmarks(showSpinner = false) {
  const seq = ++bookmarksReqSeq;
  if (showSpinner || bookmarks.value.length === 0) loading.value = true;
  try {
    const { data } = await bookmarkApi.getAll();
    if (seq !== bookmarksReqSeq) return;
    bookmarks.value = data.bookmarks || [];
  } catch (e) {
    if (seq === bookmarksReqSeq) console.error(e);
  } finally {
    if (seq === bookmarksReqSeq) loading.value = false;
  }
}

function resetUserScopedState() {
  notesData.value = {
    notes: [],
    tags: [],
    categories: [],
    selectedTag: null,
    selectedCategoryId: null,
    selectedNoteId: null,
  };
  aiData.value = {
    conversations: [],
    activeConversationId: null,
    projects: [],
    selectedProjectId: null,
    isPrivateMode: false,
  };
  imgbedData.value = {
    categories: [],
    total: 0,
    uncategorized: 0,
    selectedCategoryId: 'all',
  };
  reminderData.value = {
    stats: {},
    activeFilter: 'calendar',
  };
  clipboardData.value = {
    total: 0,
    textCount: 0,
    imageCount: 0,
    fileCount: 0,
    activeType: 'all',
  };
  driveData.value = {
    drives: [],
    activeMountPath: '',
    canUpload: false,
  };
  snippetData.value = {
    categoryFilter: 'all',
    categoryCounts: {},
  };
  for (const key of Object.keys(visitedViews)) {
    if (key !== currentView.value) {
      visitedViews[key] = false;
    }
  }
}

const panelAuthKey = computed(() => (authStore.isAdmin ? 'admin' : authStore.isLoggedIn ? 'member' : 'guest'));

watch(
  [() => authStore.isLoggedIn, () => authStore.isAdmin],
  ([isLogged]) => {
    if (!canCurrentUserAccessView(currentView.value)) {
      currentView.value = 'home';
      selectedAdminTab.value = 'bookmarks';
      router.push('/');
    }
    // 须在 currentView 切换后再清理 visitedViews，确保刚退出的受限视图也被卸载
    resetUserScopedState();
    if (!isLogged && authStore.consumeBootstrapAuthCleared()) {
      return;
    }
    void Promise.all([loadCategories(), loadBookmarks(false), siteStore.fetchSettings()]);
  }
);

function onCopy(bm: Bookmark) {
  navigator.clipboard.writeText(bm.url).catch(() => {});
  toast.success('已复制链接');
}

function onEdit(bm: Bookmark) {
  editingBookmark.value = { ...bm };
  showEditDialog.value = true;
}

async function onDelete(bm: Bookmark) {
  try {
    await confirmBox(`确定要删除书签「${bm.title}」吗？此操作不可撤销。`, '确认删除书签', {
      confirmText: '删除',
      destructive: true,
    });
  } catch {
    return;
  }
  try {
    await bookmarkApi.delete(bm.id);
    toast.success('已删除');
    loadBookmarks(false);
  } catch {
    toast.error('删除失败');
  }
}

function onSaved() {
  showAddDialog.value = false;
  showEditDialog.value = false;
  loadBookmarks(false);
}

async function onReorder(items: Bookmark[]) {
  try {
    await bookmarkApi.reorder(items.map((b) => b.id));
    for (let i = 0; i < items.length; i++) {
      items[i].sort_order = i + 1;
    }
  } catch (e) {
    console.error(e);
  }
}

// ==================== Plugin Workspace Refs & Shared State ====================
const notesPanelRef = ref<NotesPanelHandle | null>(null);
const snippetsPanelRef = ref<SnippetsPanelHandle | null>(null);
const aiChatPanelRef = ref<AiChatPanelHandle | null>(null);
const imageHostPanelRef = ref<ImageHostPanelHandle | null>(null);
const openListPanelRef = ref<OpenListPanelHandle | null>(null);
const remindersPanelRef = ref<RemindersPanelHandle | null>(null);
const clipboardPanelRef = ref<ClipboardPanelHandle | null>(null);
const memoAppRef = ref<MemoAppHandle | null>(null);
const countdownAppRef = ref<CountdownAppHandle | null>(null);

const notesData = ref<NotesSidebarState>({
  notes: [],
  tags: [],
  categories: [],
  selectedTag: null,
  selectedCategoryId: null,
  selectedNoteId: null,
});

const aiData = ref<AiSidebarState>({
  conversations: [],
  activeConversationId: null,
  projects: [],
  selectedProjectId: null,
  isPrivateMode: false,
});

const imgbedData = ref<ImgbedSidebarState>({
  categories: [],
  total: 0,
  uncategorized: 0,
  selectedCategoryId: 'all',
});

const reminderData = ref<ReminderSidebarState>({
  stats: {},
  activeFilter: 'calendar',
});

const clipboardData = ref<ClipboardSidebarState>({
  total: 0,
  textCount: 0,
  imageCount: 0,
  fileCount: 0,
  activeType: 'all',
});

const driveData = ref<DriveSidebarState>({
  drives: [],
  activeMountPath: '',
  canUpload: false,
});

const snippetData = ref<SnippetSidebarState>({
  categoryFilter: 'all',
  categoryCounts: {},
});

onMounted(async () => {
  window.addEventListener('keydown', handleGlobalShortcuts);
  loading.value = bookmarks.value.length === 0;
  const boot = await bootstrapApi.getInitialShared();
  if (boot && Array.isArray((boot as any).plugins)) {
    hydrateRemoteCustomPlugins((boot as any).plugins);
  } else {
    void loadRemoteCustomPlugins();
  }
  if (boot && Array.isArray(boot.categories) && Array.isArray(boot.bookmarks)) {
    categories.value = boot.categories;
    bookmarks.value = boot.bookmarks;
    loading.value = false;
  } else {
    await Promise.all([loadCategories(), loadBookmarks(true)]);
  }
});

onUnmounted(() => {
  routeSyncSeq++;
  categoriesReqSeq++;
  bookmarksReqSeq++;
  cancelPendingPayloadDispatch();
  window.removeEventListener('keydown', handleGlobalShortcuts);
});
</script>

<template>
  <!-- 1. 持久化全屏双页整屏切换桌面主页（自适应壁纸配色，零侧边栏） -->
  <DesktopHome
    v-model:search-query="searchQuery"
    :bookmarks="bookmarks"
    :categories="categories"
    :top-categories="topCategories"
    :loading="loading"
    :is-logged-in="authStore.isLoggedIn"
    :window-open="currentView !== 'home'"
    :recent-views="recentViews"
    @open-app="onChangeAppView"
    @open-admin="onChangeAppView('admin')"
    @open-login="onOpenLogin"
    @open-command-palette="showCommandPalette = true"
    @open-shortcuts="showShortcutsOverlay = true"
    @open-plugin-store="onChangeAppView('plugins')"
    @open-wallpaper-studio="onChangeAppView('wallpapers')"
    @add-bookmark="showAddDialog = true"
    @copy-bookmark="onCopy"
    @edit-bookmark="onEdit"
    @delete-bookmark="onDelete"
    @reorder-bookmarks="onReorder"
  />

  <!-- 2. 原生独立应用浮窗（首次打开后以 v-show 保持壳层常驻，避免关闭再打开时已访问重型面板集体重建与 API 风暴） -->
  <Transition name="zen-window">
    <PluginAppWindow
      v-if="hasOpenedWindow"
      v-show="currentView !== 'home'"
      :active-view="currentView"
      :is-logged-in="authStore.isLoggedIn"
      :selected-admin-tab="selectedAdminTab"
      :notes-data="notesData"
      :ai-data="aiData"
      :imgbed-data="imgbedData"
      :reminder-data="reminderData"
      :clipboard-data="clipboardData"
      :drive-data="driveData"
      :snippet-data="snippetData"
      @close="closePluginWindow"
    @select-admin-tab="(tab) => navigateAdminTab(tab)"
    @create-note="notesPanelRef?.createNote()"
    @select-note="(n) => notesPanelRef?.selectNote(n)"
    @filter-note-category="(cid) => notesPanelRef?.filterByCategory(cid)"
    @filter-note-tag="(t) => notesPanelRef?.filterByTag(t)"
    @search-note="(q) => notesPanelRef?.setSearchQuery(q)"
    @open-note-graph="notesPanelRef?.openGraphDialog()"
    @open-note-shares="notesPanelRef?.openAllNoteSharesDialog()"
    @open-note-trash="notesPanelRef?.openNoteTrash()"
    @open-note-settings="notesPanelRef?.openSettings()"
    @new-ai-chat="aiChatPanelRef?.createNewConversation()"
    @select-ai-chat="(id) => aiChatPanelRef?.selectConversation(id)"
    @delete-ai-chat="(id) => aiChatPanelRef?.deleteConversation(id)"
    @select-imgbed-category="(cid) => imageHostPanelRef?.selectCategory(cid)"
    @upload-imgbed="imageHostPanelRef?.triggerUpload()"
    @create-imgbed-category="imageHostPanelRef?.openCreateCategory()"
    @open-imgbed-trash="imageHostPanelRef?.openTrashDialog()"
    @open-imgbed-settings="imageHostPanelRef?.openSettings()"
    @search-imgbed="(q) => imageHostPanelRef?.setSearchQuery(q)"
    @select-reminder-filter="(f) => remindersPanelRef?.selectFilter(f)"
    @create-reminder="remindersPanelRef?.openCreate()"
    @open-reminder-ics="remindersPanelRef?.openIcsDialog()"
    @search-reminder="(q) => remindersPanelRef?.setSearchQuery(q)"
    @select-clipboard-type="(t) => clipboardPanelRef?.selectType(t)"
    @create-clipboard="clipboardPanelRef?.openCreateEditor()"
    @open-clipboard-shares="clipboardPanelRef?.openShareManagerDialog()"
    @open-clipboard-trash="clipboardPanelRef?.openTrashDialog()"
    @upload-clipboard="clipboardPanelRef?.triggerUpload()"
    @search-clipboard="(q) => clipboardPanelRef?.setSearchQuery(q)"
    @select-drive-mount="(mp) => openListPanelRef?.navigateTo(mp)"
    @drive-upload="openListPanelRef?.triggerUpload()"
    @drive-shares="openListPanelRef?.openShareManager()"
    @drive-trash="openListPanelRef?.openTrash()"
    @drive-settings="openListPanelRef?.openSettings()"
    @search-drive="(q) => openListPanelRef?.setSearchQuery(q)"
    @select-snippet-category="(c) => snippetsPanelRef?.setCategoryFilter(c)"
    @create-snippet="snippetsPanelRef?.openCreate()"
    @open-snippet-trash="snippetsPanelRef?.openTrashModal()"
    @search-snippet="(q) => snippetsPanelRef?.setSearchQuery(q)"
  >
    <AdminPanel
      v-if="currentView === 'admin'"
      :categories="categories"
      :active-tab="selectedAdminTab"
      :bookmark-sub-tab="selectedBookmarkSubTab"
      @update:active-tab="(tab) => navigateAdminTab(tab)"
      @update:bookmark-sub-tab="(sub) => navigateAdminTab('bookmarks', sub)"
      @refresh="loadCategories(); loadBookmarks(false); notesPanelRef?.loadCategories(); imageHostPanelRef?.reload(); openListPanelRef?.reload()"
    />
    <NotesPanel
      v-if="visitedViews.notes"
      :key="`notes-${panelAuthKey}`"
      ref="notesPanelRef"
      v-show="currentView === 'notes'"
      :active="currentView === 'notes'"
      @state-change="(s) => (notesData = s)"
    />
    <SnippetsPanel
      v-if="visitedViews.snippets && authStore.isAdmin"
      :key="`snippets-${panelAuthKey}`"
      ref="snippetsPanelRef"
      v-show="currentView === 'snippets'"
      :active="currentView === 'snippets'"
      @state-change="(s) => (snippetData = s)"
    />
    <AIChatPanel
      v-if="visitedViews.ai && authStore.isAdmin"
      ref="aiChatPanelRef"
      v-show="currentView === 'ai'"
      :active="currentView === 'ai'"
      @state-change="(s) => (aiData = s)"
      @open-settings="navigateAdminTab('ai')"
    />
    <ImageHostPanel
      v-if="visitedViews.imgbed && authStore.isAdmin"
      ref="imageHostPanelRef"
      v-show="currentView === 'imgbed'"
      :active="currentView === 'imgbed'"
      @state-change="(s) => (imgbedData = s)"
    />
    <PublicImgbedPanel
      v-else-if="visitedViews.imgbed && !authStore.isAdmin"
      v-show="currentView === 'imgbed'"
      :active="currentView === 'imgbed'"
    />
    <OpenListPanel
      v-if="visitedViews.openlist && (authStore.isAdmin || siteStore.openlistPublicEnabled)"
      :key="`openlist-${panelAuthKey}`"
      ref="openListPanelRef"
      v-show="currentView === 'openlist'"
      :active="currentView === 'openlist'"
      @state-change="(s) => (driveData = s)"
    />
    <RemindersPanel
      v-if="visitedViews.reminders && authStore.isAdmin"
      :key="`reminders-${panelAuthKey}`"
      ref="remindersPanelRef"
      v-show="currentView === 'reminders'"
      :active="currentView === 'reminders'"
      @state-change="(s) => (reminderData = s)"
    />
    <ClipboardPanel
      v-if="visitedViews.clipboard && authStore.isAdmin"
      ref="clipboardPanelRef"
      v-show="currentView === 'clipboard'"
      :active="currentView === 'clipboard'"
      @state-change="(s) => (clipboardData = s)"
    />
    <MemoApp
      v-if="visitedViews.memo"
      ref="memoAppRef"
      v-show="currentView === 'memo'"
      :active="currentView === 'memo'"
    />
    <CountdownApp
      v-if="visitedViews.countdown"
      ref="countdownAppRef"
      v-show="currentView === 'countdown'"
      :active="currentView === 'countdown'"
    />
    <WeatherApp
      v-if="visitedViews.weather"
      v-show="currentView === 'weather'"
      :active="currentView === 'weather'"
    />
    <PluginCenterApp
      v-if="visitedViews.plugins"
      v-show="currentView === 'plugins'"
      :active="currentView === 'plugins'"
      @open-app="onChangeAppView"
    />
    <WallpaperCenterApp
      v-if="visitedViews.wallpapers"
      v-show="currentView === 'wallpapers'"
      :active="currentView === 'wallpapers'"
    />
    <!-- 自动挂载第三方 / 自定义插件应用视图（声明 capabilities.app.component 即可零侵入接入） -->
    <template v-for="dp in dynamicAppPlugins" :key="dp.id">
      <component
        :is="resolvePluginAppComponent(dp.capabilities.app!.viewId)"
        v-if="visitedViews[dp.capabilities.app!.viewId]"
        v-show="currentView === dp.capabilities.app!.viewId"
        :active="currentView === dp.capabilities.app!.viewId"
      />
    </template>
    </PluginAppWindow>
  </Transition>

  <!-- 3. 全局弹窗（按需异步挂载） -->
  <AddBookmarkDialog v-if="showAddDialog" v-model:visible="showAddDialog" :categories="categories" @saved="onSaved" />
  <EditBookmarkDialog v-if="showEditDialog" v-model:visible="showEditDialog" :bookmark="editingBookmark" :categories="categories" @saved="onSaved" />
  <LoginDialog v-if="showLoginDialog" v-model:visible="showLoginDialog" :target-view="pendingTargetView" @success="onLoginSuccess" />
  <CommandPalette
    v-if="showCommandPalette"
    v-model:open="showCommandPalette"
    :bookmarks="bookmarks"
    @navigate="(v) => onChangeAppView(v)"
    @open-note="(n) => onChangeAppView('notes', { note: n })"
    @open-add-bookmark="showAddDialog = true"
    @open-wallpaper-studio="onChangeAppView('wallpapers')"
    @open-plugin-store="onChangeAppView('plugins')"
    @created="(mod) => {
      if (mod === 'bookmarks') loadBookmarks(false);
      else if (mod === 'notes') notesPanelRef?.loadNotes?.();
      else if (mod === 'reminders') remindersPanelRef?.reload?.();
      else if (mod === 'clipboard') clipboardPanelRef?.loadItems?.();
    }"
  />
  <IosShortcutsOverlay
    v-if="showShortcutsOverlay"
    :open="showShortcutsOverlay"
    @close="showShortcutsOverlay = false"
  />
  <IosDynamicIsland @open-app="onChangeAppView" />
</template>
