<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, defineAsyncComponent } from 'vue';
import { imgbedApi, type ImgbedProfile, type ImgbedItem, type ImgbedCategory } from '@/api';

const AdminImgbedTab = defineAsyncComponent(() => import('@/components/AdminImgbedTab.vue'));
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { PluginSubViewHeader } from '@/plugins/sdk';
import { Input } from '@/components/ui/input';
import { compressImageToWebp, type ImageCompressOptions } from '@/utils/image-compress';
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
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Upload,
  Copy,
  Trash2,
  ExternalLink,
  Loader2,
  Image as ImageIcon,
  ImageOff,
  Film,
  Check,
  X,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
} from 'lucide-vue-next';

const siteStore = useSiteStore();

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

const compressCfg = computed<ImageCompressOptions>(() => ({
  enabled: siteStore.imgbedWebpEnabled,
  quality: siteStore.imgbedWebpQuality,
  maxDimension: siteStore.imgbedWebpMaxDimension,
}));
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
const uploadPercent = ref(0);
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
const failedMediaIds = ref<Record<string, boolean>>({});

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

const PAGE_ORIGIN = typeof window !== 'undefined' ? window.location.origin : '';

function resolveFullUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  if (rawUrl.startsWith('/') && PAGE_ORIGIN) {
    return `${PAGE_ORIGIN}${rawUrl}`;
  }
  return rawUrl;
}

function isVideo(item: ImgbedItem): boolean {
  return (item.mime_type || '').startsWith('video/');
}

// 管理员上传统一返回本站域名容灾跳转链接；公共图床上传仅返回渠道独立直链
function getCopyUrl(item: ImgbedItem): string {
  if (item.is_public_upload) {
    return resolveFullUrl(item.url);
  }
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
    replicaAttemptMap.value[item.id] = cur + 1;
  } else {
    failedMediaIds.value[item.id] = true;
  }
}

function retryMedia(item: ImgbedItem) {
  delete failedMediaIds.value[item.id];
  replicaAttemptMap.value[item.id] = 0;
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
  const labels = {
    url: item.is_public_upload ? '渠道直链' : '本站容灾直链',
    markdown: 'Markdown',
    html: 'HTML',
    bbcode: 'BBCode',
  };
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
  showTrashDialog.value = false;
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

let loadProfilesReqSeq = 0;
let loadCategoriesReqSeq = 0;

async function loadProfiles() {
  const seq = ++loadProfilesReqSeq;
  try {
    const { data } = await imgbedApi.getProfiles();
    if (seq !== loadProfilesReqSeq) return;
    profiles.value = data.profiles || [];
  } catch {
  } finally {
    if (seq === loadProfilesReqSeq) profilesLoaded.value = true;
  }
}

async function loadCategories() {
  const seq = ++loadCategoriesReqSeq;
  try {
    const { data } = await imgbedApi.getCategories();
    if (seq !== loadCategoriesReqSeq) return;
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

let loadItemsReqSeq = 0;

async function loadItems() {
  const seq = ++loadItemsReqSeq;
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
    if (seq !== loadItemsReqSeq) return;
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
    if (seq === loadItemsReqSeq) toast.error(err?.response?.data?.error || '加载图片列表失败');
  } finally {
    if (seq === loadItemsReqSeq) loading.value = false;
  }
}

function triggerUpload() {
  if (uploading.value) return;
  if (profilesLoaded.value && enabledProfilesCount.value === 0) {
    toast.warning('当前没有已启用的上传渠道，请前往「系统设置 → 图床设置」启用');
    return;
  }
  fileInputRef.value?.click();
}

async function uploadFiles(fileList: File[] | FileList) {
  const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
  if (!files.length || uploading.value) return;
  if (profilesLoaded.value && enabledProfilesCount.value === 0) {
    toast.warning('当前没有已启用的上传渠道，请前往「系统设置 → 图床设置」启用');
    return;
  }

  uploading.value = true;
  const targetCatId =
    typeof selectedCategoryId.value === 'number'
      ? selectedCategoryId.value
      : null;

  let okCount = 0;
  let last: ImgbedItem | null = null;
  let totalOrigBytes = 0;
  let totalFinalBytes = 0;
  let compressedCount = 0;

  try {
    for (let i = 0; i < files.length; i++) {
      const rawFile = files[i];
      let fileToUpload = rawFile;
      if (compressCfg.value.enabled && rawFile.type.startsWith('image/')) {
        uploadText.value = `正在压缩处理 (${i + 1}/${files.length})...`;
        const res = await compressImageToWebp(rawFile, compressCfg.value);
        fileToUpload = res.file;
        if (res.processed) {
          compressedCount++;
          totalOrigBytes += res.originalBytes;
          totalFinalBytes += res.finalBytes;
        }
      }
      uploadText.value = `正在上传 (${i + 1}/${files.length})...`;
      uploadPercent.value = 0;
      try {
        const { data } = await imgbedApi.upload(fileToUpload, {
          categoryId: targetCatId,
          onProgress: (pct) => {
            uploadPercent.value = pct;
          },
        });
        uploadPercent.value = 100;
        if (data?.item) {
          okCount++;
          last = data.item;
          if (Array.isArray(data.warnings) && data.warnings.length > 0) {
            toast.warning(`部分渠道未同步: ${data.warnings[0]}`);
          }
        }
      } catch (err: any) {
        toast.error(`${rawFile.name}: ${err?.response?.data?.error || '上传失败'}`);
      }
    }

    if (last) {
      const synced = last.replicas?.length || 1;
      let compressHint = '';
      if (compressedCount > 0 && totalOrigBytes > 0) {
        const savedPct = Math.round(((totalOrigBytes - totalFinalBytes) / totalOrigBytes) * 100);
        compressHint = savedPct > 0 ? ` · WebP 压缩节省 ${savedPct}%` : ' · 已转 WebP 并清除 EXIF';
      }
      toast.success(
        okCount > 1
          ? `已上传 ${okCount} 个文件${compressHint}`
          : `上传成功（已同步 ${synced} 个渠道${compressHint}）`
      );
      await Promise.all([loadCategories(), loadItems()]);
      // 自动弹出预览弹窗，方便用户直接复制本站容灾链接或归类
      const refreshed = items.value.find((it) => it.id === last!.id);
      previewItem.value = refreshed || last;
    }
  } finally {
    uploading.value = false;
    uploadText.value = '';
    uploadPercent.value = 0;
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

const previewZoomed = ref(false);
const copiedItemKey = ref('');
let copiedItemTimer: ReturnType<typeof setTimeout> | null = null;

function copyFormatWithFlash(item: ImgbedItem, fmt: 'url' | 'markdown' | 'html' | 'bbcode') {
  copyFormat(item, fmt);
  copiedItemKey.value = `${item.id}:${fmt}`;
  if (copiedItemTimer) clearTimeout(copiedItemTimer);
  copiedItemTimer = setTimeout(() => { copiedItemKey.value = ''; }, 1400);
}

function formatImgSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const previewIndex = computed(() => {
  if (!previewItem.value) return -1;
  return items.value.findIndex((x) => x.id === previewItem.value?.id);
});

function stepPreview(delta: number) {
  if (!previewItem.value || items.value.length <= 1) return;
  const idx = previewIndex.value;
  if (idx < 0) return;
  previewZoomed.value = false;
  const nextIdx = (idx + delta + items.value.length) % items.value.length;
  previewItem.value = items.value[nextIdx];
}

function onKeydown(e: KeyboardEvent) {
  if (!props.active) return;
  if (previewItem.value && !showCatDialog.value) {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag !== 'input' && tag !== 'textarea') {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepPreview(-1);
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepPreview(1);
        return;
      }
    }
  }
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
  const leavingSettings = showImgbedSettings.value;
  showTrashDialog.value = false;
  showImgbedSettings.value = false;
  selectedCategoryId.value = catId;
  exitSelectionMode();
  emitSidebarState();
  if (leavingSettings) {
    Promise.all([loadProfiles(), loadCategories()]).then(() => loadItems());
  } else {
    loadItems();
  }
}

function setSearchQuery(q: string) {
  showTrashDialog.value = false;
  showImgbedSettings.value = false;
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

// 图床回收站与图床配置内嵌视图
const showTrashDialog = ref(false);
const showImgbedSettings = ref(false);
const trashItems = ref<Array<ImgbedItem & { deleted_at?: string }>>([]);
const trashLoading = ref(false);
const trashRetentionDays = ref(siteStore.trashRetentionDays);

function openSettings() {
  exitSelectionMode();
  showTrashDialog.value = false;
  showImgbedSettings.value = true;
}

let trashReqSeq = 0;

async function openTrashDialog() {
  exitSelectionMode();
  showImgbedSettings.value = false;
  showTrashDialog.value = true;
  const seq = ++trashReqSeq;
  trashLoading.value = true;
  try {
    const { data } = await imgbedApi.getTrash();
    if (seq !== trashReqSeq) return;
    trashItems.value = data.items || [];
    if (data.retentionDays) trashRetentionDays.value = data.retentionDays;
  } catch (err: any) {
    if (seq === trashReqSeq) toast.error(err?.response?.data?.error || '获取回收站失败');
  } finally {
    if (seq === trashReqSeq) trashLoading.value = false;
  }
}

function getTrashThumbUrl(item: ImgbedItem): string {
  if (item.provider === 'local' && item.storage_key) {
    return `/api/imgbed/raw/${encodeURIComponent(item.storage_key)}`;
  }
  const localRep = (item.replicas || []).find((r) => r.provider === 'local' && r.storage_key);
  if (localRep) {
    return `/api/imgbed/raw/${encodeURIComponent(localRep.storage_key)}`;
  }
  return item.url || '';
}

async function restoreTrashedItem(id: string) {
  try {
    await imgbedApi.restoreItem(id);
    trashItems.value = trashItems.value.filter((x) => x.id !== id);
    toast.success('图片已恢复');
    await Promise.all([loadCategories(), loadItems()]);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '恢复失败');
  }
}

async function permanentDeleteTrashedItem(id: string) {
  const ok = await confirmDialog({
    title: '彻底删除图片',
    message: '彻底删除后将同步销毁本机与 R2 副本文件且无法恢复，确定继续？',
    confirmText: '彻底删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await imgbedApi.permanentDeleteItem(id);
    trashItems.value = trashItems.value.filter((x) => x.id !== id);
    toast.success('已彻底删除');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '彻底删除失败');
  }
}

async function emptyImgbedTrash() {
  const ok = await confirmDialog({
    title: '清空图床回收站',
    message: '确定清空图床回收站？所有已删图片及其物理副本将永久丢失。',
    confirmText: '清空回收站',
    destructive: true,
  });
  if (!ok) return;
  try {
    await imgbedApi.emptyTrash();
    trashItems.value = [];
    toast.success('图床回收站已清空');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '清空失败');
  }
}

async function handleImgbedSettingsChanged() {
  await Promise.all([loadProfiles(), loadCategories(), loadItems()]);
  emitSidebarState();
}

defineExpose({
  triggerUpload,
  selectCategory,
  setSearchQuery,
  openCreateCategory,
  openTrashDialog,
  openSettings,
  enterSelectionMode: () => {
    showTrashDialog.value = false;
    showImgbedSettings.value = false;
    enterSelectionMode();
  },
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
  loadProfilesReqSeq++;
  loadCategoriesReqSeq++;
  loadItemsReqSeq++;
  trashReqSeq++;
  window.removeEventListener('paste', onPaste);
  window.removeEventListener('keydown', onKeydown);
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  if (copiedItemTimer) {
    clearTimeout(copiedItemTimer);
    copiedItemTimer = null;
  }
});
</script>

<template>
  <div
    class="relative flex-1 flex flex-col min-h-full w-full min-w-0 bg-transparent text-foreground"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <TooltipProvider :delay-duration="200">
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
      class="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none"
    >
      <div class="rounded-2xl border-2 border-dashed border-primary bg-card/95 px-10 py-8 flex flex-col items-center gap-2.5 shadow-lg">
        <Upload class="h-8 w-8 text-primary" />
        <div class="text-sm font-semibold text-foreground">松开鼠标立即上传</div>
        <div class="text-xs text-muted-foreground">
          自动同步至 {{ enabledProfilesCount }} 个已启用渠道
        </div>
      </div>
    </div>

    <!-- 批量多选上下文工具条（常规浏览态无顶栏，操作收归左侧栏） -->
    <div
      v-if="isSelecting && !showTrashDialog && !showImgbedSettings"
      class="px-4 sm:px-6 h-10 flex items-center justify-between gap-2 shrink-0 sticky top-0 z-10 w-full min-w-0 max-w-full border-b"
      :style="{ borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="flex items-center gap-1.5 min-w-0 shrink-0">
        <span class="text-xs font-semibold text-foreground whitespace-nowrap tabular-nums">已选 {{ selectedCount }}</span>
        <Button
          size="sm"
          variant="ghost"
          class="h-8 px-2 text-xs cursor-pointer rounded-lg"
          @click="toggleSelectAll"
        >
          {{ isAllSelected ? '取消全选' : '全选' }}
        </Button>
      </div>

      <div class="flex items-center gap-1 shrink-0 overflow-x-auto scrollbar-none">
        <Select
          v-model="batchMovePlaceholder"
          :disabled="selectedCount === 0 || batchBusy"
          @update:model-value="handleBatchMoveCategory"
        >
          <SelectTrigger class="w-[7rem] sm:w-[8.5rem] h-8 text-xs rounded-lg">
            <SelectValue placeholder="移动分类" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">未分类</SelectItem>
            <SelectItem v-for="c in categories" :key="c.id" :value="String(c.id)">
              {{ c.name }}
            </SelectItem>
          </SelectContent>
        </Select>

        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              size="icon"
              variant="ghost"
              class="size-8 rounded-lg cursor-pointer"
              :disabled="selectedCount === 0 || batchBusy"
              @click="handleBatchCopyUrls"
            >
              <Copy class="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">复制选中链接</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              size="icon"
              variant="ghost"
              class="size-8 rounded-lg text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
              :disabled="selectedCount === 0 || batchBusy"
              @click="handleBatchDelete"
            >
              <Loader2 v-if="batchBusy" class="size-4 animate-spin" />
              <Trash2 v-else class="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">删除选中</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger as-child>
            <Button
              size="icon"
              variant="ghost"
              class="size-8 rounded-lg cursor-pointer"
              @click="exitSelectionMode"
            >
              <X class="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">退出多选 (Esc)</TooltipContent>
        </Tooltip>
      </div>
    </div>

    <div class="flex-1 w-full min-w-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-10 space-y-4 box-border">
      <!-- 图床配置内嵌视图（分类、存储渠道与 WebP 压缩） -->
      <div v-if="showImgbedSettings" class="space-y-4">
        <PluginSubViewHeader title="图床配置" />
        <AdminImgbedTab @changed="handleImgbedSettingsChanged" />
      </div>

      <!-- 图床回收站内嵌视图（避免套娃弹窗） -->
      <div v-else-if="showTrashDialog" class="space-y-3">
        <PluginSubViewHeader
          :title="`图床回收站（保留 ${trashRetentionDays} 天）`"
          :count="trashItems.length"
        >
          <template #actions>
            <Button
              v-if="trashItems.length > 0"
              variant="ghost"
              size="sm"
              class="h-7 px-2.5 text-xs text-destructive hover:text-destructive cursor-pointer shrink-0"
              @click="emptyImgbedTrash"
            >
              清空回收站
            </Button>
          </template>
        </PluginSubViewHeader>

        <div v-if="trashLoading" class="py-16 text-center text-xs text-muted-foreground">
          <Loader2 class="size-5 animate-spin mx-auto mb-2" />
          加载中...
        </div>
        <div v-else-if="trashItems.length === 0" class="py-16 text-center text-xs text-muted-foreground">
          回收站为空
        </div>
        <div v-else class="divide-y divide-border border border-border rounded-xl bg-card overflow-hidden">
          <div
            v-for="item in trashItems"
            :key="item.id"
            class="flex items-center justify-between gap-3 px-3.5 py-2.5"
          >
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <div class="size-10 rounded-md border border-border bg-muted/40 overflow-hidden shrink-0 flex items-center justify-center">
                <img
                  v-if="item.mime_type?.startsWith('image/') && getTrashThumbUrl(item)"
                  :src="getTrashThumbUrl(item)"
                  :alt="item.filename"
                  class="size-full object-cover"
                />
                <ImageIcon v-else class="size-4 text-muted-foreground" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="text-xs font-medium truncate">{{ item.filename }}</div>
                <div class="text-[0.6875rem] text-muted-foreground mt-0.5 truncate">
                  删除于 {{ item.deleted_at }}
                </div>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <Button size="sm" variant="outline" class="h-7 px-2 text-xs cursor-pointer gap-1" @click="restoreTrashedItem(item.id)">
                <RotateCcw class="size-3" />
                恢复
              </Button>
              <Button size="sm" variant="ghost" class="h-7 px-2 text-xs text-destructive hover:text-destructive cursor-pointer" @click="permanentDeleteTrashedItem(item.id)">
                彻底删除
              </Button>
            </div>
          </div>
        </div>
      </div>

      <template v-else>
      <div
        v-if="uploading"
        class="inline-flex flex-col gap-1.5 px-3.5 py-2 rounded-2xl bg-primary/10 text-xs text-primary font-medium min-w-[200px] max-w-xs"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 min-w-0 truncate">
            <Loader2 class="h-3.5 w-3.5 animate-spin shrink-0" />
            <span class="truncate">{{ uploadText }}</span>
          </span>
          <span class="text-[11px] font-mono tabular-nums shrink-0">{{ uploadPercent }}%</span>
        </div>
        <div class="h-1 w-full rounded-full bg-primary/20 overflow-hidden">
          <div
            class="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
            :style="{ width: `${Math.max(4, uploadPercent)}%` }"
          />
        </div>
      </div>

      <!-- 清爽图片网格 -->
      <div v-if="loading && !items.length" class="py-24 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="h-6 w-6 animate-spin mb-2" />
        <span class="text-xs">加载中...</span>
      </div>

      <div v-else-if="!items.length" class="py-28 flex flex-col items-center justify-center text-muted-foreground text-center px-4 gap-3">
        <ImageIcon class="h-9 w-9 stroke-[1.5] opacity-35" />
        <span class="text-xs">
          {{
            searchQuery.trim()
              ? '未找到匹配图片'
              : profilesLoaded && enabledProfilesCount === 0
                ? '暂无已启用上传渠道，请先前往左侧「图床配置」启用'
                : '暂无图片，点击左侧上传按钮、直接拖入页面或 Ctrl+V 粘贴上传'
          }}
        </span>
        <div class="flex items-center gap-2">
          <Button
            v-if="searchQuery.trim()"
            size="sm"
            variant="outline"
            class="h-7 px-3 text-xs cursor-pointer"
            @click="searchQuery = ''"
          >
            清空搜索
          </Button>
          <Button
            v-else-if="profilesLoaded && enabledProfilesCount === 0"
            size="sm"
            class="h-7 px-3 text-xs cursor-pointer"
            @click="openSettings"
          >
            前往图床配置
          </Button>
          <Button
            v-else-if="!profilesLoaded || enabledProfilesCount > 0"
            size="sm"
            class="h-7 px-3 text-xs gap-1 cursor-pointer"
            @click="triggerUpload"
          >
            <Upload class="size-3.5" />
            <span>上传图片</span>
          </Button>
        </div>
      </div>

      <div v-else class="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))] gap-3">
        <div
          v-for="(item, idx) in items"
          :key="item.id"
          class="group rounded-xl border bg-card overflow-hidden flex flex-col transition-all hover:shadow-md hover:-translate-y-0.5 min-w-0"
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
            <div
              v-if="failedMediaIds[item.id]"
              class="flex flex-col items-center justify-center gap-1.5 text-muted-foreground/70 p-3 text-center"
            >
              <ImageOff class="size-6 opacity-70" />
              <span class="text-[11px]">图片加载失败</span>
              <button
                type="button"
                class="px-2 py-0.5 rounded-md bg-foreground/[0.08] hover:bg-foreground/15 text-[10px] text-foreground/85 transition-colors cursor-pointer"
                @click.stop="retryMedia(item)"
              >
                重试
              </button>
            </div>
            <video
              v-else-if="isVideo(item)"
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
              decoding="async"
              class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
              @error="onMediaError(item)"
            />

            <!-- 多选勾选圆钮（悬停显现，进入多选模式后常显；支持 Shift 连选） -->
            <button
              type="button"
              class="absolute top-1.5 right-1.5 h-5 w-5 rounded-full flex items-center justify-center border transition-all cursor-pointer z-10"
              :class="
                selectedIds.has(item.id)
                  ? 'bg-primary border-primary text-primary-foreground opacity-100 shadow-sm'
                  : isSelecting
                    ? 'bg-background/85 border-border text-transparent opacity-100 hover:border-primary'
                    : 'bg-background/80 border-border/80 text-transparent opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:border-primary'
              "
              :title="selectedIds.has(item.id) ? '取消选中' : '选中（支持 Shift 连选）'"
              :aria-label="selectedIds.has(item.id) ? '取消选中' : '选中图片'"
              @click.stop="toggleSelectItem(item, idx, $event.shiftKey)"
            >
              <Check class="h-3 w-3 stroke-[2.5]" />
            </button>

            <span
              v-if="(item.replicas?.length || 0) > 1"
              class="absolute top-1.5 left-1.5 text-[0.625rem] font-mono tabular-nums px-1.5 py-0.5 rounded bg-background/85 backdrop-blur text-foreground border border-border/60"
              :title="`已同步 ${item.replicas?.length} 个渠道，访问本站链接自动按优先级容灾跳转`"
            >
              {{ item.replicas?.length }} 渠道
            </span>
            <span
              v-if="isVideo(item)"
              class="absolute bottom-1.5 right-1.5 text-[0.625rem] px-1.5 py-0.5 rounded bg-black/70 text-white inline-flex items-center gap-0.5"
            >
              <Film class="h-3 w-3" />
            </span>
          </div>

          <div class="px-2 pt-1.5 pb-2 space-y-1.5 min-w-0">
            <div class="text-[0.6875rem] text-muted-foreground truncate" :title="item.filename">
              {{ item.filename }}
            </div>
            <div class="flex items-center gap-1 min-w-0">
              <Button
                size="sm"
                variant="secondary"
                aria-label="复制直链"
                class="h-6 px-1.5 text-[0.6875rem] flex-1 min-w-0 active:scale-95 transition-all cursor-pointer gap-1"
                @click="copyFormatWithFlash(item, 'url')"
              >
                <Check v-if="copiedItemKey === `${item.id}:url`" class="h-3 w-3 shrink-0 text-emerald-500" />
                <Copy v-else class="h-3 w-3 shrink-0" />
                <span class="truncate">{{ copiedItemKey === `${item.id}:url` ? '已复制' : '链接' }}</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label="复制 Markdown"
                class="h-6 px-1.5 text-[0.6875rem] flex-1 min-w-0 active:scale-95 transition-all cursor-pointer"
                @click="copyFormatWithFlash(item, 'markdown')"
              >
                {{ copiedItemKey === `${item.id}:markdown` ? '已复制' : 'MD' }}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label="删除图片"
                class="h-6 w-6 p-0 text-muted-foreground hover:text-destructive active:scale-95 transition-all cursor-pointer shrink-0"
                title="删除"
                @click="handleDeleteItem(item)"
              >
                <Trash2 class="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>
      </template>
    </div>

    <!-- 媒体预览、分类调整与统一容灾链接弹窗（上传成功后自动弹出） -->
    <Dialog :open="!!previewItem" @update:open="(v) => { if (!v) { previewItem = null; previewZoomed = false; } }">
      <DialogContent class="sm:max-w-[43.75rem] overflow-hidden">
        <DialogHeader>
          <DialogTitle class="flex items-center justify-between gap-2 pr-7 text-sm">
            <span class="truncate">{{ previewItem?.filename }}</span>
            <div v-if="items.length > 1 && previewIndex >= 0" class="flex items-center gap-1 shrink-0">
              <Button
                size="icon"
                variant="ghost"
                aria-label="上一张"
                title="上一张 (←)"
                class="size-6 rounded-md active:scale-95 transition-all cursor-pointer"
                @click="stepPreview(-1)"
              >
                <ChevronLeft class="size-3.5" />
              </Button>
              <span class="text-[11px] font-mono tabular-nums text-muted-foreground px-1">
                {{ previewIndex + 1 }} / {{ items.length }}
              </span>
              <Button
                size="icon"
                variant="ghost"
                aria-label="下一张"
                title="下一张 (→)"
                class="size-6 rounded-md active:scale-95 transition-all cursor-pointer"
                @click="stepPreview(1)"
              >
                <ChevronRight class="size-3.5" />
              </Button>
            </div>
          </DialogTitle>
          <DialogDescription class="sr-only">预览图片、修改分类或复制本站容灾链接</DialogDescription>
        </DialogHeader>
        <div v-if="previewItem" class="space-y-3 min-w-0">
          <div class="relative max-h-[52vh] overflow-auto rounded-lg bg-muted/40 border border-border flex items-center justify-center p-2">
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
              class="rounded transition-all"
              :class="previewZoomed ? 'max-w-none cursor-zoom-out' : 'max-h-[48vh] max-w-full object-contain cursor-zoom-in'"
              :title="previewZoomed ? '点击还原适应窗口' : '点击放大原图'"
              @click="previewZoomed = !previewZoomed"
              @error="onMediaError(previewItem)"
            />
            <span
              v-if="!isVideo(previewItem)"
              class="pointer-events-none absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/55 text-[10px] text-white/90 backdrop-blur-xs"
            >
              {{ previewZoomed ? '已放大 · 点击还原' : '点击图片放大' }}
            </span>
          </div>

          <div
            v-if="previewItem.size || previewItem.created_at"
            class="flex items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums px-0.5"
          >
            <span>{{ formatImgSize(previewItem.size) || '未知大小' }}</span>
            <span v-if="previewItem.created_at">上传于 {{ String(previewItem.created_at).slice(0, 16) }}</span>
          </div>

          <!-- 本站统一容灾跳转地址展示 -->
          <div class="flex items-center gap-2 rounded-lg border border-border/80 bg-muted/30 px-2.5 py-1.5 min-w-0">
            <span class="text-[0.6875rem] font-mono text-foreground/85 truncate flex-1 min-w-0" :title="getCopyUrl(previewItem)">
              {{ getCopyUrl(previewItem) }}
            </span>
            <Button size="sm" class="h-7 px-2.5 text-xs shrink-0 active:scale-95 transition-all cursor-pointer gap-1" @click="copyFormatWithFlash(previewItem, 'url')">
              <Check v-if="copiedItemKey === `${previewItem.id}:url`" class="h-3 w-3" />
              <Copy v-else class="h-3 w-3" />
              <span>{{ copiedItemKey === `${previewItem.id}:url` ? '已复制' : '复制链接' }}</span>
            </Button>
          </div>

          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap">
              <Button size="sm" variant="outline" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="copyFormatWithFlash(previewItem, 'markdown')">Markdown</Button>
              <Button size="sm" variant="outline" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="copyFormatWithFlash(previewItem, 'html')">HTML</Button>
              <Button size="sm" variant="outline" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="copyFormatWithFlash(previewItem, 'bbcode')">BBCode</Button>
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
            <div class="text-[0.6875rem] font-medium text-muted-foreground">
              已同步渠道（访问上方本站链接时按此优先级自动跳转，失效换下一个）：
            </div>
            <div
              v-for="(rep, rIdx) in previewItem.replicas"
              :key="rep.profile_id + ':' + rIdx"
              class="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-[0.6875rem] min-w-0"
            >
              <div class="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
                <span class="font-mono text-muted-foreground shrink-0">#{{ rIdx + 1 }}</span>
                <span class="font-medium text-foreground shrink-0">{{ rep.profile_name }}</span>
                <span class="font-mono text-muted-foreground truncate">{{ resolveFullUrl(rep.url) }}</span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                class="h-6 px-2 text-[0.6875rem] shrink-0 cursor-pointer"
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
      <DialogContent class="sm:max-w-[23.75rem]">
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
    </TooltipProvider>
  </div>
</template>
