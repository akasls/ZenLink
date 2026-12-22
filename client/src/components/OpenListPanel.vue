<script setup lang="ts">
import { toSafeExternalUrl } from '@/utils/safe-url';
import { ref, computed, watch, onMounted, onUnmounted, defineAsyncComponent } from 'vue';
import {
  openlistApi,
  type OpenListEntry,
  type OpenListFileDetail,
  type OpenListSearchHit,
  type DriveSummaryItem,
  type DriveShareItem,
} from '@/api';

const AdminOpenListTab = defineAsyncComponent(() => import('@/components/AdminOpenListTab.vue'));
import { useAuthStore } from '@/stores/auth';
import { useLazyMarkdown } from '@/composables/useLazyMarkdown';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { PluginSubViewHeader } from '@/plugins/sdk';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  HardDrive,
  Folder,
  FolderPlus,
  File,
  FileText,
  FileCode,
  FileArchive,
  Image as ImageIcon,
  Film,
  Music,
  Upload,
  LayoutGrid,
  List,
  ChevronLeft,
  ChevronRight,
  Download,
  Copy,
  Share2,
  Link2,
  X,
  Pencil,
  Trash2,
  MoreHorizontal,
  Loader2,
  Lock,
  Settings,
  Eye,
  EyeOff,
  ArrowUpDown,
  FileSpreadsheet,
  ZoomIn,
  ZoomOut,
  Check,
  RefreshCw,
  Code,
} from 'lucide-vue-next';

export type DriveTypeFilter = 'all' | 'folder' | 'image' | 'video' | 'audio' | 'doc';

const props = withDefaults(
  defineProps<{
    active?: boolean;
  }>(),
  {
    active: false,
  }
);

const emit = defineEmits<{
  openSettings: [];
  stateChange: [state: {
    configured: boolean;
    path: string;
    activeMountPath: string;
    total: number;
    provider: string;
    canUpload: boolean;
    drives: DriveSummaryItem[];
  }];
}>();

const authStore = useAuthStore();

const configured = ref(true);
const currentPath = ref('/');
const drives = ref<DriveSummaryItem[]>([]);
const showDriveSettings = ref(false);

function openDriveSettings() {
  showShareManagerView.value = false;
  showDriveSettings.value = true;
}
const entries = ref<OpenListEntry[]>([]);
const total = ref(0);
const page = ref(1);
const perPage = 60;
const canWrite = ref(false);
const canUpload = ref(false);
const canDownload = ref(true);
const providerName = ref('');
const loading = ref(false);
const loadError = ref('');
const imageZoomed = ref(false);

// 视图与排序偏好
const viewMode = ref<'list' | 'grid'>((() => {
  try {
    return localStorage.getItem('zenlink_drive_view') === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
})());
const sortBy = ref<'name' | 'size' | 'modified'>('name');
const sortAsc = ref(true);
const typeFilter = ref<DriveTypeFilter>('all');

watch(viewMode, (v) => {
  try {
    localStorage.setItem('zenlink_drive_view', v);
  } catch {}
});

// 目录搜索状态
const searchInput = ref('');
const activeSearchKeyword = ref('');
const searchHits = ref<OpenListSearchHit[]>([]);
const searching = ref(false);

// 目录密码缓存（仅内存）
const folderPasswords = ref<Record<string, string>>({});
const showPasswordDialog = ref(false);
const showFolderPwd = ref(false);
const passwordTargetPath = ref('/');
const passwordInput = ref('');

// 拖拽上传状态
const isDragging = ref(false);
let dragCounter = 0;
const uploading = ref(false);
const uploadStatusText = ref('');
const uploadPercent = ref(0);
const fileInputRef = ref<HTMLInputElement | null>(null);

// 新建文件夹 & 重命名弹窗
const showMkdirDialog = ref(false);
const mkdirName = ref('');
const creatingDir = ref(false);

const showRenameDialog = ref(false);
const renameTarget = ref<{ path: string; oldName: string } | null>(null);
const renameInput = ref('');
const renaming = ref(false);

// 文件预览弹窗
const showPreviewDialog = ref(false);
const previewLoading = ref(false);
const previewPath = ref('');
const previewFile = ref<OpenListFileDetail | null>(null);
const previewTextContent = ref('');
const previewTextLoading = ref(false);
const previewTextTruncated = ref(false);
const previewTextError = ref('');
const previewMarkdownRaw = ref(false);

// 文件 / 文件夹分享弹窗（创建单文件分享用弹窗；侧边栏分享管理在右侧内嵌展示）
const showShareDialog = ref(false);
const showShareManagerView = ref(false);
const shareTarget = ref<{ path: string; name: string; isDir: boolean } | null>(null);
const sharePassword = ref('');
const shareExpiresHours = ref<number>(0);
const creatingShare = ref(false);
const createdShare = ref<DriveShareItem | null>(null);
const driveShares = ref<DriveShareItem[]>([]);
const loadingShares = ref(false);

async function loadDriveShares() {
  if (!authStore.isLoggedIn) return;
  loadingShares.value = true;
  try {
    const { data } = await openlistApi.listShares();
    driveShares.value = data.shares || [];
  } catch {
  } finally {
    loadingShares.value = false;
  }
}

function openShareDialogFor(target: { path: string; name: string; isDir: boolean } | null) {
  shareTarget.value = target;
  sharePassword.value = '';
  shareExpiresHours.value = 0;
  createdShare.value = null;
  if (!target) {
    showShareDialog.value = false;
    showShareManagerView.value = true;
  } else {
    showShareManagerView.value = false;
    showShareDialog.value = true;
  }
  loadDriveShares();
}

function openShareCurrentFolder() {
  if (currentPath.value === '/') {
    openShareDialogFor(null);
    return;
  }
  const lastCrumb = breadcrumbs.value[breadcrumbs.value.length - 1];
  openShareDialogFor({
    path: currentPath.value,
    name: lastCrumb?.label || currentPath.value,
    isDir: true,
  });
}

async function handleCreateShare() {
  if (!shareTarget.value) return;
  creatingShare.value = true;
  try {
    const { data } = await openlistApi.createShare({
      path: shareTarget.value.path,
      password: sharePassword.value.trim(),
      expires_in_hours: shareExpiresHours.value,
    });
    createdShare.value = data.share;
    driveShares.value = [data.share, ...driveShares.value.filter((s) => s.id !== data.share.id)];
    toast.success('分享链接已创建');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '创建分享失败');
  } finally {
    creatingShare.value = false;
  }
}

async function handleDeleteShare(item: DriveShareItem) {
  try {
    await openlistApi.deleteShare(item.id);
    driveShares.value = driveShares.value.filter((s) => s.id !== item.id);
    if (createdShare.value?.id === item.id) createdShare.value = null;
    toast.success('已取消分享');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '取消分享失败');
  }
}

function toFullShareUrl(path: string): string {
  if (typeof window === 'undefined') return path;
  return `${window.location.origin}${path}`;
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz']);
const CODE_EXTS = new Set([
  'js', 'ts', 'tsx', 'jsx', 'vue', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'cs', 'php', 'rb', 'sh', 'bash', 'zsh',
  'ps1', 'sql', 'json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'env', 'xml', 'html', 'css', 'scss', 'dockerfile',
]);
const TEXT_EXTS = new Set(['txt', 'log', 'csv', 'md', 'markdown', 'mdx', ...CODE_EXTS]);

function getFileExt(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

function classifyEntry(entry: { name: string; is_dir: boolean; type?: number }): DriveTypeFilter {
  if (entry.is_dir) return 'folder';
  const ext = getFileExt(entry.name);
  if (IMAGE_EXTS.has(ext) || entry.type === 5) return 'image';
  if (VIDEO_EXTS.has(ext) || entry.type === 2) return 'video';
  if (AUDIO_EXTS.has(ext) || entry.type === 3) return 'audio';
  if (TEXT_EXTS.has(ext) || ext === 'pdf' || ext === 'doc' || ext === 'docx' || ext === 'xls' || ext === 'xlsx' || ext === 'ppt' || ext === 'pptx' || entry.type === 4) {
    return 'doc';
  }
  return 'all';
}

function isPreviewableText(name: string): boolean {
  const ext = getFileExt(name);
  const lower = name.toLowerCase();
  return TEXT_EXTS.has(ext) || lower === 'dockerfile' || lower === 'makefile' || lower === 'license' || lower === 'readme';
}

function isMarkdownFile(name: string): boolean {
  const ext = getFileExt(name);
  return ext === 'md' || ext === 'markdown' || ext === 'mdx';
}

function getFileIcon(entry: { name: string; is_dir: boolean; type?: number }) {
  if (entry.is_dir) return Folder;
  const ext = getFileExt(entry.name);
  if (IMAGE_EXTS.has(ext) || entry.type === 5) return ImageIcon;
  if (VIDEO_EXTS.has(ext) || entry.type === 2) return Film;
  if (AUDIO_EXTS.has(ext) || entry.type === 3) return Music;
  if (ARCHIVE_EXTS.has(ext)) return FileArchive;
  if (CODE_EXTS.has(ext)) return FileCode;
  if (ext === 'xls' || ext === 'xlsx' || ext === 'csv') return FileSpreadsheet;
  if (isMarkdownFile(entry.name) || ext === 'txt' || ext === 'pdf' || ext === 'doc' || ext === 'docx') return FileText;
  return File;
}

function getFileIconColor(entry: { name: string; is_dir: boolean; type?: number }): string {
  if (entry.is_dir) return 'text-amber-500';
  const ext = getFileExt(entry.name);
  if (IMAGE_EXTS.has(ext) || entry.type === 5) return 'text-emerald-500';
  if (VIDEO_EXTS.has(ext) || entry.type === 2) return 'text-violet-500';
  if (AUDIO_EXTS.has(ext) || entry.type === 3) return 'text-pink-500';
  if (ARCHIVE_EXTS.has(ext)) return 'text-orange-500';
  if (CODE_EXTS.has(ext)) return 'text-sky-500';
  return 'text-muted-foreground';
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let idx = 0;
  while (v >= 1024 && idx < units.length - 1) {
    v /= 1024;
    idx++;
  }
  return `${v >= 100 || idx === 0 ? Math.round(v) : v.toFixed(1)} ${units[idx]}`;
}

function formatDate(raw: string): string {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function joinPath(dir: string, name: string): string {
  const base = dir === '/' ? '' : dir.replace(/\/+$/, '');
  return `${base}/${name}`;
}

const activeMountPath = computed(() => {
  const segs = currentPath.value.split('/').filter(Boolean);
  return segs.length > 0 ? `/${segs[0]}` : '';
});

function getEntryThumbUrl(entry: OpenListEntry): string {
  if (entry.is_dir) return '';
  if (entry.thumb) return entry.thumb;
  if (!canDownload.value) return '';
  const ext = getFileExt(entry.name);
  if (IMAGE_EXTS.has(ext) && ext !== 'svg') {
    return `/api/openlist/stream?path=${encodeURIComponent(joinPath(currentPath.value, entry.name))}`;
  }
  return '';
}

const breadcrumbs = computed(() => {
  const parts = currentPath.value.split('/').filter(Boolean);
  const crumbs: Array<{ label: string; path: string }> = [];
  if (parts.length === 0) {
    return [{ label: '全部网盘', path: '/' }];
  }
  let acc = '';
  for (let i = 0; i < parts.length; i++) {
    acc += '/' + parts[i];
    if (i === 0) {
      const matched = drives.value.find((d) => d.mount_path === acc);
      crumbs.push({ label: matched?.name || parts[i], path: acc });
    } else {
      crumbs.push({ label: parts[i], path: acc });
    }
  }
  return crumbs;
});

const displayEntries = computed(() => {
  const filtered =
    typeFilter.value === 'all'
      ? entries.value
      : entries.value.filter((item) => classifyEntry(item) === typeFilter.value);

  const dirFactor = sortAsc.value ? 1 : -1;
  return [...filtered].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    if (sortBy.value === 'size') {
      return (a.size - b.size) * dirFactor;
    }
    if (sortBy.value === 'modified') {
      return a.modified.localeCompare(b.modified) * dirFactor;
    }
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }) * dirFactor;
  });
});

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / perPage)));

const {
  html: renderedPreviewMarkdownHtml,
  onCodeCopyClick: handleCodeCopyClick,
} = useLazyMarkdown(() => {
  if (!previewFile.value || !isMarkdownFile(previewFile.value.name) || previewMarkdownRaw.value) {
    return '';
  }
  return previewTextContent.value;
});

function emitSidebarState() {
  emit('stateChange', {
    configured: configured.value,
    path: currentPath.value,
    activeMountPath: activeMountPath.value,
    total: total.value,
    provider: providerName.value,
    canUpload: Boolean(canUpload.value && configured.value && currentPath.value !== '/'),
    drives: drives.value,
  });
}

function getEffectivePassword(path: string): string {
  if (folderPasswords.value[path]) return folderPasswords.value[path];
  // 向上查找父目录已输入的密码
  let cur = path;
  while (cur && cur !== '/') {
    const idx = cur.lastIndexOf('/');
    cur = idx > 0 ? cur.slice(0, idx) : '/';
    if (folderPasswords.value[cur]) return folderPasswords.value[cur];
  }
  return '';
}

let loadDirReqSeq = 0;

async function loadDirectory(targetPath = currentPath.value, targetPage = 1, forceRefresh = false) {
  const seq = ++loadDirReqSeq;
  loading.value = true;
  loadError.value = '';
  activeSearchKeyword.value = '';
  searchHits.value = [];
  try {
    const { data } = await openlistApi.list({
      path: targetPath,
      password: getEffectivePassword(targetPath),
      page: targetPage,
      per_page: perPage,
      refresh: forceRefresh,
    });
    if (seq !== loadDirReqSeq) return;
    configured.value = data.configured;
    currentPath.value = data.path || '/';
    entries.value = data.content || [];
    total.value = Number(data.total || 0);
    page.value = targetPage;
    canWrite.value = Boolean(data.write && authStore.isLoggedIn);
    canUpload.value = Boolean(data.can_upload ?? (data.write && authStore.isLoggedIn));
    canDownload.value = data.can_download !== false;
    providerName.value = data.provider || '';
    if (Array.isArray(data.drives)) {
      drives.value = data.drives;
    }
    emitSidebarState();
  } catch (err: any) {
    if (seq !== loadDirReqSeq) return;
    const respData = err?.response?.data;
    if (err?.response?.status === 403 && respData?.need_password) {
      passwordTargetPath.value = targetPath;
      passwordInput.value = '';
      showPasswordDialog.value = true;
    } else {
      loadError.value = respData?.error || err?.message || '读取目录失败';
    }
  } finally {
    if (seq === loadDirReqSeq) loading.value = false;
  }
}

async function submitFolderPassword() {
  const pwd = passwordInput.value.trim();
  if (!pwd) {
    toast.warning('请输入目录访问密码');
    return;
  }
  folderPasswords.value[passwordTargetPath.value] = pwd;
  showPasswordDialog.value = false;
  await loadDirectory(passwordTargetPath.value, 1, false);
}

function navigateTo(path: string) {
  const leavingSettings = showDriveSettings.value;
  showShareManagerView.value = false;
  showDriveSettings.value = false;
  typeFilter.value = 'all';
  loadDirectory(path, 1, leavingSettings);
}

let searchDirReqSeq = 0;

async function handleSearch() {
  const kw = searchInput.value.trim();
  if (!kw) {
    searchDirReqSeq++;
    clearSearch();
    return;
  }
  const seq = ++searchDirReqSeq;
  searching.value = true;
  activeSearchKeyword.value = kw;
  loadError.value = '';
  try {
    const { data } = await openlistApi.search({
      parent: currentPath.value,
      keywords: kw,
      page: 1,
      per_page: 80,
      password: getEffectivePassword(currentPath.value),
    });
    if (seq !== searchDirReqSeq) return;
    searchHits.value = data.content || [];
  } catch (err: any) {
    if (seq === searchDirReqSeq) {
      toast.error(err?.response?.data?.error || '搜索失败（请确认 OpenList 已建立索引）');
    }
  } finally {
    if (seq === searchDirReqSeq) searching.value = false;
  }
}

function clearSearch() {
  searchInput.value = '';
  activeSearchKeyword.value = '';
  searchHits.value = [];
}

let previewReqSeq = 0;

const previewableFiles = computed(() =>
  displayEntries.value.filter((item) => !item.is_dir)
);

const previewIndex = computed(() => {
  if (!previewPath.value) return -1;
  return previewableFiles.value.findIndex(
    (item) => joinPath(currentPath.value, item.name) === previewPath.value
  );
});

const canStepPreview = computed(
  () => previewIndex.value >= 0 && previewableFiles.value.length > 1
);

function stepPreview(delta: 1 | -1) {
  const list = previewableFiles.value;
  if (list.length <= 1 || previewIndex.value < 0) return;
  const nextIdx = (previewIndex.value + delta + list.length) % list.length;
  const target = list[nextIdx];
  if (target) {
    void openFilePreview(joinPath(currentPath.value, target.name));
  }
}

async function openFilePreview(fullPath: string) {
  if (!canDownload.value && !authStore.isLoggedIn) {
    toast.warning('该网盘未开放访客下载与预览权限');
    return;
  }
  const reqId = ++previewReqSeq;
  previewPath.value = fullPath;
  previewFile.value = null;
  previewTextContent.value = '';
  previewTextError.value = '';
  previewTextTruncated.value = false;
  previewMarkdownRaw.value = false;
  imageZoomed.value = false;
  showPreviewDialog.value = true;
  previewLoading.value = true;

  try {
    const { data } = await openlistApi.getFile({
      path: fullPath,
      password: getEffectivePassword(fullPath),
    });
    if (reqId !== previewReqSeq) return;
    previewFile.value = data.file;
    if (data.file && !data.file.is_dir && isPreviewableText(data.file.name) && data.file.size <= 2 * 1024 * 1024) {
      previewTextLoading.value = true;
      try {
        const textRes = await openlistApi.previewText({
          path: fullPath,
          password: getEffectivePassword(fullPath),
        });
        if (reqId !== previewReqSeq) return;
        previewTextContent.value = textRes.data.content || '';
        previewTextTruncated.value = Boolean(textRes.data.truncated);
      } catch (tErr: any) {
        if (reqId !== previewReqSeq) return;
        previewTextError.value = tErr?.response?.data?.error || '文本预览加载失败';
      } finally {
        if (reqId === previewReqSeq) previewTextLoading.value = false;
      }
    }
  } catch (err: any) {
    if (reqId !== previewReqSeq) return;
    toast.error(err?.response?.data?.error || '获取文件详情失败');
    showPreviewDialog.value = false;
  } finally {
    if (reqId === previewReqSeq) previewLoading.value = false;
  }
}

function handleEntryClick(entry: OpenListEntry) {
  const fullPath = joinPath(currentPath.value, entry.name);
  if (entry.is_dir) {
    navigateTo(fullPath);
  } else {
    openFilePreview(fullPath);
  }
}

function handleSearchHitClick(hit: OpenListSearchHit) {
  const fullPath = joinPath(hit.parent || '/', hit.name);
  if (hit.is_dir) {
    clearSearch();
    navigateTo(fullPath);
  } else {
    openFilePreview(fullPath);
  }
}

function resolveAbsoluteFileUrl(rawUrl: string, forceDownload = false): string {
  const safe = toSafeExternalUrl(rawUrl, true);
  if (!safe) return '';
  let full = safe;
  if (safe.startsWith('/') && typeof window !== 'undefined') {
    full = `${window.location.origin}${safe}`;
  }
  if (forceDownload && full.includes('/api/openlist/stream')) {
    return full.includes('?') ? `${full}&dl=1` : `${full}?dl=1`;
  }
  return full;
}

async function copyDirectLinkForEntry(fullPath: string) {
  try {
    const { data } = await openlistApi.getFile({
      path: fullPath,
      password: getEffectivePassword(fullPath),
    });
    if (!data.file?.raw_url) {
      toast.error('该文件无可用直链');
      return;
    }
    await navigator.clipboard.writeText(resolveAbsoluteFileUrl(data.file.raw_url));
    toast.success('已复制文件直链');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '获取直链失败');
  }
}

async function downloadEntry(fullPath: string) {
  try {
    const { data } = await openlistApi.getFile({
      path: fullPath,
      password: getEffectivePassword(fullPath),
    });
    if (!data.file?.raw_url) {
      toast.error('该文件无可用下载链接');
      return;
    }
    const a = document.createElement('a');
    a.href = resolveAbsoluteFileUrl(data.file.raw_url, true);
    a.download = data.file.name || '';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '获取下载链接失败');
  }
}

async function copyText(val: string, label: string) {
  try {
    await navigator.clipboard.writeText(val);
    toast.success(`已复制${label}`);
  } catch {
    toast.error('复制失败，请检查剪贴板权限');
  }
}

// ==================== 管理员文件操作（新建目录 / 重命名 / 删除 / 上传） ====================

function openMkdir() {
  mkdirName.value = '';
  showMkdirDialog.value = true;
}

async function handleCreateDir() {
  const name = mkdirName.value.trim();
  if (!name || /[\\/]/.test(name) || name === '.' || name === '..') {
    toast.warning('请输入合法的文件夹名称');
    return;
  }
  creatingDir.value = true;
  try {
    await openlistApi.mkdir({ path: joinPath(currentPath.value, name) });
    toast.success('文件夹已创建');
    showMkdirDialog.value = false;
    await loadDirectory(currentPath.value, page.value, true);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '创建文件夹失败');
  } finally {
    creatingDir.value = false;
  }
}

function openRename(entry: OpenListEntry) {
  renameTarget.value = { path: joinPath(currentPath.value, entry.name), oldName: entry.name };
  renameInput.value = entry.name;
  showRenameDialog.value = true;
}

async function handleRename() {
  if (!renameTarget.value) return;
  const newName = renameInput.value.trim();
  if (!newName || /[\\/]/.test(newName) || newName === '.' || newName === '..') {
    toast.warning('请输入合法的新名称');
    return;
  }
  if (newName === renameTarget.value.oldName) {
    showRenameDialog.value = false;
    return;
  }
  renaming.value = true;
  try {
    await openlistApi.rename({ path: renameTarget.value.path, name: newName });
    toast.success('重命名成功');
    showRenameDialog.value = false;
    await loadDirectory(currentPath.value, page.value, true);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '重命名失败');
  } finally {
    renaming.value = false;
  }
}

async function handleDeleteEntry(entry: OpenListEntry) {
  const ok = await confirmDialog({
    title: entry.is_dir ? '删除文件夹' : '删除文件',
    message: `确定永久删除「${entry.name}」吗？此操作将直接作用于 OpenList 远端存储，无法撤销。`,
    confirmText: '确认删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await openlistApi.remove({ dir: currentPath.value, names: [entry.name] });
    toast.success('已删除');
    await loadDirectory(currentPath.value, page.value, true);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

function triggerUpload() {
  if (!canUpload.value || currentPath.value === '/') return;
  fileInputRef.value?.click();
}

async function uploadFiles(files: FileList | File[]) {
  if (!canUpload.value || !configured.value || currentPath.value === '/') return;
  const list = Array.from(files || []).filter((f) => f && f.size > 0);
  if (!list.length) return;
  uploading.value = true;
  let okCount = 0;
  let lastErr = '';
  try {
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      uploadStatusText.value = `正在上传 (${i + 1}/${list.length}) ${f.name}`;
      uploadPercent.value = 0;
      if (f.size > 50 * 1024 * 1024) {
        lastErr = `${f.name} 超过单次上传上限 (50MB)`;
        continue;
      }
      try {
        await openlistApi.upload(f, currentPath.value, (pct) => {
          uploadPercent.value = pct;
        });
        uploadPercent.value = 100;
        okCount++;
      } catch (err: any) {
        lastErr = err?.response?.data?.error || `${f.name} 上传失败`;
      }
    }
    if (okCount > 0) {
      toast.success(`已上传 ${okCount} 个文件到当前目录`);
      await loadDirectory(currentPath.value, page.value, true);
    }
    if (lastErr) toast.error(lastErr);
  } finally {
    uploading.value = false;
    uploadStatusText.value = '';
    uploadPercent.value = 0;
  }
}

function onFileInputChange(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    uploadFiles(input.files);
    input.value = '';
  }
}

function onDragEnter(e: DragEvent) {
  if (!canUpload.value || !configured.value || currentPath.value === '/') return;
  e.preventDefault();
  dragCounter++;
  isDragging.value = true;
}

function onDragOver(e: DragEvent) {
  if (!canUpload.value || !configured.value || currentPath.value === '/') return;
  e.preventDefault();
}

function onDragLeave(e: DragEvent) {
  if (!canUpload.value || !configured.value || currentPath.value === '/') return;
  e.preventDefault();
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) isDragging.value = false;
}

function onDrop(e: DragEvent) {
  if (!canUpload.value || !configured.value || currentPath.value === '/') return;
  e.preventDefault();
  dragCounter = 0;
  isDragging.value = false;
  if (e.dataTransfer?.files?.length) {
    uploadFiles(e.dataTransfer.files);
  }
}

function setTypeFilter(filter: DriveTypeFilter) {
  showShareManagerView.value = false;
  showDriveSettings.value = false;
  typeFilter.value = filter;
  emitSidebarState();
}

const previewCategory = computed(() => {
  if (!previewFile.value) return 'other';
  const ext = getFileExt(previewFile.value.name);
  if (IMAGE_EXTS.has(ext) || previewFile.value.type === 5) return 'image';
  if (VIDEO_EXTS.has(ext) || previewFile.value.type === 2) return 'video';
  if (AUDIO_EXTS.has(ext) || previewFile.value.type === 3) return 'audio';
  if (ext === 'pdf') return 'pdf';
  if (isPreviewableText(previewFile.value.name)) return 'text';
  return 'other';
});

// 同目录同类媒体切换（支持图片、音乐、视频连续翻看与切歌）
const previewSiblings = computed(() => {
  const cat = previewCategory.value;
  if (cat !== 'image' && cat !== 'audio' && cat !== 'video') return [];
  return displayEntries.value
    .filter((e) => !e.is_dir && classifyEntry(e) === cat)
    .map((e) => joinPath(currentPath.value, e.name));
});

const previewSiblingIndex = computed(() => previewSiblings.value.indexOf(previewPath.value));

function previewStepSibling(delta: number) {
  const list = previewSiblings.value;
  if (list.length <= 1 || previewSiblingIndex.value < 0) return;
  const nextIdx = (previewSiblingIndex.value + delta + list.length) % list.length;
  openFilePreview(list[nextIdx]);
}

let lastAutoRefreshAt = 0;

async function autoRefreshCurrent(minIntervalMs = 5000) {
  if (!props.active || loading.value || searching.value || activeSearchKeyword.value) return;
  const now = Date.now();
  if (now - lastAutoRefreshAt < minIntervalMs) return;
  lastAutoRefreshAt = now;
  await loadDirectory(currentPath.value, page.value, false);
}

let driveSearchTimer: ReturnType<typeof setTimeout> | null = null;
function setSearchQuery(q: string) {
  showShareManagerView.value = false;
  showDriveSettings.value = false;
  searchInput.value = q;
  if (driveSearchTimer) clearTimeout(driveSearchTimer);
  const trimmed = q.trim();
  if (!trimmed) {
    clearSearch();
    return;
  }
  driveSearchTimer = setTimeout(() => {
    handleSearch();
  }, 260);
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      autoRefreshCurrent(3000);
    }
  }
);

function onWindowFocusRefresh() {
  if (document.visibilityState === 'visible' && props.active) {
    autoRefreshCurrent(25_000);
  }
}

defineExpose({
  reload: () => loadDirectory(currentPath.value, page.value, true),
  navigateTo,
  setTypeFilter,
  setSearchQuery,
  triggerUpload,
  openMkdir,
  openShareManager: () => {
    showDriveSettings.value = false;
    openShareDialogFor(null);
  },
  openSettings: openDriveSettings,
  openTrash: () => toast.info('当前挂载网盘为直连模式，文件删除将直接同步至远端存储'),
});

let panelUnmounted = false;

// ==================== 网盘右键菜单（文件/文件夹 & 空白区域） ====================
const driveCtxMenu = ref<{
  open: boolean;
  x: number;
  y: number;
  entry: OpenListEntry | null;
}>({ open: false, x: 0, y: 0, entry: null });

function openDriveContextMenu(e: MouseEvent, entry: OpenListEntry | null) {
  if (showShareManagerView.value || showDriveSettings.value) return;
  const menuW = 196;
  const menuH = entry ? 240 : 196;
  const x = Math.min(Math.max(8, e.clientX), Math.max(8, window.innerWidth - menuW - 8));
  const y = Math.min(Math.max(8, e.clientY), Math.max(8, window.innerHeight - menuH - 8));
  driveCtxMenu.value = { open: true, x, y, entry };
}

function closeDriveContextMenu() {
  if (driveCtxMenu.value.open) {
    driveCtxMenu.value.open = false;
  }
}

function onDriveCtxKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && driveCtxMenu.value.open) {
    closeDriveContextMenu();
    return;
  }
  if (!props.active || !showPreviewDialog.value || !canStepPreview.value) return;
  const activeEl = document.activeElement as HTMLElement | null;
  const tag = (activeEl?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'video' || tag === 'audio' || activeEl?.isContentEditable) {
    return;
  }
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    stepPreview(-1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    stepPreview(1);
  }
}

onMounted(async () => {
  lastAutoRefreshAt = Date.now();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onWindowFocusRefresh);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('click', closeDriveContextMenu);
    window.addEventListener('keydown', onDriveCtxKeydown);
  }
  await loadDirectory('/', 1, false);
  if (!panelUnmounted && drives.value.length > 0 && currentPath.value === '/') {
    await loadDirectory(drives.value[0].mount_path, 1, false);
  }
});

onUnmounted(() => {
  panelUnmounted = true;
  if (driveSearchTimer) clearTimeout(driveSearchTimer);
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onWindowFocusRefresh);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('click', closeDriveContextMenu);
    window.removeEventListener('keydown', onDriveCtxKeydown);
  }
});
</script>

<template>
  <div
    class="flex-1 flex flex-col min-h-full w-full min-w-0 bg-transparent text-foreground relative"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
    @contextmenu.prevent="openDriveContextMenu($event, null)"
  >
    <!-- 拖拽上传遮罩（管理员或开放访客上传的网盘可用） -->
    <div
      v-if="isDragging && canUpload"
      class="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center pointer-events-none"
    >
      <div class="rounded-2xl border-2 border-dashed border-primary bg-card px-10 py-8 text-center space-y-2 shadow-lg">
        <Upload class="size-8 mx-auto text-primary" />
        <p class="text-sm font-semibold text-foreground m-0">松开即可上传至 {{ currentPath }}</p>
        <p class="text-xs text-muted-foreground m-0">单文件支持最大 50MB</p>
      </div>
    </div>

    <!-- 顶部工具栏（紧凑透明，与全站 OS 窗口玻璃体系统一；分享管理内嵌视图时隐藏） -->
    <header
      v-if="!showShareManagerView && !showDriveSettings"
      class="sticky top-0 z-10 w-full min-w-0 bg-background/70 backdrop-blur-xl border-b border-[var(--zen-glass-border)] px-4 sm:px-6 h-11 flex flex-col justify-center gap-1"
    >
      <div class="flex items-center justify-between gap-2 min-w-0">
        <!-- 左侧：返回上级 + 面包屑导航 -->
        <nav class="flex items-center gap-0.5 sm:gap-1 text-xs min-w-0 flex-1 overflow-x-auto scrollbar-none py-0.5 -ml-1.5">
          <button
            v-if="breadcrumbs.length > 1"
            type="button"
            aria-label="返回上级目录"
            title="返回上级目录"
            class="size-7 rounded-full hover:bg-foreground/[0.07] active:scale-95 text-muted-foreground hover:text-foreground inline-flex items-center justify-center shrink-0 transition-all cursor-pointer mr-0.5"
            @click="navigateTo(breadcrumbs[breadcrumbs.length - 2].path)"
          >
            <ChevronLeft class="size-4" />
          </button>
          <template v-for="(crumb, idx) in breadcrumbs" :key="crumb.path">
            <ChevronRight v-if="idx > 0" class="size-3.5 text-muted-foreground/45 shrink-0" />
            <button
              type="button"
              class="px-2 py-1 rounded-full transition-all active:scale-95 whitespace-nowrap cursor-pointer"
              :class="
                idx === breadcrumbs.length - 1
                  ? 'text-sm text-foreground font-semibold tracking-tight'
                  : 'text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06]'
              "
              @click="navigateTo(crumb.path)"
            >
              {{ crumb.label }}
            </button>
          </template>
        </nav>

        <!-- 右侧：极简统一工具栏 -->
        <div class="flex items-center gap-1 shrink-0">
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button
                size="icon"
                variant="ghost"
                aria-label="排序方式"
                class="size-7 rounded-full text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] active:scale-95 transition-all cursor-pointer"
                title="排序方式"
              >
                <ArrowUpDown class="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="w-32 text-xs">
              <DropdownMenuItem class="cursor-pointer justify-between text-xs" @click="sortBy = 'name'">
                <span>按名称</span>
                <Check v-if="sortBy === 'name'" class="size-3.5 text-primary" />
              </DropdownMenuItem>
              <DropdownMenuItem class="cursor-pointer justify-between text-xs" @click="sortBy = 'size'">
                <span>按大小</span>
                <Check v-if="sortBy === 'size'" class="size-3.5 text-primary" />
              </DropdownMenuItem>
              <DropdownMenuItem class="cursor-pointer justify-between text-xs" @click="sortBy = 'modified'">
                <span>按时间</span>
                <Check v-if="sortBy === 'modified'" class="size-3.5 text-primary" />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem class="cursor-pointer justify-between text-xs" @click="sortAsc = true">
                <span>升序</span>
                <Check v-if="sortAsc" class="size-3.5 text-primary" />
              </DropdownMenuItem>
              <DropdownMenuItem class="cursor-pointer justify-between text-xs" @click="sortAsc = false">
                <span>降序</span>
                <Check v-if="!sortAsc" class="size-3.5 text-primary" />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            size="icon"
            variant="ghost"
            aria-label="刷新当前目录"
            class="size-7 rounded-full text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] active:scale-95 transition-all cursor-pointer"
            title="刷新当前目录"
            :disabled="loading"
            @click="loadDirectory(currentPath, page, true)"
          >
            <RefreshCw class="size-3.5" :class="{ 'animate-spin': loading }" />
          </Button>

          <Button
            size="icon"
            variant="ghost"
            :aria-label="viewMode === 'list' ? '切换网格视图' : '切换列表视图'"
            class="size-7 rounded-full text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] active:scale-95 transition-all cursor-pointer"
            :title="viewMode === 'list' ? '切换网格视图' : '切换列表视图'"
            @click="viewMode = viewMode === 'list' ? 'grid' : 'list'"
          >
            <LayoutGrid v-if="viewMode === 'list'" class="size-3.5" />
            <List v-else class="size-3.5" />
          </Button>

          <button
            v-if="authStore.isLoggedIn && configured && currentPath !== '/'"
            type="button"
            class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] active:scale-95 text-[11px] font-medium text-foreground/85 inline-flex items-center gap-1 transition-all cursor-pointer"
            title="分享当前目录"
            @click="openShareCurrentFolder"
          >
            <Share2 class="size-3" />
            <span class="hidden sm:inline">分享</span>
          </button>

          <button
            v-if="authStore.isLoggedIn && configured && currentPath !== '/'"
            type="button"
            class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] active:scale-95 text-[11px] font-medium text-foreground/85 inline-flex items-center gap-1 transition-all cursor-pointer"
            title="新建文件夹"
            @click="openMkdir"
          >
            <FolderPlus class="size-3" />
            <span class="hidden sm:inline">新建</span>
          </button>

          <Button
            v-if="canUpload && configured && currentPath !== '/'"
            size="icon"
            variant="ghost"
            class="md:hidden size-7 rounded-full text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] cursor-pointer"
            :disabled="uploading"
            title="上传文件"
            @click="triggerUpload"
          >
            <Loader2 v-if="uploading" class="size-3.5 animate-spin text-primary" />
            <Upload v-else class="size-3.5" />
          </Button>
        </div>
      </div>

      <!-- 上传进度条提示 -->
      <div v-if="uploading && uploadStatusText" class="space-y-1 max-w-sm">
        <div class="text-[0.6875rem] text-primary flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 min-w-0 truncate">
            <Loader2 class="size-3 animate-spin shrink-0" />
            <span class="truncate">{{ uploadStatusText }}</span>
          </span>
          <span class="font-mono tabular-nums shrink-0">{{ uploadPercent }}%</span>
        </div>
        <div class="h-1 w-full rounded-full bg-primary/15 overflow-hidden">
          <div
            class="h-full rounded-full bg-primary transition-[width] duration-150 ease-out"
            :style="{ width: `${Math.max(4, uploadPercent)}%` }"
          />
        </div>
      </div>
    </header>

    <input
      ref="fileInputRef"
      type="file"
      multiple
      hidden
      @change="onFileInputChange"
    />

    <!-- 主内容区（与全站统一 px-3.5 sm:px-6 pt-2 pb-10） -->
    <main class="flex-1 w-full min-w-0 px-3.5 sm:px-6 pt-2 pb-10 space-y-4">
      <!-- 网盘挂载配置内嵌视图 -->
      <section v-if="showDriveSettings" class="space-y-4 pt-2">
        <PluginSubViewHeader title="网盘挂载" />
        <AdminOpenListTab />
      </section>

      <!-- 分享管理内嵌视图（避免在插件窗口内二次弹窗） -->
      <section v-else-if="showShareManagerView" class="space-y-3 pt-2">
        <PluginSubViewHeader title="分享管理" :count="driveShares.length">
          <template #actions>
            <Loader2 v-if="loadingShares" class="size-3.5 animate-spin text-muted-foreground shrink-0" />
          </template>
        </PluginSubViewHeader>

        <div v-if="!loadingShares && driveShares.length === 0" class="py-16 text-center text-xs text-muted-foreground">
          <Share2 class="size-8 mx-auto mb-2 opacity-35" />
          <p class="font-medium text-foreground/80 m-0">暂无分享记录</p>
          <p class="text-[0.6875rem] m-0 mt-1">在文件或文件夹操作菜单中点击分享即可生成链接</p>
        </div>

        <div v-else class="space-y-2">
          <div
            v-for="s in driveShares"
            :key="s.id"
            class="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-border/70 bg-card"
          >
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <Folder v-if="s.is_dir" class="size-4 text-amber-500 shrink-0" />
              <File v-else class="size-4 text-muted-foreground shrink-0" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5">
                  <span class="text-xs font-medium text-foreground truncate">{{ s.target_name }}</span>
                  <Lock v-if="s.has_password" class="size-3 text-amber-500 shrink-0" title="已设密码" />
                </div>
                <div class="text-[0.6875rem] font-mono text-muted-foreground truncate">{{ s.share_path }}</div>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <Button
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                title="复制分享页"
                @click="copyText(toFullShareUrl(s.share_path), '分享链接')"
              >
                <Share2 class="size-3.5" />
              </Button>
              <Button
                v-if="s.direct_path"
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                title="复制文件直链"
                @click="copyText(toFullShareUrl(s.direct_path), '文件直链')"
              >
                <Link2 class="size-3.5" />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
                title="取消分享"
                @click="handleDeleteShare(s)"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </section>

      <!-- 未配置状态（极简无框居中，与其他页面风格统一） -->
      <div
        v-else-if="!configured && !loading"
        class="py-24 flex flex-col items-center justify-center text-center space-y-3"
      >
        <HardDrive class="size-10 stroke-[1.5] text-muted-foreground/50" />
        <div class="space-y-1">
          <h2 class="text-sm font-medium text-foreground/85 m-0">尚未挂载网盘</h2>
          <p class="text-xs text-muted-foreground m-0">
            点击下方按钮或右上角「网盘挂载」添加云盘或本地目录即可浏览与管理
          </p>
        </div>
        <Button
          v-if="authStore.isLoggedIn"
          size="sm"
          class="h-8 text-xs gap-1.5 cursor-pointer"
          @click="openDriveSettings"
        >
          <Settings class="size-3.5" />
          <span>前往添加挂载</span>
        </Button>
      </div>

      <!-- 加载状态 -->
      <div v-else-if="loading || searching" class="py-24 flex flex-col items-center justify-center text-muted-foreground gap-2 text-xs">
        <Loader2 class="size-6 animate-spin text-primary" />
        <span>{{ searching ? '正在检索网盘文件...' : '正在读取目录...' }}</span>
      </div>

      <!-- 错误提示 -->
      <div
        v-else-if="loadError"
        class="max-w-lg mx-auto my-14 rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center space-y-3"
      >
        <p class="text-xs text-destructive m-0">{{ loadError }}</p>
        <div class="flex items-center justify-center gap-2">
          <Button size="sm" variant="outline" class="h-7 text-xs cursor-pointer" @click="loadDirectory(currentPath, page, true)">
            重试
          </Button>
          <Button v-if="authStore.isLoggedIn" size="sm" class="h-7 text-xs cursor-pointer" @click="openDriveSettings">
            检查配置
          </Button>
        </div>
      </div>

      <!-- 搜索结果视图 -->
      <section v-else-if="activeSearchKeyword" class="space-y-3">
        <div class="flex items-center justify-between text-xs">
          <div class="flex items-center gap-2">
            <span class="font-medium text-foreground">搜索「{{ activeSearchKeyword }}」</span>
            <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 font-mono tabular-nums">{{ searchHits.length }} 项</Badge>
          </div>
          <Button size="sm" variant="ghost" class="h-7 text-xs cursor-pointer" @click="clearSearch">
            返回当前目录
          </Button>
        </div>

        <div v-if="searchHits.length === 0" class="py-16 text-center text-xs text-muted-foreground">
          未找到匹配文件或文件夹
        </div>

        <div v-else class="rounded-xl border border-border/80 bg-card overflow-hidden divide-y divide-border/50">
          <div
            v-for="(hit, idx) in searchHits"
            :key="`${hit.parent}/${hit.name}-${idx}`"
            class="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-muted/40 transition-colors cursor-pointer"
            @click="handleSearchHitClick(hit)"
          >
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <component :is="getFileIcon(hit)" class="size-4 shrink-0" :class="getFileIconColor(hit)" />
              <div class="min-w-0 flex-1">
                <div class="text-xs font-medium text-foreground truncate">{{ hit.name }}</div>
                <div class="text-[0.6875rem] text-muted-foreground truncate font-mono">{{ hit.parent }}</div>
              </div>
            </div>
            <span class="text-[0.6875rem] text-muted-foreground font-mono tabular-nums shrink-0">
              {{ hit.is_dir ? '文件夹' : formatSize(hit.size) }}
            </span>
          </div>
        </div>
      </section>

      <!-- 目录内容视图 -->
      <template v-else>
        <div v-if="displayEntries.length === 0" class="py-20 text-center space-y-3 text-muted-foreground">
          <Folder class="size-10 mx-auto stroke-[1.4] opacity-40" />
          <p class="text-xs m-0">{{ typeFilter === 'all' ? '当前目录为空' : '当前筛选分类下暂无文件' }}</p>
          <div v-if="currentPath !== '/' && (canUpload || authStore.isLoggedIn)" class="flex items-center justify-center gap-2">
            <Button
              v-if="canUpload"
              size="sm"
              class="h-7 px-3 text-xs gap-1 cursor-pointer"
              @click="triggerUpload"
            >
              <Upload class="size-3.5" />
              <span>上传文件</span>
            </Button>
            <Button
              v-if="authStore.isLoggedIn"
              size="sm"
              variant="outline"
              class="h-7 px-3 text-xs gap-1 cursor-pointer"
              @click="openMkdir"
            >
              <FolderPlus class="size-3.5" />
              <span>新建文件夹</span>
            </Button>
          </div>
        </div>

        <!-- 列表视图（移动端紧凑三列防溢出，桌面端完整展示） -->
        <div v-else-if="viewMode === 'list'" class="rounded-2xl border border-border/55 bg-card/85 overflow-hidden">
          <div class="grid grid-cols-[minmax(0,1fr)_4rem_4rem] sm:grid-cols-[minmax(0,1fr)_5.5rem_9.5rem_7.75rem] items-center px-3.5 sm:px-4 py-2 border-b border-border/50 bg-foreground/[0.02] text-[0.6875rem] font-medium text-muted-foreground select-none tabular-nums">
            <span>名称 ({{ displayEntries.length }})</span>
            <span class="text-right">大小</span>
            <span class="text-right hidden sm:block">修改时间</span>
            <span class="text-right">操作</span>
          </div>
          <div class="divide-y divide-border/50">
            <div
              v-for="item in displayEntries"
              :key="item.name"
              class="grid grid-cols-[minmax(0,1fr)_4rem_4rem] sm:grid-cols-[minmax(0,1fr)_5.5rem_9.5rem_7.75rem] items-center px-3 sm:px-3.5 py-2 hover:bg-muted/40 transition-colors group"
              @contextmenu.prevent.stop="openDriveContextMenu($event, item)"
            >
              <button
                type="button"
                class="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                @click="handleEntryClick(item)"
              >
                <div v-if="getEntryThumbUrl(item)" class="size-7 rounded-md overflow-hidden border border-border/60 bg-muted shrink-0">
                  <img :src="getEntryThumbUrl(item)" :alt="item.name" class="w-full h-full object-cover" loading="lazy" />
                </div>
                <component v-else :is="getFileIcon(item)" class="size-4 shrink-0" :class="getFileIconColor(item)" />
                <span class="text-xs text-foreground truncate group-hover:text-primary transition-colors">{{ item.display_name || item.name }}</span>
              </button>

              <span class="text-[0.6875rem] font-mono tabular-nums text-muted-foreground text-right">
                {{ item.is_dir ? '-' : formatSize(item.size) }}
              </span>

              <span class="text-[0.6875rem] font-mono tabular-nums text-muted-foreground text-right hidden sm:block">
                {{ formatDate(item.modified) }}
              </span>

              <div class="flex items-center justify-end gap-0.5">
                <template v-if="!item.is_dir && canDownload">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="预览文件"
                    class="hidden sm:inline-flex h-7 w-7 p-0 text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer"
                    title="预览"
                    @click.stop="openFilePreview(joinPath(currentPath, item.name))"
                  >
                    <Eye class="size-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="复制直链"
                    class="hidden sm:inline-flex h-7 w-7 p-0 text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer"
                    title="复制直链"
                    @click.stop="copyDirectLinkForEntry(joinPath(currentPath, item.name))"
                  >
                    <Copy class="size-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="下载文件"
                    class="h-7 w-7 p-0 text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer"
                    title="下载"
                    @click.stop="downloadEntry(joinPath(currentPath, item.name))"
                  >
                    <Download class="size-3.5" />
                  </Button>
                </template>

                <DropdownMenu v-if="(authStore.isLoggedIn && currentPath !== '/') || (!item.is_dir && canDownload)">
                  <DropdownMenuTrigger as-child>
                    <Button
                      size="sm"
                      variant="ghost"
                      class="h-7 w-7 p-0 text-muted-foreground hover:text-foreground cursor-pointer"
                      :class="authStore.isLoggedIn && currentPath !== '/' ? '' : 'sm:hidden'"
                      title="更多"
                    >
                      <MoreHorizontal class="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" class="w-36 text-xs">
                    <template v-if="!item.is_dir && canDownload">
                      <DropdownMenuItem class="sm:hidden cursor-pointer gap-2 text-xs" @click="openFilePreview(joinPath(currentPath, item.name))">
                        <Eye class="size-3.5" />
                        <span>预览</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem class="sm:hidden cursor-pointer gap-2 text-xs" @click="copyDirectLinkForEntry(joinPath(currentPath, item.name))">
                        <Copy class="size-3.5" />
                        <span>复制直链</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator v-if="authStore.isLoggedIn && currentPath !== '/'" class="sm:hidden" />
                    </template>
                    <template v-if="authStore.isLoggedIn && currentPath !== '/'">
                      <DropdownMenuItem
                        class="cursor-pointer gap-2 text-xs"
                        @click="openShareDialogFor({ path: joinPath(currentPath, item.name), name: item.display_name || item.name, isDir: item.is_dir })"
                      >
                        <Share2 class="size-3.5" />
                        <span>分享</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem class="cursor-pointer gap-2 text-xs" @click="openRename(item)">
                        <Pencil class="size-3.5" />
                        <span>重命名</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem class="cursor-pointer gap-2 text-xs text-destructive focus:text-destructive" @click="handleDeleteEntry(item)">
                        <Trash2 class="size-3.5" />
                        <span>删除</span>
                      </DropdownMenuItem>
                    </template>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </div>
        </div>

        <!-- 网格视图（现代 OS Finder 质感卡片） -->
        <div v-else class="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(10.25rem,1fr))] gap-3">
          <div
            v-for="item in displayEntries"
            :key="item.name"
            class="group rounded-2xl border border-border/55 bg-card/85 hover:bg-card hover:border-border hover:-translate-y-0.5 hover:shadow-sm active:scale-[0.99] transition-all overflow-hidden flex flex-col cursor-pointer"
            @click="handleEntryClick(item)"
            @contextmenu.prevent.stop="openDriveContextMenu($event, item)"
          >
            <div class="aspect-[4/3] bg-foreground/[0.03] flex items-center justify-center relative overflow-hidden">
              <img
                v-if="getEntryThumbUrl(item)"
                :src="getEntryThumbUrl(item)"
                :alt="item.name"
                class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                loading="lazy"
              />
              <div
                v-else
                class="size-12 rounded-2xl bg-foreground/[0.04] flex items-center justify-center group-hover:scale-105 transition-transform"
              >
                <component :is="getFileIcon(item)" class="size-7 stroke-[1.6]" :class="getFileIconColor(item)" />
              </div>

              <div
                v-if="!item.is_dir && canDownload"
                class="absolute top-2 right-2 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1"
                @click.stop
              >
                <button
                  type="button"
                  aria-label="复制直链"
                  class="size-6 rounded-full bg-background/85 backdrop-blur-md border border-border/60 flex items-center justify-center text-foreground hover:bg-background active:scale-95 transition-all cursor-pointer shadow-xs"
                  title="复制直链"
                  @click="copyDirectLinkForEntry(joinPath(currentPath, item.name))"
                >
                  <Copy class="size-3" />
                </button>
                <button
                  type="button"
                  aria-label="下载文件"
                  class="size-6 rounded-full bg-background/85 backdrop-blur-md border border-border/60 flex items-center justify-center text-foreground hover:bg-background active:scale-95 transition-all cursor-pointer shadow-xs"
                  title="下载"
                  @click="downloadEntry(joinPath(currentPath, item.name))"
                >
                  <Download class="size-3" />
                </button>
              </div>
            </div>
            <div class="px-3 py-2.5 flex items-center justify-between gap-1.5 min-w-0">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-medium text-foreground truncate group-hover:text-primary transition-colors" :title="item.display_name || item.name">{{ item.display_name || item.name }}</div>
                <div class="text-[0.625rem] text-muted-foreground font-mono mt-0.5 truncate">
                  {{ item.is_dir ? '文件夹' : formatSize(item.size) }}
                </div>
              </div>
              <DropdownMenu v-if="authStore.isLoggedIn && currentPath !== '/'">
                <DropdownMenuTrigger as-child>
                  <button
                    type="button"
                    class="size-6 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
                    @click.stop
                  >
                    <MoreHorizontal class="size-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-32 text-xs">
                  <DropdownMenuItem
                    class="cursor-pointer gap-2 text-xs"
                    @click="openShareDialogFor({ path: joinPath(currentPath, item.name), name: item.display_name || item.name, isDir: item.is_dir })"
                  >
                    <Share2 class="size-3.5" />
                    <span>分享</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem class="cursor-pointer gap-2 text-xs" @click="openRename(item)">
                    <Pencil class="size-3.5" />
                    <span>重命名</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem class="cursor-pointer gap-2 text-xs text-destructive focus:text-destructive" @click="handleDeleteEntry(item)">
                    <Trash2 class="size-3.5" />
                    <span>删除</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        <!-- 分页栏 -->
        <div v-if="totalPages > 1" class="flex items-center justify-between pt-2 text-xs text-muted-foreground">
          <span>共 {{ total }} 项 · 第 {{ page }} / {{ totalPages }} 页</span>
          <div class="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-2.5 text-xs cursor-pointer"
              :disabled="page <= 1"
              @click="loadDirectory(currentPath, page - 1, false)"
            >
              上一页
            </Button>
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-2.5 text-xs cursor-pointer"
              :disabled="page >= totalPages"
              @click="loadDirectory(currentPath, page + 1, false)"
            >
              下一页
            </Button>
          </div>
        </div>
      </template>
    </main>

    <!-- 目录密码弹窗 -->
    <Dialog :open="showPasswordDialog" @update:open="showPasswordDialog = $event">
      <DialogContent class="zen-os-surface sm:max-w-[22.5rem] rounded-2xl border shadow-2xl">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2 text-sm">
            <Lock class="size-4 text-primary" />
            <span>目录受密码保护</span>
          </DialogTitle>
          <DialogDescription class="text-xs text-muted-foreground">
            请输入 <code class="px-1 rounded bg-muted">{{ passwordTargetPath }}</code> 的访问密码：
          </DialogDescription>
        </DialogHeader>
        <div class="py-2 relative">
          <Input
            v-model="passwordInput"
            :type="showFolderPwd ? 'text' : 'password'"
            placeholder="输入目录访问密码"
            class="h-8 pr-8 text-xs"
            autofocus
            @keyup.enter="submitFolderPassword"
          />
          <button
            type="button"
            :aria-label="showFolderPwd ? '隐藏密码' : '显示密码'"
            class="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="showFolderPwd = !showFolderPwd"
          >
            <EyeOff v-if="showFolderPwd" class="size-3.5" />
            <Eye v-else class="size-3.5" />
          </button>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="showPasswordDialog = false">取消</Button>
          <Button size="sm" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="submitFolderPassword">确认解锁</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 新建文件夹弹窗 -->
    <Dialog :open="showMkdirDialog" @update:open="showMkdirDialog = $event">
      <DialogContent class="zen-os-surface sm:max-w-[23.75rem] rounded-2xl border shadow-2xl">
        <DialogHeader>
          <DialogTitle class="text-sm">新建文件夹</DialogTitle>
          <DialogDescription class="text-xs text-muted-foreground truncate">
            将创建于 {{ currentPath }}
          </DialogDescription>
        </DialogHeader>
        <div class="py-2">
          <Input
            v-model="mkdirName"
            placeholder="输入文件夹名称"
            class="h-8 text-xs"
            autofocus
            @keyup.enter="handleCreateDir"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="showMkdirDialog = false">取消</Button>
          <Button size="sm" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" :disabled="creatingDir" @click="handleCreateDir">
            <Loader2 v-if="creatingDir" class="size-3.5 animate-spin mr-1" />
            <span>创建</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 重命名弹窗 -->
    <Dialog :open="showRenameDialog" @update:open="showRenameDialog = $event">
      <DialogContent class="zen-os-surface sm:max-w-[23.75rem] rounded-2xl border shadow-2xl">
        <DialogHeader>
          <DialogTitle class="text-sm">重命名</DialogTitle>
          <DialogDescription class="sr-only">
            重命名 {{ renameTarget?.oldName }}
          </DialogDescription>
        </DialogHeader>
        <div class="py-2">
          <Input
            v-model="renameInput"
            placeholder="输入新名称"
            class="h-8 text-xs"
            autofocus
            @keyup.enter="handleRename"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" @click="showRenameDialog = false">取消</Button>
          <Button size="sm" class="h-8 text-xs active:scale-95 transition-all cursor-pointer" :disabled="renaming" @click="handleRename">
            <Loader2 v-if="renaming" class="size-3.5 animate-spin mr-1" />
            <span>保存</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 文件极简现代预览弹窗（hide-close + 同一 Flex 行关闭按钮，保证所有图标 0px 严格等高对齐） -->
    <Dialog :open="showPreviewDialog" @update:open="showPreviewDialog = $event">
      <DialogContent hide-close class="zen-os-surface w-[calc(100%-1.25rem)] sm:w-[calc(100%-2rem)] max-w-4xl max-h-[90dvh] rounded-2xl border shadow-2xl p-0 gap-0 overflow-hidden flex flex-col">
        <DialogHeader class="shrink-0 px-4 py-2.5 border-b border-border/60 flex-row items-center justify-between gap-2 space-y-0">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <component
              v-if="previewFile"
              :is="getFileIcon(previewFile)"
              class="size-4 shrink-0"
              :class="getFileIconColor(previewFile)"
            />
            <DialogTitle class="text-xs sm:text-sm font-medium truncate">
              {{ previewFile?.name || '预览' }}
            </DialogTitle>
            <span v-if="previewFile && previewFile.size > 0" class="text-[0.6875rem] font-mono tabular-nums text-muted-foreground shrink-0 hidden sm:inline">
              {{ formatSize(previewFile.size) }}
            </span>
          </div>
          <DialogDescription class="sr-only">文件预览与下载</DialogDescription>

          <!-- 顶栏右侧纯图标操作与关闭图标同一 Flex 行对齐（无新标签打开按钮） -->
          <div class="flex items-center gap-0.5 shrink-0">
            <div v-if="canStepPreview" class="inline-flex items-center gap-0.5 mr-1 pr-1.5 border-r border-border/60">
              <Button
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                title="上一个文件 (←)"
                aria-label="上一个文件"
                @click="stepPreview(-1)"
              >
                <ChevronLeft class="size-3.5" />
              </Button>
              <span class="text-[0.6875rem] font-mono tabular-nums text-muted-foreground px-1 select-none">
                {{ previewIndex + 1 }} / {{ previewableFiles.length }}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                title="下一个文件 (→)"
                aria-label="下一个文件"
                @click="stepPreview(1)"
              >
                <ChevronRight class="size-3.5" />
              </Button>
            </div>
            <template v-if="previewFile">
              <Button
                v-if="previewCategory === 'image' && previewFile.raw_url"
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                :title="imageZoomed ? '适应窗口' : '原尺寸'"
                @click="imageZoomed = !imageZoomed"
              >
                <ZoomOut v-if="imageZoomed" class="size-3.5" />
                <ZoomIn v-else class="size-3.5" />
              </Button>
              <Button
                v-if="previewCategory === 'text' && isMarkdownFile(previewFile.name)"
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                :title="previewMarkdownRaw ? '渲染视图' : '查看源码'"
                @click="previewMarkdownRaw = !previewMarkdownRaw"
              >
                <Eye v-if="previewMarkdownRaw" class="size-3.5" />
                <Code v-else class="size-3.5" />
              </Button>
              <Button
                v-if="authStore.isLoggedIn && previewPath"
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                title="分享文件"
                @click="openShareDialogFor({ path: previewPath, name: previewFile.name, isDir: false })"
              >
                <Share2 class="size-3.5" />
              </Button>
              <Button
                v-if="previewCategory === 'text' && !previewTextLoading && !previewTextError"
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                title="复制内容"
                @click="copyText(previewTextContent, '文本内容')"
              >
                <Copy class="size-3.5" />
              </Button>
              <Button
                v-else-if="previewFile.raw_url"
                size="icon-xs"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                title="复制直链"
                @click="copyText(resolveAbsoluteFileUrl(previewFile.raw_url), '文件直链')"
              >
                <Copy class="size-3.5" />
              </Button>
              <a
                v-if="previewFile.raw_url"
                :href="resolveAbsoluteFileUrl(previewFile.raw_url, true)"
                :download="previewFile.name"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center justify-center size-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                title="下载"
              >
                <Download class="size-3.5" />
              </a>
            </template>
            <Button
              size="icon-xs"
              variant="ghost"
              class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
              title="关闭"
              @click="showPreviewDialog = false"
            >
              <X class="size-4" />
            </Button>
          </div>
        </DialogHeader>

        <div class="flex-1 min-h-0 overflow-auto relative">
          <div v-if="previewLoading" class="py-20 flex items-center justify-center text-muted-foreground">
            <Loader2 class="size-5 animate-spin text-primary" />
          </div>

          <template v-else-if="previewFile">
            <!-- 图片预览 -->
            <div v-if="previewCategory === 'image' && previewFile.raw_url" class="relative min-h-[320px] sm:min-h-[420px] bg-muted/20 flex items-center justify-center p-3 sm:p-6">
              <img
                :key="previewFile.raw_url"
                :src="previewFile.raw_url"
                :alt="previewFile.name"
                class="rounded-md transition-all"
                :class="imageZoomed ? 'max-w-none cursor-zoom-out' : 'max-h-[72dvh] max-w-full object-contain cursor-zoom-in'"
                @click="imageZoomed = !imageZoomed"
              />
              <button
                v-if="previewSiblings.length > 1"
                type="button"
                class="fixed sm:absolute left-3 top-1/2 -translate-y-1/2 size-8 rounded-full bg-background/80 backdrop-blur border border-border/70 flex items-center justify-center text-foreground hover:bg-background shadow-sm cursor-pointer"
                title="上一张"
                @click="previewStepSibling(-1)"
              >
                <ChevronLeft class="size-4" />
              </button>
              <button
                v-if="previewSiblings.length > 1"
                type="button"
                class="fixed sm:absolute right-3 top-1/2 -translate-y-1/2 size-8 rounded-full bg-background/80 backdrop-blur border border-border/70 flex items-center justify-center text-foreground hover:bg-background shadow-sm cursor-pointer"
                title="下一张"
                @click="previewStepSibling(1)"
              >
                <ChevronRight class="size-4" />
              </button>
              <span
                v-if="previewSiblings.length > 1"
                class="absolute bottom-2.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-background/80 backdrop-blur border border-border/60 text-[0.6875rem] font-mono text-muted-foreground"
              >
                {{ previewSiblingIndex + 1 }} / {{ previewSiblings.length }}
              </span>
            </div>

            <!-- 视频预览 -->
            <div v-else-if="previewCategory === 'video' && previewFile.raw_url" class="relative bg-black flex items-center justify-center">
              <video
                :key="previewFile.raw_url"
                :src="previewFile.raw_url"
                controls
                autoplay
                playsinline
                preload="metadata"
                class="w-full max-h-[76dvh]"
              />
              <div v-if="previewSiblings.length > 1" class="absolute top-2.5 right-2.5 flex items-center gap-1 rounded-full bg-black/60 backdrop-blur px-1.5 py-0.5 text-white">
                <button type="button" class="size-6 flex items-center justify-center hover:opacity-80 cursor-pointer" title="上一个" @click="previewStepSibling(-1)">
                  <ChevronLeft class="size-3.5" />
                </button>
                <span class="text-[0.6875rem] font-mono px-1">{{ previewSiblingIndex + 1 }}/{{ previewSiblings.length }}</span>
                <button type="button" class="size-6 flex items-center justify-center hover:opacity-80 cursor-pointer" title="下一个" @click="previewStepSibling(1)">
                  <ChevronRight class="size-3.5" />
                </button>
              </div>
            </div>

            <!-- 音频预览 -->
            <div v-else-if="previewCategory === 'audio' && previewFile.raw_url" class="py-10 px-4 sm:px-8 flex flex-col items-center justify-center gap-5">
              <div class="size-14 rounded-2xl bg-muted flex items-center justify-center text-primary">
                <Music class="size-7" />
              </div>
              <audio
                :key="previewFile.raw_url"
                :src="previewFile.raw_url"
                controls
                autoplay
                preload="metadata"
                class="w-full max-w-md"
                @ended="previewSiblings.length > 1 ? previewStepSibling(1) : undefined"
              />
              <div v-if="previewSiblings.length > 1" class="flex items-center gap-2 text-muted-foreground">
                <Button size="icon-xs" variant="ghost" class="size-7 cursor-pointer" title="上一首" @click="previewStepSibling(-1)">
                  <ChevronLeft class="size-4" />
                </Button>
                <span class="text-[0.6875rem] font-mono">{{ previewSiblingIndex + 1 }} / {{ previewSiblings.length }}</span>
                <Button size="icon-xs" variant="ghost" class="size-7 cursor-pointer" title="下一首" @click="previewStepSibling(1)">
                  <ChevronRight class="size-4" />
                </Button>
              </div>
            </div>

            <!-- PDF 预览 -->
            <div v-else-if="previewCategory === 'pdf' && previewFile.raw_url" class="w-full h-[76dvh]">
              <iframe
                :src="previewFile.raw_url"
                class="w-full h-full border-0"
                title="PDF 预览"
              />
            </div>

            <!-- 文本 / 代码 / Markdown 预览 -->
            <div v-else-if="previewCategory === 'text'" class="min-h-[240px]">
              <div v-if="previewTextLoading" class="py-16 flex items-center justify-center text-muted-foreground">
                <Loader2 class="size-4 animate-spin text-primary" />
              </div>
              <div v-else-if="previewTextError" class="py-12 text-center text-xs text-muted-foreground">
                {{ previewTextError }}
              </div>
              <template v-else>
                <div
                  v-if="isMarkdownFile(previewFile.name) && !previewMarkdownRaw"
                  class="p-4 sm:p-6 prose prose-sm dark:prose-invert max-w-none text-xs leading-relaxed"
                  @click="handleCodeCopyClick"
                  v-html="renderedPreviewMarkdownHtml"
                />
                <pre
                  v-else
                  class="p-4 sm:p-5 text-xs font-mono leading-relaxed overflow-auto max-h-[76dvh] whitespace-pre-wrap break-all m-0 text-foreground bg-muted/20"
                >{{ previewTextContent }}</pre>
                <div v-if="previewTextTruncated" class="px-4 py-1.5 border-t border-border/50 text-[0.6875rem] text-muted-foreground text-right">
                  仅显示前 512KB
                </div>
              </template>
            </div>

            <!-- 不支持内嵌预览的通用文件 -->
            <div v-else class="py-14 px-6 flex flex-col items-center justify-center text-center gap-3">
              <component :is="getFileIcon(previewFile)" class="size-10 stroke-[1.4]" :class="getFileIconColor(previewFile)" />
              <a
                v-if="previewFile.raw_url"
                :href="resolveAbsoluteFileUrl(previewFile.raw_url, true)"
                :download="previewFile.name"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-primary text-primary-foreground hover:opacity-90 text-xs font-medium transition-opacity"
              >
                <Download class="size-3.5" />
                <span>下载文件</span>
              </a>
            </div>
          </template>
        </div>
      </DialogContent>
    </Dialog>

    <!-- 文件 / 文件夹分享与直链管理弹窗 -->
    <Dialog :open="showShareDialog" @update:open="showShareDialog = $event">
      <DialogContent class="w-[calc(100%-1.5rem)] max-w-md max-h-[88dvh] flex flex-col">
        <DialogHeader class="shrink-0">
          <DialogTitle class="text-sm flex items-center gap-1.5">
            <Share2 class="size-4 text-primary shrink-0" />
            <span>{{ shareTarget ? `分享${shareTarget.isDir ? '文件夹' : '文件'}` : '分享管理' }}</span>
          </DialogTitle>
          <DialogDescription class="sr-only">创建或管理网盘文件与文件夹分享链接</DialogDescription>
        </DialogHeader>

        <div class="flex-1 min-h-0 overflow-y-auto space-y-4 py-1 text-xs">
          <!-- 创建分享表单 -->
          <div v-if="shareTarget" class="space-y-3">
            <div class="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-muted/50 border border-border/60 min-w-0">
              <Folder v-if="shareTarget.isDir" class="size-4 text-amber-500 shrink-0" />
              <File v-else class="size-4 text-primary shrink-0" />
              <span class="font-medium text-foreground truncate">{{ shareTarget.name }}</span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div class="space-y-1">
                <label class="text-[0.6875rem] font-medium text-muted-foreground">提取密码（留空公开）</label>
                <Input
                  v-model="sharePassword"
                  type="text"
                  maxlength="32"
                  placeholder="可选，设密保护"
                  class="h-8 text-xs bg-background"
                />
              </div>
              <div class="space-y-1">
                <label class="text-[0.6875rem] font-medium text-muted-foreground">有效期</label>
                <div class="grid grid-cols-4 gap-1">
                  <button
                    v-for="opt in ([
                      { h: 0, label: '永久' },
                      { h: 24, label: '1天' },
                      { h: 168, label: '7天' },
                      { h: 720, label: '30天' },
                    ] as const)"
                    :key="opt.h"
                    type="button"
                    class="h-8 rounded-md border text-[0.6875rem] font-medium transition-colors cursor-pointer"
                    :class="
                      shareExpiresHours === opt.h
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    "
                    @click="shareExpiresHours = opt.h"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>
            </div>

            <Button size="sm" class="w-full h-8 text-xs gap-1.5 cursor-pointer" :disabled="creatingShare" @click="handleCreateShare">
              <Loader2 v-if="creatingShare" class="size-3.5 animate-spin" />
              <Link2 v-else class="size-3.5" />
              <span>{{ creatingShare ? '生成中...' : '生成分享链接' }}</span>
            </Button>

            <!-- 新生成的链接结果 -->
            <div v-if="createdShare" class="rounded-lg border border-primary/40 bg-primary/5 p-3 space-y-2">
              <div class="flex items-center gap-1.5">
                <span class="text-[0.6875rem] text-muted-foreground shrink-0">分享页</span>
                <code class="flex-1 truncate text-[0.6875rem] font-mono text-foreground">{{ toFullShareUrl(createdShare.share_path) }}</code>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  class="size-7 shrink-0 cursor-pointer"
                  title="复制分享页链接"
                  @click="copyText(toFullShareUrl(createdShare.share_path), '分享链接')"
                >
                  <Copy class="size-3.5" />
                </Button>
              </div>
              <div v-if="createdShare.direct_path" class="flex items-center gap-1.5 pt-1.5 border-t border-border/50">
                <span class="text-[0.6875rem] text-muted-foreground shrink-0">直链</span>
                <code class="flex-1 truncate text-[0.6875rem] font-mono text-foreground">{{ toFullShareUrl(createdShare.direct_path) }}</code>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  class="size-7 shrink-0 cursor-pointer"
                  title="复制文件直链"
                  @click="copyText(toFullShareUrl(createdShare.direct_path), '文件直链')"
                >
                  <Copy class="size-3.5" />
                </Button>
              </div>
            </div>
          </div>

          <!-- 已有分享列表 -->
          <div class="space-y-2" :class="shareTarget ? 'pt-3 border-t border-border/60' : ''">
            <div class="flex items-center justify-between">
              <span class="text-[0.6875rem] font-medium text-muted-foreground">已创建分享 ({{ driveShares.length }})</span>
              <Loader2 v-if="loadingShares" class="size-3 animate-spin text-muted-foreground" />
            </div>

            <div v-if="!loadingShares && driveShares.length === 0" class="py-6 text-center text-[0.6875rem] text-muted-foreground">
              暂无分享记录
            </div>

            <div v-else class="space-y-1.5 max-h-56 overflow-y-auto">
              <div
                v-for="s in driveShares"
                :key="s.id"
                class="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-border/70 bg-background"
              >
                <div class="flex items-center gap-2 min-w-0 flex-1">
                  <Folder v-if="s.is_dir" class="size-3.5 text-amber-500 shrink-0" />
                  <File v-else class="size-3.5 text-muted-foreground shrink-0" />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1">
                      <span class="text-xs font-medium text-foreground truncate">{{ s.target_name }}</span>
                      <Lock v-if="s.has_password" class="size-3 text-amber-500 shrink-0" title="已设密码" />
                    </div>
                    <div class="text-[0.625rem] font-mono text-muted-foreground truncate">{{ s.share_path }}</div>
                  </div>
                </div>
                <div class="flex items-center gap-0.5 shrink-0">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                    title="复制分享页"
                    @click="copyText(toFullShareUrl(s.share_path), '分享链接')"
                  >
                    <Share2 class="size-3.5" />
                  </Button>
                  <Button
                    v-if="s.direct_path"
                    size="icon-xs"
                    variant="ghost"
                    class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                    title="复制文件直链"
                    @click="copyText(toFullShareUrl(s.direct_path), '文件直链')"
                  >
                    <Link2 class="size-3.5" />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
                    title="取消分享"
                    @click="handleDeleteShare(s)"
                  >
                    <Trash2 class="size-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <!-- 网盘右键菜单（iOS 毛玻璃浮层，支持文件/文件夹项及空白处右键） -->
    <Teleport to="body">
      <div
        v-if="driveCtxMenu.open"
        class="fixed z-[95] min-w-[184px] rounded-2xl border p-1.5 shadow-2xl backdrop-blur-2xl select-none text-xs"
        :style="{
          left: `${driveCtxMenu.x}px`,
          top: `${driveCtxMenu.y}px`,
          backgroundColor: 'var(--zen-window-bg)',
          borderColor: 'var(--zen-glass-border)',
        }"
        @click.stop
        @contextmenu.prevent
      >
        <template v-if="driveCtxMenu.entry">
          <button
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
            @click="handleEntryClick(driveCtxMenu.entry); closeDriveContextMenu()"
          >
            <Eye class="size-3.5 opacity-80" />
            <span>{{ driveCtxMenu.entry.is_dir ? '打开文件夹' : '预览文件' }}</span>
          </button>
          <template v-if="!driveCtxMenu.entry.is_dir && canDownload">
            <button
              type="button"
              class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
              @click="downloadEntry(joinPath(currentPath, driveCtxMenu.entry.name)); closeDriveContextMenu()"
            >
              <Download class="size-3.5 opacity-80" />
              <span>下载文件</span>
            </button>
            <button
              type="button"
              class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
              @click="copyDirectLinkForEntry(joinPath(currentPath, driveCtxMenu.entry.name)); closeDriveContextMenu()"
            >
              <Copy class="size-3.5 opacity-80" />
              <span>复制直链</span>
            </button>
          </template>
          <template v-if="authStore.isLoggedIn && currentPath !== '/'">
            <div class="my-1 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }" />
            <button
              type="button"
              class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
              @click="openShareDialogFor({ path: joinPath(currentPath, driveCtxMenu.entry.name), name: driveCtxMenu.entry.display_name || driveCtxMenu.entry.name, isDir: driveCtxMenu.entry.is_dir }); closeDriveContextMenu()"
            >
              <Share2 class="size-3.5 opacity-80" />
              <span>创建分享</span>
            </button>
            <button
              type="button"
              class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
              @click="openRename(driveCtxMenu.entry); closeDriveContextMenu()"
            >
              <Pencil class="size-3.5 opacity-80" />
              <span>重命名</span>
            </button>
            <div class="my-1 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }" />
            <button
              type="button"
              class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-destructive hover:bg-destructive/10 transition-colors cursor-pointer text-left"
              @click="handleDeleteEntry(driveCtxMenu.entry); closeDriveContextMenu()"
            >
              <Trash2 class="size-3.5" />
              <span>删除</span>
            </button>
          </template>
        </template>

        <template v-else>
          <button
            v-if="authStore.isLoggedIn && configured && currentPath !== '/'"
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
            @click="openMkdir(); closeDriveContextMenu()"
          >
            <FolderPlus class="size-3.5 opacity-80" />
            <span>新建文件夹</span>
          </button>
          <button
            v-if="canUpload && configured && currentPath !== '/'"
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
            @click="triggerUpload(); closeDriveContextMenu()"
          >
            <Upload class="size-3.5 opacity-80" />
            <span>上传文件</span>
          </button>
          <button
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
            @click="loadDirectory(currentPath, page, true); closeDriveContextMenu()"
          >
            <RefreshCw class="size-3.5 opacity-80" />
            <span>刷新当前目录</span>
          </button>
          <button
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
            @click="viewMode = viewMode === 'list' ? 'grid' : 'list'; closeDriveContextMenu()"
          >
            <LayoutGrid v-if="viewMode === 'list'" class="size-3.5 opacity-80" />
            <List v-else class="size-3.5 opacity-80" />
            <span>{{ viewMode === 'list' ? '切换为网格视图' : '切换为列表视图' }}</span>
          </button>
          <button
            v-if="authStore.isLoggedIn && configured && currentPath !== '/'"
            type="button"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-foreground hover:bg-foreground/[0.08] transition-colors cursor-pointer text-left"
            @click="openShareCurrentFolder(); closeDriveContextMenu()"
          >
            <Share2 class="size-3.5 opacity-80" />
            <span>分享当前目录</span>
          </button>
        </template>
      </div>
    </Teleport>
  </div>
</template>
