<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { imgbedApi, type ImgbedProfile, type ImgbedItem, type ImgbedCategory } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Upload,
  Copy,
  Trash2,
  ExternalLink,
  Loader2,
  Image as ImageIcon,
  Film,
  Check,
  CheckSquare,
  X,
} from 'lucide-vue-next';

const props = withDefaults(
  defineProps<{
    active?: boolean;
  }>(),
  {
    active: false,
  }
);

const emit = defineEmits<{
  stateChange: [state: {
    categories: ImgbedCategory[];
    total: number;
    uncategorized: number;
    selectedCategoryId: string | number;
  }];
}>();

const profiles = ref<ImgbedProfile[]>([]);
const profilesLoaded = ref(false);
const categories = ref<ImgbedCategory[]>([]);
const totalCount = ref(0);
const uncategorizedCount = ref(0);
const selectedCategoryId = ref<string | number>('all');

const items = ref<ImgbedItem[]>([]);
const searchQuery = ref('');
const loading = ref(false);
const uploading = ref(false);
const uploadText = ref('');
const isDragging = ref(false);
let dragCounter = 0;
const fileInputRef = ref<HTMLInputElement | null>(null);

// 多选批量操作状态
const selectionMode = ref(false);
const selectedIds = ref<Set<string>>(new Set());
const lastClickedIndex = ref<number | null>(null);
const batchBusy = ref(false);
const batchMovePlaceholder = ref('');

// 记录每张图片当前已尝试到的容灾副本索引（优先走本站容灾跳转 /api/imgbed/v/:id，异常时依次回退具体副本）
const replicaAttemptMap = ref<Record<string, number>>({});

const previewItem = ref<ImgbedItem | null>(null);

// 重命名分类弹窗（供侧边栏更多菜单调用）
const showCatDialog = ref(false);
const editingCat = ref<{ id: number; name: string } | null>(null);
const catNameInput = ref('');
const savingCat = ref(false);

const enabledProfilesCount = computed(() => profiles.value.filter((p) => p.enabled !== false).length);

const isSelecting = computed(() => selectionMode.value || selectedIds.value.size > 0);
const selectedCount = computed(() => selectedIds.value.size);
const isAllSelected = computed(
  () => items.value.length > 0 && items.value.every((it) => selectedIds.value.has(it.id))
);

const currentCategoryName = computed(() => {
  if (searchQuery.value.trim()) return '搜索结果';
  if (selectedCategoryId.value === 'all') return '全部图片';
  if (selectedCategoryId.value === 'uncategorized') return '未分类';
  const found = categories.value.find((c) => String(c.id) === String(selectedCategoryId.value));
  return found ? found.name : '全部图片';
});

const previewCategoryValue = computed({
  get: () => (previewItem.value?.category_id != null ? String(previewItem.value.category_id) : 'none'),
  set: (val: string) => {
    if (!previewItem.value) return;
    handleMoveItemCategory(previewItem.value, val === 'none' ? '' : val);
  },
});

function emitSidebarState() {
  emit('stateChange', {
    categories: categories.value,
    total: totalCount.value,
    uncategorized: uncategorizedCount.value,
    selectedCategoryId: selectedCategoryId.value,
  });
}

function resolveFullUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  if (rawUrl.startsWith('/') && typeof window !== 'undefined') {
    return `${window.location.origin}${rawUrl}`;
  }
  return rawUrl;
}

function isVideo(item: ImgbedItem): boolean {
  return (item.mime_type || '').startsWith('video/');
}

// 统一返回本站域名容灾跳转链接（访问时自动按渠道排序跳转，失效自动切下一渠道）
function getCopyUrl(item: ImgbedItem): string {
  return resolveFullUrl(item.failover_url || `/api/imgbed/v/${item.id}`);
}

function getMediaCandidates(item: ImgbedItem): string[] {
  const urls: string[] = [];
  const failover = getCopyUrl(item);
  if (failover) urls.push(failover);
  if (Array.isArray(item.replicas)) {
    for (const r of item.replicas) {
      const full = resolveFullUrl(r.url);
      if (full && !urls.includes(full)) urls.push(full);
    }
  }
  return urls;
}

function getMediaSrc(item: ImgbedItem): string {
  const candidates = getMediaCandidates(item);
  const idx = replicaAttemptMap.value[item.id] || 0;
  return candidates[idx] || candidates[0] || '';
}

function onMediaError(item: ImgbedItem) {
  const candidates = getMediaCandidates(item);
  const cur = replicaAttemptMap.value[item.id] || 0;
  if (cur + 1 < candidates.length) {
    replicaAttemptMap.value = { ...replicaAttemptMap.value, [item.id]: cur + 1 };
  }
}

function formatSnippet(item: ImgbedItem, format: 'url' | 'markdown' | 'html' | 'bbcode'): string {
  const fullUrl = getCopyUrl(item);
  const alt = (item.filename || 'image').replace(/[\[\]()\r\n]/g, '');
  const vid = isVideo(item);
  if (format === 'url') return fullUrl;
  if (format === 'markdown') return vid ? `[${alt}](${fullUrl})` : `![${alt}](${fullUrl})`;
  if (format === 'html') return vid ? `<video src="${fullUrl}" controls></video>` : `<img src="${fullUrl}" alt="${alt}" />`;
  return vid ? `[url]${fullUrl}[/url]` : `[img]${fullUrl}[/img]`;
}

async function copyText(text: string, label = '链接') {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制 ${label}`);
  } catch {
    toast.error('复制失败，请检查剪贴板权限');
  }
}

async function copyFormat(item: ImgbedItem, format: 'url' | 'markdown' | 'html' | 'bbcode') {
  const labels = { url: '本站容灾直链', markdown: 'Markdown', html: 'HTML', bbcode: 'BBCode' };
  await copyText(formatSnippet(item, format), labels[format]);
}

// ==================== 多选批量操作逻辑 ====================

function exitSelectionMode() {
  selectionMode.value = false;
  selectedIds.value = new Set();
  lastClickedIndex.value = null;
  batchMovePlaceholder.value = '';
}

function enterSelectionMode() {
  selectionMode.value = true;
}

function toggleSelectItem(item: ImgbedItem, index: number, shiftKey = false) {
  const next = new Set(selectedIds.value);
  if (shiftKey && lastClickedIndex.value !== null && lastClickedIndex.value !== index) {
    const start = Math.min(lastClickedIndex.value, index);
    const end = Math.max(lastClickedIndex.value, index);
    const shouldSelect = !next.has(item.id);
    for (let i = start; i <= end; i++) {
      const target = items.value[i];
      if (!target) continue;
      if (shouldSelect) next.add(target.id);
      else next.delete(target.id);
    }
  } else {
    if (next.has(item.id)) next.delete(item.id);
    else next.add(item.id);
  }
  selectedIds.value = next;
  lastClickedIndex.value = index;
  if (next.size > 0) {
    selectionMode.value = true;
  }
}

function toggleSelectAll() {
  if (isAllSelected.value) {
    selectedIds.value = new Set();
  } else {
    selectedIds.value = new Set(items.value.map((it) => it.id));
    selectionMode.value = true;
  }
}

function onCardMediaClick(item: ImgbedItem, index: number, e: MouseEvent) {
  if (isSelecting.value) {
    toggleSelectItem(item, index, e.shiftKey);
  } else {
    previewItem.value = item;
  }
}

async function handleBatchCopyUrls() {
  const chosen = items.value.filter((it) => selectedIds.value.has(it.id));
  if (!chosen.length) return;
  const text = chosen.map((it) => getCopyUrl(it)).join('\n');
  await copyText(text, `${chosen.length} 条本站容灾链接`);
}

async function handleBatchMoveCategory(val: string) {
  if (!val || batchBusy.value) return;
  const ids = Array.from(selectedIds.value);
  if (!ids.length) {
    batchMovePlaceholder.value = '';
    return;
  }
  const categoryId = val === 'none' ? null : Number(val);
  batchBusy.value = true;
  try {
    await imgbedApi.batchItems({ action: 'move_category', ids, categoryId });
    toast.success(`已将 ${ids.length} 张图片移至目标分类`);
    exitSelectionMode();
    await Promise.all([loadCategories(), loadItems()]);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '批量修改分类失败');
  } finally {
    batchBusy.value = false;
    batchMovePlaceholder.value = '';
  }
}

async function handleBatchDelete() {
  if (batchBusy.value) return;
  const ids = Array.from(selectedIds.value);
  if (!ids.length) return;
  const ok = await confirmDialog({
    title: '批量删除文件',
    message: `确定永久删除选中的 ${ids.length} 个文件吗？本机与 R2 副本将同步清理，此操作不可撤销。`,
    confirmText: `删除 (${ids.length})`,
    destructive: true,
  });
  if (!ok) return;

  batchBusy.value = true;
  try {
    await imgbedApi.batchItems({ action: 'delete', ids });
    if (previewItem.value && selectedIds.value.has(previewItem.value.id)) {
      previewItem.value = null;
    }
    toast.success(`已删除 ${ids.length} 个文件`);
    exitSelectionMode();
    await Promise.all([loadCategories(), loadItems()]);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '批量删除失败');
  } finally {
    batchBusy.value = false;
  }
}

// ==================== 数据加载与上传 ====================

async function loadProfiles() {
  try {
    const { data } = await imgbedApi.getProfiles();
    profiles.value = data.profiles || [];
  } catch {
  } finally {
    profilesLoaded.value = true;
  }
}

async function loadCategories() {
  try {
    const { data } = await imgbedApi.getCategories();
    categories.value = data.categories || [];
    totalCount.value = data.total || 0;
    uncategorizedCount.value = data.uncategorized || 0;

    // 防止当前选中的分类在系统设置被删除或未分类已清空后停留在失效视图
    if (
      selectedCategoryId.value === 'uncategorized' &&
      uncategorizedCount.value === 0
    ) {
      selectedCategoryId.value = 'all';
    } else if (
      typeof selectedCategoryId.value === 'number' &&
      !categories.value.some((c) => c.id === selectedCategoryId.value)
    ) {
      selectedCategoryId.value = 'all';
    }
    emitSidebarState();
  } catch {}
}

async function loadItems() {
  loading.value = true;
  try {
    const params: { categoryId?: string | number; search?: string; limit: number } = { limit: 120 };
    if (selectedCategoryId.value !== 'all') {
      params.categoryId = selectedCategoryId.value;
    }
    if (searchQuery.value.trim()) {
      params.search = searchQuery.value.trim();
    }
    const { data } = await imgbedApi.getItems(params);
    items.value = data.items || [];
    replicaAttemptMap.value = {};
    // 清理不在当前可见列表中的选中项，避免误操作隐藏图片
    if (selectedIds.value.size > 0) {
      const visibleSet = new Set(items.value.map((it) => it.id));
      const pruned = new Set(Array.from(selectedIds.value).filter((id) => visibleSet.has(id)));
      selectedIds.value = pruned;
      if (pruned.size === 0 && !items.value.length) {
        selectionMode.value = false;
      }
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载图片列表失败');
  } finally {
    loading.value = false;
  }
}

function triggerUpload() {
  if (uploading.value) return;
  if (profilesLoaded.value && enabledProfilesCount.value === 0) {
    toast.warning('当前没有已启用的上传渠道，请前往「系统设置 → 图床渠道」启用');
    return;
  }
  fileInputRef.value?.click();
}

async function uploadFiles(fileList: File[] | FileList) {
  const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
  if (!files.length || uploading.value) return;
  if (profilesLoaded.value && enabledProfilesCount.value === 0) {
    toast.warning('当前没有已启用的上传渠道，请前往「系统设置 → 图床渠道」启用');
    return;
  }

  uploading.value = true;
  const targetCatId =
    typeof selectedCategoryId.value === 'number'
      ? selectedCategoryId.value
      : null;

  let okCount = 0;
  let last: ImgbedItem | null = null;

  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      uploadText.value = `正在上传 (${i + 1}/${files.length})...`;
      try {
        const { data } = await imgbedApi.upload(f, { categoryId: targetCatId });
        if (data?.item) {
          okCount++;
          last = data.item;
          if (Array.isArray(data.warnings) && data.warnings.length > 0) {
            toast.warning(`部分渠道未同步: ${data.warnings[0]}`);
          }
        }
      } catch (err: any) {
        toast.error(`${f.name}: ${err?.response?.data?.error || '上传失败'}`);
      }
    }

    if (last) {
      const synced = last.replicas?.length || 1;
      toast.success(okCount > 1 ? `已上传 ${okCount} 个文件` : `上传成功（已同步 ${synced} 个渠道）`);
      await Promise.all([loadCategories(), loadItems()]);
      // 自动弹出预览弹窗，方便用户直接复制本站容灾链接或归类
      const refreshed = items.value.find((it) => it.id === last!.id);
      previewItem.value = refreshed || last;
    }
  } finally {
    uploading.value = false;
    uploadText.value = '';
    if (fileInputRef.value) fileInputRef.value.value = '';
  }
}

function onFileChange(e: Event) {
  const target = e.target as HTMLInputElement;
  if (target.files?.length) uploadFiles(target.files);
}

function onDragEnter(e: DragEvent) {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  dragCounter++;
  isDragging.value = true;
}

function onDragLeave(e: DragEvent) {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) isDragging.value = false;
}

function onDrop(e: DragEvent) {
  dragCounter = 0;
  isDragging.value = false;
  if (e.dataTransfer?.files?.length) {
    uploadFiles(e.dataTransfer.files);
  }
}

function onPaste(e: ClipboardEvent) {
  if (!props.active || showCatDialog.value) return;
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea') return;
  const clipFiles = e.clipboardData?.files;
  if (clipFiles?.length) {
    const media = Array.from(clipFiles).filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (media.length) {
      e.preventDefault();
      uploadFiles(media);
    }
  }
}

function onKeydown(e: KeyboardEvent) {
  if (!props.active) return;
  if (e.key === 'Escape' && isSelecting.value && !previewItem.value && !showCatDialog.value) {
    exitSelectionMode();
  }
}

async function handleDeleteItem(item: ImgbedItem) {
  const ok = await confirmDialog({
    title: '删除文件',
    message: `确定删除「${item.filename}」吗？`,
    confirmText: '删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await imgbedApi.deleteItem(item.id);
    if (previewItem.value?.id === item.id) previewItem.value = null;
    if (selectedIds.value.has(item.id)) {
      const next = new Set(selectedIds.value);
      next.delete(item.id);
      selectedIds.value = next;
    }
    toast.success('已删除');
    await Promise.all([loadCategories(), loadItems()]);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

async function handleMoveItemCategory(item: ImgbedItem, rawVal: string) {
  const categoryId = rawVal ? Number(rawVal) : null;
  try {
    await imgbedApi.updateItem(item.id, { categoryId });
    item.category_id = categoryId;
    toast.success('已更新图片分类');
    await Promise.all([loadCategories(), loadItems()]);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '修改分类失败');
  }
}

// ==================== 供侧边栏调用的操作 ====================

function selectCategory(catId: string | number) {
  selectedCategoryId.value = catId;
  exitSelectionMode();
  emitSidebarState();
  loadItems();
}

function setSearchQuery(q: string) {
  searchQuery.value = q;
}

function openCreateCategory() {
  editingCat.value = null;
  catNameInput.value = '';
  showCatDialog.value = true;
}

function openRenameCategory(cat: { id: number; name: string }) {
  editingCat.value = cat;
  catNameInput.value = cat.name;
  showCatDialog.value = true;
}

async function handleSaveCategory() {
  const name = catNameInput.value.trim();
  if (!name) {
    toast.error('请输入分类名称');
    return;
  }
  savingCat.value = true;
  try {
    if (editingCat.value) {
      await imgbedApi.updateCategory(editingCat.value.id, name);
      toast.success('分类已重命名');
    } else {
      const { data } = await imgbedApi.createCategory(name);
      if (data?.category?.id) selectedCategoryId.value = data.category.id;
      toast.success('分类已创建');
    }
    showCatDialog.value = false;
    await Promise.all([loadCategories(), loadItems()]);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存分类失败');
  } finally {
    savingCat.value = false;
  }
}

async function deleteCategory(cat: { id: number; name: string }) {
  const ok = await confirmDialog({
    title: '删除图片分类',
    message: `确定删除分类「${cat.name}」吗？该分类下的图片将自动移入「未分类」，不会被删除。`,
    confirmText: '确认删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await imgbedApi.deleteCategory(cat.id);
    if (String(selectedCategoryId.value) === String(cat.id)) {
      selectedCategoryId.value = 'all';
    }
    toast.success('分类已删除');
    await Promise.all([loadCategories(), loadItems()]);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除分类失败');
  }
}

defineExpose({
  triggerUpload,
  selectCategory,
  setSearchQuery,
  openCreateCategory,
  openRenameCategory,
  deleteCategory,
  reload: () => Promise.all([loadProfiles(), loadCategories(), loadItems()]),
});

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(searchQuery, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadItems(), 180);
});

watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      loadProfiles();
      loadCategories().then(() => loadItems());
    } else {
      exitSelectionMode();
    }
  }
);

onMounted(() => {
  loadProfiles();
  loadCategories();
  loadItems();
  window.addEventListener('paste', onPaste);
  window.addEventListener('keydown', onKeydown);
});

onUnmounted(() => {
  window.removeEventListener('paste', onPaste);
  window.removeEventListener('keydown', onKeydown);
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <div
    class="relative flex-1 flex flex-col min-h-screen w-full bg-background"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <!-- 隐藏的文件选择器（由侧边栏上传按钮触发） -->
    <input
      ref="fileInputRef"
      type="file"
      class="hidden"
      multiple
      accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/x-icon,video/mp4,video/webm,video/quicktime"
      @change="onFileChange"
    />

    <!-- 全页拖拽上传浮层（仅拖入文件时浮现，平时零占位） -->
    <div
      v-if="isDragging"
      class="fixed inset-0 z-40 bg-background/80 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none"
    >
      <div class="rounded-2xl border-2 border-dashed border-primary bg-card/95 px-10 py-8 flex flex-col items-center gap-2.5 shadow-lg">
        <Upload class="h-8 w-8 text-primary" />
        <div class="text-sm font-semibold text-foreground">松开鼠标立即上传</div>
        <div class="text-xs text-muted-foreground">
          自动同步至 {{ enabledProfilesCount }} 个已启用渠道
        </div>
      </div>
    </div>

    <div
      class="flex-1 w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 pb-10 space-y-4 box-border"
      style="padding-top: max(1.25rem, calc(0.75rem + env(safe-area-inset-top, 0px)));"
    >
      <!-- 顶部栏：平时极简标题 + 多选入口；多选模式下切换为紧凑批量操作栏 -->
      <div v-if="isSelecting" class="flex items-center justify-between gap-2 flex-wrap rounded-xl border border-border bg-card px-3 py-2">
        <div class="flex items-center gap-2">
          <span class="text-xs font-semibold text-foreground">已选 {{ selectedCount }} 项</span>
          <Button
            size="sm"
            variant="ghost"
            class="h-7 px-2 text-xs cursor-pointer"
            @click="toggleSelectAll"
          >
            {{ isAllSelected ? '取消全选' : `全选 (${items.length})` }}
          </Button>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap">
          <Select
            v-model="batchMovePlaceholder"
            :disabled="selectedCount === 0 || batchBusy"
            @update:model-value="handleBatchMoveCategory"
          >
            <SelectTrigger class="w-[132px] h-7 text-xs">
              <SelectValue placeholder="移动到分类..." />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">未分类</SelectItem>
              <SelectItem v-for="c in categories" :key="c.id" :value="String(c.id)">
                {{ c.name }}
              </SelectItem>
            </SelectContent>
          </Select>

          <Button
            size="sm"
            variant="outline"
            class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
            :disabled="selectedCount === 0 || batchBusy"
            @click="handleBatchCopyUrls"
          >
            <Copy class="h-3.5 w-3.5" />
            <span class="hidden sm:inline">复制链接</span>
          </Button>

          <Button
            size="sm"
            variant="destructive"
            class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
            :disabled="selectedCount === 0 || batchBusy"
            @click="handleBatchDelete"
          >
            <Loader2 v-if="batchBusy" class="h-3.5 w-3.5 animate-spin" />
            <Trash2 v-else class="h-3.5 w-3.5" />
            <span>删除</span>
          </Button>

          <Button
            size="sm"
            variant="ghost"
            class="h-7 w-7 p-0 cursor-pointer"
            title="退出多选 (Esc)"
            @click="exitSelectionMode"
          >
            <X class="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div v-else class="flex items-center justify-between gap-2 min-h-[28px]">
        <div class="flex items-center gap-2 min-w-0">
          <h1 class="text-sm sm:text-base font-semibold tracking-tight text-foreground m-0 truncate">
            {{ currentCategoryName }}
          </h1>
          <span class="text-[11px] font-mono text-muted-foreground">({{ items.length }})</span>
        </div>

        <div class="flex items-center gap-2">
          <div
            v-if="uploading"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-muted text-xs text-foreground"
          >
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
            <span>{{ uploadText }}</span>
          </div>
          <Button
            v-if="items.length > 0"
            size="sm"
            variant="ghost"
            class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 cursor-pointer"
            @click="enterSelectionMode"
          >
            <CheckSquare class="h-3.5 w-3.5" />
            <span>多选</span>
          </Button>
        </div>
      </div>

      <!-- 清爽图片网格 -->
      <div v-if="loading && !items.length" class="py-24 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="h-6 w-6 animate-spin mb-2" />
        <span class="text-xs">加载中...</span>
      </div>

      <div v-else-if="!items.length" class="py-28 flex flex-col items-center justify-center text-muted-foreground text-center px-4">
        <ImageIcon class="h-9 w-9 mb-2.5 stroke-[1.5] opacity-35" />
        <span class="text-xs">
          {{
            searchQuery.trim()
              ? '未找到匹配图片'
              : profilesLoaded && enabledProfilesCount === 0
                ? '暂无已启用上传渠道，请先前往「系统设置 → 图床渠道」启用'
                : '暂无图片，点击左侧上传按钮、直接拖入页面或 Ctrl+V 粘贴上传'
          }}
        </span>
      </div>

      <div v-else class="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
        <div
          v-for="(item, idx) in items"
          :key="item.id"
          class="group rounded-xl border bg-card overflow-hidden flex flex-col transition-all min-w-0"
          :class="
            selectedIds.has(item.id)
              ? 'border-primary ring-2 ring-primary/30'
              : 'border-border/80 hover:border-foreground/25'
          "
        >
          <div
            class="relative aspect-[4/3] bg-muted/50 overflow-hidden cursor-pointer flex items-center justify-center select-none"
            :title="item.filename"
            @click="onCardMediaClick(item, idx, $event)"
          >
            <video
              v-if="isVideo(item)"
              :src="getMediaSrc(item)"
              class="h-full w-full object-cover"
              muted
              preload="metadata"
              @error="onMediaError(item)"
            />
            <img
              v-else
              :src="getMediaSrc(item)"
              :alt="item.filename"
              loading="lazy"
              class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
              @error="onMediaError(item)"
            />

            <!-- 多选勾选圆钮（悬停显现，进入多选模式后常显；支持 Shift 连选） -->
            <button
              type="button"
              class="absolute top-1.5 right-1.5 h-5 w-5 rounded-full flex items-center justify-center border transition-all cursor-pointer z-10"
              :class="
                selectedIds.has(item.id)
                  ? 'bg-primary border-primary text-primary-foreground opacity-100 shadow-xs'
                  : isSelecting
                    ? 'bg-background/85 border-border text-transparent opacity-100 hover:border-primary'
                    : 'bg-background/80 border-border/80 text-transparent opacity-0 group-hover:opacity-100 hover:border-primary'
              "
              :title="selectedIds.has(item.id) ? '取消选中' : '选中（支持 Shift 连选）'"
              @click.stop="toggleSelectItem(item, idx, $event.shiftKey)"
            >
              <Check class="h-3 w-3 stroke-[2.5]" />
            </button>

            <span
              v-if="(item.replicas?.length || 0) > 1"
              class="absolute top-1.5 left-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-background/85 backdrop-blur text-foreground border border-border/60"
              :title="`已同步 ${item.replicas?.length} 个渠道，访问本站链接自动按优先级容灾跳转`"
            >
              {{ item.replicas?.length }} 渠道
            </span>
            <span
              v-if="isVideo(item)"
              class="absolute bottom-1.5 right-1.5 text-[10px] px-1.5 py-0.5 rounded bg-black/70 text-white inline-flex items-center gap-0.5"
            >
              <Film class="h-3 w-3" />
            </span>
          </div>

          <div class="px-2 pt-1.5 pb-2 space-y-1.5 min-w-0">
            <div class="text-[11px] text-muted-foreground truncate" :title="item.filename">
              {{ item.filename }}
            </div>
            <div class="flex items-center gap-1 min-w-0">
              <Button
                size="sm"
                variant="secondary"
                class="h-6 px-1.5 text-[11px] flex-1 min-w-0 cursor-pointer gap-1"
                @click="copyFormat(item, 'url')"
              >
                <Copy class="h-3 w-3 shrink-0" />
                <span class="truncate">链接</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                class="h-6 px-1.5 text-[11px] flex-1 min-w-0 cursor-pointer"
                @click="copyFormat(item, 'markdown')"
              >
                MD
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="h-6 w-6 p-0 text-muted-foreground hover:text-destructive cursor-pointer shrink-0"
                title="删除"
                @click="handleDeleteItem(item)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 媒体预览、分类调整与统一容灾链接弹窗（上传成功后自动弹出） -->
    <Dialog :open="!!previewItem" @update:open="(v) => { if (!v) previewItem = null; }">
      <DialogContent class="sm:max-w-[700px] overflow-hidden">
        <DialogHeader>
          <DialogTitle class="truncate pr-6 text-sm">{{ previewItem?.filename }}</DialogTitle>
          <DialogDescription class="sr-only">预览图片、修改分类或复制本站容灾链接</DialogDescription>
        </DialogHeader>
        <div v-if="previewItem" class="space-y-3 min-w-0">
          <div class="max-h-[52vh] overflow-auto rounded-lg bg-muted/40 border border-border flex items-center justify-center p-2">
            <video
              v-if="isVideo(previewItem)"
              :src="getMediaSrc(previewItem)"
              controls
              class="max-h-[48vh] max-w-full rounded"
              @error="onMediaError(previewItem)"
            />
            <img
              v-else
              :src="getMediaSrc(previewItem)"
              :alt="previewItem.filename"
              class="max-h-[48vh] max-w-full object-contain rounded"
              @error="onMediaError(previewItem)"
            />
          </div>

          <!-- 本站统一容灾跳转地址展示 -->
          <div class="flex items-center gap-2 rounded-lg border border-border/80 bg-muted/30 px-2.5 py-1.5 min-w-0">
            <span class="text-[11px] font-mono text-foreground/85 truncate flex-1 min-w-0" :title="getCopyUrl(previewItem)">
              {{ getCopyUrl(previewItem) }}
            </span>
            <Button size="sm" class="h-7 px-2.5 text-xs shrink-0 cursor-pointer gap-1" @click="copyFormat(previewItem, 'url')">
              <Copy class="h-3 w-3" /> 复制链接
            </Button>
          </div>

          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap">
              <Button size="sm" variant="outline" class="h-8 text-xs cursor-pointer" @click="copyFormat(previewItem, 'markdown')">Markdown</Button>
              <Button size="sm" variant="outline" class="h-8 text-xs cursor-pointer" @click="copyFormat(previewItem, 'html')">HTML</Button>
              <Button size="sm" variant="outline" class="h-8 text-xs cursor-pointer" @click="copyFormat(previewItem, 'bbcode')">BBCode</Button>
            </div>

            <div class="flex items-center gap-2">
              <Select v-model="previewCategoryValue">
                <SelectTrigger class="w-[140px] h-8 text-xs">
                  <SelectValue placeholder="选择分类" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">未分类</SelectItem>
                  <SelectItem v-for="c in categories" :key="c.id" :value="String(c.id)">
                    {{ c.name }}
                  </SelectItem>
                </SelectContent>
              </Select>
              <a
                :href="getCopyUrl(previewItem)"
                target="_blank"
                rel="noopener noreferrer"
                class="h-8 w-8 rounded-md border border-border inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                title="新标签打开"
              >
                <ExternalLink class="h-3.5 w-3.5" />
              </a>
            </div>
          </div>

          <!-- 已同步渠道列表（按优先级自动跳转与回退） -->
          <div v-if="previewItem.replicas && previewItem.replicas.length > 0" class="space-y-1.5 pt-2 border-t border-border/60 min-w-0">
            <div class="text-[11px] font-medium text-muted-foreground">
              已同步渠道（访问上方本站链接时按此优先级自动跳转，失效换下一个）：
            </div>
            <div
              v-for="(rep, rIdx) in previewItem.replicas"
              :key="rep.profile_id + ':' + rIdx"
              class="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-[11px] min-w-0"
            >
              <div class="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                <span class="font-mono text-muted-foreground shrink-0">#{{ rIdx + 1 }}</span>
                <span class="font-medium text-foreground shrink-0">{{ rep.profile_name }}</span>
                <span class="font-mono text-muted-foreground truncate">{{ resolveFullUrl(rep.url) }}</span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                class="h-6 px-2 text-[11px] shrink-0 cursor-pointer"
                @click="copyText(resolveFullUrl(rep.url), rep.profile_name)"
              >
                直链
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <!-- 重命名图片分类弹窗（侧边栏快捷操作） -->
    <Dialog v-model:open="showCatDialog">
      <DialogContent class="sm:max-w-[380px]">
        <DialogHeader>
          <DialogTitle>{{ editingCat ? '重命名分类' : '新建图片分类' }}</DialogTitle>
          <DialogDescription class="sr-only">输入图片分类名称</DialogDescription>
        </DialogHeader>
        <div class="py-2">
          <Input
            v-model="catNameInput"
            placeholder="例如：壁纸 / 截图 / 博客配图"
            class="h-9 text-xs"
            @keyup.enter="handleSaveCategory"
          />
        </div>
        <DialogFooter class="gap-2">
          <Button variant="outline" size="sm" class="cursor-pointer" @click="showCatDialog = false">取消</Button>
          <Button size="sm" class="cursor-pointer" :disabled="savingCat" @click="handleSaveCategory">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
