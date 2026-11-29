<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue';
import { imgbedApi, type ImgbedProfile, type ImgbedItem, type ImgbedProvider } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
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
  Upload,
  Copy,
  Trash2,
  SlidersHorizontal,
  RefreshCw,
  Search,
  Plus,
  Check,
  Star,
  Pencil,
  ExternalLink,
  Loader2,
  Image as ImageIcon,
  Film,
  HardDrive,
  Cloud,
  Send,
  Webhook,
  X,
} from 'lucide-vue-next';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    providerFilter?: string;
  }>(),
  {
    active: false,
    providerFilter: 'all',
  }
);

const emit = defineEmits<{
  'update:providerFilter': [provider: string];
}>();

const profiles = ref<ImgbedProfile[]>([]);
const items = ref<ImgbedItem[]>([]);
const totalItems = ref(0);
const selectedProfileId = ref<string>('');
const searchQuery = ref('');
const loadingItems = ref(false);
const uploading = ref(false);
const uploadProgressText = ref('');
const isDraggingOver = ref(false);
const fileInputRef = ref<HTMLInputElement | null>(null);

// 最近一次上传结果（便于秒复制多种格式）
const latestResult = ref<{
  item: ImgbedItem;
  fullUrl: string;
} | null>(null);

// 大图/视频预览弹窗
const previewItem = ref<ImgbedItem | null>(null);

// 渠道管理弹窗
const showConfigDialog = ref(false);
const editingProfileId = ref<string | null>(null);
const savingProfile = ref(false);
const showProfileForm = ref(false);

const profileForm = reactive<{
  name: string;
  provider: ImgbedProvider;
  is_default: boolean;
  // local
  public_base_url: string;
  // r2
  use_system_r2: boolean;
  account_id: string;
  access_key_id: string;
  secret_access_key: string;
  bucket_name: string;
  public_domain: string;
  path_prefix: string;
  // telegram
  bot_token: string;
  chat_id: string;
  api_base: string;
  public_proxy_url: string;
  // custom
  endpoint: string;
  method: 'POST' | 'PUT';
  file_field: string;
  headers_json: string;
  extra_fields_json: string;
  response_url_path: string;
  url_prefix: string;
  max_size_mb: number;
}>({
  name: '',
  provider: 'custom',
  is_default: false,
  public_base_url: '',
  use_system_r2: true,
  account_id: '',
  access_key_id: '',
  secret_access_key: '',
  bucket_name: '',
  public_domain: '',
  path_prefix: 'imgbed',
  bot_token: '',
  chat_id: '',
  api_base: 'https://api.telegram.org',
  public_proxy_url: '',
  endpoint: '',
  method: 'POST',
  file_field: 'file',
  headers_json: '',
  extra_fields_json: '',
  response_url_path: '',
  url_prefix: '',
  max_size_mb: 20,
});

const providerLabels: Record<ImgbedProvider, string> = {
  local: '本机存储',
  r2: 'Cloudflare R2',
  telegram: 'Telegram',
  custom: '自定义接口',
};

const activeProfile = computed(() =>
  profiles.value.find((p) => p.id === selectedProfileId.value) ||
  profiles.value.find((p) => p.is_default) ||
  profiles.value[0] ||
  null
);

function resolveFullUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  if (rawUrl.startsWith('/') && typeof window !== 'undefined') {
    return `${window.location.origin}${rawUrl}`;
  }
  return rawUrl;
}

function isVideoItem(item: ImgbedItem): boolean {
  return (item.mime_type || '').startsWith('video/');
}

function formatSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function buildSnippet(item: ImgbedItem, format: 'url' | 'markdown' | 'html' | 'bbcode'): string {
  const fullUrl = resolveFullUrl(item.url);
  const safeAlt = (item.filename || 'image').replace(/[\[\]()\r\n]/g, '');
  const isVid = isVideoItem(item);
  if (format === 'url') return fullUrl;
  if (format === 'markdown') return isVid ? `[${safeAlt}](${fullUrl})` : `![${safeAlt}](${fullUrl})`;
  if (format === 'html') {
    return isVid ? `<video src="${fullUrl}" controls></video>` : `<img src="${fullUrl}" alt="${safeAlt}" />`;
  }
  return isVid ? `[url]${fullUrl}[/url]` : `[img]${fullUrl}[/img]`;
}

async function copyFormat(item: ImgbedItem, format: 'url' | 'markdown' | 'html' | 'bbcode') {
  const text = buildSnippet(item, format);
  try {
    await navigator.clipboard.writeText(text);
    const labelMap = { url: '直链 URL', markdown: 'Markdown', html: 'HTML', bbcode: 'BBCode' };
    toast.success(`已复制 ${labelMap[format]}`);
  } catch {
    toast.error('复制失败，请检查浏览器剪贴板权限');
  }
}

async function loadProfiles() {
  try {
    const { data } = await imgbedApi.getProfiles();
    profiles.value = data.profiles || [];
    if (!selectedProfileId.value || !profiles.value.some((p) => p.id === selectedProfileId.value)) {
      const def = profiles.value.find((p) => p.is_default) || profiles.value[0];
      selectedProfileId.value = def ? def.id : '';
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载图床渠道失败');
  }
}

async function loadItems() {
  loadingItems.value = true;
  try {
    const params: { provider?: string; search?: string; limit: number } = { limit: 120 };
    if (props.providerFilter && props.providerFilter !== 'all') {
      params.provider = props.providerFilter;
    }
    if (searchQuery.value.trim()) {
      params.search = searchQuery.value.trim();
    }
    const { data } = await imgbedApi.getItems(params);
    items.value = data.items || [];
    totalItems.value = data.total || 0;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载图片记录失败');
  } finally {
    loadingItems.value = false;
  }
}

async function uploadFiles(fileList: File[] | FileList) {
  const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
  if (!files.length) return;
  if (uploading.value) return;

  uploading.value = true;
  let successCount = 0;
  let lastUploadedItem: ImgbedItem | null = null;

  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      uploadProgressText.value = `正在上传 (${i + 1}/${files.length}): ${f.name}`;
      try {
        const { data } = await imgbedApi.upload(f, selectedProfileId.value || undefined);
        if (data?.item) {
          successCount++;
          lastUploadedItem = data.item;
        }
      } catch (err: any) {
        toast.error(`${f.name}: ${err?.response?.data?.error || '上传失败'}`);
      }
    }

    if (lastUploadedItem) {
      latestResult.value = {
        item: lastUploadedItem,
        fullUrl: resolveFullUrl(lastUploadedItem.url),
      };
      toast.success(successCount > 1 ? `已成功上传 ${successCount} 个文件` : '上传成功，点击即可复制链接');
      await loadItems();
    }
  } finally {
    uploading.value = false;
    uploadProgressText.value = '';
    if (fileInputRef.value) fileInputRef.value.value = '';
  }
}

function onFileChange(e: Event) {
  const target = e.target as HTMLInputElement;
  if (target.files && target.files.length > 0) {
    uploadFiles(target.files);
  }
}

function onDrop(e: DragEvent) {
  e.preventDefault();
  isDraggingOver.value = false;
  if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
    uploadFiles(e.dataTransfer.files);
  }
}

function onPaste(e: ClipboardEvent) {
  if (!props.active || showConfigDialog.value) return;
  const activeTag = (document.activeElement?.tagName || '').toLowerCase();
  if (activeTag === 'input' || activeTag === 'textarea') return;
  const clipFiles = e.clipboardData?.files;
  if (clipFiles && clipFiles.length > 0) {
    const mediaFiles = Array.from(clipFiles).filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (mediaFiles.length > 0) {
      e.preventDefault();
      uploadFiles(mediaFiles);
    }
  }
}

async function handleDeleteItem(item: ImgbedItem) {
  const ok = await confirmDialog({
    title: '删除文件记录',
    message: `确定要删除「${item.filename}」吗？本机存储与 R2 将同步清理底层文件。`,
    confirmText: '确认删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await imgbedApi.deleteItem(item.id);
    items.value = items.value.filter((x) => x.id !== item.id);
    totalItems.value = Math.max(0, totalItems.value - 1);
    if (latestResult.value?.item.id === item.id) latestResult.value = null;
    if (previewItem.value?.id === item.id) previewItem.value = null;
    toast.success('已删除');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

// ==================== 渠道管理表单 ====================

function resetProfileForm(provider: ImgbedProvider = 'custom') {
  editingProfileId.value = null;
  profileForm.name = '';
  profileForm.provider = provider;
  profileForm.is_default = false;
  profileForm.public_base_url = '';
  profileForm.use_system_r2 = true;
  profileForm.account_id = '';
  profileForm.access_key_id = '';
  profileForm.secret_access_key = '';
  profileForm.bucket_name = '';
  profileForm.public_domain = '';
  profileForm.path_prefix = 'imgbed';
  profileForm.bot_token = '';
  profileForm.chat_id = '';
  profileForm.api_base = 'https://api.telegram.org';
  profileForm.public_proxy_url = '';
  profileForm.endpoint = '';
  profileForm.method = 'POST';
  profileForm.file_field = 'file';
  profileForm.headers_json = '';
  profileForm.extra_fields_json = '';
  profileForm.response_url_path = '';
  profileForm.url_prefix = '';
  profileForm.max_size_mb = 20;
}

function openCreateProfile(provider: ImgbedProvider = 'custom') {
  resetProfileForm(provider);
  showProfileForm.value = true;
}

function openEditProfile(profile: ImgbedProfile) {
  resetProfileForm(profile.provider);
  editingProfileId.value = profile.id;
  profileForm.name = profile.name;
  profileForm.provider = profile.provider;
  profileForm.is_default = profile.is_default;
  const c = profile.config || {};
  if (profile.provider === 'local') {
    profileForm.public_base_url = c.public_base_url || '';
  } else if (profile.provider === 'r2') {
    profileForm.use_system_r2 = Boolean(c.use_system_r2);
    profileForm.account_id = c.account_id || '';
    profileForm.access_key_id = c.access_key_id || '';
    profileForm.secret_access_key = c.secret_access_key || '';
    profileForm.bucket_name = c.bucket_name || '';
    profileForm.public_domain = c.public_domain || '';
    profileForm.path_prefix = c.path_prefix || 'imgbed';
  } else if (profile.provider === 'telegram') {
    profileForm.bot_token = c.bot_token || '';
    profileForm.chat_id = c.chat_id || '';
    profileForm.api_base = c.api_base || 'https://api.telegram.org';
    profileForm.public_proxy_url = c.public_proxy_url || '';
  } else if (profile.provider === 'custom') {
    profileForm.endpoint = c.endpoint || '';
    profileForm.method = c.method === 'PUT' ? 'PUT' : 'POST';
    profileForm.file_field = c.file_field || 'file';
    profileForm.headers_json = c.headers_json || '';
    profileForm.extra_fields_json = c.extra_fields_json || '';
    profileForm.response_url_path = c.response_url_path || '';
    profileForm.url_prefix = c.url_prefix || '';
    profileForm.max_size_mb = Number(c.max_size_mb) || 20;
  }
  showProfileForm.value = true;
}

function buildProfileConfigPayload(): Record<string, any> {
  if (profileForm.provider === 'local') {
    return { public_base_url: profileForm.public_base_url.trim() };
  }
  if (profileForm.provider === 'r2') {
    return {
      use_system_r2: profileForm.use_system_r2,
      account_id: profileForm.account_id.trim(),
      access_key_id: profileForm.access_key_id.trim(),
      secret_access_key: profileForm.secret_access_key.trim(),
      bucket_name: profileForm.bucket_name.trim(),
      public_domain: profileForm.public_domain.trim(),
      path_prefix: profileForm.path_prefix.trim(),
    };
  }
  if (profileForm.provider === 'telegram') {
    return {
      bot_token: profileForm.bot_token.trim(),
      chat_id: profileForm.chat_id.trim(),
      api_base: profileForm.api_base.trim() || 'https://api.telegram.org',
      public_proxy_url: profileForm.public_proxy_url.trim(),
    };
  }
  return {
    endpoint: profileForm.endpoint.trim(),
    method: profileForm.method,
    file_field: profileForm.file_field.trim() || 'file',
    headers_json: profileForm.headers_json.trim(),
    extra_fields_json: profileForm.extra_fields_json.trim(),
    response_url_path: profileForm.response_url_path.trim(),
    url_prefix: profileForm.url_prefix.trim(),
    max_size_mb: Number(profileForm.max_size_mb) || 20,
  };
}

async function handleSaveProfile() {
  if (!profileForm.name.trim()) {
    toast.error('请填写渠道名称');
    return;
  }
  savingProfile.value = true;
  try {
    const payload = {
      name: profileForm.name.trim(),
      provider: profileForm.provider,
      is_default: profileForm.is_default,
      config: buildProfileConfigPayload(),
    };
    if (editingProfileId.value) {
      await imgbedApi.updateProfile(editingProfileId.value, payload);
      toast.success('图床渠道已更新');
    } else {
      const { data } = await imgbedApi.createProfile(payload);
      if (data?.profile?.id) selectedProfileId.value = data.profile.id;
      toast.success('图床渠道已添加');
    }
    showProfileForm.value = false;
    await loadProfiles();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存渠道配置失败');
  } finally {
    savingProfile.value = false;
  }
}

async function handleSetDefault(profile: ImgbedProfile) {
  try {
    await imgbedApi.setDefaultProfile(profile.id);
    selectedProfileId.value = profile.id;
    toast.success(`已将「${profile.name}」设为默认上传渠道`);
    await loadProfiles();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '设置默认渠道失败');
  }
}

async function handleDeleteProfile(profile: ImgbedProfile) {
  const ok = await confirmDialog({
    title: '删除上传渠道',
    message: `确定要删除渠道「${profile.name}」吗？已上传历史记录将保留。`,
    confirmText: '确认删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await imgbedApi.deleteProfile(profile.id);
    toast.success('渠道已删除');
    await loadProfiles();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除渠道失败');
  }
}

function setProviderFilter(provider: string) {
  emit('update:providerFilter', provider);
}

function openProfileManager() {
  showProfileForm.value = false;
  showConfigDialog.value = true;
}

defineExpose({
  setProviderFilter,
  openProfileManager,
  reload: () => Promise.all([loadProfiles(), loadItems()]),
});

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(searchQuery, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadItems(), 220);
});

watch(
  () => props.providerFilter,
  () => {
    loadItems();
  }
);

onMounted(() => {
  loadProfiles();
  loadItems();
  window.addEventListener('paste', onPaste);
});

onUnmounted(() => {
  window.removeEventListener('paste', onPaste);
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <div class="flex-1 flex flex-col min-h-screen w-full bg-background">
    <div
      class="flex-1 w-full max-w-[1440px] mx-auto px-3.5 sm:px-6 pb-10 space-y-5 box-border"
      style="padding-top: max(1.5rem, calc(0.75rem + env(safe-area-inset-top, 0px)));"
    >
      <!-- 顶部标题与渠道切换栏 -->
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 class="text-base sm:text-lg font-semibold tracking-tight text-foreground m-0">极速图床</h1>
          <p class="text-xs text-muted-foreground m-0 mt-0.5">
            支持本机存储、Cloudflare R2、Telegram 与自定义上传接口，可直接拖拽、点选或 Ctrl+V 粘贴上传
          </p>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 bg-card border border-border rounded-lg px-2.5 h-8">
            <span class="text-[11px] text-muted-foreground shrink-0">上传渠道</span>
            <select
              v-model="selectedProfileId"
              class="bg-transparent text-xs font-medium text-foreground outline-none cursor-pointer pr-1 max-w-[170px]"
            >
              <option v-for="p in profiles" :key="p.id" :value="p.id">
                {{ p.name }}{{ p.is_default ? ' (默认)' : '' }}
              </option>
            </select>
          </div>

          <Button size="sm" variant="outline" class="h-8 gap-1.5 text-xs cursor-pointer" @click="openProfileManager">
            <SlidersHorizontal class="h-3.5 w-3.5" />
            <span>渠道配置</span>
          </Button>

          <Button
            size="sm"
            variant="ghost"
            class="h-8 w-8 p-0 cursor-pointer"
            title="刷新列表"
            @click="loadItems"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loadingItems }" />
          </Button>
        </div>
      </div>

      <!-- 上传拖拽与剪贴板粘贴区 -->
      <div
        class="relative rounded-xl border-2 border-dashed transition-all duration-150 px-5 py-7 sm:py-9 text-center cursor-pointer select-none"
        :class="
          isDraggingOver
            ? 'border-primary bg-primary/5'
            : 'border-border/80 bg-card/50 hover:border-foreground/30 hover:bg-muted/30'
        "
        @click="fileInputRef?.click()"
        @dragover.prevent="isDraggingOver = true"
        @dragleave.prevent="isDraggingOver = false"
        @drop="onDrop"
      >
        <input
          ref="fileInputRef"
          type="file"
          class="hidden"
          multiple
          accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/x-icon,video/mp4,video/webm,video/quicktime"
          @change="onFileChange"
        />

        <div class="flex flex-col items-center gap-2">
          <div class="h-10 w-10 rounded-full bg-muted flex items-center justify-center text-foreground">
            <Loader2 v-if="uploading" class="h-5 w-5 animate-spin" />
            <Upload v-else class="h-5 w-5" />
          </div>
          <p class="text-sm font-medium text-foreground m-0">
            {{ uploading ? uploadProgressText : '点击选择、拖拽文件到此处，或直接 Ctrl+V 粘贴截图上传' }}
          </p>
          <p class="text-xs text-muted-foreground m-0">
            当前目标：
            <span class="font-medium text-foreground">{{ activeProfile?.name || '本机存储' }}</span>
            · 支持 PNG / JPG / GIF / WebP / AVIF / MP4 / WebM
          </p>
        </div>
      </div>

      <!-- 最新上传快捷复制条 -->
      <div
        v-if="latestResult"
        class="rounded-xl border border-border bg-card p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center gap-3"
      >
        <div class="flex items-center gap-3 min-w-0 flex-1">
          <div class="h-11 w-11 rounded-lg overflow-hidden bg-muted border border-border/60 shrink-0 flex items-center justify-center">
            <video
              v-if="isVideoItem(latestResult.item)"
              :src="latestResult.fullUrl"
              class="h-full w-full object-cover"
              muted
            />
            <img
              v-else
              :src="latestResult.fullUrl"
              :alt="latestResult.item.filename"
              class="h-full w-full object-cover"
            />
          </div>
          <div class="min-w-0 flex-1">
            <div class="text-xs font-medium text-foreground truncate">{{ latestResult.item.filename }}</div>
            <div class="text-[11px] font-mono text-muted-foreground truncate mt-0.5">{{ latestResult.fullUrl }}</div>
          </div>
        </div>
        <div class="flex items-center gap-1.5 flex-wrap shrink-0">
          <Button size="sm" variant="default" class="h-7 px-2.5 text-xs cursor-pointer" @click="copyFormat(latestResult.item, 'url')">
            复制直链
          </Button>
          <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs cursor-pointer" @click="copyFormat(latestResult.item, 'markdown')">
            Markdown
          </Button>
          <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs cursor-pointer" @click="copyFormat(latestResult.item, 'html')">
            HTML
          </Button>
          <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs cursor-pointer" @click="copyFormat(latestResult.item, 'bbcode')">
            BBCode
          </Button>
          <Button size="sm" variant="ghost" class="h-7 w-7 p-0 cursor-pointer" @click="latestResult = null">
            <X class="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <!-- 搜索与历史筛选工具栏 -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="flex items-center gap-2">
          <span class="text-xs font-semibold text-foreground/90">上传历史</span>
          <Badge variant="secondary" class="text-[10px] font-mono">{{ totalItems }}</Badge>
        </div>
        <div class="relative w-full sm:w-64">
          <Search class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
          <Input
            v-model="searchQuery"
            placeholder="搜索文件名或链接..."
            class="h-8 pl-8 text-xs"
          />
        </div>
      </div>

      <!-- 历史图库网格 -->
      <div v-if="loadingItems && !items.length" class="py-16 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="h-6 w-6 animate-spin mb-2" />
        <span class="text-xs">正在加载图床记录...</span>
      </div>

      <div v-else-if="!items.length" class="py-16 flex flex-col items-center justify-center text-center text-muted-foreground">
        <ImageIcon class="h-10 w-10 mb-2 stroke-[1.5] opacity-40" />
        <p class="text-xs m-0">暂无上传记录，拖入或粘贴图片即可开始使用</p>
      </div>

      <div v-else class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
        <div
          v-for="item in items"
          :key="item.id"
          class="group rounded-xl border border-border bg-card overflow-hidden flex flex-col transition-all hover:border-foreground/25 hover:shadow-sm"
        >
          <!-- 缩略图 -->
          <div
            class="relative aspect-[4/3] bg-muted/60 overflow-hidden cursor-pointer flex items-center justify-center"
            @click="previewItem = item"
          >
            <video
              v-if="isVideoItem(item)"
              :src="resolveFullUrl(item.url)"
              class="h-full w-full object-cover"
              muted
              preload="metadata"
            />
            <img
              v-else
              :src="resolveFullUrl(item.url)"
              :alt="item.filename"
              loading="lazy"
              class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            />
            <span class="absolute top-1.5 left-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-background/85 backdrop-blur text-foreground border border-border/60">
              {{ item.profile_name || providerLabels[item.provider] }}
            </span>
            <span
              v-if="isVideoItem(item)"
              class="absolute top-1.5 right-1.5 text-[10px] px-1.5 py-0.5 rounded bg-black/70 text-white inline-flex items-center gap-0.5"
            >
              <Film class="h-3 w-3" /> 视频
            </span>
          </div>

          <!-- 信息与快捷按钮 -->
          <div class="p-2.5 flex flex-col gap-2">
            <div class="min-w-0">
              <div class="text-xs font-medium text-foreground truncate" :title="item.filename">{{ item.filename }}</div>
              <div class="flex items-center justify-between text-[10px] text-muted-foreground mt-0.5">
                <span>{{ formatSize(item.size) }}</span>
                <span>{{ formatDate(item.created_at) }}</span>
              </div>
            </div>

            <div class="flex items-center gap-1 pt-1 border-t border-border/50">
              <Button
                size="sm"
                variant="secondary"
                class="h-6 px-2 text-[11px] flex-1 cursor-pointer"
                @click="copyFormat(item, 'url')"
              >
                <Copy class="h-3 w-3 mr-1" /> URL
              </Button>
              <Button
                size="sm"
                variant="outline"
                class="h-6 px-2 text-[11px] flex-1 cursor-pointer"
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

    <!-- 媒体大图预览弹窗 -->
    <Dialog :open="!!previewItem" @update:open="(v) => { if (!v) previewItem = null; }">
      <DialogContent class="sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle class="truncate pr-6 text-sm">{{ previewItem?.filename }}</DialogTitle>
          <DialogDescription class="sr-only">图床文件预览与快捷复制链接</DialogDescription>
        </DialogHeader>
        <div v-if="previewItem" class="space-y-3">
          <div class="max-h-[60vh] overflow-auto rounded-lg bg-muted/40 border border-border flex items-center justify-center p-2">
            <video
              v-if="isVideoItem(previewItem)"
              :src="resolveFullUrl(previewItem.url)"
              controls
              class="max-h-[56vh] max-w-full rounded"
            />
            <img
              v-else
              :src="resolveFullUrl(previewItem.url)"
              :alt="previewItem.filename"
              class="max-h-[56vh] max-w-full object-contain rounded"
            />
          </div>
          <div class="text-[11px] font-mono bg-muted/50 px-2.5 py-1.5 rounded-md break-all text-muted-foreground">
            {{ resolveFullUrl(previewItem.url) }}
          </div>
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div class="flex items-center gap-1.5 flex-wrap">
              <Button size="sm" class="h-7 text-xs cursor-pointer" @click="copyFormat(previewItem, 'url')">复制 URL</Button>
              <Button size="sm" variant="outline" class="h-7 text-xs cursor-pointer" @click="copyFormat(previewItem, 'markdown')">Markdown</Button>
              <Button size="sm" variant="outline" class="h-7 text-xs cursor-pointer" @click="copyFormat(previewItem, 'html')">HTML</Button>
              <Button size="sm" variant="outline" class="h-7 text-xs cursor-pointer" @click="copyFormat(previewItem, 'bbcode')">BBCode</Button>
            </div>
            <a
              :href="resolveFullUrl(previewItem.url)"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <span>新窗口打开</span>
              <ExternalLink class="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </DialogContent>
    </Dialog>

    <!-- 上传渠道配置弹窗 -->
    <Dialog v-model:open="showConfigDialog">
      <DialogContent class="sm:max-w-[620px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{{ showProfileForm ? (editingProfileId ? '编辑上传渠道' : '新增上传渠道') : '图床上传渠道配置' }}</DialogTitle>
          <DialogDescription>
            支持配置本机存储、Cloudflare R2、Telegram Bot 以及任意自定义 HTTP 上传接口。
          </DialogDescription>
        </DialogHeader>

        <!-- 渠道列表视图 -->
        <div v-if="!showProfileForm" class="space-y-3 py-1">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="text-xs text-muted-foreground">已配置 {{ profiles.length }} 个渠道</span>
            <div class="flex items-center gap-1.5 flex-wrap">
              <Button size="sm" variant="outline" class="h-7 text-xs gap-1 cursor-pointer" @click="openCreateProfile('r2')">
                <Cloud class="h-3.5 w-3.5" /> + CF R2
              </Button>
              <Button size="sm" variant="outline" class="h-7 text-xs gap-1 cursor-pointer" @click="openCreateProfile('telegram')">
                <Send class="h-3.5 w-3.5" /> + Telegram
              </Button>
              <Button size="sm" class="h-7 text-xs gap-1 cursor-pointer" @click="openCreateProfile('custom')">
                <Plus class="h-3.5 w-3.5" /> 自定义接口
              </Button>
            </div>
          </div>

          <div class="space-y-2">
            <div
              v-for="p in profiles"
              :key="p.id"
              class="rounded-lg border border-border bg-card p-3 flex items-center justify-between gap-3"
            >
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="h-8 w-8 rounded-md bg-muted flex items-center justify-center shrink-0 text-foreground">
                  <HardDrive v-if="p.provider === 'local'" class="h-4 w-4" />
                  <Cloud v-else-if="p.provider === 'r2'" class="h-4 w-4" />
                  <Send v-else-if="p.provider === 'telegram'" class="h-4 w-4" />
                  <Webhook v-else class="h-4 w-4" />
                </div>
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5">
                    <span class="text-xs font-semibold text-foreground truncate">{{ p.name }}</span>
                    <Badge v-if="p.is_default" variant="default" class="text-[10px] h-4 px-1.5">默认</Badge>
                    <Badge variant="secondary" class="text-[10px] h-4 px-1.5">{{ providerLabels[p.provider] }}</Badge>
                  </div>
                  <div class="text-[11px] text-muted-foreground truncate mt-0.5">
                    <template v-if="p.provider === 'local'">{{ p.config?.public_base_url || '相对路径 /api/imgbed/raw/...' }}</template>
                    <template v-else-if="p.provider === 'r2'">{{ p.config?.use_system_r2 ? '复用系统存储 R2 配置' : (p.config?.bucket_name || 'R2 存储桶') }}</template>
                    <template v-else-if="p.provider === 'telegram'">Chat ID: {{ p.config?.chat_id }}</template>
                    <template v-else>{{ p.config?.endpoint }}</template>
                  </div>
                </div>
              </div>

              <div class="flex items-center gap-1 shrink-0">
                <Button
                  v-if="!p.is_default"
                  size="sm"
                  variant="ghost"
                  class="h-7 px-2 text-xs cursor-pointer"
                  title="设为默认"
                  @click="handleSetDefault(p)"
                >
                  <Star class="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  class="h-7 px-2 text-xs cursor-pointer"
                  title="编辑"
                  @click="openEditProfile(p)"
                >
                  <Pencil class="h-3.5 w-3.5" />
                </Button>
                <Button
                  v-if="p.id !== 'local'"
                  size="sm"
                  variant="ghost"
                  class="h-7 px-2 text-xs text-muted-foreground hover:text-destructive cursor-pointer"
                  title="删除"
                  @click="handleDeleteProfile(p)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </div>

        <!-- 新增 / 编辑渠道表单 -->
        <div v-else class="space-y-3.5 py-1">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">渠道名称 *</label>
              <Input v-model="profileForm.name" placeholder="例如：主站 R2 / 私人 TG / 外部图床" class="h-8 text-xs" />
            </div>
            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">驱动类型 *</label>
              <select
                v-model="profileForm.provider"
                :disabled="editingProfileId === 'local'"
                class="w-full h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none"
              >
                <option value="local">本机存储 (Local)</option>
                <option value="r2">Cloudflare R2</option>
                <option value="telegram">Telegram Bot</option>
                <option value="custom">自定义上传接口 (Custom API)</option>
              </select>
            </div>
          </div>

          <!-- 1. 本机存储 -->
          <template v-if="profileForm.provider === 'local'">
            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">公开访问前缀（可选）</label>
              <Input v-model="profileForm.public_base_url" placeholder="留空则自动使用当前站点域名，例如 https://nav.example.com" class="h-8 text-xs" />
            </div>
          </template>

          <!-- 2. Cloudflare R2 -->
          <template v-else-if="profileForm.provider === 'r2'">
            <label class="flex items-center gap-2 text-xs cursor-pointer select-none">
              <input v-model="profileForm.use_system_r2" type="checkbox" class="rounded border-input" />
              <span>复用「系统设置 → 常规/存储」中已配置的 Cloudflare R2 凭据</span>
            </label>

            <div v-if="!profileForm.use_system_r2" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">Account ID (32位十六进制) *</label>
                <Input v-model="profileForm.account_id" placeholder="32 位 Cloudflare Account ID" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">存储桶名称 (Bucket) *</label>
                <Input v-model="profileForm.bucket_name" placeholder="如 zenlink-images" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">Access Key ID *</label>
                <Input v-model="profileForm.access_key_id" placeholder="R2 Access Key ID" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">Secret Access Key *</label>
                <Input v-model="profileForm.secret_access_key" type="password" placeholder="留空或保持掩码则不修改原密钥" class="h-8 text-xs font-mono" />
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">公开访问域名（可选）</label>
                <Input v-model="profileForm.public_domain" placeholder="如 https://img.yourdomain.com（留空走服务端代理）" class="h-8 text-xs" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">对象路径前缀（可选）</label>
                <Input v-model="profileForm.path_prefix" placeholder="如 imgbed" class="h-8 text-xs font-mono" />
              </div>
            </div>
          </template>

          <!-- 3. Telegram -->
          <template v-else-if="profileForm.provider === 'telegram'">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">Bot Token *</label>
                <Input v-model="profileForm.bot_token" type="password" placeholder="123456789:AAH..." class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">Chat ID（频道/群组/个人）*</label>
                <Input v-model="profileForm.chat_id" placeholder="-1001234567890 或 @channel" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">Telegram API 地址（可选反代）</label>
                <Input v-model="profileForm.api_base" placeholder="默认 https://api.telegram.org" class="h-8 text-xs" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">对外访问域名（可选）</label>
                <Input v-model="profileForm.public_proxy_url" placeholder="留空则由本服务 /api/imgbed/tg/:id 安全代理" class="h-8 text-xs" />
              </div>
            </div>
            <p class="text-[11px] text-muted-foreground m-0">
              使用 <code>sendDocument</code> 原图无损上传至目标频道/会话，图片链接通过服务端代理访问，Bot Token 绝不对外暴露。
            </p>
          </template>

          <!-- 4. 自定义接口 -->
          <template v-else>
            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">上传接口地址 (Endpoint URL) *</label>
              <Input v-model="profileForm.endpoint" placeholder="https://api.example.com/upload" class="h-8 text-xs font-mono" />
            </div>
            <div class="grid grid-cols-3 gap-3">
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">请求方法</label>
                <select v-model="profileForm.method" class="w-full h-8 rounded-md border border-input bg-background px-2 text-xs">
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                </select>
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">文件表单字段</label>
                <Input v-model="profileForm.file_field" placeholder="file" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">大小上限 (MB)</label>
                <Input v-model.number="profileForm.max_size_mb" type="number" min="1" max="50" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">响应 JSON 链接路径</label>
                <Input v-model="profileForm.response_url_path" placeholder="如 attachment.url / data.links.url（留空自动识别）" class="h-8 text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">固定拼接前缀（返回相对路径时必填）</label>
                <Input v-model="profileForm.url_prefix" placeholder="如 https://cdn.example.com/uploadfile" class="h-8 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">自定义请求头 (JSON，可选)</label>
                <Textarea v-model="profileForm.headers_json" rows="2" placeholder='{"Authorization": "Bearer your-token"}' class="text-xs font-mono" />
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">附加表单字段 (JSON，可选)</label>
                <Textarea v-model="profileForm.extra_fields_json" rows="2" placeholder='{"strategy_id": "1"}' class="text-xs font-mono" />
              </div>
            </div>
          </template>

          <label class="flex items-center gap-2 text-xs cursor-pointer select-none pt-1">
            <input v-model="profileForm.is_default" type="checkbox" class="rounded border-input" />
            <span>保存后设为默认上传渠道</span>
          </label>
        </div>

        <DialogFooter>
          <template v-if="showProfileForm">
            <Button variant="outline" size="sm" class="cursor-pointer" @click="showProfileForm = false">返回列表</Button>
            <Button size="sm" class="cursor-pointer gap-1" :disabled="savingProfile" @click="handleSaveProfile">
              <Loader2 v-if="savingProfile" class="h-3.5 w-3.5 animate-spin" />
              <Check v-else class="h-3.5 w-3.5" />
              <span>保存渠道</span>
            </Button>
          </template>
          <template v-else>
            <Button variant="outline" size="sm" class="cursor-pointer" @click="showConfigDialog = false">完成</Button>
          </template>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
