<script setup lang="ts">
import { ref, computed, defineAsyncComponent, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useThemeStore } from '@/stores/theme';
import {
  useSiteStore,
  DEFAULT_SEARCH_ENGINES,
  isValidSearchEngineUrl,
  type SidebarModuleKey,
  type SearchEngineItem,
} from '@/stores/site';
import { authApi, bookmarkApi, categoryApi, storageApi, noteApi, noteCategoryApi, backupApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  LogOut,
  Search,
  Plus,
  Loader2,
  GripVertical,
  Lock,
  Eye,
  Folder,
  Pencil,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ChevronDown,
  RotateCw,
  Key,
  Upload,
  FolderOpen,
  NotebookPen,
  Cloud,
  Network,
  Download,
  Sparkles,
  Unlock,
  AlertTriangle,
  Compass,
  Bot,
  SquarePen,
  Terminal,
  Image as ImageIcon,
  HardDrive,
  CheckSquare,
  Clipboard,
  Recycle,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  LayoutGrid,
  Grid3x3,
  List,
} from 'lucide-vue-next';
import type Sortable from 'sortablejs';
import { mapIcon } from '@/utils/icon-map';
import { getAvatarChar, getAvatarColor } from '@/utils/avatar';

// 重型管理子标签与弹窗按需异步拆包，大幅缩减 AdminPanel 初始体积
const IconPicker = defineAsyncComponent(() => import('@/components/IconPicker.vue'));
const AdminImgbedTab = defineAsyncComponent(() => import('@/components/AdminImgbedTab.vue'));
const AdminOpenListTab = defineAsyncComponent(() => import('@/components/AdminOpenListTab.vue'));
const AdminNotifyTab = defineAsyncComponent(() => import('@/components/AdminNotifyTab.vue'));
const AdminSecuritySessions = defineAsyncComponent(() => import('@/components/AdminSecuritySessions.vue'));
const AdminLogsTab = defineAsyncComponent(() => import('@/components/AdminLogsTab.vue'));
const AdminApiTab = defineAsyncComponent(() => import('@/components/AdminApiTab.vue'));
const AdminAiTab = defineAsyncComponent(() => import('@/components/AdminAiTab.vue'));
const AdminAutoBackupCard = defineAsyncComponent(() => import('@/components/AdminAutoBackupCard.vue'));
const AdminBookmarkToolsDialog = defineAsyncComponent(() => import('@/components/AdminBookmarkToolsDialog.vue'));

let sortableLibPromise: Promise<typeof Sortable> | null = null;
function loadSortable(): Promise<typeof Sortable> {
  if (!sortableLibPromise) {
    sortableLibPromise = import('sortablejs').then((m) => m.default);
  }
  return sortableLibPromise;
}

const authStore = useAuthStore();
const themeStore = useThemeStore();
const siteStore = useSiteStore();
type AdminTabKey = 'bookmarks' | 'notes' | 'imgbed' | 'drive' | 'ai' | 'notify' | 'site' | 'security' | 'api' | 'logs';

const props = withDefaults(
  defineProps<{
    categories: any[];
    activeTab?: AdminTabKey;
    bookmarkSubTab?: 'list' | 'categories';
  }>(),
  {
    activeTab: 'bookmarks',
    bookmarkSubTab: 'list',
  }
);
const emit = defineEmits<{
  refresh: [];
  'update:activeTab': [tab: AdminTabKey];
  'update:bookmarkSubTab': [sub: 'list' | 'categories'];
}>();

const rowImgErrors = ref<Record<number, boolean>>({});
const modalImgError = ref(false);

const isMobile = ref(typeof window !== 'undefined' ? window.innerWidth < 768 : false);
function onResize() {
  isMobile.value = window.innerWidth < 768;
}
onMounted(() => window.addEventListener('resize', onResize));
onUnmounted(() => {
  window.removeEventListener('resize', onResize);
  bookmarkSortable?.destroy();
  bookmarkSortable = null;
  categorySortable?.destroy();
  categorySortable = null;
  while (subSortables.length > 0) {
    subSortables.pop()?.destroy();
  }
  noteCategorySortable?.destroy();
  noteCategorySortable = null;
  moduleOrderSortable?.destroy();
  moduleOrderSortable = null;
});

const activeTab = ref<AdminTabKey>(props.activeTab || 'bookmarks');
const bookmarkSubTab = ref<'list' | 'categories'>(props.bookmarkSubTab || 'list');

watch(() => props.activeTab, (val) => {
  if (val && val !== activeTab.value) activeTab.value = val;
});
watch(activeTab, (val) => {
  if (val !== props.activeTab) emit('update:activeTab', val);
});
watch(() => props.bookmarkSubTab, (val) => {
  if (val && val !== bookmarkSubTab.value) bookmarkSubTab.value = val;
});
watch(bookmarkSubTab, (val) => {
  if (val !== props.bookmarkSubTab) emit('update:bookmarkSubTab', val);
  if (activeTab.value === 'bookmarks') {
    nextTick(() => {
      if (val === 'categories') {
        initCategorySortable();
      } else {
        initBookmarkSortable();
      }
    });
  }
});

const activeTabTitle = computed(() => {
  switch (activeTab.value) {
    case 'bookmarks': return '书签设置';
    case 'notes': return '笔记设置';
    case 'imgbed': return '图床设置';
    case 'drive': return '网盘设置';
    case 'ai': return 'AI 模型';
    case 'notify': return '通知渠道';
    case 'site': return '常规设置';
    case 'security': return '安全认证';
    case 'api': return '开放 API';
    case 'logs': return '系统日志';
    default: return '系统设置';
  }
});

// ==========================================
// 1. 书签管理 (默认 30 条 + 分页 + 拖拽排序)
// ==========================================
const bookmarks = ref<any[]>([]);
const loadingBookmarks = ref(false);
const bookmarkFilter = ref('');
const bookmarkCategoryFilter = ref<number>(0);
const showBookmarkDialog = ref(false);
const editingBookmark = ref<any>({});
const bookmarkListRef = ref<HTMLElement | null>(null);
const importInputRef = ref<HTMLInputElement | null>(null);
let bookmarkSortable: Sortable | null = null;

// 分页状态 (默认 30 条)
const currentPage = ref(1);
const pageSize = ref(30);
const bookmarkStatusFilter = ref<'all' | 'offline' | 'online' | 'unknown'>('all');
const checkingAllLinks = ref(false);
const deadLinkSettings = ref<{ enabled: boolean; intervalDays: number; lastRunAt: string | null; offlineCount: number }>({
  enabled: false,
  intervalDays: 7,
  lastRunAt: null,
  offlineCount: 0,
});
const savingDeadLinkSettings = ref(false);
const showBookmarkTrashDialog = ref(false);
const bookmarkTrashItems = ref<any[]>([]);
const loadingBookmarkTrash = ref(false);

async function openBookmarkTrash() {
  showBookmarkTrashDialog.value = true;
  loadingBookmarkTrash.value = true;
  try {
    const { data } = await bookmarkApi.getTrash();
    bookmarkTrashItems.value = data?.bookmarks || [];
  } catch {
    toast.error('加载书签回收站失败');
  } finally {
    loadingBookmarkTrash.value = false;
  }
}

async function handleRestoreBookmark(id: number) {
  try {
    await bookmarkApi.restore(id);
    bookmarkTrashItems.value = bookmarkTrashItems.value.filter((b) => b.id !== id);
    await loadBookmarks();
    emit('refresh');
    toast.success('已从回收站恢复书签');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '恢复失败');
  }
}

async function handlePermanentDeleteBookmark(id: number) {
  try {
    await bookmarkApi.permanentDelete(id);
    bookmarkTrashItems.value = bookmarkTrashItems.value.filter((b) => b.id !== id);
    toast.success('已彻底删除该书签');
  } catch {
    toast.error('彻底删除失败');
  }
}

async function handleEmptyBookmarkTrash() {
  if (!bookmarkTrashItems.value.length) return;
  try {
    await confirmBox(`确定彻底清空回收站中的 ${bookmarkTrashItems.value.length} 个书签吗？此操作不可恢复。`, '清空书签回收站', {
      confirmText: '彻底清空',
      danger: true,
    });
  } catch {
    return;
  }
  try {
    await bookmarkApi.emptyTrash();
    bookmarkTrashItems.value = [];
    toast.success('已清空书签回收站');
  } catch {
    toast.error('清空回收站失败');
  }
}

const offlineBookmarkCount = computed(() => bookmarks.value.filter((b) => b.status === 'offline').length);

async function loadDeadLinkSettings() {
  try {
    const { data } = await bookmarkApi.getCheckSettings();
    if (data?.settings) {
      deadLinkSettings.value = data.settings;
    }
    checkingAllLinks.value = Boolean(data?.checking);
  } catch {}
}

async function saveDeadLinkSettings(next: { enabled?: boolean; intervalDays?: number }) {
  savingDeadLinkSettings.value = true;
  try {
    const { data } = await bookmarkApi.saveCheckSettings(next);
    if (data?.settings) {
      deadLinkSettings.value = data.settings;
    }
    toast.success(deadLinkSettings.value.enabled ? `已开启自动死链巡检（每 ${deadLinkSettings.value.intervalDays} 天）` : '已关闭自动死链巡检');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存死链巡检配置失败');
  } finally {
    savingDeadLinkSettings.value = false;
  }
}

async function handleCheckAllBookmarks() {
  if (checkingAllLinks.value) return;
  checkingAllLinks.value = true;
  toast.info('正在并发检测全部书签连通性，请稍候...');
  try {
    const { data } = await bookmarkApi.checkAll();
    await loadBookmarks();
    await loadDeadLinkSettings();
    const off = data?.offlineCount ?? offlineBookmarkCount.value;
    if (off > 0) {
      toast.warning(`检测完成（共 ${data?.total || 0} 条），发现 ${off} 条失效书签`);
      bookmarkStatusFilter.value = 'offline';
    } else {
      toast.success(`检测完成（共 ${data?.total || 0} 条），全部书签均可正常访问`);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '全量连通性检测失败');
  } finally {
    checkingAllLinks.value = false;
  }
}

const filteredBookmarks = computed(() => {
  let list = bookmarks.value;
  if (bookmarkCategoryFilter.value && bookmarkCategoryFilter.value !== 0) {
    list = list.filter(b => b.category_id === bookmarkCategoryFilter.value);
  }
  if (bookmarkStatusFilter.value !== 'all') {
    list = list.filter(b => (b.status || 'unknown') === bookmarkStatusFilter.value);
  }
  if (bookmarkFilter.value) {
    const q = bookmarkFilter.value.toLowerCase();
    list = list.filter(b => (b.title && b.title.toLowerCase().includes(q)) || (b.url && b.url.toLowerCase().includes(q)));
  }
  return list;
});

const paginatedBookmarks = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value;
  return filteredBookmarks.value.slice(start, start + pageSize.value);
});

const totalPages = computed(() => {
  return Math.ceil(filteredBookmarks.value.length / pageSize.value) || 1;
});

const visiblePages = computed(() => {
  const total = totalPages.value;
  const cur = currentPage.value;
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: (number | string)[] = [];
  pages.push(1);
  if (cur > 3) pages.push('...');
  const start = Math.max(2, cur - 1);
  const end = Math.min(total - 1, cur + 1);
  for (let i = start; i <= end; i++) {
    pages.push(i);
  }
  if (cur < total - 2) pages.push('...');
  pages.push(total);
  return pages;
});

watch([bookmarkFilter, bookmarkCategoryFilter, bookmarkStatusFilter], () => {
  currentPage.value = 1;
});

// ==================== 批量管理书签 ====================
const selectedBookmarkIds = ref<Set<number>>(new Set());
const showBatchCategoryDialog = ref(false);
const batchTargetCategoryId = ref<number>(0);
const batchOperating = ref(false);

const isAllCurrentPageSelected = computed(() => {
  if (!paginatedBookmarks.value.length) return false;
  return paginatedBookmarks.value.every((bm) => selectedBookmarkIds.value.has(bm.id));
});

function toggleSelectAllCurrentPage() {
  if (isAllCurrentPageSelected.value) {
    paginatedBookmarks.value.forEach((bm) => selectedBookmarkIds.value.delete(bm.id));
  } else {
    paginatedBookmarks.value.forEach((bm) => selectedBookmarkIds.value.add(bm.id));
  }
}

function toggleSelectBookmark(id: number) {
  if (selectedBookmarkIds.value.has(id)) {
    selectedBookmarkIds.value.delete(id);
  } else {
    selectedBookmarkIds.value.add(id);
  }
}

function clearBookmarkSelection() {
  selectedBookmarkIds.value.clear();
}

async function handleBatchUpdateCategory(catId: number | null) {
  const ids = Array.from(selectedBookmarkIds.value);
  if (!ids.length) return;
  batchOperating.value = true;
  try {
    await bookmarkApi.batch({
      action: 'update_category',
      ids,
      categoryId: catId && catId > 0 ? catId : null,
    });
    toast.success(`已成功移动 ${ids.length} 个书签的分类`);
    selectedBookmarkIds.value.clear();
    showBatchCategoryDialog.value = false;
    await loadBookmarks();
    emit('refresh');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '批量移动分类失败');
  } finally {
    batchOperating.value = false;
  }
}

async function handleBatchSetPrivate(isPrivate: boolean) {
  const ids = Array.from(selectedBookmarkIds.value);
  if (!ids.length) return;
  batchOperating.value = true;
  try {
    await bookmarkApi.batch({
      action: 'set_private',
      ids,
      isPrivate,
    });
    toast.success(`已将 ${ids.length} 个书签设为${isPrivate ? '私有' : '公开'}`);
    selectedBookmarkIds.value.clear();
    await loadBookmarks();
    emit('refresh');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '批量更新可见性失败');
  } finally {
    batchOperating.value = false;
  }
}

async function handleBatchDelete() {
  const ids = Array.from(selectedBookmarkIds.value);
  if (!ids.length) return;
  try {
    await confirmBox(`确定批量删除选中的 ${ids.length} 个书签？删除后无法恢复。`, '确认批量删除');
    batchOperating.value = true;
    await bookmarkApi.batch({
      action: 'delete',
      ids,
    });
    toast.success(`已成功删除 ${ids.length} 个书签`);
    selectedBookmarkIds.value.clear();
    await loadBookmarks();
    emit('refresh');
  } catch (e: any) {
    if (e) {
      toast.error(e.response?.data?.error || '批量删除失败');
    }
  } finally {
    batchOperating.value = false;
  }
}

async function loadBookmarks() {
  loadingBookmarks.value = true;
  try {
    const { data } = await bookmarkApi.getAll();
    bookmarks.value = data.bookmarks;
  } finally {
    loadingBookmarks.value = false;
    setTimeout(() => initBookmarkSortable(), 100);
  }
}

function initBookmarkSortable() {
  nextTick(async () => {
    const el = (bookmarkListRef.value as any)?.$el || bookmarkListRef.value;
    if (!el) return;
    const SortableLib = await loadSortable();
    if (bookmarkSortable) bookmarkSortable.destroy();
    bookmarkSortable = SortableLib.create(el, {
      animation: 150,
      handle: '.bm-drag',
      onEnd: async (evt) => {
        if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
        const pageItems = [...paginatedBookmarks.value];
        const [moved] = pageItems.splice(evt.oldIndex, 1);
        pageItems.splice(evt.newIndex, 0, moved);

        const start = (currentPage.value - 1) * pageSize.value;
        const fullItems = [...filteredBookmarks.value];
        fullItems.splice(start, pageItems.length, ...pageItems);

        try {
          await bookmarkApi.reorder(fullItems.map(b => b.id));
          toast.success('排序已更新');
          loadBookmarks();
          emit('refresh');
        } catch {}
      },
    });
  });
}

function getAdminRowFavicon(bm: any): string {
  if (!bm) return '';
  if (bm.favicon && (bm.favicon.startsWith('data:') || bm.favicon.startsWith('/api/'))) {
    return bm.favicon;
  }
  const params = new URLSearchParams();
  if (bm.url) params.set('url', bm.url);
  if (bm.favicon) params.set('icon', bm.favicon);
  if (bm.title) params.set('title', bm.title);
  return `/api/favicon?${params.toString()}`;
}

function openBookmarkDialog(bm?: any) {
  editingBookmark.value = bm ? { ...bm } : { title: '', url: '', description: '', backup_url: '', favicon: '', category_id: null, is_private: 0 };
  modalImgError.value = false;
  showBookmarkDialog.value = true;
}

async function saveBookmark() {
  const bm = editingBookmark.value;
  if (!bm.title?.trim() || !bm.url?.trim()) { toast.warning('请填写标题和链接'); return; }
  let cleanUrl = bm.url.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleanUrl)) {
      toast.warning('网址仅支持 http:// 或 https:// 协议');
      return;
    }
    cleanUrl = 'https://' + cleanUrl;
  }
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      toast.warning('网址仅支持 http:// 或 https:// 协议');
      return;
    }
  } catch {
    toast.warning('请输入有效的网址');
    return;
  }

  let cleanBackupUrl: string | null = null;
  if (bm.backup_url?.trim()) {
    let bu = bm.backup_url.trim();
    if (!/^https?:\/\//i.test(bu)) {
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(bu)) {
        toast.warning('备用链接仅支持 http:// 或 https:// 协议');
        return;
      }
      bu = 'https://' + bu;
    }
    try {
      const parsedBu = new URL(bu);
      if (parsedBu.protocol !== 'http:' && parsedBu.protocol !== 'https:') {
        toast.warning('备用链接仅支持 http:// 或 https:// 协议');
        return;
      }
      cleanBackupUrl = bu;
    } catch {
      toast.warning('备用链接格式无效');
      return;
    }
  }

  let finalFavicon = bm.favicon ? bm.favicon.trim() : '';
  if (!finalFavicon && cleanUrl) {
    finalFavicon = `/api/favicon?url=${encodeURIComponent(cleanUrl)}`;
  }
  try {
    const p = {
      title: bm.title.trim(),
      url: cleanUrl,
      description: bm.description ? bm.description.trim() : '',
      backupUrl: cleanBackupUrl,
      favicon: finalFavicon,
      categoryId: bm.category_id,
      isPrivate: !!bm.is_private
    };
    if (bm.id) await bookmarkApi.update(bm.id, p); else await bookmarkApi.create(p);
    showBookmarkDialog.value = false;
    toast.success('已保存');
    loadBookmarks(); emit('refresh');
  } catch (err: any) { toast.error(err?.response?.data?.error || '保存失败'); }
}

async function fetchBookmarkMeta() {
  if (!editingBookmark.value.url) return;
  let url = editingBookmark.value.url.trim();
  if (!url.startsWith('http')) url = 'https://' + url;
  editingBookmark.value.url = url;
  modalImgError.value = false;
  try {
    const { data } = await bookmarkApi.fetchMeta(url);
    const meta = data.meta;
    const aiUsed = data.aiUsed;
    const scraped = data.scraped;
    let hasTitle = false;
    let hasDesc = false;

    if (meta.title) {
      editingBookmark.value.title = meta.title;
      hasTitle = true;
    }
    if (meta.description) {
      editingBookmark.value.description = meta.description;
      hasDesc = true;
    }
    if (meta.favicon) editingBookmark.value.favicon = meta.favicon;

    if (aiUsed && (hasTitle || hasDesc)) {
      toast.success('AI 已智能解析并提炼标题与简介');
    } else if (scraped && (hasTitle || hasDesc)) {
      toast.success('已自动抓取网站元数据并清洗');
    } else {
      toast.info('受目标站点网络或防爬限制未能抓取到详情，已根据网址生成推测标题');
    }
  } catch {
    toast.warning('未能获取到该网址信息，请手动填写');
  }
}

async function confirmDeleteBookmark(bm: any) {
  try {
    await confirmBox(`确定删除「${bm.title}」？`, '确认删除');
    await bookmarkApi.delete(bm.id);
    toast.success('已删除');
    loadBookmarks();
    emit('refresh');
  } catch {}
}

const categoryNameMap = computed(() => {
  const map = new Map<number, string>();
  for (const c of props.categories) {
    map.set(c.id, c.name);
  }
  return map;
});

function getCategoryName(id: number | null) {
  if (!id) return '未分类';
  return categoryNameMap.value.get(id) || '未分类';
}

const categoryTree = computed(() => {
  const tops: any[] = [];
  const childrenMap = new Map<number, any[]>();
  for (const c of props.categories) {
    if (!c.parent_id) {
      tops.push(c);
    } else {
      let arr = childrenMap.get(c.parent_id);
      if (!arr) {
        arr = [];
        childrenMap.set(c.parent_id, arr);
      }
      arr.push(c);
    }
  }
  tops.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  return tops.map((t) => ({
    ...t,
    children: (childrenMap.get(t.id) || []).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)),
  }));
});

const categoryFilterOptions = computed(() => {
  const options: { id: number; name: string }[] = [{ id: 0, name: '全部分类' }];
  for (const top of categoryTree.value) {
    options.push({ id: top.id, name: top.name });
    for (const sub of top.children) {
      options.push({ id: sub.id, name: `└ ${sub.name}` });
    }
  }
  return options;
});

const categoryDialogOptions = computed(() => {
  const options: { id: number; name: string }[] = [];
  const seen = new Set<number>();
  for (const top of categoryTree.value) {
    options.push({ id: top.id, name: top.name });
    seen.add(top.id);
    for (const sub of top.children) {
      options.push({ id: sub.id, name: `└ ${sub.name}` });
      seen.add(sub.id);
    }
  }
  for (const c of props.categories) {
    if (!seen.has(c.id)) {
      options.push({ id: c.id, name: c.name });
    }
  }
  return options;
});

// ==========================================
// 2. 分类管理 (一键展开/收起 + 一二级拖拽排序)
// ==========================================
const showCategoryDialog = ref(false);
const editingCategory = ref<any>({});
const expandedCategories = ref<number[]>([]);
const categoryListRef = ref<HTMLElement | null>(null);
let categorySortable: Sortable | null = null;
const subSortables: Sortable[] = [];

const isAllExpanded = computed(() => {
  return categoryTree.value.length > 0 && expandedCategories.value.length >= categoryTree.value.length;
});

function toggleExpandAll() {
  if (isAllExpanded.value) {
    expandedCategories.value = [];
  } else {
    expandedCategories.value = categoryTree.value.map(c => c.id);
  }
  nextTick(initSubCategorySortables);
}

function toggleExpand(id: number) {
  const idx = expandedCategories.value.indexOf(id);
  if (idx >= 0) expandedCategories.value.splice(idx, 1);
  else expandedCategories.value.push(id);
  nextTick(initSubCategorySortables);
}

function openCategoryDialog(cat?: any, parentId?: number) {
  editingCategory.value = cat
    ? { ...cat }
    : { name: '', icon: 'Folder', parent_id: parentId !== undefined ? parentId : null, is_private: 0 };
  showCategoryDialog.value = true;
}

async function saveCategory() {
  const cat = editingCategory.value;
  if (!cat.name) { toast.warning('请填写分类名称'); return; }
  try {
    const p = { name: cat.name, icon: cat.icon || 'Folder', parentId: cat.parent_id || null, isPrivate: !!cat.is_private };
    if (cat.id) await categoryApi.update(cat.id, p); else await categoryApi.create(p);
    showCategoryDialog.value = false;
    toast.success('已保存');
    emit('refresh');
  } catch (err: any) { toast.error(err?.response?.data?.error || '保存失败'); }
}

async function confirmDeleteCategory(cat: any) {
  try {
    await confirmBox(`确定删除分类「${cat.name}」？其下书签将变为未分类。`, '确认删除');
    await categoryApi.delete(cat.id);
    toast.success('已删除');
    emit('refresh');
  } catch {}
}

function initCategorySortable() {
  nextTick(async () => {
    if (!categoryListRef.value) return;
    const SortableLib = await loadSortable();
    if (categorySortable) categorySortable.destroy();
    categorySortable = SortableLib.create(categoryListRef.value, {
      animation: 150,
      handle: '.cat-drag',
      onEnd: async (evt) => {
        if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
        const tops = [...categoryTree.value];
        const [moved] = tops.splice(evt.oldIndex, 1);
        tops.splice(evt.newIndex, 0, moved);
        try {
          await categoryApi.reorder(tops.map((t) => t.id));
          toast.success('分类排序已更新');
          emit('refresh');
        } catch {
          toast.error('排序更新失败');
        }
      },
    });
    initSubCategorySortables();
  });
}

async function initSubCategorySortables() {
  while (subSortables.length > 0) {
    const s = subSortables.pop();
    s?.destroy();
  }
  const containers = document.querySelectorAll('.cat-sub-sortable-container');
  if (!containers.length) return;
  const SortableLib = await loadSortable();
  containers.forEach((containerEl) => {
    const parentId = Number(containerEl.getAttribute('data-parent-id'));
    const sort = SortableLib.create(containerEl as HTMLElement, {
      animation: 150,
      handle: '.sub-drag',
      onEnd: async (evt) => {
        if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
        const parent = categoryTree.value.find(c => c.id === parentId);
        if (!parent) return;
        const subs = [...parent.children];
        const [moved] = subs.splice(evt.oldIndex, 1);
        subs.splice(evt.newIndex, 0, moved);
        try {
          await categoryApi.reorder(subs.map((s) => s.id));
          toast.success('子分类排序已更新');
          emit('refresh');
        } catch {
          toast.error('子分类排序更新失败');
        }
      },
    });
    subSortables.push(sort);
  });
}

function topCategories() { return props.categories.filter(c => !c.parent_id); }

// ==========================================
// 笔记分类管理 (添加/编辑/排序/删除)
// ==========================================
const noteCategories = ref<any[]>([]);
const loadingNoteCategories = ref(false);
const showNoteCategoryDialog = ref(false);
const editingNoteCategory = ref<any>({ name: '', icon: 'Folder' });
const noteCategoryListRef = ref<HTMLElement | null>(null);
let noteCategorySortable: Sortable | null = null;
const mdImportInputRef = ref<HTMLInputElement | null>(null);
const mdImportCategoryId = ref<string>('none');
const importingMarkdown = ref(false);

async function handleBatchMarkdownImport(e: Event) {
  const input = e.target as HTMLInputElement;
  const fileList = Array.from(input.files || []);
  input.value = '';
  if (fileList.length === 0 || importingMarkdown.value) return;

  const validFiles = fileList.filter((f) => /\.(md|markdown|txt)$/i.test(f.name)).slice(0, 100);
  if (validFiles.length === 0) {
    toast.warning('请选择 .md / .markdown / .txt 格式文件');
    return;
  }

  importingMarkdown.value = true;
  try {
    const entries: Array<{ filename: string; content: string }> = [];
    for (const file of validFiles) {
      if (file.size > 500 * 1024) {
        toast.warning(`已跳过超大文件：${file.name}（上限 500KB）`);
        continue;
      }
      const text = await file.text();
      entries.push({ filename: file.name, content: text });
    }
    if (entries.length === 0) return;

    const targetCatId = mdImportCategoryId.value !== 'none' ? Number(mdImportCategoryId.value) : null;
    const { data } = await noteApi.importMarkdown({
      categoryId: targetCatId && Number.isInteger(targetCatId) ? targetCatId : null,
      files: entries,
    });
    toast.success(`已成功批量导入 ${data.imported} 篇 Markdown 笔记`);
    await loadNoteCategories();
    emit('refresh');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '批量导入 Markdown 失败');
  } finally {
    importingMarkdown.value = false;
  }
}

async function loadNoteCategories() {
  loadingNoteCategories.value = true;
  try {
    const { data } = await noteCategoryApi.getAll();
    noteCategories.value = (data.categories || []).sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
    nextTick(initNoteCategorySortable);
  } catch {
    toast.error('加载笔记分类失败');
  } finally {
    loadingNoteCategories.value = false;
  }
}

function openNoteCategoryDialog(cat?: any) {
  editingNoteCategory.value = cat
    ? { ...cat }
    : { name: '', icon: 'Folder' };
  showNoteCategoryDialog.value = true;
}

async function saveNoteCategory() {
  const cat = editingNoteCategory.value;
  const name = cat.name?.trim();
  if (!name) {
    toast.warning('请填写分类名称');
    return;
  }
  try {
    if (cat.id) {
      await noteCategoryApi.update(cat.id, { name, icon: cat.icon || 'Folder' });
      toast.success('笔记分类已修改');
    } else {
      await noteCategoryApi.create({ name, icon: cat.icon || 'Folder' });
      toast.success('笔记分类已创建');
    }
    showNoteCategoryDialog.value = false;
    await loadNoteCategories();
    emit('refresh');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '保存分类失败');
  }
}

async function confirmDeleteNoteCategory(cat: any) {
  try {
    await confirmBox(`确定删除笔记分类「${cat.name}」？该分类下的笔记将变为未分类。`, '确认删除');
    await noteCategoryApi.delete(cat.id);
    toast.success('已删除笔记分类');
    await loadNoteCategories();
    emit('refresh');
  } catch {}
}

function initNoteCategorySortable() {
  nextTick(async () => {
    if (!noteCategoryListRef.value) return;
    const SortableLib = await loadSortable();
    if (noteCategorySortable) noteCategorySortable.destroy();
    noteCategorySortable = SortableLib.create(noteCategoryListRef.value, {
      animation: 150,
      handle: '.note-cat-drag',
      onEnd: async (evt) => {
        if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
        const list = [...noteCategories.value];
        const [moved] = list.splice(evt.oldIndex, 1);
        list.splice(evt.newIndex, 0, moved);
        noteCategories.value = list;
        try {
          await noteCategoryApi.reorder(list.map((c) => c.id));
          toast.success('笔记分类排序已保存');
          emit('refresh');
        } catch {
          toast.error('排序保存失败');
          loadNoteCategories();
        }
      },
    });
  });
}

// ==========================================
// 3.1 传输助手 (Cloudflare R2 对象存储 / 本地存储)
// ==========================================
const storageSettings = ref({
  storage_type: 'local',
  r2_account_id: '',
  r2_access_key_id: '',
  r2_secret_access_key: '',
  r2_bucket_name: '',
  r2_public_domain: '',
  r2_secret_access_key_masked: '',
});
const savingStorage = ref(false);
const testingR2 = ref(false);

async function loadStorageSettings() {
  try {
    const { data } = await storageApi.getSettings();
    const cfg = data?.settings || data;
    if (cfg && typeof cfg === 'object') {
      const isMasked = cfg.r2_secret_access_key === '••••••••••••••••' || String(cfg.r2_secret_access_key || '').includes('••••');
      storageSettings.value = {
        ...storageSettings.value,
        storage_type: cfg.storage_type || 'local',
        r2_account_id: cfg.r2_account_id || '',
        r2_access_key_id: cfg.r2_access_key_id || '',
        r2_bucket_name: cfg.r2_bucket_name || '',
        r2_public_domain: cfg.r2_public_domain || '',
        r2_secret_access_key: '',
        r2_secret_access_key_masked: isMasked ? '••••••••••••••••' : '',
      };
    }
  } catch (e) {
    console.error('加载存储配置失败', e);
  }
}

async function testR2() {
  testingR2.value = true;
  try {
    const { data } = await storageApi.testConnection({
      r2_account_id: storageSettings.value.r2_account_id,
      r2_access_key_id: storageSettings.value.r2_access_key_id,
      r2_secret_access_key: storageSettings.value.r2_secret_access_key || undefined,
      r2_bucket_name: storageSettings.value.r2_bucket_name,
    });
    if (data?.success === false) {
      toast.error(data.message || '连接 Cloudflare R2 失败，请检查配置');
    } else {
      toast.success(data.message || 'Cloudflare R2 存储桶连通成功！');
    }
  } catch (err: any) {
    toast.error(err.response?.data?.error || '连接 Cloudflare R2 失败，请检查配置');
  } finally {
    testingR2.value = false;
  }
}

async function saveStorage() {
  savingStorage.value = true;
  try {
    await storageApi.saveSettings({
      storage_type: storageSettings.value.storage_type,
      r2_account_id: storageSettings.value.r2_account_id,
      r2_access_key_id: storageSettings.value.r2_access_key_id,
      r2_secret_access_key: storageSettings.value.r2_secret_access_key || undefined,
      r2_bucket_name: storageSettings.value.r2_bucket_name,
      r2_public_domain: storageSettings.value.r2_public_domain,
    });
    toast.success('附件存储配置已保存');
    loadStorageSettings();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存存储配置失败');
  } finally {
    savingStorage.value = false;
  }
}

// 4. 安全中心 (合并修改用户名与密码弹窗 + 统一2FA卡片)
// ==========================================
const showAccountDialog = ref(false);
const accountForm = ref({
  username: '',
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
});
const savingAccount = ref(false);

const totpSetup = ref<{ secret: string; qrCodeUrl: string } | null>(null);
const totpCode = ref('');
const settingUpTotp = ref(false);
const registeringPasskey = ref(false);

function openAccountDialog() {
  accountForm.value = {
    username: authStore.user?.username || '',
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  };
  showAccountDialog.value = true;
}

async function saveAccountSettings() {
  const f = accountForm.value;
  const usernameChanged = f.username.trim() && f.username.trim() !== authStore.user?.username;
  const passwordChanged = !!f.newPassword;

  if (!usernameChanged && !passwordChanged) {
    showAccountDialog.value = false;
    return;
  }

  if (passwordChanged) {
    if (!f.currentPassword) {
      toast.warning('修改密码需填写当前密码');
      return;
    }
    if (f.newPassword.length < 8) {
      toast.warning('新密码至少需要 8 位');
      return;
    }
    if (f.newPassword !== f.confirmPassword) {
      toast.warning('两次新密码输入不一致');
      return;
    }
  }

  savingAccount.value = true;
  try {
    if (usernameChanged) {
      await authApi.changeUsername({ newUsername: f.username.trim() });
    }
    if (passwordChanged) {
      await authApi.changePassword({ currentPassword: f.currentPassword, newPassword: f.newPassword });
      showAccountDialog.value = false;
      toast.success('密码已修改，所有设备会话已注销，请使用新密码重新登录');
      await authStore.logout();
      emit('refresh');
      return;
    }
    toast.success('账户安全信息更新成功');
    showAccountDialog.value = false;
    authStore.fetchUser();
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.response?.data?.message || '更新失败');
  } finally {
    savingAccount.value = false;
  }
}

const showDisableTotpDialog = ref(false);
const disableTotpPassword = ref('');
const disablingTotp = ref(false);

function openDisableTotpDialog() {
  disableTotpPassword.value = '';
  showDisableTotpDialog.value = true;
}

async function handleDisableTotp() {
  if (!disableTotpPassword.value) {
    toast.warning('请输入当前账户密码确认关闭');
    return;
  }
  disablingTotp.value = true;
  try {
    await authApi.disableTotp(disableTotpPassword.value);
    toast.success('TOTP 两步验证已关闭');
    showDisableTotpDialog.value = false;
    disableTotpPassword.value = '';
    totpSetup.value = null;
    await authStore.fetchUser();
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.response?.data?.message || '密码错误，关闭失败');
  } finally {
    disablingTotp.value = false;
  }
}

async function startTotpSetup() {
  settingUpTotp.value = true;
  try {
    const { data } = await authApi.setupTotp();
    totpSetup.value = { secret: data.secret, qrCodeUrl: data.qrCodeUrl };
  } catch { toast.error('获取 2FA 配置失败'); }
  finally { settingUpTotp.value = false; }
}

async function confirmTotp() {
  const code = totpCode.value ? totpCode.value.replace(/\D/g, '').slice(0, 6) : '';
  if (code.length !== 6) { toast.warning('请输入 6 位纯数字验证码'); return; }
  try {
    await authApi.verifyTotp(code);
    toast.success('TOTP 两步验证已成功启用');
    totpSetup.value = null;
    totpCode.value = '';
    await authStore.fetchUser();
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.response?.data?.message || '验证码错误，请确保时间同步并重试');
  }
}

async function registerPasskey() {
  registeringPasskey.value = true;
  try {
    const [{ data: options }, { startRegistration }] = await Promise.all([
      authApi.getWebAuthnRegisterOptions(),
      import('@simplewebauthn/browser'),
    ]);
    const regResult = await startRegistration(options);
    await authApi.verifyWebAuthnRegister(regResult);
    toast.success('Passkey 绑定成功');
    authStore.fetchUser();
  } catch (e: any) {
    if (e.name !== 'NotAllowedError') {
      toast.error(e?.response?.data?.error || e?.response?.data?.message || 'Passkey 注册失败');
    }
  } finally { registeringPasskey.value = false; }
}

// ==========================================
// 5. 站点设置 (精简版 + 实时生效)
// ==========================================
const logoUploadInputRef = ref<HTMLInputElement | null>(null);
const uploadingLogo = ref(false);
const searchBgUploadInputRef = ref<HTMLInputElement | null>(null);
const uploadingSearchBg = ref(false);
const moduleOrderListRef = ref<HTMLElement | null>(null);
let moduleOrderSortable: Sortable | null = null;

const sidebarModuleMeta: Record<SidebarModuleKey, { label: string; icon: any; fixed?: boolean }> = {
  home: { label: '网址导航', icon: Compass, fixed: true },
  ai: { label: 'AI 对话', icon: Bot },
  notes: { label: '我的笔记', icon: SquarePen },
  snippets: { label: '代码片段库', icon: Terminal },
  imgbed: { label: '我的图床', icon: ImageIcon },
  openlist: { label: '我的网盘', icon: HardDrive },
  reminders: { label: '待办提醒', icon: CheckSquare },
  clipboard: { label: '闪传', icon: Clipboard },
};

const SEARCH_ENGINE_PRESETS: SearchEngineItem[] = [
  { id: 'baidu', name: '百度', url: 'https://www.baidu.com/s?wd=' },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  { id: 'zhihu', name: '知乎', url: 'https://www.zhihu.com/search?type=content&q=' },
  { id: 'bilibili', name: 'B站', url: 'https://search.bilibili.com/all?keyword=' },
];

const siteForm = ref({
  siteName: siteStore.siteName,
  siteDesc: siteStore.siteDesc,
  siteLogo: siteStore.siteLogo || '',
  defaultEngine: siteStore.defaultEngine || 'google',
  searchEngines: siteStore.searchEngines.map((e) => ({ ...e })) as SearchEngineItem[],
  searchBgMode: siteStore.searchBgMode || 'dynamic',
  searchBgImage: siteStore.searchBgImage || '',
  enableAi: siteStore.enableAi,
  enableNotes: siteStore.enableNotes,
  enableSnippets: siteStore.enableSnippets,
  enableImgbed: siteStore.enableImgbed,
  enableOpenlist: siteStore.enableOpenlist,
  enableReminders: siteStore.enableReminders,
  enableClipboard: siteStore.enableClipboard,
  sidebarModuleOrder: [...siteStore.sidebarModuleOrder] as SidebarModuleKey[],
  trashRetentionDays: siteStore.trashRetentionDays,
  bookmarkViewMode: siteStore.bookmarkViewMode,
});

function addSearchEngine(preset?: SearchEngineItem) {
  if (siteForm.value.searchEngines.length >= 10) {
    toast.warning('最多保留 10 个搜索引擎');
    return;
  }
  if (preset) {
    if (siteForm.value.searchEngines.some((e) => e.url === preset.url || e.name === preset.name)) {
      toast.info(`${preset.name} 已在列表中`);
      return;
    }
    const baseId = preset.id;
    const uniqueId = siteForm.value.searchEngines.some((e) => e.id === baseId)
      ? `${baseId}_${Date.now().toString(36)}`
      : baseId;
    siteForm.value.searchEngines.push({ id: uniqueId, name: preset.name, url: preset.url });
  } else {
    siteForm.value.searchEngines.push({
      id: `custom_${Date.now().toString(36)}`,
      name: '',
      url: 'https://',
    });
  }
}

function moveSearchEngine(idx: number, delta: number) {
  const next = idx + delta;
  if (next < 0 || next >= siteForm.value.searchEngines.length) return;
  const list = [...siteForm.value.searchEngines];
  const [moved] = list.splice(idx, 1);
  list.splice(next, 0, moved);
  siteForm.value.searchEngines = list;
}

function removeSearchEngine(idx: number) {
  if (siteForm.value.searchEngines.length <= 1) {
    toast.warning('至少需要保留一个搜索引擎');
    return;
  }
  const removed = siteForm.value.searchEngines[idx];
  siteForm.value.searchEngines.splice(idx, 1);
  if (removed && siteForm.value.defaultEngine === removed.id) {
    siteForm.value.defaultEngine = siteForm.value.searchEngines[0]?.id || 'google';
  }
}

function resetSearchEngines() {
  siteForm.value.searchEngines = DEFAULT_SEARCH_ENGINES.map((e) => ({ ...e }));
  siteForm.value.defaultEngine = DEFAULT_SEARCH_ENGINES[0].id;
}

function getModuleEnabled(key: SidebarModuleKey): boolean {
  switch (key) {
    case 'home': return true;
    case 'ai': return siteForm.value.enableAi;
    case 'notes': return siteForm.value.enableNotes;
    case 'snippets': return siteForm.value.enableSnippets;
    case 'imgbed': return siteForm.value.enableImgbed;
    case 'openlist': return siteForm.value.enableOpenlist;
    case 'reminders': return siteForm.value.enableReminders;
    case 'clipboard': return siteForm.value.enableClipboard;
  }
}

function setModuleEnabled(key: SidebarModuleKey, val: boolean) {
  switch (key) {
    case 'ai': siteForm.value.enableAi = val; break;
    case 'notes': siteForm.value.enableNotes = val; break;
    case 'snippets': siteForm.value.enableSnippets = val; break;
    case 'imgbed': siteForm.value.enableImgbed = val; break;
    case 'openlist': siteForm.value.enableOpenlist = val; break;
    case 'reminders': siteForm.value.enableReminders = val; break;
    case 'clipboard': siteForm.value.enableClipboard = val; break;
  }
}

async function initModuleOrderSortable() {
  await nextTick();
  moduleOrderSortable?.destroy();
  moduleOrderSortable = null;
  if (!moduleOrderListRef.value) return;
  const SortableLib = await loadSortable();
  if (!moduleOrderListRef.value) return;
  moduleOrderSortable = SortableLib.create(moduleOrderListRef.value, {
    handle: '.module-drag-handle',
    animation: 150,
    ghostClass: 'opacity-40',
    onEnd: (evt) => {
      const { oldIndex, newIndex } = evt;
      if (oldIndex === undefined || newIndex === undefined || oldIndex === newIndex) return;
      const list = [...siteForm.value.sidebarModuleOrder];
      const [moved] = list.splice(oldIndex, 1);
      if (!moved) return;
      list.splice(newIndex, 0, moved);
      siteForm.value.sidebarModuleOrder = list;
    },
  });
}

watch(
  () => [
    siteStore.siteName,
    siteStore.siteDesc,
    siteStore.siteLogo,
    siteStore.defaultEngine,
    JSON.stringify(siteStore.searchEngines),
    siteStore.searchBgMode,
    siteStore.searchBgImage,
    siteStore.enableAi,
    siteStore.enableNotes,
    siteStore.enableSnippets,
    siteStore.enableImgbed,
    siteStore.enableOpenlist,
    siteStore.enableReminders,
    siteStore.enableClipboard,
    siteStore.sidebarModuleOrder.join(','),
    siteStore.trashRetentionDays,
    siteStore.bookmarkViewMode,
  ],
  () => {
    siteForm.value.siteName = siteStore.siteName;
    siteForm.value.siteDesc = siteStore.siteDesc;
    siteForm.value.siteLogo = siteStore.siteLogo || '';
    siteForm.value.searchEngines = siteStore.searchEngines.map((e) => ({ ...e }));
    siteForm.value.defaultEngine = siteForm.value.searchEngines.some((e) => e.id === siteStore.defaultEngine)
      ? siteStore.defaultEngine
      : (siteForm.value.searchEngines[0]?.id || 'google');
    siteForm.value.searchBgMode = siteStore.searchBgMode || 'dynamic';
    siteForm.value.searchBgImage = siteStore.searchBgImage || '';
    siteForm.value.enableAi = siteStore.enableAi;
    siteForm.value.enableNotes = siteStore.enableNotes;
    siteForm.value.enableSnippets = siteStore.enableSnippets;
    siteForm.value.enableImgbed = siteStore.enableImgbed;
    siteForm.value.enableOpenlist = siteStore.enableOpenlist;
    siteForm.value.enableReminders = siteStore.enableReminders;
    siteForm.value.enableClipboard = siteStore.enableClipboard;
    siteForm.value.sidebarModuleOrder = [...siteStore.sidebarModuleOrder];
    siteForm.value.trashRetentionDays = siteStore.trashRetentionDays;
    siteForm.value.bookmarkViewMode = siteStore.bookmarkViewMode;
  },
  { immediate: true }
);

async function handleLogoUpload(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  uploadingLogo.value = true;
  try {
    const { data } = await noteApi.uploadAttachment(file);
    const url = data.file?.url || ('/api/notes/raw/' + data.file?.path);
    siteForm.value.siteLogo = url;
    siteStore.setSiteLogo(url);
    toast.success('网站图标上传成功并已即时生效');
  } catch {
    toast.error('网站图标上传失败');
  } finally {
    uploadingLogo.value = false;
    target.value = '';
  }
}

function clearCustomLogo() {
  siteForm.value.siteLogo = '';
  siteStore.setSiteLogo('');
  toast.success('已恢复为默认图标');
}

async function handleSearchBgUpload(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  uploadingSearchBg.value = true;
  try {
    const { data } = await noteApi.uploadAttachment(file);
    const url = data.file?.url || ('/api/notes/raw/' + data.file?.path);
    siteForm.value.searchBgImage = url;
    siteForm.value.searchBgMode = 'custom_image';
    toast.success('搜索区背景图上传成功，点击下方「保存站点设置」持久生效');
  } catch {
    toast.error('背景图上传失败');
  } finally {
    uploadingSearchBg.value = false;
    target.value = '';
  }
}

function clearCustomSearchBg() {
  siteForm.value.searchBgImage = '';
  siteForm.value.searchBgMode = 'dynamic';
  toast.success('已切换回动态粒子背景');
}

async function saveSiteSettings() {
  const days = Math.min(365, Math.max(1, Math.round(Number(siteForm.value.trashRetentionDays) || 30)));
  siteForm.value.trashRetentionDays = days;

  // 校验自定义搜索引擎配置
  const cleanEngines: SearchEngineItem[] = [];
  for (const item of siteForm.value.searchEngines) {
    const name = (item.name || '').trim();
    const url = (item.url || '').trim();
    if (!name) {
      toast.error('请填写搜索引擎名称');
      return;
    }
    if (!isValidSearchEngineUrl(url)) {
      toast.error(`“${name}”的搜索地址必须是有效的 http(s) 链接`);
      return;
    }
    cleanEngines.push({
      id: /^[a-zA-Z0-9_-]{1,32}$/.test(item.id) ? item.id : `eng_${cleanEngines.length + 1}`,
      name: name.slice(0, 20),
      url,
    });
  }
  if (!cleanEngines.length) {
    toast.error('至少需要保留一个搜索引擎');
    return;
  }
  const effectiveDefaultEngine = cleanEngines.some((e) => e.id === siteForm.value.defaultEngine)
    ? siteForm.value.defaultEngine
    : cleanEngines[0].id;
  siteForm.value.defaultEngine = effectiveDefaultEngine;
  siteForm.value.searchEngines = cleanEngines;

  try {
    await siteStore.saveSettings({
      site_name: siteForm.value.siteName,
      site_desc: siteForm.value.siteDesc,
      site_logo: siteForm.value.siteLogo,
      default_engine: effectiveDefaultEngine,
      search_engines: cleanEngines,
      search_bg_mode: siteForm.value.searchBgMode,
      search_bg_image: siteForm.value.searchBgImage,
      enable_ai: siteForm.value.enableAi,
      enable_notes: siteForm.value.enableNotes,
      enable_snippets: siteForm.value.enableSnippets,
      enable_imgbed: siteForm.value.enableImgbed,
      enable_openlist: siteForm.value.enableOpenlist,
      enable_reminders: siteForm.value.enableReminders,
      enable_clipboard: siteForm.value.enableClipboard,
      sidebar_module_order: siteForm.value.sidebarModuleOrder,
      trash_retention_days: days,
      bookmark_view_mode: siteForm.value.bookmarkViewMode,
    });
    toast.success('站点设置已保存并即时生效');
  } catch {
    toast.error('保存失败');
  }
}

const exportingFullBackup = ref(false);
const importingBackup = ref(false);

function triggerJsonDownload(payload: any, filename: string) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function exportFullBackup() {
  if (exportingFullBackup.value) return;
  exportingFullBackup.value = true;
  try {
    const { data } = await backupApi.exportFull();
    triggerJsonDownload(data, `zenlink-full-backup-${new Date().toISOString().slice(0, 10)}.json`);
    const d = data?.data || {};
    const fCount = (data?.files?.uploads?.length || 0) + (data?.files?.imgbed?.length || 0);
    toast.success(
      `完整备份导出成功（书签 ${d.bookmarks?.length || 0}、笔记 ${d.notes?.length || 0}、会话 ${d.ai_conversations?.length || 0}、图床 ${d.image_host_items?.length || 0}、待办 ${d.reminders?.length || 0}、文件 ${fCount}）`
    );
    if (Array.isArray(data?.warnings) && data.warnings.length > 0) {
      toast.warning(data.warnings[0]);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '导出完整备份失败');
  } finally {
    exportingFullBackup.value = false;
  }
}

async function exportEncryptedFullBackup() {
  if (exportingFullBackup.value) return;
  const pwd = typeof window !== 'undefined'
    ? window.prompt('请输入至少 6 位备份加密口令（AES-256-GCM 加密，还原时需输入同一口令）：')
    : '';
  if (!pwd) return;
  if (pwd.length < 6) {
    toast.warning('备份加密口令长度至少 6 位');
    return;
  }
  exportingFullBackup.value = true;
  try {
    const { data } = await backupApi.exportEncrypted(pwd);
    triggerJsonDownload(data, `zenlink-encrypted-backup-${new Date().toISOString().slice(0, 10)}.json`);
    toast.success('端到端加密完整备份导出成功（AES-256-GCM），请妥善保管口令');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '导出加密备份失败');
  } finally {
    exportingFullBackup.value = false;
  }
}

async function exportBookmarks() {
  try {
    const { data } = await bookmarkApi.exportData();
    triggerJsonDownload(data, `zenlink-bookmarks-${new Date().toISOString().slice(0, 10)}.json`);
    toast.success(`书签导出成功（${data.categories?.length || 0} 个分类、${data.bookmarks?.length || 0} 个书签）`);
  } catch { toast.error('导出失败'); }
}

function parseNetscapeBookmarksHtml(htmlText: string): { categories: any[]; bookmarks: any[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');
  const categories: any[] = [];
  const bookmarks: any[] = [];
  const catMap = new Map<string, number>();
  let nextCatId = 1;

  const ensureCat = (name: string, parentId: number | null): number => {
    const clean = name.trim().slice(0, 50);
    const key = `${parentId ?? 'root'}::${clean}`;
    const existing = catMap.get(key);
    if (existing) return existing;
    const id = nextCatId++;
    catMap.set(key, id);
    categories.push({ id, name: clean, icon: 'pi pi-folder', parentId, isPrivate: false, sortOrder: id });
    return id;
  };

  const ignoredRoots = new Set(['书签栏', '书签菜单', '其他书签', 'Bookmarks', 'Bookmarks Bar', 'Bookmarks Menu', 'Other Bookmarks', 'Favorites Bar']);

  const walkDl = (dl: Element, topCatId: number | null, subCatId: number | null) => {
    for (const child of Array.from(dl.children)) {
      if (child.tagName === 'DT') {
        const h3 = child.querySelector(':scope > h3');
        const subDl = child.querySelector(':scope > dl') || (child.nextElementSibling?.tagName === 'DL' ? child.nextElementSibling : null);
        if (h3) {
          const folderName = (h3.textContent || '').trim();
          let nextTop = topCatId;
          let nextSub = subCatId;
          if (folderName && !ignoredRoots.has(folderName)) {
            if (topCatId === null) {
              nextTop = ensureCat(folderName, null);
              nextSub = null;
            } else if (subCatId === null) {
              nextSub = ensureCat(folderName, topCatId);
            }
          }
          if (subDl) walkDl(subDl, nextTop, nextSub);
          continue;
        }
        const a = child.querySelector(':scope > a');
        if (a) {
          const href = a.getAttribute('href')?.trim() || '';
          const title = (a.textContent || '').trim();
          const icon = a.getAttribute('icon') || '';
          if (href && /^https?:\/\//i.test(href)) {
            bookmarks.push({
              title: (title || href).slice(0, 200),
              url: href,
              description: '',
              favicon: icon,
              categoryId: subCatId ?? topCatId ?? null,
              isPrivate: false,
            });
          }
        }
      } else if (child.tagName === 'DL') {
        walkDl(child, topCatId, subCatId);
      }
    }
  };

  const rootDl = doc.querySelector('dl');
  if (rootDl) {
    walkDl(rootDl, null, null);
  } else {
    for (const a of Array.from(doc.querySelectorAll('a'))) {
      const href = a.getAttribute('href')?.trim() || '';
      const title = (a.textContent || '').trim();
      const icon = a.getAttribute('icon') || '';
      if (href && /^https?:\/\//i.test(href)) {
        bookmarks.push({
          title: (title || href).slice(0, 200),
          url: href,
          description: '',
          favicon: icon,
          categoryId: null,
          isPrivate: false,
        });
      }
    }
  }
  return { categories, bookmarks };
}

async function handleImportBookmarks(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file || importingBackup.value) return;
  importingBackup.value = true;
  try {
    const text = await file.text();
    let payload: { categories: any[]; bookmarks: any[]; dedupe: boolean };

    if (file.name.toLowerCase().endsWith('.json')) {
      const parsed = JSON.parse(text);
      if (parsed && (parsed.format === 'zenlink-full-backup' || parsed.format === 'zenlink-encrypted-backup')) {
        let decryptPassword = '';
        if (parsed.format === 'zenlink-encrypted-backup') {
          const inputPwd = typeof window !== 'undefined'
            ? window.prompt('检测到端到端加密的 ZenLink 备份文件，请输入解密口令：')
            : '';
          if (!inputPwd) {
            toast.info('已取消还原加密备份');
            return;
          }
          decryptPassword = inputPwd;
        }
        try {
          await confirmBox(
            '检测到 ZenLink 完整项目备份文件，导入将恢复书签、笔记、AI 会话与配置、图床、待办提醒、代码片段库、系统常规设置及本地附件，并替换当前对应数据（当前管理员账号与密码保持不变）。确定继续还原吗？',
            '确认还原完整项目备份',
            { confirmText: '确认还原' }
          );
        } catch {
          return;
        }
        const { data: restoreRes } = await backupApi.importFull(parsed, decryptPassword || undefined);
        const s = restoreRes.summary;
        toast.success(
          `项目完整还原成功：书签 ${s.bookmarks}、笔记 ${s.notes}、会话 ${s.aiConversations}、图床 ${s.imgbedItems}、待办 ${s.reminders}、文件 ${s.filesRestored}`
        );
        if (Array.isArray(restoreRes.warnings) && restoreRes.warnings.length > 0) {
          toast.warning(restoreRes.warnings[0]);
        }
        await Promise.all([
          siteStore.fetchSettings().catch(() => {}),
          loadBookmarks(),
          loadNoteCategories(),
          loadStorageSettings(),
        ]);
        emit('refresh');
        return;
      }

      if (Array.isArray(parsed)) {
        // 兼容旧版平铺书签 JSON 数组
        payload = { categories: [], bookmarks: parsed, dedupe: true };
      } else if (parsed && Array.isArray(parsed.bookmarks)) {
        // ZenLink v2 结构化备份 JSON（保留一二级分类、图标、私有状态、备用链接）
        payload = {
          categories: Array.isArray(parsed.categories) ? parsed.categories : [],
          bookmarks: parsed.bookmarks,
          dedupe: true,
        };
      } else {
        toast.error('JSON 格式不支持：需要为完整项目备份 JSON 或包含 bookmarks 数组');
        return;
      }
    } else {
      const parsedHtml = parseNetscapeBookmarksHtml(text);
      payload = { categories: parsedHtml.categories, bookmarks: parsedHtml.bookmarks, dedupe: true };
    }

    if (!payload.bookmarks.length) {
      toast.warning('文件中未识别到可导入的有效书签');
      return;
    }

    const { data } = await bookmarkApi.importData(payload);
    const parts: string[] = [];
    if (data.categoriesCreated) parts.push(`新建 ${data.categoriesCreated} 个分类`);
    parts.push(`导入 ${data.bookmarksImported || 0} 个书签`);
    if (data.bookmarksDeduplicated) parts.push(`跳过重复 ${data.bookmarksDeduplicated} 个`);
    if (data.bookmarksSkipped) parts.push(`忽略无效 ${data.bookmarksSkipped} 个`);
    toast.success(`导入完成：${parts.join('，')}`);
    loadBookmarks();
    emit('refresh');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '导入解析失败，请检查文件格式');
  } finally {
    importingBackup.value = false;
    target.value = '';
  }
}

const loadedAdminTabs = new Set<string>();

function loadTabData(t: string) {
  if (t === 'bookmarks') {
    if (!loadedAdminTabs.has('bookmarks')) {
      loadedAdminTabs.add('bookmarks');
      loadBookmarks();
    }
    nextTick(() => {
      if (bookmarkSubTab.value === 'categories') {
        initCategorySortable();
      } else {
        initBookmarkSortable();
      }
    });
  } else if (t === 'notes') {
    loadedAdminTabs.add('notes');
    loadNoteCategories();
  } else if (t === 'site') {
    if (!loadedAdminTabs.has('site')) {
      loadedAdminTabs.add('site');
      loadStorageSettings();
      siteStore.fetchSettings();
    }
    nextTick(() => {
      initModuleOrderSortable();
    });
  }
}

watch(activeTab, (t) => {
  loadTabData(t);
});

function handleLogout() {
  authStore.logout();
  toast.success('已退出管理登录');
  emit('refresh');
}

onMounted(() => {
  loadTabData(activeTab.value);
  loadDeadLinkSettings();
});
</script>

<template>
  <div class="flex-1 flex flex-col min-h-screen w-full min-w-0 max-w-full bg-[#f8f9fa] dark:bg-background text-foreground">
    <!-- 1. 顶部控制栏 (与全站统一 3rem 高度、无硬分割线) -->
    <div
      class="px-4 sm:px-6 flex items-center justify-between shrink-0 sticky top-0 z-10 w-full min-w-0 max-w-full bg-[#f8f9fa]/90 dark:bg-background/90 backdrop-blur-xs"
      style="min-height: calc(3rem + env(safe-area-inset-top, 0px)); padding-top: env(safe-area-inset-top, 0px);"
    >
      <!-- 左上角显示标题 -->
      <div class="flex items-center gap-2 select-none min-w-0">
        <h1 class="text-sm font-semibold tracking-tight text-foreground m-0 truncate">
          {{ activeTabTitle }}
        </h1>
      </div>

      <!-- 右上角显示退出登录图标 -->
      <div class="flex items-center gap-2 shrink-0">
        <Button
          variant="ghost"
          size="icon-xs"
          class="size-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-md cursor-pointer transition-colors"
          title="退出登录"
          @click="handleLogout()"
        >
          <LogOut class="size-3.5" />
        </Button>
      </div>
    </div>

    <!-- 2. 主体自适应工作区 (与全站统一 px-4 sm:px-6 pt-2 pb-10) -->
    <div class="flex-1 px-4 sm:px-6 pt-2 pb-10 w-full min-w-0 max-w-full box-border">
      <!-- 弱口令/初始密码强制改密安全提示横幅 -->
      <div
        v-if="authStore.user?.must_change_password || authStore.user?.mustChangePassword"
        class="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-200 shadow-xs"
      >
        <div class="flex items-center gap-2 min-w-0">
          <AlertTriangle class="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span class="truncate">
            <strong>安全警告：</strong>当前管理员使用默认或弱密码，请立即修改。
          </span>
        </div>
        <Button size="sm" variant="default" class="h-7 text-xs shrink-0 bg-amber-600 hover:bg-amber-700 text-white cursor-pointer" @click="openAccountDialog">
          立即修改
        </Button>
      </div>

      <Tabs v-model="activeTab" class="w-full">
        <!-- Tab 1：书签设置（书签列表 + 分类管理合并，卡片式切换与系统日志统一） -->
        <TabsContent value="bookmarks" class="space-y-4 mt-0">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              class="rounded-xl border p-3 text-left transition-all cursor-pointer flex items-start justify-between gap-2"
              :class="
                bookmarkSubTab === 'list'
                  ? 'border-foreground bg-accent/50 shadow-xs'
                  : 'border-border bg-card hover:border-foreground/30'
              "
              @click="bookmarkSubTab = 'list'"
            >
              <div class="min-w-0 space-y-1">
                <div class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <List class="size-3.5 shrink-0" />
                  <span>书签列表</span>
                </div>
                <p class="text-[0.6875rem] text-muted-foreground leading-snug m-0 line-clamp-2">
                  管理网址书签、死链巡检、批量编辑与回收站
                </p>
              </div>
              <span class="text-[0.6875rem] font-mono px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground shrink-0">
                {{ bookmarks.length }}
              </span>
            </button>

            <button
              type="button"
              class="rounded-xl border p-3 text-left transition-all cursor-pointer flex items-start justify-between gap-2"
              :class="
                bookmarkSubTab === 'categories'
                  ? 'border-foreground bg-accent/50 shadow-xs'
                  : 'border-border bg-card hover:border-foreground/30'
              "
              @click="bookmarkSubTab = 'categories'"
            >
              <div class="min-w-0 space-y-1">
                <div class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Folder class="size-3.5 shrink-0" />
                  <span>分类管理</span>
                </div>
                <p class="text-[0.6875rem] text-muted-foreground leading-snug m-0 line-clamp-2">
                  管理一二级导航分类、私密权限与拖拽排序
                </p>
              </div>
              <span class="text-[0.6875rem] font-mono px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground shrink-0">
                {{ categoryTree.length }}
              </span>
            </button>
          </div>

          <template v-if="bookmarkSubTab === 'list'">
          <!-- 统一工具栏 (移动端单行紧凑排列：搜索 + 分类筛选 + 添加书签) -->
          <div class="flex items-center gap-1.5 sm:gap-2 w-full min-w-0">
            <!-- 1. 搜索框 (自适应弹性撑满) -->
            <div class="relative flex-1 min-w-0">
              <Search class="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
              <Input
                v-model="bookmarkFilter"
                type="text"
                class="pl-8 pr-2 h-8 text-xs bg-background w-full min-w-0 truncate"
                placeholder="搜索书签..."
              />
            </div>

            <!-- 2. 分类筛选下拉框 -->
            <Select :model-value="String(bookmarkCategoryFilter)" @update:model-value="bookmarkCategoryFilter = Number($event)">
              <SelectTrigger class="h-8 w-24 sm:w-36 text-xs shrink-0 bg-background px-2 sm:px-3">
                <SelectValue placeholder="全部分类" class="truncate" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem
                  v-for="opt in categoryFilterOptions"
                  :key="opt.id"
                  :value="String(opt.id)"
                  class="whitespace-nowrap"
                >
                  {{ opt.name }}
                </SelectItem>
              </SelectContent>
            </Select>

            <!-- 3. 添加书签按钮 -->
            <Button
              size="sm"
              class="h-8 px-2.5 sm:px-3 text-xs gap-1 shrink-0 cursor-pointer"
              @click="openBookmarkDialog()"
            >
              <Plus class="h-3.5 w-3.5 shrink-0" />
              <span class="hidden sm:inline">添加书签</span>
              <span class="sm:hidden">添加</span>
            </Button>
          </div>

          <!-- 死链巡检与状态筛选栏 -->
          <div class="flex items-center justify-between gap-2 flex-wrap rounded-lg border border-border/70 bg-muted/20 px-2.5 py-1.5 text-xs">
            <div class="flex items-center gap-1 flex-wrap">
              <Button
                size="sm"
                :variant="bookmarkStatusFilter === 'all' ? 'default' : 'ghost'"
                class="h-6 px-2 text-[0.6875rem] cursor-pointer"
                @click="bookmarkStatusFilter = 'all'"
              >
                全部 ({{ bookmarks.length }})
              </Button>
              <Button
                size="sm"
                :variant="bookmarkStatusFilter === 'offline' ? 'destructive' : 'ghost'"
                class="h-6 px-2 text-[0.6875rem] cursor-pointer"
                @click="bookmarkStatusFilter = 'offline'"
              >
                仅看失效 ({{ offlineBookmarkCount }})
              </Button>
              <Button
                size="sm"
                :variant="bookmarkStatusFilter === 'online' ? 'default' : 'ghost'"
                class="h-6 px-2 text-[0.6875rem] cursor-pointer"
                @click="bookmarkStatusFilter = 'online'"
              >
                正常
              </Button>
              <Button
                size="sm"
                :variant="bookmarkStatusFilter === 'unknown' ? 'default' : 'ghost'"
                class="h-6 px-2 text-[0.6875rem] cursor-pointer"
                @click="bookmarkStatusFilter = 'unknown'"
              >
                未检测
              </Button>
            </div>

            <div class="flex items-center gap-2 flex-wrap">
              <label class="inline-flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground select-none">
                <Switch
                  :checked="deadLinkSettings.enabled"
                  :disabled="savingDeadLinkSettings"
                  @update:checked="saveDeadLinkSettings({ enabled: $event })"
                />
                <span>定期巡检</span>
              </label>
              <select
                v-if="deadLinkSettings.enabled"
                :value="deadLinkSettings.intervalDays"
                class="h-6 rounded border border-border bg-background px-1.5 text-[0.6875rem] text-foreground outline-none cursor-pointer"
                @change="saveDeadLinkSettings({ intervalDays: Number(($event.target as HTMLSelectElement).value) })"
              >
                <option :value="1">每天</option>
                <option :value="7">每周</option>
                <option :value="14">每两周</option>
                <option :value="30">每月</option>
              </select>
              <Button
                size="sm"
                variant="outline"
                class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
                :disabled="checkingAllLinks"
                @click="handleCheckAllBookmarks"
              >
                <Loader2 v-if="checkingAllLinks" class="h-3 w-3 animate-spin" />
                <RotateCw v-else class="h-3 w-3" />
                <span>{{ checkingAllLinks ? '检测中...' : '立即检测' }}</span>
              </Button>
              <AdminBookmarkToolsDialog @changed="loadBookmarks(); emit('refresh')" />
              <Button
                size="sm"
                variant="outline"
                class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
                @click="openBookmarkTrash"
              >
                <Recycle class="h-3 w-3" />
                <span>回收站</span>
              </Button>
            </div>
          </div>

          <!-- 批量操作工具栏 (选中项 >= 1 时直接呈现，移动端自适应) -->
          <div
            v-if="selectedBookmarkIds.size > 0"
            class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 p-2 px-3 rounded-lg bg-primary/10 border border-primary/20 text-xs animate-in fade-in-0 duration-150"
          >
            <div class="flex items-center gap-2">
              <Badge variant="default" class="h-5 px-2 text-[0.6875rem] font-mono">
                已选 {{ selectedBookmarkIds.size }} 项
              </Badge>
              <Button
                variant="ghost"
                size="sm"
                class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                @click="clearBookmarkSelection"
              >
                取消选择
              </Button>
            </div>

            <div class="flex items-center gap-1.5 flex-wrap w-full sm:w-auto">
              <!-- 批量移动分类 -->
              <Button
                variant="outline"
                size="sm"
                class="h-7 px-2.5 text-xs gap-1 cursor-pointer bg-background"
                @click="showBatchCategoryDialog = true"
              >
                <Folder class="size-3.5 text-muted-foreground" />
                <span>修改分类</span>
              </Button>

              <!-- 批量私有/公开 -->
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="outline" size="sm" class="h-7 px-2.5 text-xs gap-1 cursor-pointer bg-background">
                    <Lock class="size-3.5 text-muted-foreground" />
                    <span>私有状态</span>
                    <ChevronDown class="size-3 opacity-60 ml-0.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-32 text-xs">
                  <DropdownMenuItem class="cursor-pointer" @click="handleBatchSetPrivate(true)">
                    <Lock class="size-3.5 mr-2 text-amber-500" />
                    <span>设为私有</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem class="cursor-pointer" @click="handleBatchSetPrivate(false)">
                    <Eye class="size-3.5 mr-2 text-muted-foreground" />
                    <span>设为公开</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <!-- 批量删除 -->
              <Button
                variant="destructive"
                size="sm"
                class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
                :disabled="batchOperating"
                @click="handleBatchDelete"
              >
                <Trash2 class="size-3.5" />
                <span>批量删除</span>
              </Button>
            </div>
          </div>

          <!-- 链接列表 -->
          <div v-if="loadingBookmarks" class="py-12 text-center text-muted-foreground">
            <Loader2 class="h-6 w-6 animate-spin mx-auto text-primary" />
          </div>
          <div v-else-if="!filteredBookmarks.length" class="py-12 border border-dashed rounded-lg text-center">
            <p class="text-xs text-muted-foreground">暂无符合条件的导航书签</p>
          </div>
          <div v-else class="space-y-3">
            <div class="rounded-lg border border-border/70 overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow class="bg-muted/40 hover:bg-muted/40">
                    <TableHead class="w-8 text-center px-2">
                      <Checkbox
                        :checked="isAllCurrentPageSelected"
                        @update:checked="toggleSelectAllCurrentPage"
                        title="全选当前页"
                      />
                    </TableHead>
                    <TableHead class="w-8 text-center px-1"></TableHead>
                    <TableHead class="w-10 text-center">图标</TableHead>
                    <TableHead>标题 / 网址</TableHead>
                    <TableHead class="whitespace-nowrap w-28 sm:w-36">分类</TableHead>
                    <TableHead class="w-20 text-center">状态</TableHead>
                    <TableHead class="w-24 text-right pr-4">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody ref="bookmarkListRef">
                  <TableRow
                    v-for="bm in paginatedBookmarks"
                    :key="bm.id"
                    class="group hover:bg-muted/40 transition-colors"
                    :class="selectedBookmarkIds.has(bm.id) ? 'bg-primary/5' : ''"
                  >
                    <!-- 多选复选框 -->
                    <TableCell class="text-center py-2.5 px-2">
                      <Checkbox
                        :checked="selectedBookmarkIds.has(bm.id)"
                        @update:checked="toggleSelectBookmark(bm.id)"
                      />
                    </TableCell>

                    <!-- 拖拽手柄 -->
                    <TableCell class="text-center py-2.5 px-1">
                      <span class="bm-drag text-muted-foreground/60 hover:text-foreground cursor-grab inline-flex items-center" title="拖拽排序">
                        <GripVertical class="h-3.5 w-3.5" />
                      </span>
                    </TableCell>

                    <!-- 图标 -->
                    <TableCell class="py-2.5 text-center">
                      <div class="w-6 h-6 rounded-md bg-muted flex items-center justify-center overflow-hidden mx-auto border border-border/50">
                        <img
                          v-if="!rowImgErrors[bm.id]"
                          :src="getAdminRowFavicon(bm)"
                          class="w-full h-full object-contain"
                          alt=""
                          @error="rowImgErrors[bm.id] = true"
                        />
                        <div
                          v-else
                          class="w-full h-full flex items-center justify-center text-white text-[0.5625rem] font-bold uppercase"
                          :style="{ backgroundColor: getAvatarColor(bm.title || bm.url) }"
                        >
                          {{ getAvatarChar(bm.title, bm.url) }}
                        </div>
                      </div>
                    </TableCell>

                    <!-- 标题 / 网址 -->
                    <TableCell class="py-2.5">
                      <div class="flex flex-col min-w-0 max-w-xs sm:max-w-md">
                        <span class="text-xs font-medium text-foreground truncate" :title="bm.title">{{ bm.title }}</span>
                        <span class="text-[0.6875rem] text-muted-foreground truncate font-mono" :title="bm.url">{{ bm.url }}</span>
                      </div>
                    </TableCell>

                    <!-- 分类 (防止文字折行) -->
                    <TableCell class="py-2.5 whitespace-nowrap">
                      <Badge
                        variant="secondary"
                        class="font-normal text-[0.6875rem] px-2 py-0.5 whitespace-nowrap inline-block max-w-[7.5rem] sm:max-w-[11.25rem] truncate align-middle"
                        :title="getCategoryName(bm.category_id)"
                      >
                        {{ getCategoryName(bm.category_id) }}
                      </Badge>
                    </TableCell>

                    <!-- 状态 -->
                    <TableCell class="text-center py-2.5">
                      <Badge v-if="bm.is_private" variant="outline" class="text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10 text-[0.625rem] gap-0.5">
                        <Lock class="h-2.5 w-2.5" /> 私有
                      </Badge>
                      <span v-else class="text-[0.6875rem] text-muted-foreground">公开</span>
                    </TableCell>

                    <!-- 操作 -->
                    <TableCell class="text-right py-2.5 pr-4">
                      <div class="flex items-center justify-end gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          class="text-muted-foreground hover:text-foreground cursor-pointer"
                          title="编辑书签"
                          @click="openBookmarkDialog(bm)"
                        >
                          <Pencil class="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                          title="删除书签"
                          @click="confirmDeleteBookmark(bm)"
                        >
                          <Trash2 class="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>

            <!-- 分页栏 -->
            <div v-if="filteredBookmarks.length > pageSize" class="flex items-center justify-between pt-1 text-xs text-muted-foreground">
              <div class="text-[0.6875rem] text-muted-foreground">
                共 <strong class="font-semibold text-foreground">{{ filteredBookmarks.length }}</strong> 条 · 第 <strong class="font-semibold text-foreground">{{ currentPage }}</strong> / <strong>{{ totalPages }}</strong> 页
              </div>
              <div class="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon-xs"
                  class="h-7 w-7"
                  :disabled="currentPage <= 1"
                  @click="currentPage--"
                  title="上一页"
                >
                  <ChevronLeft class="h-3.5 w-3.5" />
                </Button>

                <template v-for="(p, idx) in visiblePages" :key="idx">
                  <span v-if="p === '...'" class="px-1 text-muted-foreground text-xs">...</span>
                  <Button
                    v-else
                    :variant="currentPage === p ? 'default' : 'outline'"
                    size="icon-xs"
                    class="h-7 w-7 text-xs"
                    @click="currentPage = Number(p)"
                  >
                    {{ p }}
                  </Button>
                </template>

                <Button
                  variant="outline"
                  size="icon-xs"
                  class="h-7 w-7"
                  :disabled="currentPage >= totalPages"
                  @click="currentPage++"
                  title="下一页"
                >
                  <ChevronRight class="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </div>
          </template>

          <template v-else>
          <div class="flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap">
            <Button
              size="sm"
              class="h-8 px-3 text-xs gap-1 font-medium cursor-pointer"
              @click="openCategoryDialog()"
            >
              <Plus class="h-3.5 w-3.5" />
              <span>新建一级分类</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
              @click="toggleExpandAll"
            >
              <ChevronsUpDown class="h-3.5 w-3.5" />
              <span>{{ isAllExpanded ? '收起所有分类' : '展开所有分类' }}</span>
            </Button>
          </div>

          <div ref="categoryListRef" class="space-y-2">
            <div v-for="cat in categoryTree" :key="cat.id" class="rounded-xl border border-border/70 bg-card overflow-hidden">
              <!-- 一级分类行 -->
              <div class="group flex items-center justify-between px-3 py-2.5 hover:bg-muted/40 transition-colors">
                <div class="flex items-center gap-2 flex-1 min-w-0 pr-2">
                  <span class="cat-drag text-muted-foreground/60 hover:text-foreground cursor-grab inline-flex items-center" title="拖拽排序">
                    <GripVertical class="h-3.5 w-3.5" />
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    class="h-5 w-5 text-muted-foreground hover:text-foreground cursor-pointer"
                    @click.stop="toggleExpand(cat.id)"
                  >
                    <ChevronDown v-if="expandedCategories.includes(cat.id)" class="h-3.5 w-3.5" />
                    <ChevronRight v-else class="h-3.5 w-3.5" />
                  </Button>
                  <component :is="mapIcon(cat.icon)" class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <span class="text-xs font-semibold text-foreground truncate whitespace-nowrap">{{ cat.name }}</span>
                  <Badge v-if="cat.is_private" variant="outline" class="text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10 text-[0.625rem] px-1 py-0 shrink-0">私有</Badge>
                  <span class="text-[0.6875rem] text-muted-foreground font-normal shrink-0 whitespace-nowrap">({{ cat.children.length }} 个子分类)</span>
                </div>

                <div class="flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    class="text-muted-foreground hover:text-foreground cursor-pointer"
                    @click.stop="openCategoryDialog(undefined, cat.id)"
                    title="添加子分类"
                  >
                    <Plus class="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    class="text-muted-foreground hover:text-foreground cursor-pointer"
                    @click.stop="openCategoryDialog(cat)"
                    title="编辑分类"
                  >
                    <Pencil class="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                    @click.stop="confirmDeleteCategory(cat)"
                    title="删除分类"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>

              <!-- 二级子分类列表 -->
              <div v-show="expandedCategories.includes(cat.id)" class="border-t border-border/50 bg-muted/15 p-2 space-y-1">
                <div class="cat-sub-sortable-container space-y-1" :data-parent-id="cat.id">
                  <div
                    v-for="sub in cat.children"
                    :key="sub.id"
                    class="group flex items-center justify-between px-3 py-1.5 rounded-md border border-border/50 bg-background hover:bg-muted/40 transition-colors"
                  >
                    <div class="flex items-center gap-2 flex-1 min-w-0 pr-2">
                      <span class="sub-drag text-muted-foreground/60 hover:text-foreground cursor-grab inline-flex items-center" title="拖拽排序">
                        <GripVertical class="h-3.5 w-3.5" />
                      </span>
                      <span class="text-muted-foreground text-xs font-mono">└</span>
                      <component :is="mapIcon(sub.icon)" class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <span class="text-xs text-foreground/90 truncate whitespace-nowrap">{{ sub.name }}</span>
                      <Badge v-if="sub.is_private" variant="outline" class="text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10 text-[0.625rem] px-1 py-0 shrink-0">私有</Badge>
                    </div>

                    <div class="flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        class="text-muted-foreground hover:text-foreground cursor-pointer"
                        @click.stop="openCategoryDialog(sub)"
                        title="编辑子分类"
                      >
                        <Pencil class="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                        @click.stop="confirmDeleteCategory(sub)"
                        title="删除子分类"
                      >
                        <Trash2 class="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>

                <div v-if="!cat.children.length" class="text-center py-2 text-[0.6875rem] text-muted-foreground">
                  暂无二级子分类
                </div>
              </div>
            </div>
          </div>
          </template>
        </TabsContent>

        <!-- Tab: 笔记设置（扁平分段：分类管理 + 批量导入 Markdown） -->
        <TabsContent value="notes" class="space-y-6 mt-0">
          <!-- 1. 笔记分类管理 -->
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2">
                <h3 class="text-xs font-semibold text-foreground m-0">笔记分类</h3>
                <Badge variant="secondary" class="text-[0.625rem] px-1.5 py-0">{{ noteCategories.length }}</Badge>
              </div>
              <Button size="sm" class="h-8 gap-1.5 text-xs font-medium cursor-pointer" @click="openNoteCategoryDialog()">
                <Plus class="h-3.5 w-3.5" />
                <span>新建分类</span>
              </Button>
            </div>

            <!-- 分类列表 (支持拖拽排序) -->
            <div ref="noteCategoryListRef" class="space-y-1.5">
              <div
                v-for="cat in noteCategories"
                :key="cat.id"
                class="group flex items-center justify-between px-3 py-2 rounded-lg border border-border/70 bg-background hover:bg-muted/30 transition-colors"
              >
                <div class="flex items-center gap-2.5 flex-1 min-w-0 pr-2">
                  <span class="note-cat-drag text-muted-foreground/60 hover:text-foreground cursor-grab inline-flex items-center p-0.5 rounded hover:bg-muted transition-colors" title="按住拖拽排序">
                    <GripVertical class="h-3.5 w-3.5" />
                  </span>
                  <div class="size-6 rounded-md bg-muted flex items-center justify-center text-foreground/80 shrink-0">
                    <component :is="mapIcon(cat.icon || 'Folder')" class="size-3.5" />
                  </div>
                  <span class="text-xs font-medium text-foreground truncate">{{ cat.name }}</span>
                  <span v-if="cat.count !== undefined" class="text-[0.6875rem] font-mono text-muted-foreground bg-muted/80 px-1.5 py-0.5 rounded-full">
                    {{ cat.count }}
                  </span>
                </div>

                <div class="flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    class="text-muted-foreground hover:text-foreground cursor-pointer"
                    @click.stop="openNoteCategoryDialog(cat)"
                    title="编辑分类"
                  >
                    <Pencil class="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                    @click.stop="confirmDeleteNoteCategory(cat)"
                    title="删除分类"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            <div v-if="noteCategories.length === 0 && !loadingNoteCategories" class="text-center py-8 text-xs text-muted-foreground">
              暂无笔记分类
            </div>
          </div>

          <div class="border-t border-border/60" />

          <!-- 2. 批量导入 Markdown 笔记 -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="space-y-0.5 min-w-0">
              <div class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Upload class="size-3.5 text-primary shrink-0" />
                <span>批量导入 Markdown</span>
              </div>
              <p class="text-[0.6875rem] text-muted-foreground m-0">
                支持 .md / .markdown / .txt（单次最多 100 个，单文件 ≤ 500KB）
              </p>
            </div>
            <div class="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
              <Select :model-value="mdImportCategoryId" @update:model-value="mdImportCategoryId = String($event)">
                <SelectTrigger class="h-8 w-36 text-xs bg-background">
                  <SelectValue placeholder="导入至分类" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">未分类</SelectItem>
                  <SelectItem v-for="cat in noteCategories" :key="cat.id" :value="String(cat.id)">
                    {{ cat.name }}
                  </SelectItem>
                </SelectContent>
              </Select>
              <input
                ref="mdImportInputRef"
                type="file"
                accept=".md,.markdown,.txt"
                multiple
                class="hidden"
                @change="handleBatchMarkdownImport"
              />
              <Button
                size="sm"
                variant="outline"
                class="h-8 text-xs gap-1.5 cursor-pointer"
                :disabled="importingMarkdown"
                @click="mdImportInputRef?.click()"
              >
                <Loader2 v-if="importingMarkdown" class="size-3.5 animate-spin" />
                <Upload v-else class="size-3.5" />
                <span>{{ importingMarkdown ? '导入中...' : '选择文件导入' }}</span>
              </Button>
            </div>
          </div>
        </TabsContent>

        <!-- Tab 3：AI 模型配置（异步懒加载拆包） -->
        <TabsContent value="ai" class="space-y-5 mt-0">
          <AdminAiTab v-if="activeTab === 'ai'" />
        </TabsContent>

        <!-- Tab 4：安全认证（扁平分段，参照书签设置风格） -->
        <TabsContent value="security" class="space-y-6 mt-0">
          <!-- 1. 账户与多重身份认证 -->
          <div class="space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div class="space-y-0.5">
                <h3 class="text-xs font-semibold text-foreground m-0">账户与多重认证</h3>
                <p class="text-[0.6875rem] text-muted-foreground m-0">
                  当前管理员：<strong class="text-foreground font-semibold">{{ authStore.user?.username }}</strong>
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                class="h-8 gap-1.5 text-xs font-medium cursor-pointer w-full sm:w-auto"
                @click="openAccountDialog"
              >
                <Pencil class="h-3.5 w-3.5" />
                <span>修改密码 / 用户名</span>
              </Button>
            </div>

            <div class="divide-y divide-border/60 border-t border-border/60">
              <!-- 两步验证 (TOTP) -->
              <div class="flex items-center justify-between py-2.5 first:pt-0 gap-2">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-medium text-foreground">两步验证 (TOTP)</span>
                  <Badge
                    :variant="authStore.user?.totp_enabled ? 'default' : 'secondary'"
                    class="text-[0.625rem] px-1.5 py-0"
                  >
                    {{ authStore.user?.totp_enabled ? '已启用' : '未启用' }}
                  </Badge>
                </div>
                <div class="flex items-center gap-1.5">
                  <Button
                    v-if="authStore.user?.totp_enabled"
                    variant="outline"
                    size="sm"
                    class="h-7 px-2.5 gap-1 text-xs font-medium text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer shrink-0"
                    @click="openDisableTotpDialog"
                  >
                    <Unlock class="h-3 w-3" />
                    <span>关闭 2FA</span>
                  </Button>
                  <Button
                    v-else
                    variant="outline"
                    size="sm"
                    class="h-7 px-2.5 gap-1 text-xs font-medium cursor-pointer shrink-0"
                    :disabled="settingUpTotp"
                    @click="startTotpSetup"
                  >
                    <Lock class="h-3 w-3" />
                    <span>配置 2FA</span>
                  </Button>
                </div>
              </div>

              <!-- TOTP 配置中区域 -->
              <div v-if="!authStore.user?.totp_enabled && totpSetup" class="space-y-3 py-3 border border-border/60 bg-muted/20 p-3 rounded-lg my-2">
                <div class="flex justify-center"><img :src="totpSetup.qrCodeUrl" class="w-32 h-32 border rounded-md shadow-xs bg-white p-1" /></div>
                <p class="text-[0.6875rem] text-muted-foreground text-center break-all font-mono select-all">密钥: {{ totpSetup.secret }}</p>
                <div class="flex gap-2 max-w-sm mx-auto">
                  <Input
                    v-model="totpCode"
                    placeholder="输入 6 位验证码"
                    inputmode="numeric"
                    class="flex-1 h-8 text-xs font-mono tracking-wider"
                    @input="totpCode = totpCode.replace(/\D/g, '').slice(0, 6)"
                    @keyup.enter="confirmTotp"
                  />
                  <Button size="sm" class="h-8 text-xs cursor-pointer" @click="confirmTotp">确认绑定</Button>
                  <Button variant="ghost" size="sm" class="h-8 text-xs cursor-pointer" @click="totpSetup = null; totpCode = ''">取消</Button>
                </div>
              </div>

              <!-- Passkey 免密登录 -->
              <div class="flex items-center justify-between pt-2.5 gap-2">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-medium text-foreground">Passkey 硬件免密登录</span>
                  <Badge
                    :variant="authStore.user?.webauthn_enabled ? 'default' : 'secondary'"
                    class="text-[0.625rem] px-1.5 py-0"
                  >
                    {{ authStore.user?.webauthn_enabled ? '已绑定' : '未绑定' }}
                  </Badge>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-7 px-2.5 gap-1 text-xs font-medium cursor-pointer shrink-0"
                  :disabled="registeringPasskey"
                  @click="registerPasskey"
                >
                  <Key class="h-3 w-3" />
                  <span>绑定 Passkey</span>
                </Button>
              </div>
            </div>
          </div>

          <AdminSecuritySessions
            v-if="activeTab === 'security'"
            @go-notify-tab="activeTab = 'notify'"
            @session-revoked-current="emit('refresh')"
          />
        </TabsContent>

        <!-- Tab 4.8：开放 API 与密钥 -->
        <TabsContent value="api" class="space-y-4 mt-0">
          <AdminApiTab v-if="activeTab === 'api'" />
        </TabsContent>

        <!-- Tab 4.9：系统日志（推送日志 / 运行日志 / 安全日志） -->
        <TabsContent value="logs" class="space-y-4 mt-0">
          <AdminLogsTab v-if="activeTab === 'logs'" />
        </TabsContent>

        <!-- Tab 5：常规设置（单页平铺，无多 Tab 与冗余大卡片包裹） -->
        <TabsContent value="site" class="space-y-6 mt-0">
          <!-- 1. 站点信息与外观 -->
          <div class="space-y-4">
            <h3 class="text-xs font-semibold text-foreground m-0">站点信息与外观</h3>

            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div class="space-y-1.5">
                <label class="block text-xs font-medium text-foreground">外观主题</label>
                <Tabs :model-value="themeStore.mode" @update:model-value="(val) => themeStore.setMode(val as any)">
                  <TabsList class="h-8 w-full grid grid-cols-3">
                    <TabsTrigger value="system" class="text-xs px-1.5 cursor-pointer">跟随系统</TabsTrigger>
                    <TabsTrigger value="light" class="text-xs px-1.5 cursor-pointer">浅色</TabsTrigger>
                    <TabsTrigger value="dark" class="text-xs px-1.5 cursor-pointer">深色</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              <div class="space-y-1.5">
                <label class="block text-xs font-medium text-foreground">站点名称</label>
                <Input v-model="siteForm.siteName" placeholder="ZenLink" class="text-xs h-8 bg-background" />
              </div>

              <div class="space-y-1.5">
                <label class="block text-xs font-medium text-foreground">站点描述</label>
                <Input v-model="siteForm.siteDesc" placeholder="简洁高效的个人导航与工作台" class="text-xs h-8 bg-background" />
              </div>
            </div>

            <!-- 网站 Logo -->
            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground">网站 Logo / Favicon</label>
              <div class="flex items-center gap-3 w-full">
                <div class="w-8 h-8 rounded-md bg-muted border border-border flex items-center justify-center flex-shrink-0 overflow-hidden relative group">
                  <img v-if="siteForm.siteLogo" :src="siteForm.siteLogo" alt="Logo" class="w-full h-full object-cover" />
                  <img v-else src="/favicon.svg" alt="ZenLink Logo" class="w-full h-full object-contain" />
                  <Button
                    v-if="siteForm.siteLogo"
                    variant="ghost"
                    size="icon"
                    class="absolute inset-0 w-full h-full bg-black/60 text-white rounded-none hover:bg-black/80 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    title="清除"
                    @click="clearCustomLogo"
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </Button>
                </div>

                <div class="flex-1 flex items-center gap-2 min-w-0">
                  <Input
                    v-model="siteForm.siteLogo"
                    placeholder="输入图片 URL 或上传 (PNG/SVG/ICO/JPG)"
                    class="flex-1 text-xs h-8 bg-background"
                    @input="siteStore.setSiteLogo(siteForm.siteLogo)"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    class="h-8 px-2.5 text-xs gap-1 shrink-0 cursor-pointer"
                    :disabled="uploadingLogo"
                    @click="logoUploadInputRef?.click()"
                  >
                    <Loader2 v-if="uploadingLogo" class="h-3 w-3 animate-spin text-primary" />
                    <Upload v-else class="h-3 w-3 text-muted-foreground" />
                    <span>{{ uploadingLogo ? '上传中...' : '上传' }}</span>
                  </Button>
                  <input ref="logoUploadInputRef" type="file" accept="image/*" hidden @change="handleLogoUpload" />
                </div>
              </div>
            </div>
          </div>

          <div class="border-t border-border/60" />

          <!-- 2. 导航搜索与引擎 -->
          <div class="space-y-4">
            <div class="flex items-center justify-between gap-2">
              <h3 class="text-xs font-semibold text-foreground m-0">导航搜索与引擎</h3>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="h-6 px-2 text-[0.6875rem] gap-1 text-muted-foreground hover:text-foreground cursor-pointer"
                @click="resetSearchEngines"
              >
                <RotateCcw class="size-3" />
                <span>恢复默认引擎</span>
              </Button>
            </div>

            <!-- 顶部搜索区背景 -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div class="space-y-1.5">
                <label class="block text-xs font-medium text-foreground">顶部搜索区背景</label>
                <Tabs :model-value="siteForm.searchBgMode" @update:model-value="(val) => siteForm.searchBgMode = val === 'custom_image' ? 'custom_image' : 'dynamic'">
                  <TabsList class="h-8 w-full grid grid-cols-2">
                    <TabsTrigger value="dynamic" class="text-xs px-1.5 cursor-pointer">动态粒子</TabsTrigger>
                    <TabsTrigger value="custom_image" class="text-xs px-1.5 cursor-pointer">自定义背景图</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              <div v-if="siteForm.searchBgMode === 'custom_image'" class="space-y-1.5">
                <label class="block text-xs font-medium text-foreground">自定义背景图</label>
                <div class="flex items-center gap-2">
                  <div class="w-12 h-8 rounded-md bg-[#1B1D1F] border border-border flex items-center justify-center flex-shrink-0 overflow-hidden relative group">
                    <img v-if="siteForm.searchBgImage" :src="siteForm.searchBgImage" alt="搜索背景预览" class="w-full h-full object-cover" />
                    <ImageIcon v-else class="h-3.5 w-3.5 text-muted-foreground/60" />
                    <Button
                      v-if="siteForm.searchBgImage"
                      variant="ghost"
                      size="icon"
                      class="absolute inset-0 w-full h-full bg-black/60 text-white rounded-none hover:bg-black/80 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                      title="清除"
                      @click="clearCustomSearchBg"
                    >
                      <Trash2 class="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <Input
                    v-model="siteForm.searchBgImage"
                    placeholder="输入横向壁纸 URL 或上传..."
                    class="flex-1 text-xs h-8 bg-background"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    class="h-8 px-2.5 text-xs gap-1 shrink-0 cursor-pointer"
                    :disabled="uploadingSearchBg"
                    @click="searchBgUploadInputRef?.click()"
                  >
                    <Loader2 v-if="uploadingSearchBg" class="h-3 w-3 animate-spin text-primary" />
                    <Upload v-else class="h-3 w-3 text-muted-foreground" />
                    <span>{{ uploadingSearchBg ? '上传中...' : '上传' }}</span>
                  </Button>
                  <input ref="searchBgUploadInputRef" type="file" accept="image/*" hidden @change="handleSearchBgUpload" />
                </div>
              </div>
            </div>

            <!-- 搜索引擎列表 -->
            <div class="space-y-2">
              <div
                v-for="(eng, idx) in siteForm.searchEngines"
                :key="eng.id"
                class="flex items-center gap-1.5 flex-wrap sm:flex-nowrap"
              >
                <Button
                  type="button"
                  size="sm"
                  :variant="siteForm.defaultEngine === eng.id ? 'default' : 'outline'"
                  class="h-8 px-2 text-[0.6875rem] shrink-0 cursor-pointer"
                  :title="siteForm.defaultEngine === eng.id ? '当前默认搜索引擎' : '设为默认搜索引擎'"
                  @click="siteForm.defaultEngine = eng.id"
                >
                  {{ siteForm.defaultEngine === eng.id ? '默认' : '设默认' }}
                </Button>
                <Input
                  v-model="eng.name"
                  placeholder="名称"
                  class="w-24 sm:w-28 h-8 text-xs bg-background shrink-0"
                />
                <Input
                  v-model="eng.url"
                  placeholder="https://example.com/search?q="
                  class="flex-1 min-w-[11.25rem] h-8 text-xs font-mono bg-background"
                />
                <div class="flex items-center gap-0.5 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    class="h-7 w-7 cursor-pointer"
                    :disabled="idx === 0"
                    title="上移"
                    @click="moveSearchEngine(idx, -1)"
                  >
                    <ArrowUp class="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    class="h-7 w-7 cursor-pointer"
                    :disabled="idx === siteForm.searchEngines.length - 1"
                    title="下移"
                    @click="moveSearchEngine(idx, 1)"
                  >
                    <ArrowDown class="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    class="h-7 w-7 text-muted-foreground hover:text-destructive cursor-pointer"
                    title="删除"
                    @click="removeSearchEngine(idx)"
                  >
                    <Trash2 class="size-3.5" />
                  </Button>
                </div>
              </div>

              <div class="pt-1 flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
                  @click="addSearchEngine()"
                >
                  <Plus class="size-3.5" />
                  <span>新增引擎</span>
                </Button>
                <Button
                  v-for="preset in SEARCH_ENGINE_PRESETS"
                  :key="preset.id"
                  type="button"
                  variant="secondary"
                  size="sm"
                  class="h-6 px-2 text-[0.6875rem] cursor-pointer"
                  @click="addSearchEngine(preset)"
                >
                  + {{ preset.name }}
                </Button>
              </div>
            </div>
          </div>

          <div class="border-t border-border/60" />

          <!-- 3. 模块与显示偏好 -->
          <div class="space-y-4">
            <h3 class="text-xs font-semibold text-foreground m-0">模块与显示偏好</h3>

            <!-- 导航书签默认展示视图 -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div class="space-y-0.5">
                <label class="block text-xs font-medium text-foreground">书签展示视图</label>
                <p class="text-[0.6875rem] text-muted-foreground m-0">导航首页默认的书签卡片排列密度</p>
              </div>
              <Tabs
                :model-value="siteForm.bookmarkViewMode"
                class="w-full sm:w-72 shrink-0"
                @update:model-value="(val) => (siteForm.bookmarkViewMode = val as any)"
              >
                <TabsList class="h-8 w-full grid grid-cols-3">
                  <TabsTrigger value="comfortable" class="text-xs px-2 gap-1 cursor-pointer">
                    <LayoutGrid class="size-3 shrink-0" />
                    <span>舒适</span>
                  </TabsTrigger>
                  <TabsTrigger value="compact" class="text-xs px-2 gap-1 cursor-pointer">
                    <Grid3x3 class="size-3 shrink-0" />
                    <span>紧凑</span>
                  </TabsTrigger>
                  <TabsTrigger value="list" class="text-xs px-2 gap-1 cursor-pointer">
                    <List class="size-3 shrink-0" />
                    <span>列表</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <!-- 功能模块显隐开关与拖拽排序 -->
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <label class="block text-xs font-medium text-foreground">侧边栏模块开关与排序</label>
                <span class="text-[0.6875rem] text-muted-foreground">拖拽左侧手柄排序</span>
              </div>
              <div ref="moduleOrderListRef" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <div
                  v-for="modKey in siteForm.sidebarModuleOrder"
                  :key="modKey"
                  class="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-border/70 bg-background text-xs select-none"
                >
                  <div class="flex items-center gap-1.5 min-w-0">
                    <GripVertical class="module-drag-handle size-3.5 text-muted-foreground/60 hover:text-foreground cursor-grab shrink-0" />
                    <component :is="sidebarModuleMeta[modKey].icon" class="size-3.5 text-muted-foreground shrink-0" />
                    <span class="truncate text-foreground">{{ sidebarModuleMeta[modKey].label }}</span>
                  </div>
                  <span v-if="sidebarModuleMeta[modKey].fixed" class="text-[0.625rem] text-muted-foreground shrink-0">常驻</span>
                  <Switch
                    v-else
                    :checked="getModuleEnabled(modKey)"
                    @update:checked="setModuleEnabled(modKey, $event)"
                  />
                </div>
              </div>
            </div>

            <!-- 回收站保留天数 -->
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label class="text-xs font-medium text-foreground">回收站保留天数</label>
              <div class="flex flex-wrap items-center gap-2">
                <div class="flex items-center gap-1.5">
                  <Input
                    v-model.number="siteForm.trashRetentionDays"
                    type="number"
                    min="1"
                    max="365"
                    class="w-20 h-8 text-xs bg-background"
                  />
                  <span class="text-xs text-muted-foreground">天</span>
                </div>
                <div class="flex items-center gap-1">
                  <Button
                    v-for="preset in [7, 30, 90, 365]"
                    :key="preset"
                    type="button"
                    size="sm"
                    :variant="Number(siteForm.trashRetentionDays) === preset ? 'secondary' : 'outline'"
                    class="h-7 px-2 text-[0.6875rem] cursor-pointer"
                    @click="siteForm.trashRetentionDays = preset"
                  >
                    {{ preset }}天
                  </Button>
                </div>
              </div>
            </div>

            <div class="flex justify-end">
              <Button size="sm" class="cursor-pointer" @click="saveSiteSettings">
                <span>保存站点设置</span>
              </Button>
            </div>
          </div>

          <div class="border-t border-border/60" />

          <!-- 4. 附件存储驱动 -->
          <div class="space-y-4">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div class="space-y-0.5 min-w-0">
                <h3 class="text-xs font-semibold text-foreground flex items-center gap-1.5 m-0">
                  <Cloud class="size-3.5 text-primary shrink-0" />
                  <span>附件存储驱动</span>
                </h3>
                <p class="text-[0.6875rem] text-muted-foreground m-0">
                  {{ storageSettings.storage_type === 'r2' ? '使用 Cloudflare R2 对象存储（支持 CDN 加速）' : '保存在本机 data/uploads 与 data/clipboard 目录' }}
                </p>
              </div>

              <Tabs
                :model-value="storageSettings.storage_type"
                class="w-full sm:w-64 shrink-0"
                @update:model-value="(val) => (storageSettings.storage_type = val === 'r2' ? 'r2' : 'local')"
              >
                <TabsList class="h-8 w-full grid grid-cols-2">
                  <TabsTrigger value="local" class="text-xs px-2 gap-1 cursor-pointer">
                    <FolderOpen class="size-3 shrink-0" />
                    <span>本地存储</span>
                  </TabsTrigger>
                  <TabsTrigger value="r2" class="text-xs px-2 gap-1 cursor-pointer">
                    <Cloud class="size-3 shrink-0" />
                    <span>Cloudflare R2</span>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <!-- R2 参数 -->
            <div v-if="storageSettings.storage_type === 'r2'" class="space-y-3.5 p-3.5 rounded-lg border border-border/70 bg-background">
              <div class="flex items-center justify-between pb-2 border-b border-border/60">
                <span class="text-xs font-medium text-foreground">Cloudflare R2 凭据</span>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-7 px-2 text-xs font-medium gap-1 cursor-pointer"
                  :disabled="testingR2"
                  @click="testR2"
                >
                  <Loader2 v-if="testingR2" class="h-3 w-3 animate-spin text-primary" />
                  <Network v-else class="h-3 w-3 text-muted-foreground" />
                  <span>{{ testingR2 ? '测试中...' : '测试连接' }}</span>
                </Button>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div class="space-y-1.5">
                  <label class="block text-xs font-medium text-foreground">Account ID</label>
                  <Input v-model="storageSettings.r2_account_id" placeholder="例如：a1b2c3d4e5f6..." class="text-xs h-8 bg-background" />
                </div>

                <div class="space-y-1.5">
                  <label class="block text-xs font-medium text-foreground">Bucket Name</label>
                  <Input v-model="storageSettings.r2_bucket_name" placeholder="例如：zenlink-notes" class="text-xs h-8 bg-background" />
                </div>

                <div class="space-y-1.5">
                  <label class="block text-xs font-medium text-foreground">Access Key ID</label>
                  <Input v-model="storageSettings.r2_access_key_id" placeholder="R2 Access Key ID" class="text-xs h-8 bg-background" />
                </div>

                <div class="space-y-1.5">
                  <label class="block text-xs font-medium text-foreground">Secret Access Key</label>
                  <Input
                    v-model="storageSettings.r2_secret_access_key"
                    type="password"
                    class="text-xs h-8 bg-background"
                    :placeholder="storageSettings.r2_secret_access_key_masked ? `已配置 (${storageSettings.r2_secret_access_key_masked})，留空不变` : 'R2 Secret Access Key'"
                  />
                </div>

                <div class="space-y-1.5 md:col-span-2">
                  <label class="block text-xs font-medium text-foreground">公开访问域名 / 自定义 CDN（可选）</label>
                  <Input v-model="storageSettings.r2_public_domain" placeholder="https://pub-xxxx.r2.dev 或 https://cdn.yourdomain.com" class="text-xs h-8 bg-background" />
                </div>
              </div>
            </div>

            <div class="flex items-center justify-between">
              <span class="text-xs text-muted-foreground">当前驱动：<strong class="text-foreground font-semibold">{{ storageSettings.storage_type === 'r2' ? 'Cloudflare R2' : '本地服务器' }}</strong></span>
              <Button
                size="sm"
                class="cursor-pointer"
                :disabled="savingStorage"
                @click="saveStorage"
              >
                <Loader2 v-if="savingStorage" class="h-3.5 w-3.5 animate-spin mr-1.5" />
                <span>{{ savingStorage ? '保存中...' : '保存存储设置' }}</span>
              </Button>
            </div>
          </div>

          <div class="border-t border-border/60" />

          <!-- 5. 备份与恢复 -->
          <div class="space-y-4">
            <div class="space-y-0.5">
              <h3 class="text-xs font-semibold text-foreground flex items-center gap-1.5 m-0">
                <Download class="size-3.5 text-primary" />
                <span>数据备份与导入</span>
              </h3>
              <p class="text-[0.6875rem] text-muted-foreground m-0">
                支持全站数据打包导出、密码加密导出，以及完整备份 / 书签 JSON / 浏览器 HTML 导入。
              </p>
            </div>

            <div class="flex gap-2 flex-wrap">
              <Button
                size="sm"
                class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
                :disabled="exportingFullBackup"
                @click="exportFullBackup"
              >
                <Download class="h-3.5 w-3.5" />
                <span>{{ exportingFullBackup ? '正在打包...' : '导出完整备份' }}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
                :disabled="exportingFullBackup"
                @click="exportEncryptedFullBackup"
              >
                <Lock class="h-3.5 w-3.5 text-primary" />
                <span>加密导出</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
                @click="exportBookmarks"
              >
                <Download class="h-3.5 w-3.5" />
                <span>仅导出书签</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
                :disabled="importingBackup"
                @click="importInputRef?.click()"
              >
                <Upload class="h-3.5 w-3.5" />
                <span>{{ importingBackup ? '正在导入...' : '导入数据' }}</span>
              </Button>
              <input ref="importInputRef" type="file" accept=".json,.html,.htm" hidden @change="handleImportBookmarks" />
            </div>

            <AdminAutoBackupCard v-if="activeTab === 'site'" />
          </div>
        </TabsContent>

        <!-- Tab：图床设置 -->
        <TabsContent value="imgbed" class="space-y-4 mt-0">
          <AdminImgbedTab v-if="activeTab === 'imgbed'" @changed="emit('refresh')" />
        </TabsContent>

        <!-- Tab：网盘设置 -->
        <TabsContent value="drive" class="space-y-4 mt-0">
          <AdminOpenListTab v-if="activeTab === 'drive'" @changed="emit('refresh')" />
        </TabsContent>

        <!-- Tab：通知渠道 -->
        <TabsContent value="notify" class="space-y-4 mt-0">
          <AdminNotifyTab v-if="activeTab === 'notify'" />
        </TabsContent>
      </Tabs>
    </div>

    <!-- 对话框：账户安全 -->
    <Dialog :open="showAccountDialog" @update:open="showAccountDialog = $event">
      <DialogContent class="sm:max-w-[26.25rem]">
        <DialogHeader>
          <DialogTitle>账户安全设置</DialogTitle>
          <DialogDescription class="sr-only">修改管理员用户名或登录密码</DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">用户名</label>
            <Input v-model="accountForm.username" placeholder="管理员用户名" class="h-8 text-xs" />
          </div>

          <div class="pt-2 border-t border-border/60 space-y-3">
            <p class="text-xs text-muted-foreground">如无需修改密码，以下密码项留空即可：</p>
            <div class="space-y-1.5">
              <label class="font-medium text-foreground/90">当前密码</label>
              <Input v-model="accountForm.currentPassword" type="password" placeholder="修改密码时需验证当前密码" class="h-8 text-xs" />
            </div>
            <div class="space-y-1.5">
              <label class="font-medium text-foreground/90">新密码</label>
              <Input v-model="accountForm.newPassword" type="password" placeholder="输入新密码（至少8位）" class="h-8 text-xs" />
            </div>
            <div class="space-y-1.5">
              <label class="font-medium text-foreground/90">确认新密码</label>
              <Input v-model="accountForm.confirmPassword" type="password" placeholder="再次输入新密码" class="h-8 text-xs" />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="showAccountDialog = false">取消</Button>
          <Button size="sm" :disabled="savingAccount" @click="saveAccountSettings">
            <Loader2 v-if="savingAccount" class="h-3.5 w-3.5 animate-spin mr-1" />
            <span>保存修改</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 对话框：关闭 2FA -->
    <Dialog :open="showDisableTotpDialog" @update:open="showDisableTotpDialog = $event">
      <DialogContent class="sm:max-w-[22.5rem]">
        <DialogHeader>
          <DialogTitle>关闭 TOTP 两步验证</DialogTitle>
          <DialogDescription class="sr-only">
            请输入当前管理员登录密码以确认关闭两步验证
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2">
          <Input
            v-model="disableTotpPassword"
            type="password"
            placeholder="当前账户密码"
            class="h-8 text-xs"
            autofocus
            @keyup.enter="handleDisableTotp"
          />
        </div>
        <DialogFooter class="gap-2 sm:gap-0">
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showDisableTotpDialog = false">取消</Button>
          <Button variant="destructive" size="sm" class="h-8 text-xs cursor-pointer" :disabled="disablingTotp" @click="handleDisableTotp">
            <Loader2 v-if="disablingTotp" class="size-3.5 animate-spin mr-1" />
            <span>确认关闭</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 对话框：书签添加/编辑 -->
    <Dialog :open="showBookmarkDialog" @update:open="showBookmarkDialog = $event">
      <DialogContent class="sm:max-w-[28.75rem]">
        <DialogHeader>
          <DialogTitle>{{ editingBookmark.id ? '编辑书签' : '添加书签' }}</DialogTitle>
          <DialogDescription class="sr-only">创建或修改书签网址、标题、简介、图标与分类</DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">网址链接 <span class="text-red-500">*</span></label>
            <div class="flex gap-2 w-full">
              <Input v-model="editingBookmark.url" placeholder="https://..." class="flex-1 h-8 text-xs" />
              <Button variant="outline" size="sm" class="h-8 text-xs shrink-0" @click="fetchBookmarkMeta">
                <Sparkles class="h-3.5 w-3.5 mr-1 text-primary" />
                <span>AI 解析</span>
              </Button>
            </div>
          </div>
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">标题 <span class="text-red-500">*</span></label>
            <Input v-model="editingBookmark.title" placeholder="书签标题" class="h-8 text-xs" />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">描述</label>
            <Textarea v-model="editingBookmark.description" placeholder="书签描述..." class="text-xs resize-none h-16" />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label class="font-medium text-foreground/90">图标 URL</label>
              <div class="flex items-center gap-2 w-full">
                <Input v-model="editingBookmark.favicon" placeholder="留空自动抓取" class="flex-1 h-8 text-xs" />
                <div class="w-5 h-5 flex items-center justify-center rounded-full overflow-hidden flex-shrink-0">
                  <img
                    v-if="!modalImgError && (editingBookmark.url || editingBookmark.favicon)"
                    :src="getAdminRowFavicon(editingBookmark)"
                    class="w-full h-full object-contain rounded-full"
                    alt=""
                    @error="modalImgError = true"
                  />
                  <div
                    v-else
                    class="w-full h-full flex items-center justify-center text-white text-[0.625rem] font-bold rounded-full"
                    :style="{ backgroundColor: getAvatarColor(editingBookmark.title || editingBookmark.url) }"
                  >
                    {{ getAvatarChar(editingBookmark.title, editingBookmark.url) }}
                  </div>
                </div>
              </div>
            </div>
            <div class="space-y-1.5">
              <label class="font-medium text-foreground/90">备用链接</label>
              <Input v-model="editingBookmark.backup_url" placeholder="备用链接" class="h-8 text-xs" />
            </div>
          </div>
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">所属分类</label>
            <Select
              :model-value="editingBookmark.category_id ? String(editingBookmark.category_id) : '__none__'"
              @update:model-value="editingBookmark.category_id = $event === '__none__' ? null : Number($event)"
            >
              <SelectTrigger class="w-full h-8 text-xs">
                <SelectValue placeholder="选择分类" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">选择分类</SelectItem>
                <SelectItem
                  v-for="opt in categoryDialogOptions"
                  :key="opt.id"
                  :value="String(opt.id)"
                >
                  {{ opt.name }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <label class="flex items-center gap-2 cursor-pointer text-xs select-none pt-1">
            <Checkbox
              :checked="editingBookmark.is_private === 1"
              @update:checked="editingBookmark.is_private = $event ? 1 : 0"
            />
            <span>私有书签（仅登录后可见）</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="showBookmarkDialog = false">取消</Button>
          <Button size="sm" @click="saveBookmark">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 对话框：批量修改书签分类 -->
    <Dialog :open="showBatchCategoryDialog" @update:open="showBatchCategoryDialog = $event">
      <DialogContent class="sm:max-w-[25rem]">
        <DialogHeader>
          <DialogTitle>批量移动分类</DialogTitle>
          <DialogDescription class="sr-only">将选中的多个书签批量移动至目标分类</DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-3 text-xs">
          <p class="text-muted-foreground">
            将选中的 <strong class="text-foreground font-semibold">{{ selectedBookmarkIds.size }}</strong> 个书签移动至目标分类：
          </p>
          <Select :model-value="String(batchTargetCategoryId ?? 0)" @update:model-value="batchTargetCategoryId = Number($event)">
            <SelectTrigger class="w-full h-8 text-xs">
              <SelectValue placeholder="选择目标分类" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem :value="'0'">未分类</SelectItem>
              <SelectItem
                v-for="opt in categoryDialogOptions"
                :key="opt.id"
                :value="String(opt.id)"
              >
                {{ opt.name }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="showBatchCategoryDialog = false">取消</Button>
          <Button size="sm" :disabled="batchOperating" @click="handleBatchUpdateCategory(batchTargetCategoryId)">
            <Loader2 v-if="batchOperating" class="h-3.5 w-3.5 animate-spin mr-1" />
            <span>确认移动</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 对话框：分类新建/编辑 -->
    <Dialog :open="showCategoryDialog" @update:open="showCategoryDialog = $event">
      <DialogContent class="sm:max-w-[25rem]">
        <DialogHeader>
          <DialogTitle>{{ editingCategory.id ? '编辑分类' : '新建分类' }}</DialogTitle>
          <DialogDescription class="sr-only">创建或修改书签分类的名称、图标、上级分类与私密属性</DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">分类名称 <span class="text-red-500">*</span></label>
            <Input v-model="editingCategory.name" placeholder="分类名称" class="h-8 text-xs" />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">图标</label>
            <IconPicker v-model="editingCategory.icon" />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">上级分类</label>
            <Select
              :model-value="editingCategory.parent_id ? String(editingCategory.parent_id) : '__none__'"
              @update:model-value="editingCategory.parent_id = $event === '__none__' ? null : Number($event)"
            >
              <SelectTrigger class="w-full h-8 text-xs">
                <SelectValue placeholder="无 (一级分类)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">无 (一级分类)</SelectItem>
                <SelectItem v-for="cat in topCategories()" :key="cat.id" :value="String(cat.id)">
                  {{ cat.name }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <label class="flex items-center gap-2 cursor-pointer text-xs select-none pt-1">
            <Checkbox
              :checked="editingCategory.is_private === 1"
              @update:checked="editingCategory.is_private = $event ? 1 : 0"
            />
            <span>私有分类</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="showCategoryDialog = false">取消</Button>
          <Button size="sm" @click="saveCategory">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 对话框：笔记分类新建/编辑 -->
    <Dialog :open="showNoteCategoryDialog" @update:open="showNoteCategoryDialog = $event">
      <DialogContent class="sm:max-w-[23.75rem]">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <NotebookPen class="size-4 text-primary" />
            <span>{{ editingNoteCategory.id ? '编辑笔记分类' : '新建笔记分类' }}</span>
          </DialogTitle>
          <DialogDescription class="sr-only">创建或修改云笔记分类的名称与图标</DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">分类名称 <span class="text-destructive">*</span></label>
            <Input
              v-model="editingNoteCategory.name"
              placeholder="输入分类名称..."
              class="h-8 text-xs"
              autofocus
              @keydown.enter.prevent="saveNoteCategory"
            />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">分类图标</label>
            <IconPicker v-model="editingNoteCategory.icon" title="选择分类图标" />
          </div>
        </div>
        <DialogFooter class="gap-2">
          <Button variant="outline" size="sm" @click="showNoteCategoryDialog = false">取消</Button>
          <Button size="sm" :disabled="!editingNoteCategory.name?.trim()" @click="saveNoteCategory">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <!-- 书签 30 天回收站弹窗 -->
    <Dialog :open="showBookmarkTrashDialog" @update:open="showBookmarkTrashDialog = $event">
      <DialogContent class="w-[calc(100%-2rem)] max-w-[33.75rem]">
        <DialogHeader>
          <DialogTitle>书签回收站（保留 {{ siteStore.trashRetentionDays }} 天）</DialogTitle>
          <DialogDescription class="sr-only">
            已删除书签在回收站暂存 {{ siteStore.trashRetentionDays }} 天
          </DialogDescription>
        </DialogHeader>

        <div class="max-h-[55vh] overflow-y-auto space-y-2 py-1 px-0.5 scrollbar-none">
          <div v-if="loadingBookmarkTrash" class="py-10 text-center text-xs text-muted-foreground">
            正在加载回收站...
          </div>
          <div v-else-if="bookmarkTrashItems.length === 0" class="py-10 text-center text-xs text-muted-foreground">
            回收站为空
          </div>
          <div
            v-else
            v-for="item in bookmarkTrashItems"
            :key="item.id"
            class="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-border/70 bg-card"
          >
            <div class="min-w-0 flex-1">
              <div class="text-xs font-medium text-foreground truncate">{{ item.title }}</div>
              <div class="text-[0.6875rem] text-muted-foreground truncate">{{ item.url }}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <Button size="sm" variant="outline" class="h-7 px-2 text-xs cursor-pointer" @click="handleRestoreBookmark(item.id)">
                恢复
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="h-7 px-2 text-xs text-destructive hover:text-destructive cursor-pointer"
                @click="handlePermanentDeleteBookmark(item.id)"
              >
                彻底删除
              </Button>
            </div>
          </div>
        </div>

        <DialogFooter class="flex items-center justify-between sm:justify-between gap-2">
          <Button
            v-if="bookmarkTrashItems.length > 0"
            size="sm"
            variant="outline"
            class="h-8 text-xs text-destructive hover:text-destructive cursor-pointer"
            @click="handleEmptyBookmarkTrash"
          >
            清空回收站
          </Button>
          <div v-else />
          <Button size="sm" variant="secondary" class="h-8 text-xs cursor-pointer" @click="showBookmarkTrashDialog = false">
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
