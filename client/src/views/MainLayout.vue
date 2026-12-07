<script setup lang="ts">
import { ref, reactive, computed, defineAsyncComponent, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { bookmarkApi, categoryApi, bootstrapApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import {
  SidebarProvider,
  SidebarInset,
} from '@/components/ui/sidebar';
import {
  Loader2,
  FolderOpen,
  ArrowUp,
} from 'lucide-vue-next';
import type { BookmarkDensity } from '@/components/BookmarkCard.vue';

import TheSidebar from '@/components/TheSidebar.vue';
import SearchBar from '@/components/SearchBar.vue';
import BookmarkGrid from '@/components/BookmarkGrid.vue';
import CategorySection from '@/components/CategorySection.vue';
import CategorySolidIcon from '@/components/CategorySolidIcon.vue';

// 重型模块与弹窗统一异步按需拆分加载，极大缩减首屏 JS 体积
const AddBookmarkDialog = defineAsyncComponent(() => import('@/components/AddBookmarkDialog.vue'));
const EditBookmarkDialog = defineAsyncComponent(() => import('@/components/EditBookmarkDialog.vue'));
const LoginDialog = defineAsyncComponent(() => import('@/components/LoginDialog.vue'));
const AdminPanel = defineAsyncComponent(() => import('@/components/AdminPanel.vue'));
const NotesPanel = defineAsyncComponent(() => import('@/components/NotesPanel.vue'));
const SnippetsPanel = defineAsyncComponent(() => import('@/components/SnippetsPanel.vue'));
const AIChatPanel = defineAsyncComponent(() => import('@/components/AIChatPanel.vue'));
const ImageHostPanel = defineAsyncComponent(() => import('@/components/ImageHostPanel.vue'));
const PublicImgbedPanel = defineAsyncComponent(() => import('@/components/PublicImgbedPanel.vue'));
const OpenListPanel = defineAsyncComponent(() => import('@/components/OpenListPanel.vue'));
const RemindersPanel = defineAsyncComponent(() => import('@/components/RemindersPanel.vue'));
const ClipboardPanel = defineAsyncComponent(() => import('@/components/ClipboardPanel.vue'));
const CommandPalette = defineAsyncComponent(() => import('@/components/CommandPalette.vue'));

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();
const siteStore = useSiteStore();
const showLoginDialog = ref(false);
const showCommandPalette = ref(false);
const pendingTargetView = ref<string>('');

const currentView = ref<'home' | 'admin' | 'notes' | 'snippets' | 'ai' | 'imgbed' | 'openlist' | 'reminders' | 'clipboard'>(
  (route.meta.view as any) || 'home'
);
const visitedViews = reactive<{
  notes: boolean;
  snippets: boolean;
  ai: boolean;
  imgbed: boolean;
  openlist: boolean;
  reminders: boolean;
  clipboard: boolean;
}>({
  notes: currentView.value === 'notes',
  snippets: currentView.value === 'snippets',
  ai: currentView.value === 'ai',
  imgbed: currentView.value === 'imgbed',
  openlist: currentView.value === 'openlist',
  reminders: currentView.value === 'reminders',
  clipboard: currentView.value === 'clipboard',
});
let skipNextScrollRestore = false;

function onOpenLogin(targetView?: string) {
  pendingTargetView.value = targetView || 'admin';
  showLoginDialog.value = true;
}

async function onLoginSuccess(targetView?: string) {
  showLoginDialog.value = false;
  const target = targetView || pendingTargetView.value || 'admin';
  pendingTargetView.value = '';
  onChangeAppView(target);
}

const viewScrollPositions: Record<string, number> = {
  home: 0,
  notes: 0,
  snippets: 0,
  ai: 0,
  imgbed: 0,
  openlist: 0,
  reminders: 0,
  clipboard: 0,
  admin: 0,
};

function canGuestAccessView(v: string): boolean {
  if (v === 'home') return true;
  if (v === 'imgbed' && siteStore.publicImgbedEnabled) return true;
  if (v === 'openlist' && siteStore.openlistPublicEnabled) return true;
  return false;
}

export type AdminTabKey = 'bookmarks' | 'notes' | 'imgbed' | 'drive' | 'ai' | 'notify' | 'site' | 'security' | 'api' | 'logs';

function normalizeAdminTab(raw: unknown): { tab: AdminTabKey; bookmarkSub?: 'list' | 'categories' } {
  const s = String(raw || '').trim().toLowerCase();
  switch (s) {
    case 'categories':
      return { tab: 'bookmarks', bookmarkSub: 'categories' };
    case 'notes':
    case 'note_categories':
      return { tab: 'notes' };
    case 'imgbed':
      return { tab: 'imgbed' };
    case 'drive':
    case 'openlist':
      return { tab: 'drive' };
    case 'ai':
      return { tab: 'ai' };
    case 'notify':
      return { tab: 'notify' };
    case 'site':
      return { tab: 'site' };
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
  const targetPath = `/admin/${norm.tab}`;
  const targetQuery = getAdminCanonicalQuery(norm.tab);
  const needPush =
    route.path !== targetPath ||
    (route.query.sub || '') !== (targetQuery.sub || '');
  if (!authStore.token) {
    onOpenLogin('admin');
    return;
  }
  currentView.value = 'admin';
  if (needPush) {
    router.push({ path: targetPath, query: targetQuery });
  }
}

function onChangeAppView(v: string) {
  if (!authStore.token && !canGuestAccessView(v)) {
    onOpenLogin(v);
    return;
  }
  if (currentView.value && typeof window !== 'undefined') {
    viewScrollPositions[currentView.value] = window.scrollY;
  }
  if (v === 'notes') visitedViews.notes = true;
  if (v === 'snippets') visitedViews.snippets = true;
  if (v === 'ai') visitedViews.ai = true;
  if (v === 'imgbed') visitedViews.imgbed = true;
  if (v === 'openlist') visitedViews.openlist = true;
  if (v === 'reminders') visitedViews.reminders = true;
  if (v === 'clipboard') visitedViews.clipboard = true;
  currentView.value = v as any;
  selectedCategoryId.value = null;
  if (v === 'admin') {
    const targetPath = `/admin/${selectedAdminTab.value}`;
    const targetQuery = getAdminCanonicalQuery(selectedAdminTab.value);
    if (route.path !== targetPath || (route.query.sub || '') !== (targetQuery.sub || '')) {
      router.push({ path: targetPath, query: targetQuery });
    }
    return;
  }
  const routes: Record<string, string> = {
    home: '/',
    notes: '/notes',
    snippets: '/snippets',
    ai: '/ai',
    imgbed: '/imgbed',
    openlist: '/drive',
    reminders: '/reminders',
    clipboard: '/clipboard',
  };
  if (route.path !== (routes[v] || '/')) {
    router.push(routes[v] || '/');
  }
}

// 监听视图切换，独立隔离与恢复各模块的滚动位置，互不影响
watch(currentView, (newView, oldView) => {
  if (newView === 'notes') visitedViews.notes = true;
  if (newView === 'snippets') visitedViews.snippets = true;
  if (newView === 'ai') visitedViews.ai = true;
  if (newView === 'imgbed') visitedViews.imgbed = true;
  if (newView === 'openlist') visitedViews.openlist = true;
  if (newView === 'reminders') visitedViews.reminders = true;
  if (newView === 'clipboard') visitedViews.clipboard = true;
  if (oldView && typeof window !== 'undefined') {
    viewScrollPositions[oldView] = window.scrollY;
  }
  if (skipNextScrollRestore) {
    skipNextScrollRestore = false;
    return;
  }
  nextTick(() => {
    activeInnerScrollEl = null;
    const targetY = viewScrollPositions[newView] ?? 0;
    window.scrollTo({ top: targetY, behavior: 'instant' });
    updateBackToTopVisibility();
    requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'instant' });
      updateBackToTopVisibility();
    });
  });
});

// 监听快捷键 ⌘K/Ctrl+K (全局搜索), ⌘1-6 (各模块), ⌘,/Ctrl+, (设置)
function handleGlobalShortcuts(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
    if (e.key.toLowerCase() === 'k') {
      e.preventDefault();
      showCommandPalette.value = !showCommandPalette.value;
    } else if (e.key === '1') {
      e.preventDefault();
      onChangeAppView('home');
    } else if (e.key === '2' && siteStore.enableAi) {
      e.preventDefault();
      onChangeAppView('ai');
    } else if (e.key === '3' && siteStore.enableNotes) {
      e.preventDefault();
      onChangeAppView('notes');
    } else if (e.key === '4' && siteStore.enableImgbed) {
      e.preventDefault();
      onChangeAppView('imgbed');
    } else if (e.key === '5' && siteStore.enableReminders) {
      e.preventDefault();
      onChangeAppView('reminders');
    } else if (e.key === '6' && siteStore.enableClipboard) {
      e.preventDefault();
      onChangeAppView('clipboard');
    } else if (e.key === '7' && siteStore.enableOpenlist) {
      e.preventDefault();
      onChangeAppView('openlist');
    } else if (e.key === '8' && siteStore.enableSnippets) {
      e.preventDefault();
      onChangeAppView('snippets');
    } else if (e.key === ',') {
      e.preventDefault();
      onChangeAppView('admin');
    }
  }
}

// 监听路由同步视图与系统设置子页面状态 (刷新浏览器/前进后退精准保持所在页面)
let settingsResolvedForGuest = false;
watch(
  [() => route.meta.view, () => route.params.tab, () => route.query.sub],
  async ([newView, rawTab, rawSub]) => {
    const viewName = (newView as string) || 'home';
    if (viewName === 'admin') {
      const norm = normalizeAdminTab(rawTab);
      selectedAdminTab.value = norm.tab;
      if (norm.tab === 'bookmarks') {
        selectedBookmarkSubTab.value =
          rawSub === 'categories' || norm.bookmarkSub === 'categories' ? 'categories' : 'list';
      }
    }
    if (!authStore.token && !canGuestAccessView(viewName)) {
      if ((viewName === 'imgbed' || viewName === 'openlist') && !settingsResolvedForGuest) {
        settingsResolvedForGuest = true;
        await siteStore.fetchSettings();
        if (canGuestAccessView(viewName)) {
          currentView.value = viewName as any;
          return;
        }
      }
      currentView.value = 'home';
      router.replace('/');
      onOpenLogin(viewName);
    } else {
      currentView.value = viewName as any;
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

const bookmarks = ref<any[]>([]);
const categories = ref<any[]>([]);
const searchQuery = ref('');
const loading = ref(false);
const activeSubCategory = ref<Record<number, number | null>>({});
const selectedCategoryId = ref<number | null>(null);

// 书签视图密度由「系统设置 → 系统常规设置」统一配置
const bookmarkDensity = computed<BookmarkDensity>(() => siteStore.bookmarkViewMode);

const showAddDialog = ref(false);
const showEditDialog = ref(false);
const editingBookmark = ref<any>(null);

const notesPanelRef = ref<any>(null);
const snippetsPanelRef = ref<any>(null);
const aiChatPanelRef = ref<any>(null);
const imageHostPanelRef = ref<any>(null);
const openListPanelRef = ref<any>(null);
const remindersPanelRef = ref<any>(null);
const clipboardPanelRef = ref<any>(null);
const snippetData = ref<{
  total: number;
  categoryFilter: 'all' | 'command' | 'code' | 'prompt' | 'sql' | 'config' | 'other';
  nextermFilter: 'all' | 'script' | 'snippet';
  categoryCounts: Record<'all' | 'command' | 'code' | 'prompt' | 'sql' | 'config' | 'other', number>;
  nextermScriptCount: number;
  nextermSnippetCount: number;
}>({
  total: 0,
  categoryFilter: 'all',
  nextermFilter: 'all',
  categoryCounts: { all: 0, command: 0, code: 0, prompt: 0, sql: 0, config: 0, other: 0 },
  nextermScriptCount: 0,
  nextermSnippetCount: 0,
});
const driveData = ref<{
  configured: boolean;
  path: string;
  activeMountPath: string;
  total: number;
  provider: string;
  canUpload?: boolean;
  drives: Array<{
    id: string;
    mount_path: string;
    name: string;
    remark: string;
    driver: string;
    driver_label: string;
    public_visible: boolean;
    public_download: boolean;
    public_upload: boolean;
  }>;
}>({
  configured: true,
  path: '/',
  activeMountPath: '',
  total: 0,
  provider: '',
  canUpload: false,
  drives: [],
});
const clipboardData = ref<{
  total: number;
  textCount: number;
  imageCount: number;
  fileCount: number;
  activeType: 'all' | 'text' | 'image' | 'file';
}>({
  total: 0,
  textCount: 0,
  imageCount: 0,
  fileCount: 0,
  activeType: 'all',
});
const reminderData = ref({
  stats: {
    totalPending: 0,
    pendingTodos: 0,
    activeSubscriptions: 0,
    upcomingCount: 0,
    completedCount: 0,
    monthlySpendCny: 0,
  },
  activeFilter: 'upcoming',
});
const imgbedData = ref<{
  categories: Array<{ id: number; name: string; count: number }>;
  total: number;
  uncategorized: number;
  selectedCategoryId: string | number;
}>({
  categories: [],
  total: 0,
  uncategorized: 0,
  selectedCategoryId: 'all',
});

const notesData = ref<{
  notes: any[];
  tags: any[];
  categories: any[];
  selectedTag: string | null;
  selectedCategoryId: number | null;
  selectedNoteId: number | null;
}>({
  notes: [],
  tags: [],
  categories: [],
  selectedTag: null,
  selectedCategoryId: null,
  selectedNoteId: null,
});

const aiData = ref<{
  conversations: any[];
  activeConversationId: string | null;
  projects: any[];
  selectedProjectId: string | null;
  isPrivateMode: boolean;
}>({
  conversations: [],
  activeConversationId: null,
  projects: [],
  selectedProjectId: null,
  isPrivateMode: false,
});

function onNotesStateChange(state: any) {
  notesData.value = state;
}

function onAiStateChange(state: any) {
  aiData.value = state;
}

const topCategories = computed(() => categories.value.filter((c) => !c.parent_id));

// O(C) 预建二级分类索引，彻底消除 177+ 分类下的 O(N²) 重复过滤
const subCatsByParentMap = computed(() => {
  const map = new Map<number, any[]>();
  for (const c of categories.value) {
    if (c.parent_id) {
      let arr = map.get(c.parent_id);
      if (!arr) {
        arr = [];
        map.set(c.parent_id, arr);
      }
      arr.push(c);
    }
  }
  return map;
});

// O(B) 预建分类书签桶，确保每个区块拿到稳定数组引用
const bookmarksByCatMap = computed(() => {
  const map = new Map<number, any[]>();
  for (const b of bookmarks.value) {
    if (b.category_id != null) {
      let arr = map.get(b.category_id);
      if (!arr) {
        arr = [];
        map.set(b.category_id, arr);
      }
      arr.push(b);
    }
  }
  return map;
});

const EMPTY_LIST: any[] = [];

const sectionBookmarksMap = computed(() => {
  const map = new Map<number, any[]>();
  const subMap = subCatsByParentMap.value;
  const bmMap = bookmarksByCatMap.value;
  const activeSubs = activeSubCategory.value;

  for (const top of topCategories.value) {
    const activeId = activeSubs[top.id];
    if (activeId) {
      map.set(top.id, bmMap.get(activeId) || EMPTY_LIST);
      continue;
    }
    const subs = subMap.get(top.id);
    const direct = bmMap.get(top.id);
    if (!subs || subs.length === 0) {
      map.set(top.id, direct || EMPTY_LIST);
    } else {
      const merged: any[] = direct ? [...direct] : [];
      for (const s of subs) {
        const list = bmMap.get(s.id);
        if (list) merged.push(...list);
      }
      map.set(top.id, merged);
    }
  }
  return map;
});

const uncategorizedBookmarks = computed(() =>
  bookmarks.value.filter((b) => b.category_id == null)
);

// 前端本地毫秒级即时搜索，无需重新请求后端导致整页闪烁
const filteredSearchBookmarks = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return EMPTY_LIST;
  return bookmarks.value.filter(
    (b) =>
      (b.title && b.title.toLowerCase().includes(q)) ||
      (b.description && b.description.toLowerCase().includes(q)) ||
      (b.url && b.url.toLowerCase().includes(q))
  );
});

function getSubCategories(parentId: number) {
  return subCatsByParentMap.value.get(parentId) || EMPTY_LIST;
}

function getSectionBookmarks(topCatId: number) {
  return sectionBookmarksMap.value.get(topCatId) || EMPTY_LIST;
}

function applyCategories(list: any[]) {
  categories.value = list;
  const subMap = new Map<number, any[]>();
  for (const c of list) {
    if (c.parent_id) {
      let arr = subMap.get(c.parent_id);
      if (!arr) {
        arr = [];
        subMap.set(c.parent_id, arr);
      }
      arr.push(c);
    }
  }
  for (const top of list) {
    if (top.parent_id) continue;
    const subs = subMap.get(top.id);
    if (subs && subs.length > 0) {
      if (!activeSubCategory.value[top.id]) {
        activeSubCategory.value[top.id] = subs[0].id;
      }
    } else {
      activeSubCategory.value[top.id] = null;
    }
  }
}

async function loadCategories() {
  try {
    const { data } = await categoryApi.getAll();
    applyCategories(data.categories || []);
  } catch (e) {
    console.error(e);
  }
}

async function loadBookmarks(showSpinner = false) {
  if (showSpinner || bookmarks.value.length === 0) {
    loading.value = true;
  }
  try {
    const { data } = await bookmarkApi.getAll();
    bookmarks.value = data.bookmarks;
  } catch (e) {
    console.error(e);
  } finally {
    loading.value = false;
  }
}

// 监听登录状态变化（并发刷新，避免串行瀑布）
watch(
  () => authStore.isLoggedIn,
  (isLogged) => {
    if (!isLogged && !canGuestAccessView(currentView.value)) {
      currentView.value = 'home';
      router.push('/');
    }
    Promise.all([loadCategories(), loadBookmarks(false), siteStore.fetchSettings()]);
  }
);

function onSelectTopCategory(id: number) {
  selectedCategoryId.value = id;
  if (currentView.value !== 'home') {
    skipNextScrollRestore = true;
    currentView.value = 'home';
  }
  if (route.path !== '/') router.push('/');
  nextTick(() => {
    const firstCat = topCategories.value[0];
    if (firstCat && firstCat.id === id) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

function onSelectSubCategory(topId: number, subId: number) {
  selectedCategoryId.value = topId;
  activeSubCategory.value[topId] = subId;
  if (currentView.value !== 'home') {
    skipNextScrollRestore = true;
    currentView.value = 'home';
  }
  if (route.path !== '/') router.push('/');
  nextTick(() => {
    const firstCat = topCategories.value[0];
    if (firstCat && firstCat.id === topId) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      document.getElementById(`sec-${topId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

function onSelectSub(topId: number, subId: number) {
  activeSubCategory.value[topId] = subId;
}

function onCopy(bm: any) {
  navigator.clipboard.writeText(bm.url).catch(() => {});
  toast.success('已复制');
}
function onEdit(bm: any) {
  editingBookmark.value = { ...bm };
  showEditDialog.value = true;
}
async function onDelete(bm: any) {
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

async function onReorder(items: any[]) {
  try {
    await bookmarkApi.reorder(items.map((b) => b.id));
    for (let i = 0; i < items.length; i++) {
      items[i].sort_order = i + 1;
    }
  } catch (e) {
    console.error(e);
  }
}

const showBackToTop = ref(false);
let activeInnerScrollEl: HTMLElement | null = null;

function updateBackToTopVisibility() {
  if (typeof window === 'undefined' || currentView.value === 'ai') {
    showBackToTop.value = false;
    return;
  }
  const winThreshold = window.innerHeight || 720;
  if (window.scrollY > winThreshold) {
    activeInnerScrollEl = null;
    showBackToTop.value = true;
    return;
  }
  if (activeInnerScrollEl && document.contains(activeInnerScrollEl) && activeInnerScrollEl.offsetParent !== null) {
    const innerThreshold = Math.max(activeInnerScrollEl.clientHeight, 360);
    showBackToTop.value = activeInnerScrollEl.scrollTop > innerThreshold;
    return;
  }
  activeInnerScrollEl = null;
  showBackToTop.value = false;
}

let scrollRafId: number | null = null;
function scheduleScrollCheck() {
  if (scrollRafId !== null || typeof window === 'undefined') return;
  scrollRafId = window.requestAnimationFrame(() => {
    scrollRafId = null;
    if (currentView.value) {
      viewScrollPositions[currentView.value] = window.scrollY;
    }
    updateBackToTopVisibility();
  });
}

function onScroll() {
  scheduleScrollCheck();
}

function onCaptureScroll(e: Event) {
  if (currentView.value === 'ai') {
    showBackToTop.value = false;
    return;
  }
  const target = e.target;
  if (!target || target === document || target === window) {
    scheduleScrollCheck();
    return;
  }
  if (!(target instanceof HTMLElement)) return;
  // 忽略侧边栏、弹窗、下拉菜单、输入框等小容器滚动
  if (
    target.closest('[data-slot="sidebar"], [role="dialog"], [role="listbox"], [role="menu"]') ||
    target.tagName === 'TEXTAREA' ||
    target.clientHeight < 300
  ) {
    return;
  }
  activeInnerScrollEl = target;
  scheduleScrollCheck();
}

function scrollToTop() {
  if (activeInnerScrollEl && document.contains(activeInnerScrollEl) && activeInnerScrollEl.scrollTop > 0) {
    activeInnerScrollEl.scrollTo({ top: 0, behavior: 'smooth' });
  }
  if (typeof window !== 'undefined' && window.scrollY > 0) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

onMounted(async () => {
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('scroll', onCaptureScroll, { passive: true, capture: true });
  window.addEventListener('resize', updateBackToTopVisibility, { passive: true });
  window.addEventListener('keydown', handleGlobalShortcuts);
  onScroll();

  loading.value = bookmarks.value.length === 0;
  const boot = await bootstrapApi.getInitialShared();
  if (boot && Array.isArray(boot.categories) && Array.isArray(boot.bookmarks)) {
    applyCategories(boot.categories);
    bookmarks.value = boot.bookmarks;
    loading.value = false;
  } else {
    await Promise.all([loadCategories(), loadBookmarks(true)]);
  }
});

onUnmounted(() => {
  if (scrollRafId !== null) {
    cancelAnimationFrame(scrollRafId);
    scrollRafId = null;
  }
  window.removeEventListener('scroll', onScroll);
  document.removeEventListener('scroll', onCaptureScroll, true);
  window.removeEventListener('resize', updateBackToTopVisibility);
  window.removeEventListener('keydown', handleGlobalShortcuts);
});
</script>

<template>
  <SidebarProvider :style="{ '--sidebar-width': '17rem', '--sidebar-width-icon': '3.5rem' }">
    <TheSidebar
      :categories="categories"
      :selected-category-id="selectedCategoryId"
      :current-view="currentView"
      :is-logged-in="authStore.isLoggedIn"
      :bookmarks="bookmarks"
      :notes="notesData.notes"
      :note-tags="notesData.tags"
      :note-categories="notesData.categories"
      :selected-note-tag="notesData.selectedTag"
      :selected-note-category-id="notesData.selectedCategoryId"
      :selected-note-id="notesData.selectedNoteId"
      :ai-conversations="aiData.conversations"
      :active-ai-conversation-id="aiData.activeConversationId"
      :selected-admin-tab="selectedAdminTab"
      :imgbed-categories="imgbedData.categories"
      :imgbed-total="imgbedData.total"
      :imgbed-uncategorized="imgbedData.uncategorized"
      :selected-imgbed-category-id="imgbedData.selectedCategoryId"
      :reminder-stats="reminderData.stats"
      :selected-reminder-filter="reminderData.activeFilter"
      :clipboard-stats="clipboardData"
      :drive-state="driveData"
      :snippet-state="snippetData"
      @select-category="onSelectTopCategory"
      @select-sub-category="onSelectSubCategory"
      @change-view="onChangeAppView"
      @login="onOpenLogin"
      @open-command-palette="showCommandPalette = true"
      @create-note="notesPanelRef?.createNote()"
      @select-note="(n) => notesPanelRef?.selectNote(n)"
      @filter-note-tag="(t) => notesPanelRef?.filterByTag(t)"
      @filter-note-category="(catId) => notesPanelRef?.filterByCategory(catId)"
      @create-note-category="notesPanelRef?.loadCategories(); notesPanelRef?.loadNotes()"
      @new-ai-chat="aiChatPanelRef?.createNewConversation()"
      @select-ai-chat="(id) => aiChatPanelRef?.selectConversation(id)"
      @delete-ai-chat="(id) => aiChatPanelRef?.deleteConversation(id)"
      @rename-ai-chat="(id, title, icon) => { const c = aiData.conversations.find((x: any) => x.id === id); if (c) { c.title = title; if (icon !== undefined) c.icon = icon; } }"
      @refresh-ai-chat="aiChatPanelRef?.loadConversations()"
      @select-admin-tab="(tab) => navigateAdminTab(tab)"
      @add-bookmark="showAddDialog = true"
      @search-bookmark="(q) => searchQuery = q"
      @search-note="(q) => notesPanelRef?.setSearchQuery(q)"
      @select-imgbed-category="(cid) => imageHostPanelRef?.selectCategory(cid)"
      @upload-imgbed="imageHostPanelRef?.triggerUpload()"
      @create-imgbed-category="imageHostPanelRef?.openCreateCategory()"
      @rename-imgbed-category="(cat) => imageHostPanelRef?.openRenameCategory(cat)"
      @delete-imgbed-category="(cat) => imageHostPanelRef?.deleteCategory(cat)"
      @search-imgbed="(q) => imageHostPanelRef?.setSearchQuery(q)"
      @select-reminder-filter="(f) => remindersPanelRef?.selectFilter(f)"
      @create-reminder="remindersPanelRef?.openCreate()"
      @search-reminder="(q) => remindersPanelRef?.setSearchQuery(q)"
      @select-clipboard-type="(t) => clipboardPanelRef?.selectType(t)"
      @search-clipboard="(q) => clipboardPanelRef?.setSearchQuery(q)"
      @upload-clipboard="clipboardPanelRef?.triggerUpload()"
      @select-drive-mount="(mp) => openListPanelRef?.navigateTo(mp)"
      @search-drive="(q) => openListPanelRef?.setSearchQuery(q)"
      @drive-upload="openListPanelRef?.triggerUpload()"
      @drive-open-settings="navigateAdminTab('drive')"
      @select-snippet-category="(c) => snippetsPanelRef?.setCategoryFilter(c)"
      @select-snippet-nexterm="(nf) => snippetsPanelRef?.setNextermFilter(nf)"
      @search-snippet="(q) => snippetsPanelRef?.setSearchQuery(q)"
      @create-snippet="snippetsPanelRef?.openCreate()"
      @open-snippet-nexterm="snippetsPanelRef?.openNextermModal()"
    />

    <!-- Canonical Shadcn Vue Inset Main Content -->
    <SidebarInset :class="{ 'h-screen max-h-screen overflow-hidden': currentView === 'ai' || (currentView === 'notes' && notesData.selectedNoteId) }">
      <div
        class="flex-1 flex flex-col min-h-0 w-full min-w-0 max-w-full overflow-x-hidden"
        :class="{ 'h-screen max-h-screen overflow-hidden': currentView === 'ai' || (currentView === 'notes' && notesData.selectedNoteId) }"
      >
        <!-- 1. 网址导航功能主视图 -->
        <div v-show="currentView === 'home'" class="flex flex-col min-h-screen min-h-dvh w-full min-w-0 max-w-full overflow-x-hidden bg-background">
            <!-- 顶部星空粒子渐变搜索 Hero（支持站内实时检索 + 多搜索引擎 + 自定义背景图） -->
            <SearchBar v-model="searchQuery" :active="currentView === 'home'" />

            <!-- Bookmarks & Categories Container（全宽自适应，大屏自动扩展列数） -->
            <div class="flex-1 px-4 sm:px-7 lg:px-8 pt-4 pb-8 w-full min-w-0 max-w-full overflow-x-hidden box-border">
              <div v-if="!loading">
                <!-- 搜索状态结果 -->
                <div v-if="searchQuery.trim()">
                  <div class="flex items-center gap-2 mb-4">
                    <span class="text-xs font-semibold text-foreground/80">搜索结果</span>
                    <span class="text-[0.6875rem] font-mono text-muted-foreground">({{ filteredSearchBookmarks.length }})</span>
                  </div>
                  <BookmarkGrid
                    v-if="filteredSearchBookmarks.length"
                    :bookmarks="filteredSearchBookmarks"
                    :is-logged-in="authStore.isLoggedIn"
                    :density="bookmarkDensity"
                    @copy="onCopy"
                    @edit="onEdit"
                    @delete="onDelete"
                    @reorder="onReorder"
                  />
                  <div v-else class="py-20 flex flex-col items-center justify-center text-muted-foreground">
                    <FolderOpen class="h-10 w-10 mb-2 stroke-[1.5] text-muted-foreground/50" />
                    <p class="text-xs text-muted-foreground m-0">未找到匹配书签</p>
                  </div>
                </div>

                <!-- 分类区块列表 -->
                <div
                  v-else-if="topCategories.length || uncategorizedBookmarks.length"
                  :class="bookmarkDensity === 'comfortable' ? 'space-y-9 sm:space-y-10' : 'space-y-6 sm:space-y-7'"
                >
                  <CategorySection
                    v-for="cat in topCategories"
                    :key="cat.id"
                    :category="cat"
                    :sub-categories="getSubCategories(cat.id)"
                    :active-sub-id="activeSubCategory[cat.id]"
                    :bookmarks="getSectionBookmarks(cat.id)"
                    :is-logged-in="authStore.isLoggedIn"
                    :density="bookmarkDensity"
                    @select-sub="onSelectSub"
                    @copy="onCopy"
                    @edit="onEdit"
                    @delete="onDelete"
                    @reorder="onReorder"
                  />

                  <!-- 未分类书签区块（防止无分类时已添加书签不可见） -->
                  <section v-if="uncategorizedBookmarks.length" class="scroll-mt-6 space-y-4 sm:space-y-5">
                    <div class="flex items-center gap-2">
                      <CategorySolidIcon icon="Folder" class="size-[1.0625rem] sm:size-[1.125rem] text-[#555555] dark:text-foreground/80" />
                      <h2 class="text-sm sm:text-[0.984375rem] font-medium text-[#555555] dark:text-foreground/85 leading-[1.2] tracking-normal m-0">未分类</h2>
                    </div>
                    <BookmarkGrid
                      :bookmarks="uncategorizedBookmarks"
                      :is-logged-in="authStore.isLoggedIn"
                      :density="bookmarkDensity"
                      @copy="onCopy"
                      @edit="onEdit"
                      @delete="onDelete"
                      @reorder="onReorder"
                    />
                  </section>
                </div>

                <!-- 首次安装零数据空状态引导 -->
                <div v-else class="py-24 flex flex-col items-center justify-center text-center text-muted-foreground">
                  <FolderOpen class="h-10 w-10 mb-3 stroke-[1.5] text-muted-foreground/45" />
                  <p class="text-sm font-medium text-foreground/80 m-0 mb-1">暂无导航分类与书签</p>
                  <p class="text-xs text-muted-foreground m-0 mb-4">
                    {{ authStore.isLoggedIn ? '点击下方按钮开始添加你的第一个书签，或前往系统设置创建分类与导入数据。' : '登录后即可创建分类、添加书签或批量导入导航数据。' }}
                  </p>
                  <div class="flex items-center gap-2">
                    <button
                      v-if="authStore.isLoggedIn"
                      type="button"
                      class="h-8 px-3.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer"
                      @click="showAddDialog = true"
                    >
                      添加书签
                    </button>
                    <button
                      v-if="authStore.isLoggedIn"
                      type="button"
                      class="h-8 px-3.5 rounded-md border border-border bg-card text-foreground text-xs font-medium hover:bg-accent transition-colors cursor-pointer"
                      @click="navigateAdminTab('bookmarks', 'categories')"
                    >
                      管理分类
                    </button>
                    <button
                      v-else
                      type="button"
                      class="h-8 px-3.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer"
                      @click="onOpenLogin('admin')"
                    >
                      登录管理
                    </button>
                  </div>
                </div>
              </div>

              <div v-else class="text-center py-24 flex flex-col items-center justify-center text-muted-foreground">
                <Loader2 class="h-7 w-7 animate-spin mb-2 text-primary" />
                <span class="text-xs text-muted-foreground">正在加载数据...</span>
              </div>
            </div>

            <!-- Footer -->
            <footer
              class="mt-auto py-8 px-4 text-center select-none"
              style="padding-bottom: max(2rem, calc(1.5rem + env(safe-area-inset-bottom, 0px)));"
            >
              <p class="m-0 flex items-center justify-center gap-2 flex-wrap text-xs text-muted-foreground/75">
                <span>Copyright 2026</span>
                <span class="font-medium text-foreground/90">ZenLink</span>
                <span class="opacity-40">·</span>
                <a
                  href="https://github.com/akasls/ZenLink"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1 text-muted-foreground/80 hover:text-foreground transition-colors group underline-offset-2 hover:underline font-medium"
                  title="访问 GitHub 开源项目仓库"
                >
                  <svg class="w-3.5 h-3.5 fill-current shrink-0 opacity-80 group-hover:opacity-100 transition-opacity" viewBox="0 0 24 24">
                    <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/>
                  </svg>
                  <span>GitHub</span>
                </a>
              </p>
            </footer>
          </div>

          <!-- 2. 在线笔记、AI助手与系统设置面板 (首次访问按需挂载 + 后续无缝保活) -->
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
            ref="notesPanelRef"
            v-show="currentView === 'notes'"
            :active="currentView === 'notes'"
            @state-change="onNotesStateChange"
          />
          <SnippetsPanel
            v-if="visitedViews.snippets"
            ref="snippetsPanelRef"
            v-show="currentView === 'snippets'"
            :active="currentView === 'snippets'"
            @state-change="(s) => snippetData = s"
          />
          <AIChatPanel
            v-if="visitedViews.ai"
            ref="aiChatPanelRef"
            v-show="currentView === 'ai'"
            :active="currentView === 'ai'"
            @state-change="onAiStateChange"
          />
          <ImageHostPanel
            v-if="visitedViews.imgbed && authStore.isLoggedIn"
            ref="imageHostPanelRef"
            v-show="currentView === 'imgbed'"
            :active="currentView === 'imgbed'"
            @state-change="(s) => imgbedData = s"
          />
          <PublicImgbedPanel
            v-else-if="visitedViews.imgbed && !authStore.isLoggedIn"
            v-show="currentView === 'imgbed'"
            :active="currentView === 'imgbed'"
          />
          <OpenListPanel
            v-if="visitedViews.openlist"
            ref="openListPanelRef"
            v-show="currentView === 'openlist'"
            :active="currentView === 'openlist'"
            @state-change="(s) => driveData = s"
            @open-settings="navigateAdminTab('drive')"
          />
          <RemindersPanel
            v-if="visitedViews.reminders"
            ref="remindersPanelRef"
            v-show="currentView === 'reminders'"
            :active="currentView === 'reminders'"
            @state-change="(s) => reminderData = s"
          />
          <ClipboardPanel
            v-if="visitedViews.clipboard"
            ref="clipboardPanelRef"
            v-show="currentView === 'clipboard'"
            :active="currentView === 'clipboard'"
            @state-change="(s) => clipboardData = s"
          />
        </div>
      </SidebarInset>

      <!-- 全局返回顶部悬浮按钮（AI 对话页面除外，下滑超过一屏自动显现） -->
      <Transition
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="opacity-0 translate-y-2 scale-95"
        enter-to-class="opacity-100 translate-y-0 scale-100"
        leave-active-class="transition duration-150 ease-in"
        leave-from-class="opacity-100 translate-y-0 scale-100"
        leave-to-class="opacity-0 translate-y-2 scale-95"
      >
        <button
          v-if="currentView !== 'ai' && showBackToTop"
          type="button"
          class="fixed right-4 sm:right-6 z-40 size-10 rounded-full border border-border/80 bg-card/90 backdrop-blur-md text-foreground/85 hover:text-foreground hover:bg-card shadow-md hover:shadow-lg hover:-translate-y-0.5 active:scale-95 transition-all flex items-center justify-center cursor-pointer"
          style="bottom: calc(1.25rem + env(safe-area-inset-bottom, 0px));"
          title="返回顶部"
          aria-label="返回顶部"
          @click="scrollToTop"
        >
          <ArrowUp class="size-4" />
        </button>
      </Transition>

      <!-- 弹窗列表（按需挂载异步组件） -->
      <AddBookmarkDialog v-if="showAddDialog" v-model:visible="showAddDialog" :categories="categories" @saved="onSaved" />
      <EditBookmarkDialog v-if="showEditDialog" v-model:visible="showEditDialog" :bookmark="editingBookmark" :categories="categories" @saved="onSaved" />
      <LoginDialog v-if="showLoginDialog" v-model:visible="showLoginDialog" :target-view="pendingTargetView" @success="onLoginSuccess" />
      <CommandPalette
        v-model:open="showCommandPalette"
        :bookmarks="bookmarks"
        @navigate="(v) => onChangeAppView(v)"
        @open-note="(n) => notesPanelRef?.selectNote(n)"
        @open-add-bookmark="showAddDialog = true"
        @created="(mod) => {
          if (mod === 'bookmarks') loadBookmarks(false);
          else if (mod === 'notes') notesPanelRef?.loadNotes?.();
          else if (mod === 'reminders') remindersPanelRef?.reload?.();
          else if (mod === 'clipboard') clipboardPanelRef?.loadItems?.();
        }"
      />
  </SidebarProvider>
</template>
