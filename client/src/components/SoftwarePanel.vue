<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue';
import type Sortable from 'sortablejs';
import {
  softwareApi,
  type SoftwareCategory,
  type SoftwareItem,
  type SoftwarePlatform,
  type SoftwareLink,
} from '@/api';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { renderMarkdown } from '@/utils/markdown';
import { getAvatarChar, getAvatarColor } from '@/utils/avatar';
import { mapIcon } from '@/utils/icon-map';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Monitor,
  Smartphone,
  Tablet,
  Plus,
  Lock,
  ExternalLink,
  Pencil,
  Trash2,
  Upload,
  Link as LinkIcon,
  Image as ImageIcon,
  X,
  Loader2,
  AppWindow,
  Sparkles,
  FolderOpen,
  Puzzle,
} from 'lucide-vue-next';

const props = defineProps<{
  active?: boolean;
}>();

const emit = defineEmits<{
  stateChange: [state: {
    categories: SoftwareCategory[];
    items: Array<{
      id: number;
      name: string;
      icon: string;
      platforms: SoftwarePlatform[];
      category_id: number | null;
      category_name?: string | null;
      is_private: number;
    }>;
    total: number;
    selectedPlatform: string;
    selectedCategoryId: string | number;
    selectedItemId: number | null;
    countsByPlatform: { all: number; pc: number; android: number; ios: number };
  }];
}>();

const authStore = useAuthStore();

const categories = ref<SoftwareCategory[]>([]);
const items = ref<SoftwareItem[]>([]);
const loading = ref(false);
const selectedPlatform = ref<'all' | SoftwarePlatform>('all');
const selectedCategoryId = ref<string | number>('all');
const activeSubCategory = ref<Record<number, number | null>>({});
const searchQuery = ref('');

// 详情弹窗与大图灯箱
const detailItem = ref<SoftwareItem | null>(null);
const lightboxUrl = ref<string | null>(null);
const iconLoadErrors = ref<Record<number, boolean>>({});

// 新增/编辑软件弹窗
const showEditDialog = ref(false);
const savingItem = ref(false);
const aiAnalyzing = ref(false);
const uploadingIcon = ref(false);
const uploadingScreenshot = ref(false);
const iconInputRef = ref<HTMLInputElement | null>(null);
const screenshotInputRef = ref<HTMLInputElement | null>(null);
const newImageUrlInput = ref('');
const tagsInput = ref('');

const form = ref<{
  id: number | null;
  name: string;
  summary: string;
  description: string;
  platforms: SoftwarePlatform[];
  categoryId: string;
  icon: string;
  url: string;
  links: SoftwareLink[];
  images: string[];
  isPrivate: boolean;
}>({
  id: null,
  name: '',
  summary: '',
  description: '',
  platforms: ['pc'],
  categoryId: 'none',
  icon: '',
  url: '',
  links: [],
  images: [],
  isPrivate: false,
});

// 分类管理弹窗
const showCategoryDialog = ref(false);
const savingCategory = ref(false);
const newCatName = ref('');
const newCatPrivate = ref(false);

const PLATFORM_META: Record<SoftwarePlatform, { label: string; short: string }> = {
  pc: { label: 'Windows / 桌面端', short: 'Windows' },
  ios: { label: 'iOS / iPadOS', short: 'iOS' },
  android: { label: '安卓 (Android)', short: '安卓' },
  extension: { label: '浏览器插件', short: '浏览器插件' },
};

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test((url || '').trim());
}

function getCardPurposeText(item: SoftwareItem): string {
  const summary = (item.summary || '').trim();
  if (summary) return summary;
  const rawDesc = (item.description || '').trim();
  if (!rawDesc) return '点击卡片查看软件详细介绍与获取方式';
  const cleaned = rawDesc
    .replace(/^#{1,6}\s+.*$/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_>~]/g, '')
    .replace(/^\s*[-+•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || '点击卡片查看软件详细介绍与获取方式';
}

const subCatsByParentMap = computed(() => {
  const map = new Map<number, SoftwareCategory[]>();
  for (const c of categories.value) {
    if (c.parent_id) {
      const arr = map.get(c.parent_id) || [];
      arr.push(c);
      map.set(c.parent_id, arr);
    }
  }
  for (const arr of map.values()) {
    arr.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  }
  return map;
});

function getSubCatsForTop(topId: number): SoftwareCategory[] {
  return subCatsByParentMap.value.get(topId) || [];
}

function selectSectionSubCategory(topId: number, subId: number | null) {
  activeSubCategory.value = { ...activeSubCategory.value, [topId]: subId };
  selectedCategoryId.value = subId ?? topId;
  emitState();
}

function scrollToSoftwareCategory(topId: number, subId?: number | null) {
  selectedPlatform.value = 'all';
  if (subId) {
    activeSubCategory.value = { ...activeSubCategory.value, [topId]: subId };
    selectedCategoryId.value = subId;
  } else {
    activeSubCategory.value = { ...activeSubCategory.value, [topId]: null };
    selectedCategoryId.value = topId;
  }
  emitState();
  nextTick(() => {
    const el = document.getElementById(`software-cat-${topId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

const countsByPlatform = computed(() => {
  const all = items.value.length;
  let pc = 0;
  let android = 0;
  let ios = 0;
  for (const it of items.value) {
    if (it.platforms.includes('pc')) pc++;
    if (it.platforms.includes('android')) android++;
    if (it.platforms.includes('ios')) ios++;
  }
  return { all, pc, android, ios };
});

const filteredItems = computed(() => {
  const plat = selectedPlatform.value;
  const q = searchQuery.value.trim().toLowerCase();

  return items.value.filter((item) => {
    if (plat !== 'all' && !item.platforms.includes(plat)) return false;
    if (q) {
      const hay = `${item.name} ${item.summary} ${item.description} ${item.category_name || ''} ${(item.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

function emitState() {
  emit('stateChange', {
    categories: categories.value,
    items: items.value.map((it) => ({
      id: it.id,
      name: it.name,
      icon: it.icon,
      platforms: it.platforms,
      category_id: it.category_id,
      category_name: it.category_name,
      is_private: it.is_private,
    })),
    total: items.value.length,
    selectedPlatform: selectedPlatform.value,
    selectedCategoryId: selectedCategoryId.value,
    selectedItemId: detailItem.value?.id ?? null,
    countsByPlatform: countsByPlatform.value,
  });
}

async function loadAll() {
  loading.value = true;
  try {
    const [catRes, itemRes] = await Promise.all([
      softwareApi.getCategories(),
      softwareApi.getAll(),
    ]);
    categories.value = catRes.data.categories || [];
    items.value = itemRes.data.items || [];
    iconLoadErrors.value = {};
    emitState();
  } catch (err: any) {
    toast.error(err.response?.data?.error || '加载软件推荐失败');
  } finally {
    loading.value = false;
  }
}

function setPlatformFilter(plat: 'all' | SoftwarePlatform) {
  selectedPlatform.value = plat;
  emitState();
}

function setCategoryFilter(catId: string | number) {
  selectedCategoryId.value = catId;
  emitState();
}

function setSearchQuery(q: string) {
  searchQuery.value = q || '';
}

const groupedSections = computed(() => {
  const byCat = new Map<number, SoftwareItem[]>();
  const uncategorized: SoftwareItem[] = [];
  const catMap = new Map(categories.value.map((c) => [c.id, c]));

  for (const item of filteredItems.value) {
    if (item.category_id && catMap.has(item.category_id)) {
      const arr = byCat.get(item.category_id) || [];
      arr.push(item);
      byCat.set(item.category_id, arr);
    } else {
      uncategorized.push(item);
    }
  }

  // 与书签页一致：按一级分类区块展示，一级分类标题旁附带二级子分类胶囊切换
  const sections: Array<{
    key: string;
    topId: number | null;
    name: string;
    icon: string;
    isPrivate: boolean;
    subs: SoftwareCategory[];
    activeSubId: number | null;
    totalCount: number;
    items: SoftwareItem[];
  }> = [];

  const tops = categories.value
    .filter((c) => !c.parent_id)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));

  for (const top of tops) {
    const subs = getSubCatsForTop(top.id);
    const directItems = byCat.get(top.id) || [];
    const mergedItems: SoftwareItem[] = [...directItems];
    for (const sub of subs) {
      const subList = byCat.get(sub.id);
      if (subList && subList.length > 0) {
        mergedItems.push(...subList);
      }
    }
    if (mergedItems.length === 0) continue;

    const chosenSubId = activeSubCategory.value[top.id] ?? null;
    const validChosenSubId = chosenSubId && subs.some((s) => s.id === chosenSubId) ? chosenSubId : null;
    const visibleItems = validChosenSubId ? (byCat.get(validChosenSubId) || []) : mergedItems;

    sections.push({
      key: `cat-${top.id}`,
      topId: top.id,
      name: top.name,
      icon: top.icon || 'AppWindow',
      isPrivate: top.is_private === 1,
      subs,
      activeSubId: validChosenSubId,
      totalCount: mergedItems.length,
      items: visibleItems,
    });
  }

  if (uncategorized.length > 0) {
    sections.push({
      key: 'uncategorized',
      topId: null,
      name: '未分类',
      icon: 'FolderOpen',
      isPrivate: false,
      subs: [],
      activeSubId: null,
      totalCount: uncategorized.length,
      items: uncategorized,
    });
  }
  return sections;
});

const categorySelectOptions = computed(() => {
  const tops = categories.value
    .filter((c) => !c.parent_id)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const opts: Array<{ id: number; label: string }> = [];
  for (const top of tops) {
    opts.push({ id: top.id, label: `${top.name}${top.is_private === 1 ? ' (私有)' : ''}` });
    const subs = categories.value
      .filter((c) => c.parent_id === top.id)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
    for (const sub of subs) {
      opts.push({ id: sub.id, label: `└ ${sub.name}${sub.is_private === 1 ? ' (私有)' : ''}` });
    }
  }
  return opts;
});

// 推荐页卡片直接拖拽排序（登录态生效）
const gridSortables: Sortable[] = [];
let sortablePromise: Promise<typeof Sortable> | null = null;
let isDraggingCard = false;

function destroyGridSortables() {
  while (gridSortables.length > 0) {
    gridSortables.pop()?.destroy();
  }
}

async function initGridSortables() {
  destroyGridSortables();
  if (!authStore.isLoggedIn || searchQuery.value.trim()) return;
  const containers = document.querySelectorAll<HTMLElement>('.software-sortable-grid');
  if (!containers.length) return;
  if (!sortablePromise) {
    sortablePromise = import('sortablejs').then((m) => m.default);
  }
  const SortableLib = await sortablePromise;
  destroyGridSortables();
  if (!authStore.isLoggedIn) return;

  containers.forEach((el) => {
    const secKey = el.getAttribute('data-section-key') || '';
    const sort = SortableLib.create(el, {
      animation: 180,
      delay: 80,
      delayOnTouchOnly: true,
      touchStartThreshold: 5,
      onStart: () => {
        isDraggingCard = true;
      },
      onEnd: async (evt) => {
        setTimeout(() => {
          isDraggingCard = false;
        }, 120);
        if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
        const sec = groupedSections.value.find((s) => s.key === secKey);
        if (!sec) return;
        const reorderedSecItems = [...sec.items];
        const [moved] = reorderedSecItems.splice(evt.oldIndex, 1);
        reorderedSecItems.splice(evt.newIndex, 0, moved);

        // 将该分区内的新顺序精确写回全量 items 顺序并持久化
        const secIdsSet = new Set(reorderedSecItems.map((x) => x.id));
        const nextAll: SoftwareItem[] = [];
        let inserted = false;
        for (const it of items.value) {
          if (secIdsSet.has(it.id)) {
            if (!inserted) {
              nextAll.push(...reorderedSecItems);
              inserted = true;
            }
          } else {
            nextAll.push(it);
          }
        }
        items.value = nextAll;
        emitState();
        try {
          await softwareApi.reorder(nextAll.map((x) => x.id));
          toast.success('软件排序已保存');
        } catch {
          toast.error('排序保存失败');
          loadAll();
        }
      },
    });
    gridSortables.push(sort);
  });
}

function openDetailById(id: number, platform?: 'all' | SoftwarePlatform) {
  if (platform) {
    selectedPlatform.value = platform;
  }
  const found = items.value.find((it) => it.id === id);
  if (found) {
    detailItem.value = found;
    emitState();
  }
}

async function runAiAnalyze() {
  const name = form.value.name.trim();
  const url = form.value.url.trim();
  if (!name && !url) {
    toast.error('请先填写软件名称或官网/下载链接，再使用 AI 智能填充');
    return;
  }
  aiAnalyzing.value = true;
  try {
    const { data } = await softwareApi.aiAnalyze({ name, url });
    const r = data.result;
    if (r.name && (data.source === 'ai' || !form.value.name.trim())) {
      form.value.name = r.name;
    }
    if (r.summary) form.value.summary = r.summary;
    if (r.description) form.value.description = r.description;
    if (r.categoryId !== null && r.categoryId !== undefined) {
      form.value.categoryId = String(r.categoryId);
    }
    if (Array.isArray(r.platforms) && r.platforms.length > 0) {
      form.value.platforms = r.platforms;
    }
    if (Array.isArray(r.tags) && r.tags.length > 0) {
      tagsInput.value = r.tags.join(', ');
    }
    if (!form.value.icon.trim() && r.icon) {
      form.value.icon = r.icon;
    }
    const catHint = r.categoryName ? `，已匹配分类「${r.categoryName}」` : '';
    if (data.source === 'ai') {
      toast.success(`AI 已生成软件介绍${catHint}`);
    } else {
      const reason = (data as any).fallbackReason ? `（原因：${(data as any).fallbackReason}）` : '（未配置 AI 模型，已使用本地规则兜底）';
      toast.info(`已生成基础介绍${catHint}${reason}`);
    }
  } catch (err: any) {
    toast.error(err.response?.data?.error || 'AI 智能生成失败');
  } finally {
    aiAnalyzing.value = false;
  }
}

function openCreateDialog() {
  form.value = {
    id: null,
    name: '',
    summary: '',
    description: '',
    platforms: selectedPlatform.value === 'all' ? ['pc'] : [selectedPlatform.value],
    categoryId:
      typeof selectedCategoryId.value === 'number'
        ? String(selectedCategoryId.value)
        : 'none',
    icon: '',
    url: '',
    links: [],
    images: [],
    isPrivate: false,
  };
  tagsInput.value = '';
  newImageUrlInput.value = '';
  showEditDialog.value = true;
}

function openEditDialog(item: SoftwareItem) {
  form.value = {
    id: item.id,
    name: item.name,
    summary: item.summary || '',
    description: item.description || '',
    platforms: item.platforms.length ? [...item.platforms] : ['pc'],
    categoryId: item.category_id ? String(item.category_id) : 'none',
    icon: item.icon || '',
    url: item.url || '',
    links: (item.links || []).map((l) => ({ label: l.label, url: l.url })),
    images: [...(item.images || [])],
    isPrivate: item.is_private === 1,
  };
  tagsInput.value = (item.tags || []).join(', ');
  newImageUrlInput.value = '';
  detailItem.value = null;
  showEditDialog.value = true;
}

function togglePlatformInForm(p: SoftwarePlatform) {
  const idx = form.value.platforms.indexOf(p);
  if (idx >= 0) {
    if (form.value.platforms.length === 1) {
      toast.info('至少需要保留一个支持平台');
      return;
    }
    form.value.platforms.splice(idx, 1);
  } else {
    form.value.platforms.push(p);
  }
}

function addExtraLink() {
  if (form.value.links.length >= 12) {
    toast.info('最多可添加 12 个扩展链接');
    return;
  }
  form.value.links.push({ label: '', url: '' });
}

function removeExtraLink(idx: number) {
  form.value.links.splice(idx, 1);
}

function addImageUrl() {
  const raw = newImageUrlInput.value.trim();
  if (!raw) return;
  if (!/^https?:\/\//i.test(raw) && !(raw.startsWith('/') && !raw.startsWith('//'))) {
    toast.error('请输入有效的 http(s) 或站内图片链接');
    return;
  }
  if (form.value.images.length >= 12) {
    toast.info('最多可添加 12 张介绍图片');
    return;
  }
  if (!form.value.images.includes(raw)) {
    form.value.images.push(raw);
  }
  newImageUrlInput.value = '';
}

function removeImage(idx: number) {
  form.value.images.splice(idx, 1);
}

async function onUploadIconChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  uploadingIcon.value = true;
  try {
    const { data } = await softwareApi.uploadImage(file);
    form.value.icon = data.url;
    toast.success('图标上传成功');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '图标上传失败');
  } finally {
    uploadingIcon.value = false;
  }
}

async function onUploadScreenshotsChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = '';
  if (!files.length) return;
  uploadingScreenshot.value = true;
  try {
    for (const file of files) {
      if (form.value.images.length >= 12) {
        toast.info('已达 12 张图片上限');
        break;
      }
      const { data } = await softwareApi.uploadImage(file);
      form.value.images.push(data.url);
    }
    toast.success('图片上传成功');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '图片上传失败');
  } finally {
    uploadingScreenshot.value = false;
  }
}

async function saveSoftware() {
  const name = form.value.name.trim();
  if (!name) {
    toast.error('请填写软件名称');
    return;
  }
  if (!form.value.platforms.length) {
    toast.error('请至少选择一个支持平台');
    return;
  }
  const cleanUrl = form.value.url.trim();
  if (cleanUrl && !isSafeHttpUrl(cleanUrl)) {
    toast.error('主链接仅支持 http:// 或 https://');
    return;
  }

  const cleanLinks: SoftwareLink[] = [];
  for (const l of form.value.links) {
    const label = l.label.trim();
    const url = l.url.trim();
    if (!label && !url) continue;
    if (!label || !isSafeHttpUrl(url)) {
      toast.error('请填写完整的扩展链接名称与有效 http(s) 地址');
      return;
    }
    cleanLinks.push({ label, url });
  }

  const tags = Array.from(
    new Set(
      tagsInput.value
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ).slice(0, 10);

  const payload = {
    name,
    summary: form.value.summary.trim(),
    description: form.value.description,
    platforms: form.value.platforms,
    categoryId: form.value.categoryId === 'none' ? null : Number(form.value.categoryId),
    icon: form.value.icon.trim(),
    url: cleanUrl,
    links: cleanLinks,
    images: form.value.images,
    tags,
    isPrivate: form.value.isPrivate,
  };

  savingItem.value = true;
  try {
    if (form.value.id) {
      await softwareApi.update(form.value.id, payload);
      toast.success('软件推荐已更新');
    } else {
      await softwareApi.create(payload);
      toast.success('已添加到软件推荐');
    }
    showEditDialog.value = false;
    await loadAll();
  } catch (err: any) {
    toast.error(err.response?.data?.error || '保存失败');
  } finally {
    savingItem.value = false;
  }
}

async function deleteSoftware(item: SoftwareItem) {
  try {
    await confirmBox(`确定删除软件推荐「${item.name}」吗？`, '删除软件推荐');
  } catch {
    return;
  }
  try {
    await softwareApi.delete(item.id);
    if (detailItem.value?.id === item.id) detailItem.value = null;
    toast.success('已删除');
    await loadAll();
  } catch (err: any) {
    toast.error(err.response?.data?.error || '删除失败');
  }
}

// 分类管理
async function createCategory() {
  const name = newCatName.value.trim();
  if (!name) return;
  savingCategory.value = true;
  try {
    await softwareApi.createCategory({ name, isPrivate: newCatPrivate.value });
    newCatName.value = '';
    newCatPrivate.value = false;
    toast.success('分类已添加');
    await loadAll();
  } catch (err: any) {
    toast.error(err.response?.data?.error || '添加分类失败');
  } finally {
    savingCategory.value = false;
  }
}

async function toggleCategoryPrivate(cat: SoftwareCategory) {
  try {
    await softwareApi.updateCategory(cat.id, { isPrivate: cat.is_private !== 1 });
    toast.success(cat.is_private === 1 ? '已设为公开分类' : '已设为私有分类');
    await loadAll();
  } catch (err: any) {
    toast.error(err.response?.data?.error || '更新失败');
  }
}

async function deleteCategory(cat: SoftwareCategory) {
  try {
    await confirmBox(`确定删除分类「${cat.name}」？该分类下的软件将变为未分类。`, '删除软件分类');
  } catch {
    return;
  }
  try {
    await softwareApi.deleteCategory(cat.id);
    if (selectedCategoryId.value === cat.id) {
      selectedCategoryId.value = 'all';
    }
    toast.success('分类已删除');
    await loadAll();
  } catch (err: any) {
    toast.error(err.response?.data?.error || '删除失败');
  }
}

function openExternal(url: string, e?: Event) {
  e?.stopPropagation();
  if (!isSafeHttpUrl(url)) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

onMounted(() => {
  loadAll().then(() => nextTick(initGridSortables));
});

onUnmounted(() => {
  destroyGridSortables();
});

watch(
  [() => authStore.isLoggedIn, groupedSections],
  () => {
    nextTick(initGridSortables);
  }
);

watch(
  () => authStore.isLoggedIn,
  () => {
    loadAll();
  }
);

watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      emitState();
    }
  }
);

watch(
  () => detailItem.value?.id,
  () => {
    emitState();
  }
);

defineExpose({
  reload: loadAll,
  setPlatformFilter,
  setCategoryFilter,
  scrollToSoftwareCategory,
  setSearchQuery,
  openDetailById,
  openCreateDialog,
  openCategoryDialog: () => {
    showCategoryDialog.value = true;
  },
});
</script>

<template>
  <div class="flex-1 flex flex-col w-full min-w-0 min-h-screen bg-[#f8f9fa] dark:bg-background text-foreground">
    <!-- 主内容区（与书签首页及各页顶栏标题高度对齐） -->
    <div
      class="flex-1 w-full max-w-[1600px] mx-auto px-4 sm:px-6 pb-8 space-y-6 box-border"
      style="padding-top: calc(0.875rem + env(safe-area-inset-top, 0px));"
    >
      <!-- 侧边栏搜索结果提示条 -->
      <div
        v-if="searchQuery.trim()"
        class="flex items-center justify-between gap-2 pb-2 border-b border-border/60 text-xs text-muted-foreground"
      >
        <span>
          搜索「<strong class="text-foreground font-medium">{{ searchQuery.trim() }}</strong>」共找到
          <strong class="text-foreground font-mono">{{ filteredItems.length }}</strong> 个软件
        </span>
        <Button variant="ghost" size="sm" class="h-6 px-2 text-xs cursor-pointer" @click="searchQuery = ''">
          清除搜索
        </Button>
      </div>

      <!-- 加载中 -->
      <div v-if="loading && items.length === 0" class="py-24 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="size-6 animate-spin mb-2 text-primary" />
        <span class="text-xs">正在加载软件推荐...</span>
      </div>

      <!-- 空态 -->
      <div v-else-if="filteredItems.length === 0" class="py-24 flex flex-col items-center justify-center text-center text-muted-foreground">
        <AppWindow class="size-10 mb-3 stroke-[1.4] text-muted-foreground/45" />
        <p class="text-sm font-medium text-foreground/80 m-0 mb-1">
          {{ items.length === 0 ? '暂无软件推荐' : '当前条件下没有匹配的软件' }}
        </p>
        <p class="text-xs text-muted-foreground m-0 mb-4">
          {{ authStore.isLoggedIn ? '点击侧边栏「+」或下方按钮添加 PC、安卓或 iOS 软件，支持 AI 生成介绍与自动分类。' : '管理员暂未公开该平台下的软件推荐。' }}
        </p>
        <Button v-if="authStore.isLoggedIn" size="sm" class="h-8 text-xs gap-1.5 cursor-pointer" @click="openCreateDialog">
          <Plus class="size-3.5" />
          <span>添加软件推荐</span>
        </Button>
      </div>

      <!-- 按一级分类区块展示（与书签首页一致：一级标题 + 二级分类胶囊切换 + 高辨识度卡片） -->
      <div v-else class="space-y-8">
        <section
          v-for="sec in groupedSections"
          :key="sec.key"
          :id="sec.topId ? `software-cat-${sec.topId}` : undefined"
          class="space-y-3.5 scroll-mt-4"
        >
          <div class="flex flex-wrap items-center gap-2.5">
            <div class="flex items-center gap-2 shrink-0">
              <FolderOpen v-if="sec.key === 'uncategorized'" class="size-4 text-primary/80 shrink-0" />
              <component v-else :is="mapIcon(sec.icon)" class="size-4 text-primary/80 shrink-0" />
              <h2 class="text-sm font-semibold text-foreground tracking-tight m-0">{{ sec.name }}</h2>
              <Lock v-if="sec.isPrivate" class="size-3.5 text-amber-500 shrink-0" title="私有分类" />
              <span class="text-[11px] font-mono text-muted-foreground/70">{{ sec.totalCount }}</span>
            </div>

            <!-- 二级子分类胶囊标签（与书签首页一致） -->
            <div v-if="sec.topId && sec.subs.length > 0" class="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                class="h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer border"
                :class="
                  sec.activeSubId === null
                    ? 'bg-foreground text-background border-foreground'
                    : 'bg-background text-muted-foreground border-border hover:text-foreground hover:border-foreground/30'
                "
                @click="selectSectionSubCategory(sec.topId, null)"
              >
                全部
              </button>
              <button
                v-for="sub in sec.subs"
                :key="sub.id"
                type="button"
                class="h-6 px-2.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer border"
                :class="
                  sec.activeSubId === sub.id
                    ? 'bg-foreground text-background border-foreground'
                    : 'bg-background text-muted-foreground border-border hover:text-foreground hover:border-foreground/30'
                "
                @click="selectSectionSubCategory(sec.topId, sub.id)"
              >
                {{ sub.name }}
              </button>
            </div>
          </div>

          <div
            v-if="sec.items.length === 0"
            class="rounded-xl border border-dashed border-border/70 py-8 text-center text-xs text-muted-foreground"
          >
            该子分类下暂无软件推荐
          </div>

          <div
            v-else
            class="software-sortable-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
            :data-section-key="sec.key"
          >
            <article
              v-for="item in sec.items"
              :key="item.id"
              class="group rounded-xl border border-border/80 bg-card hover:border-foreground/30 hover:shadow-md transition-all duration-200 flex flex-col overflow-hidden cursor-pointer"
              @click="!isDraggingCard && (detailItem = item)"
            >
              <!-- 可选首图封面 -->
              <div
                v-if="item.images && item.images.length > 0"
                class="relative h-36 w-full bg-muted/40 overflow-hidden border-b border-border/60"
              >
                <img
                  :src="item.images[0]"
                  :alt="item.name"
                  loading="lazy"
                  class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                />
                <span
                  v-if="item.images.length > 1"
                  class="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-background/85 backdrop-blur text-[10px] font-mono text-foreground border border-border/60"
                >
                  +{{ item.images.length - 1 }} 图
                </span>
              </div>

              <div class="p-4 flex-1 flex flex-col gap-3">
                <!-- 头部：清晰大图标 + 软件名称 + 平台/分类定位 -->
                <div class="flex items-start gap-3">
                  <div class="size-11 rounded-xl border border-border/70 bg-muted/40 flex items-center justify-center shrink-0 overflow-hidden shadow-xs">
                    <img
                      v-if="item.icon && !iconLoadErrors[item.id]"
                      :src="item.icon"
                      :alt="item.name"
                      class="size-7 object-contain"
                      @error="iconLoadErrors[item.id] = true"
                    />
                    <span
                      v-else
                      class="size-full flex items-center justify-center text-base font-semibold text-white"
                      :style="{ backgroundColor: getAvatarColor(item.name) }"
                    >
                      {{ getAvatarChar(item.name) }}
                    </span>
                  </div>

                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <h3 class="text-[15px] font-semibold text-foreground truncate m-0 group-hover:text-primary transition-colors">
                        {{ item.name }}
                      </h3>
                      <Lock v-if="item.is_private === 1" class="size-3.5 text-amber-500 shrink-0" title="仅登录可见" />
                    </div>
                    <div class="flex items-center gap-1.5 flex-wrap mt-1">
                      <span
                        v-for="p in item.platforms"
                        :key="p"
                        class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-muted text-foreground/80"
                      >
                        <Monitor v-if="p === 'pc'" class="size-2.5 opacity-70" />
                        <Smartphone v-else-if="p === 'android'" class="size-2.5 opacity-70" />
                        <Tablet v-else-if="p === 'ios'" class="size-2.5 opacity-70" />
                        <Puzzle v-else class="size-2.5 opacity-70" />
                        <span>{{ PLATFORM_META[p]?.short || p }}</span>
                      </span>
                      <span
                        v-if="item.category_name"
                        class="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] text-muted-foreground border border-border/70"
                      >
                        {{ item.category_name }}
                      </span>
                    </div>
                  </div>
                </div>

                <!-- 核心用途说明：高亮清晰排版，让用户一眼看懂这个软件是干啥的 -->
                <div class="rounded-lg bg-muted/35 border border-border/50 px-3 py-2 flex-1">
                  <p class="text-[12.5px] text-foreground/85 line-clamp-3 leading-relaxed m-0">
                    {{ getCardPurposeText(item) }}
                  </p>
                </div>

                <!-- 底部标签与快捷操作 -->
                <div class="flex items-center justify-between gap-2 pt-1">
                  <div class="flex items-center gap-1 min-w-0 overflow-hidden flex-wrap">
                    <Badge
                      v-for="tag in (item.tags || []).slice(0, 3)"
                      :key="tag"
                      variant="secondary"
                      class="text-[10px] px-1.5 py-0.5 font-normal truncate max-w-[84px]"
                    >
                      #{{ tag }}
                    </Badge>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    <Button
                      v-if="item.url && isSafeHttpUrl(item.url)"
                      variant="outline"
                      size="sm"
                      class="h-7 px-2.5 text-[11px] text-foreground/85 hover:text-foreground cursor-pointer gap-1"
                      @click="openExternal(item.url, $event)"
                    >
                      <span>直达</span>
                      <ExternalLink class="size-3" />
                    </Button>
                    <template v-if="authStore.isLoggedIn">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                        title="编辑"
                        @click.stop="openEditDialog(item)"
                      >
                        <Pencil class="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
                        title="删除"
                        @click.stop="deleteSoftware(item)"
                      >
                        <Trash2 class="size-3.5" />
                      </Button>
                    </template>
                  </div>
                </div>
              </div>
            </article>
          </div>
        </section>
      </div>
    </div>

    <!-- 软件详情弹窗 -->
    <Dialog :open="Boolean(detailItem)" @update:open="(v) => { if (!v) detailItem = null; }">
      <DialogContent v-if="detailItem" class="sm:max-w-[680px] max-h-[88vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader class="px-5 pt-5 pb-3 border-b border-border shrink-0">
          <div class="flex items-start gap-3 pr-6">
            <div class="size-12 rounded-xl border border-border bg-muted/40 flex items-center justify-center shrink-0 overflow-hidden">
              <img
                v-if="detailItem.icon && !iconLoadErrors[detailItem.id]"
                :src="detailItem.icon"
                :alt="detailItem.name"
                class="size-9 object-contain"
              />
              <span
                v-else
                class="size-full flex items-center justify-center text-base font-semibold text-white"
                :style="{ backgroundColor: getAvatarColor(detailItem.name) }"
              >
                {{ getAvatarChar(detailItem.name) }}
              </span>
            </div>
            <div class="min-w-0 flex-1">
              <DialogTitle class="text-base font-semibold flex items-center gap-2">
                <span class="truncate">{{ detailItem.name }}</span>
                <Badge v-if="detailItem.is_private === 1" variant="outline" class="text-[10px] gap-1 text-amber-600 border-amber-500/40">
                  <Lock class="size-2.5" />
                  私有
                </Badge>
              </DialogTitle>
              <DialogDescription class="text-xs mt-1">
                {{ detailItem.summary || '软件推荐详情' }}
              </DialogDescription>
              <div class="flex items-center gap-1.5 flex-wrap mt-2">
                <Badge v-for="p in detailItem.platforms" :key="p" variant="secondary" class="text-[10px] font-medium">
                  {{ PLATFORM_META[p]?.label || p }}
                </Badge>
                <Badge v-if="detailItem.category_name" variant="outline" class="text-[10px]">
                  {{ detailItem.category_name }}
                </Badge>
                <Badge v-for="t in detailItem.tags" :key="t" variant="outline" class="text-[10px] font-normal">
                  #{{ t }}
                </Badge>
              </div>
            </div>
          </div>
        </DialogHeader>

        <ScrollArea class="flex-1 px-5 py-4 max-h-[60vh]">
          <div class="space-y-4">
            <!-- 官网与扩展下载链接 -->
            <div v-if="detailItem.url || (detailItem.links && detailItem.links.length > 0)" class="flex flex-wrap gap-2">
              <Button
                v-if="detailItem.url && isSafeHttpUrl(detailItem.url)"
                size="sm"
                class="h-8 text-xs gap-1.5 cursor-pointer"
                @click="openExternal(detailItem.url)"
              >
                <ExternalLink class="size-3.5" />
                <span>官网 / 主链接</span>
              </Button>
              <Button
                v-for="(lk, idx) in detailItem.links"
                :key="idx"
                variant="outline"
                size="sm"
                class="h-8 text-xs gap-1.5 cursor-pointer"
                @click="openExternal(lk.url)"
              >
                <LinkIcon class="size-3" />
                <span>{{ lk.label }}</span>
              </Button>
            </div>

            <!-- 详细介绍（支持 Markdown 排版） -->
            <div v-if="detailItem.description?.trim()" class="space-y-1.5">
              <div class="text-xs font-semibold text-muted-foreground">详细介绍</div>
              <div
                class="ai-markdown-body text-xs sm:text-sm leading-relaxed rounded-lg border border-border/70 bg-muted/20 p-3.5"
                v-html="renderMarkdown(detailItem.description)"
              />
            </div>

            <!-- 图片截图展示 -->
            <div v-if="detailItem.images && detailItem.images.length > 0" class="space-y-2">
              <div class="text-xs font-semibold text-muted-foreground">界面预览 / 图片介绍</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  v-for="(imgUrl, idx) in detailItem.images"
                  :key="idx"
                  type="button"
                  class="rounded-lg border border-border overflow-hidden bg-muted/30 hover:opacity-95 transition-opacity cursor-zoom-in p-0 text-left"
                  @click="lightboxUrl = imgUrl"
                >
                  <img :src="imgUrl" :alt="`${detailItem.name} 预览 ${idx + 1}`" class="w-full h-44 object-cover block" />
                </button>
              </div>
            </div>
          </div>
        </ScrollArea>

        <DialogFooter class="px-5 py-3 border-t border-border shrink-0 flex items-center justify-between sm:justify-between">
          <div class="flex items-center gap-2">
            <Button
              v-if="authStore.isLoggedIn"
              variant="outline"
              size="sm"
              class="h-8 text-xs gap-1 cursor-pointer"
              @click="openEditDialog(detailItem)"
            >
              <Pencil class="size-3.5" />
              <span>编辑</span>
            </Button>
            <Button
              v-if="authStore.isLoggedIn"
              variant="ghost"
              size="sm"
              class="h-8 text-xs text-destructive hover:text-destructive gap-1 cursor-pointer"
              @click="deleteSoftware(detailItem)"
            >
              <Trash2 class="size-3.5" />
              <span>删除</span>
            </Button>
          </div>
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="detailItem = null">关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 添加 / 编辑软件推荐弹窗 -->
    <Dialog :open="showEditDialog" @update:open="showEditDialog = $event">
      <DialogContent class="sm:max-w-[620px] max-h-[90vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader class="px-5 pt-5 pb-3 border-b border-border shrink-0">
          <DialogTitle>{{ form.id ? '编辑软件推荐' : '添加软件推荐' }}</DialogTitle>
          <DialogDescription>支持多平台勾选（PC / 安卓 / iOS）、公开/私有隔离、多个下载链接与图文介绍</DialogDescription>
        </DialogHeader>

        <ScrollArea class="flex-1 px-5 py-4 max-h-[68vh]">
          <div class="space-y-4 text-xs">
            <!-- AI 智能生成快捷条 -->
            <div class="flex items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2">
              <div class="min-w-0">
                <div class="font-medium text-foreground flex items-center gap-1.5">
                  <Sparkles class="size-3.5 text-primary shrink-0" />
                  <span>AI 智能填写介绍与自动分类</span>
                </div>
                <div class="text-[11px] text-muted-foreground mt-0.5">
                  输入软件名称或官网 URL 后点击右侧按钮，自动生成图文简介、标签、平台并匹配分类
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                class="h-7 px-2.5 text-xs shrink-0 gap-1.5 cursor-pointer"
                :disabled="aiAnalyzing"
                @click="runAiAnalyze"
              >
                <Loader2 v-if="aiAnalyzing" class="size-3.5 animate-spin" />
                <Sparkles v-else class="size-3.5" />
                <span>{{ aiAnalyzing ? 'AI 生成中...' : 'AI 生成介绍' }}</span>
              </Button>
            </div>

            <!-- 名称 + 分类 -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="font-medium text-foreground">软件名称 *</label>
                <Input v-model="form.name" placeholder="例如：Raycast / Clash Verge / Obsidian" class="h-8 text-xs" />
              </div>
              <div class="space-y-1.5">
                <label class="font-medium text-foreground">所属分类</label>
                <Select v-model="form.categoryId">
                  <SelectTrigger class="h-8 text-xs">
                    <SelectValue placeholder="选择分类" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">未分类</SelectItem>
                    <SelectItem v-for="opt in categorySelectOptions" :key="opt.id" :value="String(opt.id)">
                      {{ opt.label }}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <!-- 平台多选 + 公开私有开关 -->
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 px-3 py-2.5">
              <div class="space-y-1">
                <div class="font-medium text-foreground">支持平台 *</div>
                <div class="flex items-center gap-1.5 flex-wrap">
                  <button
                    v-for="p in (['pc', 'ios', 'android', 'extension'] as SoftwarePlatform[])"
                    :key="p"
                    type="button"
                    class="h-7 px-2.5 rounded-md text-xs font-medium border transition-colors cursor-pointer flex items-center gap-1"
                    :class="
                      form.platforms.includes(p)
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-muted-foreground border-border hover:text-foreground'
                    "
                    @click="togglePlatformInForm(p)"
                  >
                    <Monitor v-if="p === 'pc'" class="size-3.5" />
                    <Smartphone v-else-if="p === 'android'" class="size-3.5" />
                    <Tablet v-else-if="p === 'ios'" class="size-3.5" />
                    <Puzzle v-else class="size-3.5" />
                    <span>{{ PLATFORM_META[p].short }}</span>
                  </button>
                </div>
              </div>

              <div class="flex items-center gap-2">
                <Switch :checked="form.isPrivate" @update:checked="(v: boolean) => form.isPrivate = Boolean(v)" />
                <div>
                  <div class="font-medium text-foreground flex items-center gap-1">
                    <Lock class="size-3 text-amber-500" />
                    <span>私有软件</span>
                  </div>
                  <div class="text-[10px] text-muted-foreground">仅管理员登录后可见</div>
                </div>
              </div>
            </div>

            <!-- 主链接 + 图标 -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="font-medium text-foreground">官网 / 主链接 (URL)</label>
                <Input v-model="form.url" placeholder="https://example.com" class="h-8 text-xs" />
              </div>
              <div class="space-y-1.5">
                <label class="font-medium text-foreground">软件图标 (URL 或上传)</label>
                <div class="flex items-center gap-1.5">
                  <Input v-model="form.icon" placeholder="https://... 或点击右侧上传" class="h-8 text-xs flex-1" />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="h-8 px-2.5 text-xs shrink-0 cursor-pointer"
                    :disabled="uploadingIcon"
                    @click="iconInputRef?.click()"
                  >
                    <Loader2 v-if="uploadingIcon" class="size-3.5 animate-spin" />
                    <Upload v-else class="size-3.5" />
                  </Button>
                  <input ref="iconInputRef" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/x-icon" hidden @change="onUploadIconChange" />
                </div>
              </div>
            </div>

            <!-- 扩展下载/商店链接 -->
            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <label class="font-medium text-foreground">更多链接（GitHub / App Store / 网盘等）</label>
                <Button type="button" variant="ghost" size="sm" class="h-6 px-2 text-[11px] cursor-pointer gap-1" @click="addExtraLink">
                  <Plus class="size-3" />
                  <span>添加链接</span>
                </Button>
              </div>
              <div v-if="form.links.length > 0" class="space-y-1.5">
                <div v-for="(lk, idx) in form.links" :key="idx" class="flex items-center gap-1.5">
                  <Input v-model="lk.label" placeholder="名称（如 GitHub）" class="h-8 text-xs w-28 sm:w-36 shrink-0" />
                  <Input v-model="lk.url" placeholder="https://..." class="h-8 text-xs flex-1" />
                  <Button type="button" variant="ghost" size="icon" class="size-8 shrink-0 text-muted-foreground hover:text-destructive cursor-pointer" @click="removeExtraLink(idx)">
                    <X class="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            <!-- 一句话简介 + 标签 -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="font-medium text-foreground">一句话简介</label>
                <Input v-model="form.summary" placeholder="简短亮点，展示在卡片列表上" class="h-8 text-xs" />
              </div>
              <div class="space-y-1.5">
                <label class="font-medium text-foreground">标签（逗号分隔）</label>
                <Input v-model="tagsInput" placeholder="例如：开源, 免费, 跨平台" class="h-8 text-xs" />
              </div>
            </div>

            <!-- 详细图文介绍 -->
            <div class="space-y-1.5">
              <label class="font-medium text-foreground">文字详细介绍（支持 Markdown 语法）</label>
              <Textarea
                v-model="form.description"
                rows="4"
                placeholder="填写推荐理由、使用技巧、配置说明或亮点特性..."
                class="text-xs leading-relaxed"
              />
            </div>

            <!-- 图片介绍（本地上传 + 外部链接） -->
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2">
                <label class="font-medium text-foreground flex items-center gap-1">
                  <ImageIcon class="size-3.5 text-muted-foreground" />
                  <span>图片介绍 / 截图（最多 12 张）</span>
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
                  :disabled="uploadingScreenshot"
                  @click="screenshotInputRef?.click()"
                >
                  <Loader2 v-if="uploadingScreenshot" class="size-3.5 animate-spin" />
                  <Upload v-else class="size-3.5" />
                  <span>上传本地图片</span>
                </Button>
                <input
                  ref="screenshotInputRef"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  hidden
                  @change="onUploadScreenshotsChange"
                />
              </div>

              <div class="flex items-center gap-1.5">
                <Input
                  v-model="newImageUrlInput"
                  placeholder="也可直接粘贴图片 URL（支持图床直链）回车添加..."
                  class="h-8 text-xs flex-1"
                  @keydown.enter.prevent="addImageUrl"
                />
                <Button type="button" variant="outline" size="sm" class="h-8 px-3 text-xs cursor-pointer" @click="addImageUrl">
                  添加
                </Button>
              </div>

              <div v-if="form.images.length > 0" class="grid grid-cols-3 sm:grid-cols-4 gap-2 pt-1">
                <div
                  v-for="(img, idx) in form.images"
                  :key="idx"
                  class="relative group rounded-md overflow-hidden border border-border bg-muted/30 h-20"
                >
                  <img :src="img" class="w-full h-full object-cover" alt="预览图" />
                  <button
                    type="button"
                    class="absolute top-1 right-1 size-5 rounded-full bg-background/90 text-foreground hover:text-destructive flex items-center justify-center shadow cursor-pointer border border-border/60"
                    title="移除图片"
                    @click="removeImage(idx)"
                  >
                    <X class="size-3" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ScrollArea>

        <DialogFooter class="px-5 py-3 border-t border-border shrink-0">
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showEditDialog = false">取消</Button>
          <Button size="sm" class="h-8 text-xs cursor-pointer gap-1.5" :disabled="savingItem" @click="saveSoftware">
            <Loader2 v-if="savingItem" class="size-3.5 animate-spin" />
            <span>{{ form.id ? '保存修改' : '确认添加' }}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 分类管理弹窗 -->
    <Dialog :open="showCategoryDialog" @update:open="showCategoryDialog = $event">
      <DialogContent class="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>软件推荐分类管理</DialogTitle>
          <DialogDescription>支持新增、删除分类以及独立切换分类公开/私有状态（私有分类下软件仅登录可见）</DialogDescription>
        </DialogHeader>

        <div class="space-y-3 py-1">
          <div class="flex items-center gap-2">
            <Input
              v-model="newCatName"
              placeholder="输入新分类名称..."
              class="h-8 text-xs flex-1"
              @keydown.enter="createCategory"
            />
            <label class="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0 cursor-pointer select-none">
              <Switch :checked="newCatPrivate" @update:checked="(v: boolean) => newCatPrivate = Boolean(v)" />
              <span>私有</span>
            </label>
            <Button size="sm" class="h-8 px-3 text-xs cursor-pointer" :disabled="savingCategory" @click="createCategory">
              添加
            </Button>
          </div>

          <ScrollArea class="max-h-72 border border-border rounded-md">
            <div class="divide-y divide-border">
              <div
                v-for="cat in categories"
                :key="cat.id"
                class="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-muted/40"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <component :is="mapIcon(cat.icon || 'AppWindow')" class="size-3.5 text-muted-foreground shrink-0" />
                  <span class="truncate font-medium">{{ cat.name }}</span>
                  <span class="text-[10px] text-muted-foreground font-mono">({{ cat.count ?? 0 }})</span>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    class="h-6 px-2 text-[11px] cursor-pointer"
                    :class="cat.is_private === 1 ? 'text-amber-600' : 'text-muted-foreground'"
                    @click="toggleCategoryPrivate(cat)"
                  >
                    <Lock v-if="cat.is_private === 1" class="size-3 mr-1" />
                    {{ cat.is_private === 1 ? '私有' : '公开' }}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="size-6 text-muted-foreground hover:text-destructive cursor-pointer"
                    title="删除分类"
                    @click="deleteCategory(cat)"
                  >
                    <Trash2 class="size-3.5" />
                  </Button>
                </div>
              </div>
              <div v-if="categories.length === 0" class="py-6 text-center text-xs text-muted-foreground">
                暂无分类
              </div>
            </div>
          </ScrollArea>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showCategoryDialog = false">完成</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 全屏图片灯箱 -->
    <div
      v-if="lightboxUrl"
      class="fixed inset-0 z-[100] bg-background/90 backdrop-blur flex items-center justify-center p-4 cursor-pointer"
      @click="lightboxUrl = null"
    >
      <img :src="lightboxUrl" class="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl" alt="大图预览" />
      <Button
        variant="ghost"
        size="icon"
        class="absolute top-4 right-4 text-muted-foreground hover:text-foreground rounded-full hover:bg-accent cursor-pointer"
        @click="lightboxUrl = null"
      >
        <X class="size-6" />
      </Button>
    </div>
  </div>
</template>
