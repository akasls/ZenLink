<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick, defineAsyncComponent } from 'vue';
import { clipboardApi, type ClipboardItem, type ClipboardAttachment } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { useLazyMarkdown } from '@/composables/useLazyMarkdown';

const ClipboardTrashDialog = defineAsyncComponent(() => import('@/components/ClipboardTrashDialog.vue'));
import { Button } from '@/components/ui/button';
import { PluginSubViewHeader } from '@/plugins/sdk';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import DateTimePicker from '@/components/DateTimePicker.vue';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Copy,
  Check,
  Pin,
  PinOff,
  Trash2,
  Download,
  Loader2,
  File as FileIcon,
  Clock,
  Sparkles,
  Paperclip,
  Send,
  Share2,
  Lock,
  Unlock,
  X,
  Link2,
  ExternalLink,
  Pencil,
  Image as ImageIcon,
  ImageOff,
  QrCode,
} from 'lucide-vue-next';

const props = withDefaults(
  defineProps<{
    active?: boolean;
  }>(),
  { active: false }
);

const failedCoverUrls = ref<Record<string, boolean>>({});

const emit = defineEmits<{
  stateChange: [
    state: {
      total: number;
      textCount: number;
      imageCount: number;
      fileCount: number;
      activeType: 'all' | 'text' | 'image' | 'file';
    }
  ];
}>();

const items = ref<ClipboardItem[]>([]);
const loading = ref(false);
const saving = ref(false);
const uploadingAsset = ref(false);
const uploadAssetPercent = ref(0);
const organizing = ref(false);
const isDragging = ref(false);
const copiedId = ref<string | null>(null);

// 左侧搜索过滤
const searchQuery = ref('');

// 新建 / 编辑闪传弹窗状态（无标题、默认永不过期、支持 Markdown + 图文混排）
const showEditorDialog = ref(false);
const editingItemId = ref<string | null>(null);
const draftContent = ref('');
const draftAttachments = ref<ClipboardAttachment[]>([]);
const draftExpireMode = ref<'never' | 'preset' | 'custom'>('never');
const draftTtlMinutes = ref<number>(0);
const draftCustomExpireAt = ref<string>('');
const showTtlPopover = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

// 详情预览弹窗
const previewItem = ref<ClipboardItem | null>(null);
const {
  html: previewItemMarkdownHtml,
  onCodeCopyClick: handleCodeCopyClick,
} = useLazyMarkdown(() => previewItem.value?.content || '');

// 大图灯箱
const lightboxUrl = ref<string | null>(null);

// 快捷修改到期时间弹窗
const showExpiryDialog = ref(false);
const expiryTarget = ref<ClipboardItem | null>(null);
const expiryMode = ref<'never' | 'preset' | 'custom'>('never');
const expiryPresetMinutes = ref<number>(1440);
const expiryCustomLocal = ref<string>('');
const expirySaving = ref(false);

// 单条分享弹窗
const showShareDialog = ref(false);
const shareTarget = ref<ClipboardItem | null>(null);
const sharePasswordInput = ref('');
const shareSaving = ref(false);

// 右上角「公开分享管理」弹窗
const showShareManagerDialog = ref(false);
const shareDraftPasswords = ref<Record<string, string>>({});
const shareDraftExpiries = ref<Record<string, string>>({});
const shareManagerBusyId = ref<string | null>(null);

// 回收站弹窗（按需异步子组件）
const showTrashDialog = ref(false);

const TTL_OPTIONS = [
  { label: '永不过期', minutes: 0 },
  { label: '1 小时', minutes: 60 },
  { label: '6 小时', minutes: 360 },
  { label: '24 小时', minutes: 1440 },
  { label: '7 天', minutes: 10080 },
];

const activeType = ref<'all' | 'text' | 'image' | 'file'>('all');

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const typeFilter = activeType.value;
  return items.value.filter((it) => {
    if (typeFilter === 'text' && it.type !== 'text') return false;
    if (typeFilter === 'image') {
      const hasImg = it.type === 'image' || (it.attachments || []).some((a) => a.isImage);
      if (!hasImg) return false;
    }
    if (typeFilter === 'file') {
      const hasFile = it.type === 'file' || (it.attachments || []).some((a) => !a.isImage);
      if (!hasFile) return false;
    }
    if (!q) return true;
    const attNames = (it.attachments || []).map((a) => a.filename).join(' ');
    return `${it.content} ${it.filename} ${attNames}`.toLowerCase().includes(q);
  });
});

const sharedItems = computed(() => items.value.filter((it) => Boolean(it.shareCode)));

function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function emitState() {
  let textCount = 0;
  let imageCount = 0;
  let fileCount = 0;
  for (const i of items.value) {
    if (i.type === 'text') textCount++;
    const atts = i.attachments || [];
    if (i.type === 'image' || atts.some((a) => a.isImage)) imageCount++;
    if (i.type === 'file' || atts.some((a) => !a.isImage)) fileCount++;
  }
  emit('stateChange', {
    total: items.value.length,
    textCount,
    imageCount,
    fileCount,
    activeType: activeType.value,
  });
}

let loadItemsInFlight = false;
let pendingSilentReload = false;
let loadItemsReqSeq = 0;

async function loadItems(silent = false) {
  if (loadItemsInFlight) {
    // 记录待补拉标记，避免 SSE/写操作触发的刷新被静默丢弃
    pendingSilentReload = true;
    return;
  }
  loadItemsInFlight = true;
  const seq = ++loadItemsReqSeq;
  if (!silent) loading.value = true;
  try {
    const { data } = await clipboardApi.getAll();
    if (seq !== loadItemsReqSeq) return;
    items.value = data.items || [];
    if (previewItem.value) {
      const updated = items.value.find((i) => i.id === previewItem.value?.id);
      if (updated) previewItem.value = updated;
    }
    emitState();
  } catch (err: any) {
    if (!silent) toast.error(err?.response?.data?.error || '加载闪传列表失败');
  } finally {
    loadItemsInFlight = false;
    if (!silent) loading.value = false;
    if (pendingSilentReload) {
      pendingSilentReload = false;
      void loadItems(true);
    }
  }
}

function openCreateEditor() {
  editingItemId.value = null;
  draftContent.value = '';
  draftAttachments.value = [];
  draftExpireMode.value = 'never';
  draftTtlMinutes.value = 0;
  draftCustomExpireAt.value = '';
  showTtlPopover.value = false;
  showTrashDialog.value = false;
  showShareManagerDialog.value = false;
  showEditorDialog.value = true;
}

function openEditEditor(item: ClipboardItem) {
  editingItemId.value = item.id;
  draftContent.value = item.content || '';
  draftAttachments.value = Array.isArray(item.attachments) ? [...item.attachments] : [];
  if (item.expiresAt) {
    draftExpireMode.value = 'custom';
    draftCustomExpireAt.value = toDatetimeLocalValue(item.expiresAt);
    draftTtlMinutes.value = 0;
  } else {
    draftExpireMode.value = 'never';
    draftTtlMinutes.value = 0;
    draftCustomExpireAt.value = '';
  }
  showTtlPopover.value = false;
  previewItem.value = null;
  showTrashDialog.value = false;
  showShareManagerDialog.value = false;
  showEditorDialog.value = true;
}

async function uploadAssetFile(file: File) {
  if (file.size > 20 * 1024 * 1024) {
    toast.warning('单个文件不能超过 20MB');
    return;
  }
  uploadingAsset.value = true;
  uploadAssetPercent.value = 0;
  try {
    const { data } = await clipboardApi.uploadAsset(file, (pct) => {
      uploadAssetPercent.value = pct;
    });
    uploadAssetPercent.value = 100;
    if (data?.asset) {
      draftAttachments.value.push(data.asset);
      toast.success(data.asset.isImage ? '图片已添加到编辑区' : `文件「${data.asset.filename}」已添加`);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '上传附件失败');
  } finally {
    uploadingAsset.value = false;
    uploadAssetPercent.value = 0;
  }
}

function removeDraftAttachment(idx: number) {
  draftAttachments.value.splice(idx, 1);
}

async function handleFileSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  for (const f of files) {
    await uploadAssetFile(f);
  }
  input.value = '';
}

async function handleDrop(e: DragEvent) {
  isDragging.value = false;
  const files = Array.from(e.dataTransfer?.files || []);
  if (!files.length) return;
  if (!showEditorDialog.value) {
    openCreateEditor();
  }
  for (const f of files) {
    await uploadAssetFile(f);
  }
}

async function handleGlobalPaste(e: ClipboardEvent) {
  if (!props.active) return;
  const clipItems = Array.from(e.clipboardData?.items || []);
  const fileItems = clipItems.filter((ci) => ci.kind === 'file');
  if (fileItems.length === 0) return;

  e.preventDefault();
  if (!showEditorDialog.value) {
    openCreateEditor();
  }
  for (const fi of fileItems) {
    const f = fi.getAsFile();
    if (f) await uploadAssetFile(f);
  }
}

async function handleAiOrganize() {
  const text = draftContent.value.trim();
  if (!text) {
    toast.info('请先输入需要整理的文本');
    return;
  }
  if (organizing.value) return;
  organizing.value = true;
  try {
    const { data } = await clipboardApi.aiOrganize(text);
    if (data?.content) {
      draftContent.value = data.content;
      toast.success(data.source === 'ai' ? 'AI 整理完成' : '已完成基础排版整理');
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || 'AI 整理失败');
  } finally {
    organizing.value = false;
  }
}

const editorExpireLabel = computed(() => {
  if (draftExpireMode.value === 'never') return '永不过期';
  if (draftExpireMode.value === 'preset') {
    const found = TTL_OPTIONS.find((o) => o.minutes === draftTtlMinutes.value);
    return found ? found.label : '永不过期';
  }
  return draftCustomExpireAt.value ? `截止 ${draftCustomExpireAt.value.replace('T', ' ')}` : '永不过期';
});

function selectEditorPresetTtl(minutes: number) {
  if (minutes === 0) {
    draftExpireMode.value = 'never';
    draftTtlMinutes.value = 0;
    draftCustomExpireAt.value = '';
  } else {
    draftExpireMode.value = 'preset';
    draftTtlMinutes.value = minutes;
    draftCustomExpireAt.value = '';
  }
  showTtlPopover.value = false;
}

async function handleSaveEditor() {
  const text = draftContent.value.trim();
  if (!text && draftAttachments.value.length === 0) {
    toast.warning('请输入内容或添加图片/文件');
    return;
  }

  let expiresAtPayload: string | null | undefined = undefined;
  let ttlMinutesPayload: number | undefined = 0;

  if (draftExpireMode.value === 'never') {
    expiresAtPayload = null;
    ttlMinutesPayload = 0;
  } else if (draftExpireMode.value === 'preset') {
    ttlMinutesPayload = draftTtlMinutes.value;
    expiresAtPayload =
      draftTtlMinutes.value > 0
        ? new Date(Date.now() + draftTtlMinutes.value * 60 * 1000).toISOString()
        : null;
  } else if (draftExpireMode.value === 'custom') {
    if (!draftCustomExpireAt.value) {
      expiresAtPayload = null;
      ttlMinutesPayload = 0;
    } else {
      const dt = new Date(draftCustomExpireAt.value);
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
        toast.warning('请选择晚于当前时间的到期时间');
        return;
      }
      expiresAtPayload = dt.toISOString();
      ttlMinutesPayload = Math.max(5, Math.ceil((dt.getTime() - Date.now()) / 60000));
    }
  }

  saving.value = true;
  try {
    if (editingItemId.value) {
      const { data } = await clipboardApi.update(editingItemId.value, {
        content: draftContent.value,
        attachments: draftAttachments.value,
        expiresAt: expiresAtPayload,
      });
      const idx = items.value.findIndex((x) => x.id === editingItemId.value);
      if (idx !== -1) items.value[idx] = data.item;
      toast.success('闪传内容已更新');
    } else {
      const { data } = await clipboardApi.createText({
        content: draftContent.value,
        ttlMinutes: ttlMinutesPayload,
        attachments: draftAttachments.value,
      });
      let created = data.item;
      // 若新建时选了精确自定义时间，同步精确 expiresAt
      if (draftExpireMode.value === 'custom' && expiresAtPayload) {
        const upd = await clipboardApi.update(created.id, { expiresAt: expiresAtPayload });
        created = upd.data.item;
      }
      items.value.unshift(created);
      emitState();
      toast.success('已发送闪传');
    }
    showEditorDialog.value = false;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存失败');
  } finally {
    saving.value = false;
  }
}

let copiedResetTimer: ReturnType<typeof setTimeout> | null = null;

async function copyText(item: ClipboardItem) {
  const textToCopy = item.content || item.filename || '';
  if (!textToCopy) return;
  try {
    await navigator.clipboard.writeText(textToCopy);
    copiedId.value = item.id;
    toast.success('已复制到剪贴板');
    if (copiedResetTimer) clearTimeout(copiedResetTimer);
    copiedResetTimer = setTimeout(() => {
      copiedResetTimer = null;
      if (copiedId.value === item.id) copiedId.value = null;
    }, 1500);
  } catch {
    toast.error('复制失败，请手动选中复制');
  }
}

async function togglePin(item: ClipboardItem) {
  try {
    const { data } = await clipboardApi.update(item.id, { isPinned: !item.isPinned });
    const idx = items.value.findIndex((x) => x.id === item.id);
    if (idx !== -1) items.value[idx] = data.item;
    items.value.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });
    if (previewItem.value?.id === item.id) previewItem.value = data.item;
    toast.success(data.item.isPinned ? '已置顶' : '已取消置顶');
  } catch {
    toast.error('操作失败');
  }
}

async function deleteItem(item: ClipboardItem) {
  try {
    await clipboardApi.remove(item.id);
    items.value = items.value.filter((x) => x.id !== item.id);
    if (previewItem.value?.id === item.id) previewItem.value = null;
    emitState();
    toast.success('已移入回收站');
  } catch {
    toast.error('删除失败');
  }
}

// 快捷修改到期时间
function openExpiryDialog(item: ClipboardItem) {
  expiryTarget.value = item;
  if (item.expiresAt) {
    expiryMode.value = 'custom';
    expiryCustomLocal.value = toDatetimeLocalValue(item.expiresAt);
  } else {
    expiryMode.value = 'never';
    expiryCustomLocal.value = '';
  }
  expiryPresetMinutes.value = 1440;
  showExpiryDialog.value = true;
}

async function saveExpiryChange() {
  if (!expiryTarget.value) return;
  let expiresAt: string | null = null;
  if (expiryMode.value === 'never') {
    expiresAt = null;
  } else if (expiryMode.value === 'preset') {
    expiresAt =
      expiryPresetMinutes.value > 0
        ? new Date(Date.now() + expiryPresetMinutes.value * 60 * 1000).toISOString()
        : null;
  } else {
    if (!expiryCustomLocal.value) {
      toast.warning('请选择具体到期时间');
      return;
    }
    const dt = new Date(expiryCustomLocal.value);
    if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
      toast.warning('到期时间必须晚于当前时间');
      return;
    }
    expiresAt = dt.toISOString();
  }

  expirySaving.value = true;
  try {
    const { data } = await clipboardApi.update(expiryTarget.value.id, { expiresAt });
    const idx = items.value.findIndex((x) => x.id === expiryTarget.value?.id);
    if (idx !== -1) items.value[idx] = data.item;
    if (previewItem.value?.id === data.item.id) previewItem.value = data.item;
    showExpiryDialog.value = false;
    toast.success(expiresAt ? '已更新到期时间' : '已设为永不过期');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新到期时间失败');
  } finally {
    expirySaving.value = false;
  }
}

// 公开分享与密码保护
function getShareUrl(code?: string | null): string {
  if (!code) return '';
  return `${window.location.origin}/c/${code}`;
}

const shareQrDataUrl = ref('');
const shareQrLoading = ref(false);
const showQuickQrDialog = ref(false);
const quickQrTitle = ref('');
const quickQrSubtitle = ref('');
const quickQrDataUrl = ref('');
const quickQrLoading = ref(false);

let shareQrReqSeq = 0;
let quickQrReqSeq = 0;

async function loadShareQr(shareCode: string | null | undefined) {
  const seq = ++shareQrReqSeq;
  shareQrDataUrl.value = '';
  if (!shareCode) {
    shareQrLoading.value = false;
    return;
  }
  shareQrLoading.value = true;
  try {
    const { data } = await clipboardApi.generateQr(getShareUrl(shareCode));
    if (seq !== shareQrReqSeq) return;
    shareQrDataUrl.value = data.dataUrl || '';
  } catch {
    if (seq === shareQrReqSeq) shareQrDataUrl.value = '';
  } finally {
    if (seq === shareQrReqSeq) shareQrLoading.value = false;
  }
}

async function openQuickQrDialog(item: ClipboardItem) {
  const hasShare = Boolean(item.shareCode);
  const rawPayload = hasShare
    ? getShareUrl(item.shareCode!)
    : String(item.content || '').trim();
  if (!rawPayload) {
    toast.info('该文件条目尚未开启公开分享，可先点击分享图标生成分享链接二维码');
    return;
  }
  if (rawPayload.length > 1500) {
    toast.warning('文本超过 1500 字符，请先点击「公开分享」生成短链二维码');
    return;
  }
  const seq = ++quickQrReqSeq;
  showQuickQrDialog.value = true;
  quickQrTitle.value = hasShare ? '公开分享链接二维码' : '手机扫码直传内容';
  quickQrSubtitle.value = hasShare
    ? getShareUrl(item.shareCode!)
    : rawPayload.slice(0, 80) + (rawPayload.length > 80 ? '…' : '');
  quickQrDataUrl.value = '';
  quickQrLoading.value = true;
  try {
    const { data } = await clipboardApi.generateQr(rawPayload);
    if (seq !== quickQrReqSeq) return;
    quickQrDataUrl.value = data.dataUrl || '';
  } catch (err: any) {
    if (seq !== quickQrReqSeq) return;
    toast.error(err?.response?.data?.error || '生成二维码失败');
    showQuickQrDialog.value = false;
  } finally {
    if (seq === quickQrReqSeq) quickQrLoading.value = false;
  }
}

function openShareDialog(item: ClipboardItem) {
  shareTarget.value = item;
  sharePasswordInput.value = '';
  showShareDialog.value = true;
  loadShareQr(item.shareCode);
}

async function handleSaveShare() {
  if (!shareTarget.value) return;
  shareSaving.value = true;
  try {
    const pwd = sharePasswordInput.value.trim();
    const { data } = await clipboardApi.share(shareTarget.value.id, pwd);
    const idx = items.value.findIndex((x) => x.id === shareTarget.value?.id);
    if (idx !== -1) {
      items.value[idx] = {
        ...items.value[idx],
        shareCode: data.shareCode,
        hasSharePassword: data.hasPassword,
      };
      shareTarget.value = items.value[idx];
      if (previewItem.value?.id === items.value[idx].id) previewItem.value = items.value[idx];
    }
    sharePasswordInput.value = '';
    loadShareQr(data.shareCode);
    toast.success(data.hasPassword ? '已开启密码保护分享' : '已生成公开分享链接');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '设置分享失败');
  } finally {
    shareSaving.value = false;
  }
}

async function handleDisableShare(targetItem?: ClipboardItem) {
  const target = targetItem || shareTarget.value;
  if (!target) return;
  shareSaving.value = true;
  shareManagerBusyId.value = target.id;
  try {
    await clipboardApi.unshare(target.id);
    const idx = items.value.findIndex((x) => x.id === target.id);
    if (idx !== -1) {
      items.value[idx] = {
        ...items.value[idx],
        shareCode: null,
        hasSharePassword: false,
      };
      if (shareTarget.value?.id === target.id) {
        shareTarget.value = items.value[idx];
        shareQrDataUrl.value = '';
      }
      if (previewItem.value?.id === target.id) previewItem.value = items.value[idx];
    }
    toast.success('已取消公开分享');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '取消分享失败');
  } finally {
    shareSaving.value = false;
    shareManagerBusyId.value = null;
  }
}

async function copyShareUrl(code?: string | null) {
  const url = getShareUrl(code);
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    toast.success('分享链接已复制');
  } catch {
    toast.error('复制失败');
  }
}

// 右上角「公开分享管理」弹窗
function openShareManagerDialog() {
  const pwdMap: Record<string, string> = {};
  const expMap: Record<string, string> = {};
  for (const it of sharedItems.value) {
    pwdMap[it.id] = '';
    expMap[it.id] = toDatetimeLocalValue(it.expiresAt);
  }
  shareDraftPasswords.value = pwdMap;
  shareDraftExpiries.value = expMap;
  showTrashDialog.value = false;
  showEditorDialog.value = false;
  showShareManagerDialog.value = true;
}

async function handleManagerUpdatePassword(item: ClipboardItem, clearPassword = false) {
  shareManagerBusyId.value = item.id;
  try {
    const pwd = clearPassword ? '' : (shareDraftPasswords.value[item.id] || '').trim();
    if (!clearPassword && !pwd) {
      toast.warning('请输入新密码，或点击「清除密码」设为公开访问');
      return;
    }
    const { data } = await clipboardApi.share(item.id, pwd);
    const idx = items.value.findIndex((x) => x.id === item.id);
    if (idx !== -1) {
      items.value[idx] = {
        ...items.value[idx],
        shareCode: data.shareCode,
        hasSharePassword: data.hasPassword,
      };
    }
    shareDraftPasswords.value[item.id] = '';
    toast.success(data.hasPassword ? '访问密码已更新' : '已清除访问密码');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新密码失败');
  } finally {
    shareManagerBusyId.value = null;
  }
}

async function handleManagerUpdateExpiry(item: ClipboardItem, setNever = false) {
  shareManagerBusyId.value = item.id;
  try {
    let expiresAt: string | null = null;
    if (!setNever) {
      const val = (shareDraftExpiries.value[item.id] || '').trim();
      if (!val) {
        expiresAt = null;
      } else {
        const dt = new Date(val);
        if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
          toast.warning('到期时间必须晚于当前时间');
          return;
        }
        expiresAt = dt.toISOString();
      }
    }
    const { data } = await clipboardApi.update(item.id, { expiresAt });
    const idx = items.value.findIndex((x) => x.id === item.id);
    if (idx !== -1) items.value[idx] = data.item;
    shareDraftExpiries.value[item.id] = toDatetimeLocalValue(data.item.expiresAt);
    toast.success(expiresAt ? '已更新到期时间' : '已设为永不过期');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新到期时间失败');
  } finally {
    shareManagerBusyId.value = null;
  }
}

async function handleManagerDeleteItem(item: ClipboardItem) {
  try {
    await confirmBox('确定删除该闪传？删除后公开分享链接将立即失效，记录移入回收站。', '删除闪传');
  } catch {
    return;
  }
  shareManagerBusyId.value = item.id;
  try {
    await deleteItem(item);
  } finally {
    shareManagerBusyId.value = null;
  }
}

// 回收站管理（委托异步组件 ClipboardTrashDialog）
function openTrashDialog() {
  showShareManagerDialog.value = false;
  showEditorDialog.value = false;
  showTrashDialog.value = true;
}

function handleTrashRestored(restoredItem?: ClipboardItem) {
  if (restoredItem) {
    items.value.unshift(restoredItem);
    emitState();
  } else {
    loadItems(true);
  }
}

function formatSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatRemaining(expiresAt: string | null): string {
  if (!expiresAt) return '';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return '即将过期';
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `${mins}分后到期`;
  const hrs = Math.ceil(mins / 60);
  if (hrs < 48) return `${hrs}小时后到期`;
  return `${Math.ceil(hrs / 24)}天后到期`;
}

function getPreviewSnippet(item: ClipboardItem): string {
  const raw = (item.content || '').trim();
  if (raw) {
    return raw
      .replace(/```[\s\S]*?```/g, '[代码块]')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '[图片]')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[#>*`_~-]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (item.filename) return item.filename;
  if (item.attachments && item.attachments.length > 0) {
    return item.attachments.map((a) => a.filename).join(', ');
  }
  return '空内容';
}

function getCardCoverImage(item: ClipboardItem): string | null {
  if (item.type === 'image' && item.fileUrl) return item.fileUrl;
  const firstImg = (item.attachments || []).find((a) => a.isImage);
  return firstImg ? firstImg.url : null;
}

function getCardImageCount(item: ClipboardItem): number {
  let c = item.type === 'image' && item.fileUrl ? 1 : 0;
  c += (item.attachments || []).filter((a) => a.isImage).length;
  return c;
}

function getCardFileCount(item: ClipboardItem): number {
  let c = item.type === 'file' && item.fileUrl ? 1 : 0;
  c += (item.attachments || []).filter((a) => !a.isImage).length;
  return c;
}

function setTypeFilter(t: 'all' | 'text' | 'image' | 'file') {
  activeType.value = t;
  showTrashDialog.value = false;
  showShareManagerDialog.value = false;
  showEditorDialog.value = false;
  emitState();
}

function setSearchQuery(q: string) {
  showTrashDialog.value = false;
  showShareManagerDialog.value = false;
  showEditorDialog.value = false;
  searchQuery.value = q;
}

function triggerUpload() {
  openCreateEditor();
  nextTick(() => fileInputRef.value?.click());
}

// SSE 实时同步（手机/他端发送秒级同步 + 断线指数退避重连 + 轮询兜底）
const sseConnected = ref(false);
let sseSource: EventSource | null = null;
let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let sseRefreshDebounce: ReturnType<typeof setTimeout> | null = null;
let sseBackoffMs = 3000;
let autoRefreshTimer: ReturnType<typeof setInterval> | null = null;

function disconnectSse() {
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (sseRefreshDebounce) {
    clearTimeout(sseRefreshDebounce);
    sseRefreshDebounce = null;
  }
  if (sseSource) {
    try {
      sseSource.close();
    } catch {}
    sseSource = null;
  }
  sseConnected.value = false;
}

function scheduleSseReconnect() {
  if (sseReconnectTimer || !props.active || document.visibilityState !== 'visible') return;
  const delay = sseBackoffMs;
  sseBackoffMs = Math.min(24_000, sseBackoffMs * 2);
  sseReconnectTimer = setTimeout(() => {
    sseReconnectTimer = null;
    connectSse();
  }, delay);
}

function connectSse() {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  if (sseSource || !props.active || document.visibilityState !== 'visible') return;
  try {
    const es = new EventSource('/api/clipboard/events', { withCredentials: true });
    sseSource = es;
    es.addEventListener('ready', () => {
      sseConnected.value = true;
      sseBackoffMs = 3000;
    });
    es.addEventListener('change', () => {
      if (sseRefreshDebounce) clearTimeout(sseRefreshDebounce);
      sseRefreshDebounce = setTimeout(() => {
        sseRefreshDebounce = null;
        loadItems(true);
      }, 150);
    });
    es.onerror = () => {
      sseConnected.value = false;
      try {
        es.close();
      } catch {}
      if (sseSource === es) sseSource = null;
      scheduleSseReconnect();
    };
  } catch {
    sseConnected.value = false;
  }
}

let lastFocusRefreshAt = 0;

function onVisibilityOrFocus() {
  if (document.visibilityState === 'visible' && props.active) {
    const now = Date.now();
    if (now - lastFocusRefreshAt > 500) {
      lastFocusRefreshAt = now;
      loadItems(true);
    }
    connectSse();
  } else {
    disconnectSse();
  }
}

onMounted(() => {
  loadItems();
  if (props.active) {
    connectSse();
  }
  window.addEventListener('paste', handleGlobalPaste);
  window.addEventListener('focus', onVisibilityOrFocus);
  document.addEventListener('visibilitychange', onVisibilityOrFocus);
  autoRefreshTimer = setInterval(() => {
    if (props.active && document.visibilityState === 'visible' && !sseConnected.value) {
      loadItems(true);
    }
  }, 30_000);
});

onUnmounted(() => {
  loadItemsReqSeq++;
  shareQrReqSeq++;
  quickQrReqSeq++;
  if (copiedResetTimer) {
    clearTimeout(copiedResetTimer);
    copiedResetTimer = null;
  }
  disconnectSse();
  window.removeEventListener('paste', handleGlobalPaste);
  window.removeEventListener('focus', onVisibilityOrFocus);
  document.removeEventListener('visibilitychange', onVisibilityOrFocus);
  if (autoRefreshTimer) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }
});

watch(
  () => props.active,
  (val) => {
    if (val) {
      loadItems(true);
      connectSse();
    } else {
      disconnectSse();
    }
  }
);

defineExpose({
  loadItems,
  selectType: setTypeFilter,
  setTypeFilter,
  setSearchQuery,
  triggerUpload,
  openCreateEditor,
  openShareManagerDialog,
  openTrashDialog,
});
</script>

<template>
  <div
    class="flex-1 flex flex-col min-h-full w-full min-w-0 bg-transparent text-foreground relative"
    @dragover.prevent="isDragging = true"
    @dragleave.self="isDragging = false"
    @drop.prevent="handleDrop"
  >
    <TooltipProvider :delay-duration="200">
    <!-- 拖拽遮罩 -->
    <div
      v-if="isDragging"
      class="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm flex items-center justify-center pointer-events-none"
    >
      <div class="rounded-2xl border-2 border-dashed border-primary bg-card px-10 py-8 text-center shadow-lg">
        <Paperclip class="size-9 text-primary mx-auto mb-2" />
        <p class="text-sm font-medium text-foreground m-0">松开即可添加到闪传编辑器</p>
      </div>
    </div>

    <!-- 隐藏的文件选择器 -->
    <input ref="fileInputRef" type="file" multiple class="hidden" @change="handleFileSelect" />

    <!-- 主内容区：编辑态全高沉浸式画布（与备忘录完全同款） -->
    <div
      class="flex-1 w-full min-w-0 box-border flex flex-col"
      :class="showEditorDialog ? 'min-h-0 h-full px-5 sm:px-8 pt-5 pb-4' : 'px-4 sm:px-6 pt-4 sm:pt-5 pb-10'"
    >
      <ClipboardTrashDialog
        v-if="showTrashDialog"
        v-model:open="showTrashDialog"
        inline
        @restored="handleTrashRestored"
      />

      <!-- 备忘录同款沉浸式画布编辑器（无边框透明呼吸感 + 底部极简状态操作栏） -->
      <div v-else-if="showEditorDialog" class="flex-1 min-h-0 flex flex-col">
        <!-- 附件胶囊预览条（有附件时才出现） -->
        <div v-if="draftAttachments.length > 0" class="flex flex-wrap gap-2 pb-3 mb-2 border-b shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div
            v-for="(att, idx) in draftAttachments"
            :key="att.storageKey"
            class="relative group rounded-xl border border-border/60 bg-foreground/[0.04] overflow-hidden flex items-center"
            :class="att.isImage ? 'size-14' : 'h-8 px-2.5 gap-1.5 max-w-[13.75rem]'"
          >
            <img v-if="att.isImage" :src="att.url" :alt="att.filename" class="size-full object-cover" />
            <template v-else>
              <FileIcon class="size-3.5 text-muted-foreground shrink-0" />
              <span class="text-[0.6875rem] truncate">{{ att.filename }}</span>
            </template>
            <button
              type="button"
              class="absolute top-0.5 right-0.5 size-4 rounded-full bg-background/90 text-foreground hover:text-destructive flex items-center justify-center border border-border/60 cursor-pointer"
              title="移除"
              @click="removeDraftAttachment(idx)"
            >
              <X class="size-2.5" />
            </button>
          </div>
        </div>

        <!-- 无边框全高透明编辑画布 -->
        <textarea
          v-model="draftContent"
          autofocus
          placeholder="开始记录或粘贴内容（支持 Markdown、Ctrl+V 粘贴截图或拖拽文件）..."
          class="flex-1 w-full min-h-[260px] resize-none bg-transparent text-sm leading-7 text-foreground/95 placeholder:text-muted-foreground/50 outline-none"
          @keydown.ctrl.enter.prevent="handleSaveEditor"
          @keydown.meta.enter.prevent="handleSaveEditor"
        />

        <!-- 底部统一极简状态与操作栏（与备忘录像素级对齐） -->
        <div
          class="pt-3 mt-2 border-t text-[11px] text-muted-foreground/80 tabular-nums flex flex-wrap items-center justify-between gap-2 shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center gap-1 min-w-0">
            <button
              type="button"
              class="inline-flex items-center gap-1 h-7 px-2 rounded-full hover:bg-foreground/[0.07] text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer disabled:opacity-50"
              :disabled="uploadingAsset"
              title="上传图片或文件"
              @click="fileInputRef?.click()"
            >
              <Loader2 v-if="uploadingAsset" class="size-3.5 animate-spin text-primary" />
              <Paperclip v-else class="size-3.5" />
              <span v-if="uploadingAsset" class="font-mono tabular-nums text-primary">{{ uploadAssetPercent }}%</span>
              <span v-else class="hidden sm:inline">附件</span>
            </button>

            <button
              type="button"
              class="inline-flex items-center gap-1 h-7 px-2 rounded-full hover:bg-foreground/[0.07] text-muted-foreground hover:text-primary active:scale-95 transition-all cursor-pointer disabled:opacity-40"
              :disabled="organizing || !draftContent.trim()"
              title="AI 智能整理为清晰 Markdown"
              @click="handleAiOrganize"
            >
              <Loader2 v-if="organizing" class="size-3.5 animate-spin text-primary" />
              <Sparkles v-else class="size-3.5" />
              <span class="hidden sm:inline">AI 整理</span>
            </button>

            <Popover v-model:open="showTtlPopover">
              <PopoverTrigger as-child>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 h-7 px-2 rounded-full hover:bg-foreground/[0.07] active:scale-95 transition-all cursor-pointer max-w-[10rem] sm:max-w-none"
                  :class="draftExpireMode !== 'never' ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10' : 'text-muted-foreground hover:text-foreground'"
                  title="设置有效期（默认永不过期）"
                >
                  <Clock class="size-3.5 shrink-0" />
                  <span class="truncate">{{ editorExpireLabel }}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" side="top" class="w-64 p-2.5 space-y-2">
                <div class="text-[0.6875rem] font-medium text-muted-foreground px-1">快捷有效期</div>
                <div class="grid grid-cols-3 gap-1">
                  <button
                    v-for="opt in TTL_OPTIONS"
                    :key="opt.minutes"
                    type="button"
                    class="px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer text-center"
                    :class="
                      (opt.minutes === 0 && draftExpireMode === 'never') ||
                      (draftExpireMode === 'preset' && draftTtlMinutes === opt.minutes)
                        ? 'bg-primary text-primary-foreground font-medium'
                        : 'bg-muted/60 text-foreground hover:bg-muted'
                    "
                    @click="selectEditorPresetTtl(opt.minutes)"
                  >
                    {{ opt.label }}
                  </button>
                </div>
                <div class="pt-1.5 border-t border-border/60 space-y-1.5">
                  <label class="block text-[0.6875rem] text-muted-foreground">自定义到期时间</label>
                  <DateTimePicker
                    :model-value="draftCustomExpireAt"
                    placeholder="选择自定义到期时间"
                    trigger-class="h-8"
                    @update:model-value="
                      draftCustomExpireAt = $event;
                      draftExpireMode = $event ? 'custom' : 'never';
                    "
                  />
                </div>
              </PopoverContent>
            </Popover>

            <span v-if="draftContent.length > 0" class="hidden md:inline pl-1.5 opacity-75">
              {{ draftContent.split(/\r?\n/).length }} 行 · {{ draftContent.length }} 字
            </span>
          </div>

          <div class="flex items-center gap-1.5 ml-auto shrink-0">
            <button
              type="button"
              class="h-7 px-3 rounded-full text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] transition-colors cursor-pointer"
              @click="showEditorDialog = false"
            >
              取消
            </button>
            <button
              type="button"
              class="h-7 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 active:scale-95 disabled:opacity-45 inline-flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
              :disabled="saving || uploadingAsset || (!draftContent.trim() && draftAttachments.length === 0)"
              @click="handleSaveEditor"
            >
              <Loader2 v-if="saving" class="size-3 animate-spin" />
              <Send v-else class="size-3" />
              <span>{{ editingItemId ? '保存' : '发送' }}</span>
            </button>
          </div>
        </div>
      </div>

      <div v-else-if="showShareManagerDialog" class="space-y-3">
        <PluginSubViewHeader title="公开分享管理" :count="sharedItems.length" />

        <div v-if="sharedItems.length === 0" class="py-16 text-center text-xs text-muted-foreground">
          暂无正在公开分享的闪传记录
        </div>

        <div v-else class="space-y-3">
          <div
            v-for="item in sharedItems"
            :key="item.id"
            class="rounded-xl border border-border bg-card p-3.5 space-y-3 hover:border-primary/35 transition-colors"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 flex-1 space-y-1">
                <div class="text-xs font-medium text-foreground line-clamp-2 break-words">
                  {{ getPreviewSnippet(item) }}
                </div>
                <div class="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
                  <span class="font-mono text-primary">{{ getShareUrl(item.shareCode) }}</span>
                  <Badge v-if="item.hasSharePassword" variant="secondary" class="text-[0.625rem] px-1.5 py-0 h-4 gap-0.5">
                    <Lock class="size-2.5" />
                    已设密码
                  </Badge>
                  <Badge v-else variant="outline" class="text-[0.625rem] px-1.5 py-0 h-4 gap-0.5">
                    <Unlock class="size-2.5" />
                    公开直访
                  </Badge>
                  <Badge variant="outline" class="text-[0.625rem] px-1.5 py-0 h-4 gap-0.5">
                    <Clock class="size-2.5" />
                    {{ item.expiresAt ? formatRemaining(item.expiresAt) : '永不过期' }}
                  </Badge>
                </div>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-7 rounded-md cursor-pointer"
                  title="复制分享链接"
                  @click="copyShareUrl(item.shareCode)"
                >
                  <Copy class="size-3.5" />
                </Button>
                <a
                  :href="getShareUrl(item.shareCode)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center justify-center size-7 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground"
                  title="打开分享页"
                >
                  <ExternalLink class="size-3.5" />
                </a>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-border/60">
              <Input
                v-model="shareDraftPasswords[item.id]"
                type="text"
                placeholder="输入新密码修改访问密码..."
                class="h-7 text-xs flex-1 min-w-[9.375rem]"
                maxlength="64"
              />
              <Button
                size="sm"
                variant="outline"
                class="h-7 px-2.5 text-xs cursor-pointer"
                :disabled="shareManagerBusyId === item.id"
                @click="handleManagerUpdatePassword(item, false)"
              >
                更新密码
              </Button>
              <Button
                v-if="item.hasSharePassword"
                size="sm"
                variant="ghost"
                class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                :disabled="shareManagerBusyId === item.id"
                @click="handleManagerUpdatePassword(item, true)"
              >
                清除密码
              </Button>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <DateTimePicker
                  v-model="shareDraftExpiries[item.id]"
                  variant="pill"
                  placeholder="设置到期时间"
                  trigger-class="h-7 text-[11px]"
                />
                <Button
                  size="sm"
                  variant="outline"
                  class="h-7 px-2.5 text-xs cursor-pointer"
                  :disabled="shareManagerBusyId === item.id"
                  @click="handleManagerUpdateExpiry(item, false)"
                >
                  保存时间
                </Button>
                <Button
                  v-if="item.expiresAt"
                  size="sm"
                  variant="ghost"
                  class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                  :disabled="shareManagerBusyId === item.id"
                  @click="handleManagerUpdateExpiry(item, true)"
                >
                  设为永久
                </Button>
              </div>

              <div class="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                  :disabled="shareManagerBusyId === item.id"
                  @click="handleDisableShare(item)"
                >
                  取消分享
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  class="h-7 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                  :disabled="shareManagerBusyId === item.id"
                  @click="handleManagerDeleteItem(item)"
                >
                  删除
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="loading && items.length === 0" class="py-20 text-center text-xs text-muted-foreground">
        <Loader2 class="size-6 animate-spin mx-auto mb-2 text-primary" />
        <span>加载中...</span>
      </div>

      <div v-else-if="filteredItems.length === 0" class="py-20 text-center text-xs text-muted-foreground space-y-3">
        <div class="space-y-1.5">
          <p class="m-0 font-medium text-foreground/80">{{ searchQuery.trim() ? '未找到匹配的闪传记录' : '暂无闪传记录' }}</p>
          <p class="text-[11px] opacity-75 m-0">点击左侧「+」新建文本，或直接粘贴截图 / 拖拽文件上传</p>
        </div>
        <div class="flex items-center justify-center gap-2">
          <Button
            v-if="searchQuery.trim()"
            variant="outline"
            size="sm"
            class="h-7 px-3 text-xs cursor-pointer"
            @click="searchQuery = ''"
          >
            清空搜索
          </Button>
          <Button
            size="sm"
            class="h-7 px-3 text-xs cursor-pointer"
            @click="openCreateEditor()"
          >
            新建闪传
          </Button>
        </div>
      </div>

      <div v-else class="grid grid-cols-1 min-[480px]:grid-cols-[repeat(auto-fill,minmax(16.25rem,1fr))] gap-3.5">
        <!-- 各闪传方块卡片 -->
        <article
          v-for="item in filteredItems"
          :key="item.id"
          class="group relative flex flex-col justify-between p-3.5 h-44 rounded-xl border border-border bg-card shadow-sm hover:border-primary/40 hover:shadow-md hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-200 cursor-pointer overflow-hidden"
          @click="previewItem = item"
        >
          <!-- 卡片顶部：状态标识 + 悬浮纯图标操作栏 -->
          <div class="flex items-center justify-between gap-1.5 shrink-0">
            <div class="flex items-center gap-1 min-w-0">
              <Pin v-if="item.isPinned" class="size-3 text-primary shrink-0" />
              <span class="text-[0.6875rem] font-mono tabular-nums text-muted-foreground truncate">
                {{ formatTime(item.createdAt) }}
              </span>
            </div>

            <!-- 右上角纯图标操作栏 -->
            <div
              class="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
              @click.stop
            >
              <Tooltip v-if="item.content">
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="复制内容"
                    class="size-6 rounded-md text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer"
                    @click="copyText(item)"
                  >
                    <Check v-if="copiedId === item.id" class="size-3 text-emerald-500" />
                    <Copy v-else class="size-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">复制</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    :title="item.expiresAt ? '修改到期时间' : '设置到期时间'"
                    :aria-label="item.expiresAt ? '修改到期时间' : '设置到期时间'"
                    class="size-6 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
                    @click="openExpiryDialog(item)"
                  >
                    <Clock class="size-3" :class="item.expiresAt ? 'text-amber-500' : ''" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{{ item.expiresAt ? '修改到期时间' : '设置到期时间' }}</TooltipContent>
              </Tooltip>

              <Tooltip v-if="item.shareCode || (item.type === 'text' && item.content)">
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="手机扫码"
                    aria-label="手机扫码"
                    class="size-6 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
                    @click="openQuickQrDialog(item)"
                  >
                    <QrCode class="size-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">手机扫码</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    :title="item.shareCode ? '管理分享' : '公开分享'"
                    :aria-label="item.shareCode ? '管理分享' : '公开分享'"
                    class="size-6 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
                    :class="{ 'text-primary': item.shareCode }"
                    @click="openShareDialog(item)"
                  >
                    <Share2 class="size-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{{ item.shareCode ? '管理分享' : '公开分享' }}</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    :title="item.isPinned ? '取消置顶' : '置顶'"
                    :aria-label="item.isPinned ? '取消置顶' : '置顶'"
                    class="size-6 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
                    @click="togglePin(item)"
                  >
                    <PinOff v-if="item.isPinned" class="size-3 text-primary" />
                    <Pin v-else class="size-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{{ item.isPinned ? '取消置顶' : '置顶' }}</TooltipContent>
              </Tooltip>

              <Tooltip v-if="item.type === 'text'">
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="编辑"
                    aria-label="编辑"
                    class="size-6 rounded-md text-muted-foreground hover:text-foreground cursor-pointer"
                    @click="openEditEditor(item)"
                  >
                    <Pencil class="size-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">编辑</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="移入回收站"
                    aria-label="移入回收站"
                    class="size-6 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                    @click="deleteItem(item)"
                  >
                    <Trash2 class="size-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">移入回收站</TooltipContent>
              </Tooltip>
            </div>
          </div>

          <!-- 卡片主体预览（支持图文混排缩略图 + 破图优雅占位 + Markdown 摘要） -->
          <div class="flex-1 min-h-0 flex items-start gap-2.5 my-1.5 overflow-hidden">
            <template v-if="getCardCoverImage(item)">
              <img
                v-if="!failedCoverUrls[getCardCoverImage(item)!]"
                :src="getCardCoverImage(item)!"
                :alt="item.filename || '图片'"
                loading="lazy"
                decoding="async"
                class="size-16 rounded-lg object-cover border border-border/70 shrink-0 bg-muted/30"
                @click.stop="lightboxUrl = getCardCoverImage(item)"
                @error="failedCoverUrls[getCardCoverImage(item)!] = true"
              />
              <div
                v-else
                class="size-16 rounded-lg border border-border/60 bg-muted/40 flex flex-col items-center justify-center gap-0.5 text-muted-foreground/60 shrink-0"
                title="图片资源已失效"
              >
                <ImageOff class="size-4" />
                <span class="text-[10px]">已失效</span>
              </div>
            </template>
            <div class="min-w-0 flex-1">
              <p class="text-xs text-foreground/85 leading-relaxed line-clamp-4 m-0 break-words">
                {{ getPreviewSnippet(item) }}
              </p>
            </div>
          </div>

          <!-- 卡片底部标签行 -->
          <div class="flex items-center justify-between gap-1.5 pt-2 border-t border-border/60 text-[0.625rem] text-muted-foreground shrink-0">
            <div class="flex items-center gap-1 min-w-0 overflow-hidden" @click.stop>
              <button
                v-if="item.expiresAt"
                type="button"
                class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 cursor-pointer truncate shrink-0"
                title="点击修改到期时间"
                @click="openExpiryDialog(item)"
              >
                <Clock class="size-2.5 shrink-0" />
                <span>{{ formatRemaining(item.expiresAt) }}</span>
              </button>

              <button
                v-if="item.shareCode"
                type="button"
                class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer shrink-0"
                title="点击管理分享"
                @click="openShareDialog(item)"
              >
                <Lock v-if="item.hasSharePassword" class="size-2.5" />
                <Link2 v-else class="size-2.5" />
                <span>已分享</span>
              </button>

              <span
                v-if="getCardImageCount(item) > 0"
                class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0"
              >
                <ImageIcon class="size-2.5" />
                <span>{{ getCardImageCount(item) }}</span>
              </span>

              <span
                v-if="getCardFileCount(item) > 0"
                class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0"
              >
                <FileIcon class="size-2.5" />
                <span>{{ getCardFileCount(item) }}</span>
              </span>
            </div>

            <span class="font-mono tabular-nums shrink-0 text-muted-foreground/80">{{ formatSize(item.size) }}</span>
          </div>
        </article>
      </div>
    </div>

    <!-- 闪传详情预览弹窗 -->
    <Dialog :open="Boolean(previewItem)" @update:open="!$event && (previewItem = null)">
      <DialogContent class="zen-os-surface sm:max-w-[42.5rem] max-h-[85vh] rounded-2xl border shadow-2xl flex flex-col p-0 gap-0 overflow-hidden">
        <template v-if="previewItem">
          <DialogHeader class="px-5 pt-4 pb-3 border-b border-border/60 shrink-0">
            <div class="flex items-center justify-between gap-2 pr-6">
              <div class="flex items-center gap-2 min-w-0 text-xs text-muted-foreground flex-wrap tabular-nums">
                <span class="font-mono">{{ formatTime(previewItem.createdAt) }}</span>
                <span v-if="previewItem.content" class="text-[0.6875rem] opacity-80">
                  · {{ previewItem.content.split(/\r?\n/).length }} 行 · {{ previewItem.content.length }} 字
                </span>
                <Badge v-if="previewItem.isPinned" variant="secondary" class="text-[0.625rem] px-1.5 py-0 h-4">置顶</Badge>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.6875rem] hover:bg-muted active:scale-95 transition-all cursor-pointer"
                  :class="previewItem.expiresAt ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10' : 'text-muted-foreground'"
                  title="点击修改到期时间"
                  @click="openExpiryDialog(previewItem)"
                >
                  <Clock class="size-3" />
                  <span>{{ previewItem.expiresAt ? formatRemaining(previewItem.expiresAt) : '永不过期' }}</span>
                </button>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <Button
                  v-if="previewItem.content"
                  variant="ghost"
                  size="icon"
                  aria-label="复制内容"
                  class="size-7 rounded-md active:scale-95 transition-all cursor-pointer"
                  title="复制内容"
                  @click="copyText(previewItem)"
                >
                  <Check v-if="copiedId === previewItem.id" class="size-3.5 text-emerald-500" />
                  <Copy v-else class="size-3.5" />
                </Button>
                <Button
                  v-if="previewItem.type === 'text'"
                  variant="ghost"
                  size="icon"
                  aria-label="编辑闪传"
                  class="size-7 rounded-md active:scale-95 transition-all cursor-pointer"
                  title="编辑"
                  @click="openEditEditor(previewItem)"
                >
                  <Pencil class="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="公开分享"
                  class="size-7 rounded-md active:scale-95 transition-all cursor-pointer"
                  :class="{ 'text-primary': previewItem.shareCode }"
                  title="公开分享"
                  @click="openShareDialog(previewItem)"
                >
                  <Share2 class="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="移入回收站"
                  class="size-7 rounded-md text-muted-foreground hover:text-destructive active:scale-95 transition-all cursor-pointer"
                  title="移入回收站"
                  @click="deleteItem(previewItem)"
                >
                  <Trash2 class="size-3.5" />
                </Button>
              </div>
            </div>
            <DialogTitle class="sr-only">闪传详情</DialogTitle>
            <DialogDescription class="sr-only">查看闪传完整内容与附件</DialogDescription>
          </DialogHeader>

          <ScrollArea class="flex-1 min-h-0 px-5 py-4">
            <div class="space-y-3">
              <div
                v-if="previewItem.content"
                class="prose prose-sm dark:prose-invert max-w-none text-sm leading-relaxed break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                v-html="previewItemMarkdownHtml"
                @click="handleCodeCopyClick"
              />

              <!-- 旧版独立图片 -->
              <div v-if="previewItem.type === 'image' && previewItem.fileUrl">
                <img
                  :src="previewItem.fileUrl"
                  :alt="previewItem.filename || '图片'"
                  class="max-h-96 max-w-full rounded-lg border border-border object-contain cursor-zoom-in hover:shadow-md transition-shadow"
                  @click="lightboxUrl = previewItem.fileUrl"
                />
              </div>

              <!-- 旧版独立文件 -->
              <div
                v-if="previewItem.type === 'file' && previewItem.fileUrl"
                class="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
              >
                <div class="flex items-center gap-2 min-w-0">
                  <FileIcon class="size-4 text-muted-foreground shrink-0" />
                  <span class="truncate font-medium">{{ previewItem.filename }}</span>
                  <span class="text-[0.6875rem] text-muted-foreground font-mono tabular-nums shrink-0">{{ formatSize(previewItem.size) }}</span>
                </div>
                <a
                  :href="`${previewItem.fileUrl}?download=1`"
                  :download="previewItem.filename || 'download'"
                  class="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-accent text-xs text-foreground shrink-0"
                >
                  <Download class="size-3.5" />
                  <span>下载</span>
                </a>
              </div>

              <!-- 图文混排图片网格 -->
              <div
                v-if="previewItem.attachments && previewItem.attachments.some((a) => a.isImage)"
                class="grid grid-cols-2 sm:grid-cols-3 gap-2"
              >
                <button
                  v-for="img in previewItem.attachments.filter((a) => a.isImage)"
                  :key="img.storageKey"
                  type="button"
                  class="rounded-lg overflow-hidden border border-border bg-muted/20 hover:opacity-95 transition-opacity cursor-zoom-in p-0"
                  @click="lightboxUrl = img.url"
                >
                  <img :src="img.url" :alt="img.filename" loading="lazy" decoding="async" class="w-full h-36 object-cover block" />
                </button>
              </div>

              <!-- 图文混排非图文件列表 -->
              <div v-if="previewItem.attachments && previewItem.attachments.some((a) => !a.isImage)" class="space-y-1.5">
                <div
                  v-for="att in previewItem.attachments.filter((a) => !a.isImage)"
                  :key="att.storageKey"
                  class="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
                >
                  <div class="flex items-center gap-2 min-w-0">
                    <FileIcon class="size-3.5 text-muted-foreground shrink-0" />
                    <span class="truncate">{{ att.filename }}</span>
                    <span class="text-[0.625rem] text-muted-foreground font-mono shrink-0">{{ formatSize(att.size) }}</span>
                  </div>
                  <a
                    :href="`${att.url}?download=1`"
                    :download="att.filename"
                    class="inline-flex items-center justify-center size-7 rounded hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                    title="下载附件"
                  >
                    <Download class="size-3.5" />
                  </a>
                </div>
              </div>
            </div>
          </ScrollArea>
        </template>
      </DialogContent>
    </Dialog>

    <!-- 修改到期时间弹窗 -->
    <Dialog :open="showExpiryDialog" @update:open="showExpiryDialog = $event">
      <DialogContent class="sm:max-w-[25rem]">
        <DialogHeader>
          <DialogTitle class="text-sm">修改闪传到期时间</DialogTitle>
          <DialogDescription class="sr-only">调整闪传到期时间</DialogDescription>
        </DialogHeader>

        <div class="space-y-3 py-1">
          <div class="grid grid-cols-3 gap-1.5">
            <button
              v-for="opt in TTL_OPTIONS"
              :key="opt.minutes"
              type="button"
              class="px-2.5 py-2 rounded-lg text-xs border transition-colors cursor-pointer text-center"
              :class="
                (opt.minutes === 0 && expiryMode === 'never') ||
                (expiryMode === 'preset' && expiryPresetMinutes === opt.minutes)
                  ? 'border-primary bg-primary text-primary-foreground font-medium'
                  : 'border-border bg-muted/30 text-foreground hover:bg-muted'
              "
              @click="
                opt.minutes === 0
                  ? ((expiryMode = 'never'), (expiryCustomLocal = ''))
                  : ((expiryMode = 'preset'), (expiryPresetMinutes = opt.minutes), (expiryCustomLocal = ''))
              "
            >
              {{ opt.label }}
            </button>
          </div>

          <div class="space-y-1.5 pt-1">
            <label class="block text-xs font-medium text-foreground">或指定精确到期时间</label>
            <DateTimePicker
              :model-value="expiryCustomLocal"
              placeholder="选择精确到期时间"
              @update:model-value="
                expiryCustomLocal = $event;
                if ($event) expiryMode = 'custom';
              "
            />
          </div>
        </div>

        <DialogFooter class="gap-2">
          <Button variant="outline" size="sm" class="cursor-pointer" @click="showExpiryDialog = false">取消</Button>
          <Button size="sm" class="cursor-pointer" :disabled="expirySaving" @click="saveExpiryChange">
            <Loader2 v-if="expirySaving" class="size-3.5 animate-spin mr-1" />
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 公开分享 / 密码保护设置弹窗（单条） -->
    <Dialog :open="showShareDialog" @update:open="showShareDialog = $event">
      <DialogContent class="sm:max-w-[27.5rem]">
        <DialogHeader>
          <DialogTitle>闪传公开分享</DialogTitle>
          <DialogDescription class="sr-only">生成公开访问链接并可选密码保护</DialogDescription>
        </DialogHeader>

        <div v-if="shareTarget" class="space-y-3.5 py-1">
          <div v-if="shareTarget.shareCode" class="space-y-2 p-3 rounded-lg bg-muted/40 border border-border">
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium text-foreground flex items-center gap-1.5">
                <Lock v-if="shareTarget.hasSharePassword" class="size-3.5 text-amber-500" />
                <Unlock v-else class="size-3.5 text-emerald-500" />
                {{ shareTarget.hasSharePassword ? '已开启密码保护' : '当前为公开直访链接' }}
              </span>
              <a
                :href="getShareUrl(shareTarget.shareCode)"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 text-primary hover:underline text-[0.6875rem]"
              >
                打开
                <ExternalLink class="size-3" />
              </a>
            </div>
            <div class="flex items-center gap-1.5">
              <Input :model-value="getShareUrl(shareTarget.shareCode)" readonly class="h-8 text-xs font-mono" />
              <Button variant="outline" size="icon" class="size-8 shrink-0 cursor-pointer" title="复制链接" @click="copyShareUrl(shareTarget.shareCode)">
                <Copy class="size-3.5" />
              </Button>
            </div>
            <!-- 分享链接二维码 -->
            <div class="flex flex-col items-center justify-center pt-2 gap-1.5">
              <div class="size-40 rounded-xl bg-white p-2 border border-border/60 flex items-center justify-center shadow-sm">
                <Loader2 v-if="shareQrLoading" class="size-5 animate-spin text-muted-foreground" />
                <img v-else-if="shareQrDataUrl" :src="shareQrDataUrl" alt="分享二维码" class="size-full object-contain" />
              </div>
              <span class="text-[0.6875rem] text-muted-foreground">手机微信 / 相机扫码直接打开</span>
            </div>
          </div>

          <div class="space-y-1.5">
            <label class="text-xs font-medium text-foreground">访问密码（可选，留空为免密公开）</label>
            <Input
              v-model="sharePasswordInput"
              type="text"
              placeholder="输入访问密码，留空则不设密码"
              class="h-8 text-xs"
              maxlength="64"
            />
          </div>
        </div>

        <DialogFooter class="gap-2 sm:justify-between">
          <Button
            v-if="shareTarget?.shareCode"
            variant="ghost"
            size="sm"
            class="text-destructive hover:text-destructive cursor-pointer"
            :disabled="shareSaving"
            @click="handleDisableShare()"
          >
            取消分享
          </Button>
          <div v-else />
          <div class="flex items-center gap-2">
            <Button variant="outline" size="sm" class="cursor-pointer" @click="showShareDialog = false">关闭</Button>
            <Button size="sm" class="cursor-pointer" :disabled="shareSaving" @click="handleSaveShare">
              <Loader2 v-if="shareSaving" class="size-3.5 animate-spin mr-1" />
              {{ shareTarget?.shareCode ? '更新分享设置' : '生成分享链接' }}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 右上角「公开分享管理」弹窗（统一管理密码、到期时间、取消分享与删除） -->
    <Dialog :open="showQuickQrDialog" @update:open="showQuickQrDialog = $event">
      <DialogContent class="sm:max-w-[21.25rem]">
        <DialogHeader>
          <DialogTitle class="text-sm">{{ quickQrTitle }}</DialogTitle>
          <DialogDescription class="text-xs break-all line-clamp-2">{{ quickQrSubtitle }}</DialogDescription>
        </DialogHeader>
        <div class="flex flex-col items-center justify-center py-3 gap-2">
          <div class="size-48 rounded-xl bg-white p-2.5 border border-border/70 flex items-center justify-center shadow-sm">
            <Loader2 v-if="quickQrLoading" class="size-6 animate-spin text-muted-foreground" />
            <img v-else-if="quickQrDataUrl" :src="quickQrDataUrl" alt="闪传二维码" class="size-full object-contain" />
          </div>
          <span class="text-[0.6875rem] text-muted-foreground">使用手机扫码快速获取内容</span>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" class="w-full cursor-pointer" @click="showQuickQrDialog = false">关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 图片灯箱 -->
    <Dialog :open="Boolean(lightboxUrl)" @update:open="!$event && (lightboxUrl = null)">
      <DialogContent class="max-w-[92vw] sm:max-w-[82vw] p-2 bg-background/95">
        <DialogHeader class="sr-only">
          <DialogTitle>图片预览</DialogTitle>
          <DialogDescription>大图预览</DialogDescription>
        </DialogHeader>
        <div class="flex items-center justify-center max-h-[82vh] overflow-auto">
          <img v-if="lightboxUrl" :src="lightboxUrl" alt="预览图" class="max-h-[80vh] max-w-full rounded-md object-contain" />
        </div>
      </DialogContent>
    </Dialog>
    </TooltipProvider>
  </div>
</template>
