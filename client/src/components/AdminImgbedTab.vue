<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { imgbedApi, type ImgbedProfile, type ImgbedProvider, type ImgbedCategory, type PublicImgbedProfileStatus } from '@/api';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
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
  HardDrive,
  Cloud,
  Send,
  Webhook,
  Folder,
  Plus,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  Check,
  Loader2,
  Globe,
  Copy,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-vue-next';

const siteStore = useSiteStore();

const emit = defineEmits<{
  changed: [];
}>();

const profiles = ref<ImgbedProfile[]>([]);
const categories = ref<ImgbedCategory[]>([]);
const loading = ref(false);
const showDialog = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);
const togglingId = ref<string | null>(null);

// 图片分类管理状态
const showCatDialog = ref(false);
const editingCat = ref<ImgbedCategory | null>(null);
const catNameInput = ref('');
const savingCat = ref(false);

// 公共图床服务状态
const publicCfg = reactive<{
  enabled: boolean;
  profileIds: string[];
  maxSizeMb: number;
  ratePerHour: number;
}>({
  enabled: false,
  profileIds: [],
  maxSizeMb: 5,
  ratePerHour: 20,
});
const publicProfileStatuses = ref<PublicImgbedProfileStatus[]>([]);
const loadingPublic = ref(false);
const savingPublic = ref(false);
const savingCompress = ref(false);

async function updateWebpCompress(patch: Partial<{ enabled: boolean; quality: number; maxDimension: number }>) {
  if (savingCompress.value) return;
  savingCompress.value = true;
  try {
    await siteStore.saveImgbedCompressSettings({
      enabled: patch.enabled !== undefined ? patch.enabled : siteStore.imgbedWebpEnabled,
      quality: patch.quality !== undefined ? patch.quality : siteStore.imgbedWebpQuality,
      maxDimension: patch.maxDimension !== undefined ? patch.maxDimension : siteStore.imgbedWebpMaxDimension,
    });
    toast.success('WebP 压缩设置已保存');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存 WebP 压缩设置失败');
  } finally {
    savingCompress.value = false;
  }
}

const publicImgbedUrl = computed(() => {
  if (typeof window === 'undefined') return '/imgbed';
  return `${window.location.origin}/imgbed`;
});

const eligiblePublicProfilesCount = computed(
  () => publicProfileStatuses.value.filter((p) => p.enabled && p.eligible).length
);

async function loadPublicSettings() {
  if (loadingPublic.value) return;
  loadingPublic.value = true;
  try {
    const { data } = await imgbedApi.getPublicSettings();
    publicCfg.enabled = Boolean(data.enabled);
    publicCfg.profileIds = Array.isArray(data.profileIds) ? [...data.profileIds] : [];
    publicCfg.maxSizeMb = Number(data.maxSizeMb) || 5;
    publicCfg.ratePerHour = Number(data.ratePerHour) || 20;
    publicProfileStatuses.value = data.profiles || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载公共图床配置失败');
  } finally {
    loadingPublic.value = false;
  }
}

function togglePublicProfile(profileId: string, checked: boolean) {
  const set = new Set(publicCfg.profileIds);
  if (checked) set.add(profileId);
  else set.delete(profileId);
  publicCfg.profileIds = Array.from(set);
}

async function savePublicSettings() {
  if (savingPublic.value) return;
  if (publicCfg.enabled && publicCfg.profileIds.length === 0) {
    toast.warning('启用公共图床前，请至少勾选一个支持独立直链的上传渠道');
    return;
  }
  savingPublic.value = true;
  try {
    const { data } = await imgbedApi.savePublicSettings({
      enabled: publicCfg.enabled,
      profileIds: publicCfg.profileIds,
      maxSizeMb: Math.min(20, Math.max(1, Math.round(Number(publicCfg.maxSizeMb) || 5))),
      ratePerHour: Math.min(200, Math.max(1, Math.round(Number(publicCfg.ratePerHour) || 20))),
    });
    publicCfg.enabled = data.enabled;
    publicCfg.profileIds = data.profileIds;
    publicCfg.maxSizeMb = data.maxSizeMb;
    publicCfg.ratePerHour = data.ratePerHour;
    await siteStore.fetchSettings();
    toast.success('公共图床配置已保存');
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存公共图床配置失败');
  } finally {
    savingPublic.value = false;
  }
}

async function copyPublicImgbedUrl() {
  try {
    await navigator.clipboard.writeText(publicImgbedUrl.value);
    toast.success('已复制公共图床访问链接');
  } catch {
    toast.error('复制失败，请手动复制');
  }
}

const providerLabels: Record<ImgbedProvider, string> = {
  local: '本机存储',
  r2: 'Cloudflare R2',
  telegram: 'Telegram',
  custom: '自定义接口',
};

const firstEnabledProfileId = computed(() => {
  const first = profiles.value.find((p) => p.enabled !== false);
  return first ? first.id : null;
});

const form = reactive<{
  name: string;
  provider: ImgbedProvider;
  enabled: boolean;
  public_base_url: string;
  use_system_r2: boolean;
  account_id: string;
  access_key_id: string;
  secret_access_key: string;
  bucket_name: string;
  public_domain: string;
  path_prefix: string;
  bot_token: string;
  chat_id: string;
  api_base: string;
  public_proxy_url: string;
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
  enabled: true,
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

const providerModel = computed({
  get: () => form.provider,
  set: (v: string) => {
    form.provider = v as ImgbedProvider;
  },
});

const methodModel = computed({
  get: () => form.method,
  set: (v: string) => {
    form.method = v === 'PUT' ? 'PUT' : 'POST';
  },
});

async function loadProfiles() {
  loading.value = true;
  try {
    const { data } = await imgbedApi.getProfiles();
    profiles.value = data.profiles || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载图床渠道失败');
  } finally {
    loading.value = false;
  }
  loadPublicSettings();
}

async function loadCategories() {
  try {
    const { data } = await imgbedApi.getCategories();
    categories.value = data.categories || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载图片分类失败');
  }
}

function resetForm(provider: ImgbedProvider = 'custom') {
  editingId.value = null;
  form.name = '';
  form.provider = provider;
  form.enabled = true;
  form.public_base_url = '';
  form.use_system_r2 = true;
  form.account_id = '';
  form.access_key_id = '';
  form.secret_access_key = '';
  form.bucket_name = '';
  form.public_domain = '';
  form.path_prefix = 'imgbed';
  form.bot_token = '';
  form.chat_id = '';
  form.api_base = 'https://api.telegram.org';
  form.public_proxy_url = '';
  form.endpoint = '';
  form.method = 'POST';
  form.file_field = 'file';
  form.headers_json = '';
  form.extra_fields_json = '';
  form.response_url_path = '';
  form.url_prefix = '';
  form.max_size_mb = 20;
}

function openCreate() {
  resetForm('custom');
  showDialog.value = true;
}

function openEdit(p: ImgbedProfile) {
  resetForm(p.provider);
  editingId.value = p.id;
  form.name = p.name;
  form.provider = p.provider;
  form.enabled = p.enabled !== false;
  const c = p.config || {};
  if (p.provider === 'local') {
    form.public_base_url = c.public_base_url || '';
  } else if (p.provider === 'r2') {
    form.use_system_r2 = Boolean(c.use_system_r2);
    form.account_id = c.account_id || '';
    form.access_key_id = c.access_key_id || '';
    form.secret_access_key = c.secret_access_key || '';
    form.bucket_name = c.bucket_name || '';
    form.public_domain = c.public_domain || '';
    form.path_prefix = c.path_prefix || 'imgbed';
  } else if (p.provider === 'telegram') {
    form.bot_token = c.bot_token || '';
    form.chat_id = c.chat_id || '';
    form.api_base = c.api_base || 'https://api.telegram.org';
    form.public_proxy_url = c.public_proxy_url || '';
  } else {
    form.endpoint = c.endpoint || '';
    form.method = c.method === 'PUT' ? 'PUT' : 'POST';
    form.file_field = c.file_field || 'file';
    form.headers_json = c.headers_json || '';
    form.extra_fields_json = c.extra_fields_json || '';
    form.response_url_path = c.response_url_path || '';
    form.url_prefix = c.url_prefix || '';
    form.max_size_mb = Number(c.max_size_mb) || 20;
  }
  showDialog.value = true;
}

function buildConfigPayload(): Record<string, any> {
  if (form.provider === 'local') {
    return { public_base_url: form.public_base_url.trim() };
  }
  if (form.provider === 'r2') {
    return {
      use_system_r2: form.use_system_r2,
      account_id: form.account_id.trim(),
      access_key_id: form.access_key_id.trim(),
      secret_access_key: form.secret_access_key.trim(),
      bucket_name: form.bucket_name.trim(),
      public_domain: form.public_domain.trim(),
      path_prefix: form.path_prefix.trim(),
    };
  }
  if (form.provider === 'telegram') {
    return {
      bot_token: form.bot_token.trim(),
      chat_id: form.chat_id.trim(),
      api_base: form.api_base.trim() || 'https://api.telegram.org',
      public_proxy_url: form.public_proxy_url.trim(),
    };
  }
  return {
    endpoint: form.endpoint.trim(),
    method: form.method,
    file_field: form.file_field.trim() || 'file',
    headers_json: form.headers_json.trim(),
    extra_fields_json: form.extra_fields_json.trim(),
    response_url_path: form.response_url_path.trim(),
    url_prefix: form.url_prefix.trim(),
    max_size_mb: Number(form.max_size_mb) || 20,
  };
}

async function handleSave() {
  if (!form.name.trim()) {
    toast.error('请填写渠道名称');
    return;
  }
  saving.value = true;
  try {
    const payload = {
      name: form.name.trim(),
      provider: form.provider,
      enabled: form.enabled,
      config: buildConfigPayload(),
    };
    if (editingId.value) {
      await imgbedApi.updateProfile(editingId.value, payload);
      toast.success('图床渠道已更新');
    } else {
      await imgbedApi.createProfile(payload);
      toast.success('图床渠道已添加');
    }
    showDialog.value = false;
    await loadProfiles();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存渠道失败');
  } finally {
    saving.value = false;
  }
}

async function toggleEnabled(p: ImgbedProfile, nextEnabled: boolean) {
  if (togglingId.value === p.id) return;
  togglingId.value = p.id;
  try {
    await imgbedApi.updateProfile(p.id, { enabled: nextEnabled });
    p.enabled = nextEnabled;
    toast.success(nextEnabled ? `已启用「${p.name}」` : `已停用「${p.name}」`);
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新状态失败');
  } finally {
    togglingId.value = null;
  }
}

async function moveProfile(idx: number, delta: -1 | 1) {
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= profiles.value.length) return;
  const list = [...profiles.value];
  const [moved] = list.splice(idx, 1);
  list.splice(targetIdx, 0, moved);
  profiles.value = list.map((p, i) => ({ ...p, sort_order: i }));
  try {
    await imgbedApi.reorderProfiles(profiles.value.map((p) => p.id));
    toast.success('加载优先级已更新');
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '调整排序失败');
    await loadProfiles();
  }
}

async function handleDelete(p: ImgbedProfile) {
  const ok = await confirmDialog({
    title: '删除上传渠道',
    message: `确定删除渠道「${p.name}」吗？历史图片记录将保留。`,
    confirmText: '确认删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await imgbedApi.deleteProfile(p.id);
    toast.success('渠道已删除');
    await loadProfiles();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除渠道失败');
  }
}

// ==================== 图片分类管理 ====================

function openCreateCat() {
  editingCat.value = null;
  catNameInput.value = '';
  showCatDialog.value = true;
}

function openEditCat(cat: ImgbedCategory) {
  editingCat.value = cat;
  catNameInput.value = cat.name;
  showCatDialog.value = true;
}

async function handleSaveCat() {
  const name = catNameInput.value.trim();
  if (!name) {
    toast.error('请输入分类名称');
    return;
  }
  savingCat.value = true;
  try {
    if (editingCat.value) {
      await imgbedApi.updateCategory(editingCat.value.id, name);
      toast.success('图片分类已更新');
    } else {
      await imgbedApi.createCategory(name);
      toast.success('图片分类已添加');
    }
    showCatDialog.value = false;
    await loadCategories();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存分类失败');
  } finally {
    savingCat.value = false;
  }
}

async function handleDeleteCat(cat: ImgbedCategory) {
  const ok = await confirmDialog({
    title: '删除图片分类',
    message: `确定删除分类「${cat.name}」吗？该分类下的图片将移至「未分类」，不会被删除。`,
    confirmText: '确认删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await imgbedApi.deleteCategory(cat.id);
    toast.success('分类已删除');
    await loadCategories();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除分类失败');
  }
}

onMounted(() => {
  loadProfiles();
  loadCategories();
});
</script>

<template>
  <div class="space-y-6">
    <!-- 1. 多渠道上传与容灾排序 -->
    <div class="space-y-3.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h3 class="text-xs font-semibold text-foreground m-0">多渠道冗余与自动容灾</h3>
          <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
            上传时同步至所有已启用渠道；访问时按优先级自动跳转，异常自动切换备用渠道。
          </p>
        </div>
        <Button size="sm" class="h-8 text-xs gap-1.5 shrink-0 cursor-pointer" @click="openCreate">
          <Plus class="h-3.5 w-3.5" />
          <span>新增渠道</span>
        </Button>
      </div>

      <div v-if="loading && !profiles.length" class="py-10 flex items-center justify-center text-muted-foreground text-xs gap-2">
        <Loader2 class="h-4 w-4 animate-spin" />
        <span>正在加载渠道列表...</span>
      </div>

      <div v-else class="space-y-2">
        <div
          v-for="(p, idx) in profiles"
          :key="p.id"
          class="rounded-lg border border-border/80 bg-background/70 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 transition-opacity"
          :class="{ 'opacity-60': !p.enabled }"
        >
          <div class="flex items-center gap-2.5 min-w-0 flex-1">
            <span class="text-[0.6875rem] font-mono font-semibold text-muted-foreground w-6 text-center shrink-0">
              #{{ idx + 1 }}
            </span>
            <div class="h-8 w-8 rounded-md bg-muted flex items-center justify-center shrink-0 text-foreground">
              <HardDrive v-if="p.provider === 'local'" class="h-4 w-4" />
              <Cloud v-else-if="p.provider === 'r2'" class="h-4 w-4" />
              <Send v-else-if="p.provider === 'telegram'" class="h-4 w-4" />
              <Webhook v-else class="h-4 w-4" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-xs font-semibold text-foreground truncate max-w-full">{{ p.name }}</span>
                <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 whitespace-nowrap shrink-0">{{ providerLabels[p.provider] }}</Badge>
                <Badge v-if="firstEnabledProfileId === p.id" variant="default" class="text-[0.625rem] h-4 px-1.5 whitespace-nowrap shrink-0">主加载</Badge>
                <Badge v-else-if="!p.enabled" variant="outline" class="text-[0.625rem] h-4 px-1.5 text-muted-foreground whitespace-nowrap shrink-0">已停用</Badge>
              </div>
              <div class="text-[0.6875rem] text-muted-foreground truncate mt-0.5">
                <template v-if="p.provider === 'local'">{{ p.config?.public_base_url || '本机目录 /api/imgbed/raw/...' }}</template>
                <template v-else-if="p.provider === 'r2'">{{ p.config?.use_system_r2 ? '复用系统存储 R2 凭据' : (p.config?.bucket_name || 'R2 存储桶') }}</template>
                <template v-else-if="p.provider === 'telegram'">Chat ID: {{ p.config?.chat_id }}</template>
                <template v-else>{{ p.config?.endpoint }}</template>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-end sm:justify-start gap-1.5 shrink-0 pt-2 sm:pt-0 border-t border-border/50 sm:border-t-0">
            <div class="flex items-center gap-0.5">
              <Button
                size="sm"
                variant="ghost"
                class="h-7 w-7 p-0 cursor-pointer"
                title="上移优先级"
                :disabled="idx === 0"
                @click="moveProfile(idx, -1)"
              >
                <ArrowUp class="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label="下移优先级"
                class="h-7 w-7 p-0 active:scale-95 transition-all cursor-pointer"
                title="下移优先级"
                :disabled="idx === profiles.length - 1"
                @click="moveProfile(idx, 1)"
              >
                <ArrowDown class="h-3.5 w-3.5" />
              </Button>
            </div>
            <div class="px-1 flex items-center" :title="p.enabled ? '已启用（点击停用）' : '已停用（点击启用）'">
              <Switch
                :checked="p.enabled !== false"
                :disabled="togglingId === p.id"
                @update:checked="(val) => toggleEnabled(p, val)"
              />
            </div>
            <Button
              size="sm"
              variant="ghost"
              aria-label="编辑渠道"
              class="h-7 w-7 p-0 active:scale-95 transition-all cursor-pointer"
              title="编辑"
              @click="openEdit(p)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </Button>
            <Button
              v-if="p.id !== 'local'"
              size="sm"
              variant="ghost"
              aria-label="删除渠道"
              class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive active:scale-95 transition-all cursor-pointer"
              title="删除"
              @click="handleDelete(p)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 1.2 上传压缩与隐私清理 -->
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0">
          <SlidersHorizontal class="h-4 w-4 text-primary shrink-0" />
          <div class="min-w-0">
            <h3 class="text-xs font-semibold text-foreground m-0">WebP 自动压缩与 EXIF 清理</h3>
            <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
              上传前本地转 WebP 并抹除 GPS/相机信息，自动跳过 GIF 与视频
            </p>
          </div>
        </div>
        <Switch
          :checked="siteStore.imgbedWebpEnabled"
          :disabled="savingCompress"
          @update:checked="(v: boolean) => updateWebpCompress({ enabled: Boolean(v) })"
        />
      </div>

      <div v-if="siteStore.imgbedWebpEnabled" class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border/50">
        <div class="space-y-1">
          <label class="text-xs font-medium text-foreground">压缩画质</label>
          <Select
            :model-value="String(siteStore.imgbedWebpQuality)"
            :disabled="savingCompress"
            @update:model-value="(v) => updateWebpCompress({ quality: Number(v) })"
          >
            <SelectTrigger class="h-8 text-xs bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0.92">92% 高画质</SelectItem>
              <SelectItem value="0.85">85% 均衡（推荐）</SelectItem>
              <SelectItem value="0.75">75% 省流</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="space-y-1">
          <label class="text-xs font-medium text-foreground">最大边长限制</label>
          <Select
            :model-value="String(siteStore.imgbedWebpMaxDimension)"
            :disabled="savingCompress"
            @update:model-value="(v) => updateWebpCompress({ maxDimension: Number(v) })"
          >
            <SelectTrigger class="h-8 text-xs bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">保持原尺寸</SelectItem>
              <SelectItem value="2048">2048 px（推荐）</SelectItem>
              <SelectItem value="1600">1600 px</SelectItem>
              <SelectItem value="1280">1280 px</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 1.5 公共图床服务 -->
    <div class="space-y-3.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <div class="flex items-center gap-2">
            <Globe class="h-4 w-4 text-primary shrink-0" />
            <h3 class="text-xs font-semibold text-foreground m-0">公共图床服务</h3>
            <Badge v-if="publicCfg.enabled" variant="default" class="text-[0.625rem] h-4 px-1.5">已开放</Badge>
            <Badge v-else variant="outline" class="text-[0.625rem] h-4 px-1.5 text-muted-foreground">未开启</Badge>
          </div>
          <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
            开放后访客可在 <code class="px-1 rounded bg-muted">/imgbed</code> 使用下方勾选的直链渠道上传，禁用本站容灾链接。
          </p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <Button
            v-if="publicCfg.enabled"
            size="sm"
            variant="outline"
            class="h-8 text-xs gap-1.5 cursor-pointer"
            @click="copyPublicImgbedUrl"
          >
            <Copy class="h-3.5 w-3.5" />
            <span>复制公开地址</span>
          </Button>
          <Switch
            :checked="publicCfg.enabled"
            @update:checked="publicCfg.enabled = $event"
          />
        </div>
      </div>

      <div class="space-y-2.5">
        <div class="flex items-center justify-between text-xs">
          <span class="font-medium text-foreground">开放给公共用户的渠道</span>
          <span class="text-[0.6875rem] text-muted-foreground">仅支持具备独立外部直链的已启用渠道（R2 公网域名 / 自定义图床）</span>
        </div>

        <div v-if="loadingPublic && !publicProfileStatuses.length" class="py-6 text-center text-xs text-muted-foreground">
          正在检查渠道直链资格...
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label
            v-for="p in publicProfileStatuses"
            :key="p.id"
            class="rounded-lg border px-3 py-2.5 flex items-start gap-2.5 transition-colors"
            :class="[
              p.enabled && p.eligible
                ? publicCfg.profileIds.includes(p.id)
                  ? 'border-primary/70 bg-primary/5 cursor-pointer'
                  : 'border-border/80 bg-background/70 hover:border-border cursor-pointer'
                : 'border-border/50 bg-muted/25 opacity-65 cursor-not-allowed',
            ]"
          >
            <Checkbox
              class="mt-0.5 shrink-0"
              :checked="publicCfg.profileIds.includes(p.id)"
              :disabled="!p.enabled || !p.eligible"
              @update:checked="(val) => togglePublicProfile(p.id, Boolean(val))"
            />
            <div class="min-w-0 flex-1 space-y-0.5">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-xs font-medium text-foreground truncate">{{ p.name }}</span>
                <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5">{{ providerLabels[p.provider] }}</Badge>
                <Badge v-if="!p.enabled" variant="outline" class="text-[0.625rem] h-4 px-1.5 text-muted-foreground">未启用</Badge>
                <Badge v-else-if="p.eligible" variant="outline" class="text-[0.625rem] h-4 px-1.5 text-emerald-600 dark:text-emerald-400 border-emerald-500/40">支持直链</Badge>
                <Badge v-else variant="outline" class="text-[0.625rem] h-4 px-1.5 text-amber-600 dark:text-amber-400 border-amber-500/40">不可用</Badge>
              </div>
              <p v-if="!p.enabled" class="text-[0.6875rem] text-muted-foreground m-0">
                请先在上方启用该渠道后再开放
              </p>
              <p v-else-if="!p.eligible" class="text-[0.6875rem] text-muted-foreground m-0">
                {{ p.ineligibleReason }}
              </p>
              <p v-else class="text-[0.6875rem] text-muted-foreground m-0">
                上传后直接返回该渠道的独立外链 URL
              </p>
            </div>
          </label>
        </div>

        <div
          v-if="eligiblePublicProfilesCount === 0 && !loadingPublic"
          class="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400"
        >
          <ShieldAlert class="h-4 w-4 shrink-0 mt-0.5" />
          <span>当前暂无支持独立外链的已启用渠道。请先在上方新增并启用「配置了公网域名的 Cloudflare R2」或「自定义外部图床接口」。</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div class="space-y-1">
            <label class="text-xs font-medium text-foreground">单张图片大小上限 (MB)</label>
            <Input
              v-model.number="publicCfg.maxSizeMb"
              type="number"
              min="1"
              max="20"
              class="h-8 text-xs bg-background"
            />
            <p class="text-[0.6875rem] text-muted-foreground m-0">范围 1 ~ 20 MB，公共上传仅放行安全栅格图片</p>
          </div>
          <div class="space-y-1">
            <label class="text-xs font-medium text-foreground">单 IP 每小时上传次数上限</label>
            <Input
              v-model.number="publicCfg.ratePerHour"
              type="number"
              min="1"
              max="200"
              class="h-8 text-xs bg-background"
            />
            <p class="text-[0.6875rem] text-muted-foreground m-0">防止接口滥用（1 ~ 200 次/小时，默认 20）</p>
          </div>
        </div>

        <div class="flex items-center justify-between pt-2 border-t border-border/50">
          <span class="text-[0.6875rem] text-muted-foreground">
            已选 <strong class="text-foreground">{{ publicCfg.profileIds.length }}</strong> 个公共直链渠道 · 访客仅见自身本次上传记录，无法访问管理员图库
          </span>
          <Button
            size="sm"
            class="h-8 text-xs gap-1.5 cursor-pointer"
            :disabled="savingPublic"
            @click="savePublicSettings"
          >
            <Loader2 v-if="savingPublic" class="h-3.5 w-3.5 animate-spin" />
            <span>{{ savingPublic ? '保存中...' : '保存公共图床配置' }}</span>
          </Button>
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 2. 图片分类管理 -->
    <div class="space-y-3.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h3 class="text-xs font-semibold text-foreground m-0">图片分类管理</h3>
          <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
            用于在图床侧边栏筛选与快速归类图片。
          </p>
        </div>
        <Button size="sm" variant="outline" class="h-8 text-xs gap-1.5 shrink-0 cursor-pointer" @click="openCreateCat">
          <Plus class="h-3.5 w-3.5" />
          <span>新增分类</span>
        </Button>
      </div>

      <div v-if="!categories.length" class="py-8 text-center text-xs text-muted-foreground rounded-lg border border-dashed border-border/70">
        暂无自定义图片分类，点击右上角「新增分类」创建
      </div>

      <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div
          v-for="cat in categories"
          :key="cat.id"
          class="rounded-lg border border-border/80 bg-background/70 px-3 py-2 flex items-center justify-between gap-2"
        >
          <div class="flex items-center gap-2 min-w-0">
            <Folder class="h-4 w-4 text-muted-foreground shrink-0" />
            <span class="text-xs font-medium text-foreground truncate">{{ cat.name }}</span>
            <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 font-mono">{{ cat.count }} 张</Badge>
          </div>
          <div class="flex items-center gap-0.5 shrink-0">
            <Button
              size="sm"
              variant="ghost"
              class="h-7 w-7 p-0 cursor-pointer"
              title="重命名分类"
              @click="openEditCat(cat)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive cursor-pointer"
              title="删除分类"
              @click="handleDeleteCat(cat)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>

    <!-- 新增 / 编辑渠道弹窗 -->
    <Dialog v-model:open="showDialog">
      <DialogContent class="sm:max-w-[35rem] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{{ editingId ? '编辑图床渠道' : '新增图床渠道' }}</DialogTitle>
          <DialogDescription class="sr-only">配置本机存储、Cloudflare R2、Telegram Bot 或自定义上传接口</DialogDescription>
        </DialogHeader>

        <div class="space-y-3.5 py-1">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">渠道名称 <span class="text-destructive">*</span></label>
              <Input v-model="form.name" placeholder="如：主站 R2 / 私人 TG / 外部图床" class="h-9 text-xs" />
            </div>
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">驱动类型 <span class="text-destructive">*</span></label>
              <Select v-model="providerModel" :disabled="editingId === 'local'">
                <SelectTrigger class="w-full h-9 text-xs">
                  <SelectValue placeholder="选择渠道类型" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="local">本机存储 (Local)</SelectItem>
                  <SelectItem value="r2">Cloudflare R2</SelectItem>
                  <SelectItem value="telegram">Telegram Bot</SelectItem>
                  <SelectItem value="custom">自定义上传接口 (Custom API)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <template v-if="form.provider === 'local'">
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">公开访问前缀（可选）</label>
              <Input v-model="form.public_base_url" placeholder="留空自动使用当前域名，例如 https://nav.example.com" class="h-9 text-xs" />
            </div>
          </template>

          <template v-else-if="form.provider === 'r2'">
            <div class="flex items-center justify-between rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5">
              <div class="space-y-0.5 pr-3">
                <div class="text-xs font-medium text-foreground">复用系统存储 R2 凭据</div>
                <div class="text-[0.6875rem] text-muted-foreground">直接使用「系统常规设置」中已保存的 Cloudflare R2 配置</div>
              </div>
              <Switch :checked="form.use_system_r2" @update:checked="form.use_system_r2 = $event" />
            </div>
            <div v-if="!form.use_system_r2" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">Account ID (32位十六进制) <span class="text-destructive">*</span></label>
                <Input v-model="form.account_id" placeholder="32 位 Cloudflare Account ID" class="h-9 text-xs font-mono" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">存储桶名称 (Bucket) <span class="text-destructive">*</span></label>
                <Input v-model="form.bucket_name" placeholder="如 zenlink-images" class="h-9 text-xs font-mono" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">Access Key ID <span class="text-destructive">*</span></label>
                <Input v-model="form.access_key_id" placeholder="R2 Access Key ID" class="h-9 text-xs font-mono" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">Secret Access Key <span class="text-destructive">*</span></label>
                <Input v-model="form.secret_access_key" type="password" placeholder="保持掩码则不修改原密钥" class="h-9 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">公开访问域名（可选）</label>
                <Input v-model="form.public_domain" placeholder="如 https://img.yourdomain.com" class="h-9 text-xs" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">对象路径前缀（可选）</label>
                <Input v-model="form.path_prefix" placeholder="imgbed" class="h-9 text-xs font-mono" />
              </div>
            </div>
          </template>

          <template v-else-if="form.provider === 'telegram'">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">Bot Token <span class="text-destructive">*</span></label>
                <Input v-model="form.bot_token" type="password" placeholder="123456789:AAH..." class="h-9 text-xs font-mono" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">Chat ID <span class="text-destructive">*</span></label>
                <Input v-model="form.chat_id" placeholder="-1001234567890 或 @channel" class="h-9 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">Telegram API 地址（可选反代）</label>
                <Input v-model="form.api_base" placeholder="https://api.telegram.org" class="h-9 text-xs" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">对外访问域名（可选）</label>
                <Input v-model="form.public_proxy_url" placeholder="留空由本服务代理，不暴露 Token" class="h-9 text-xs" />
              </div>
            </div>
          </template>

          <template v-else>
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">上传接口地址 (Endpoint) <span class="text-destructive">*</span></label>
              <Input v-model="form.endpoint" placeholder="https://api.example.com/upload" class="h-9 text-xs font-mono" />
            </div>
            <div class="grid grid-cols-3 gap-3">
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">请求方法</label>
                <Select v-model="methodModel">
                  <SelectTrigger class="w-full h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="POST">POST</SelectItem>
                    <SelectItem value="PUT">PUT</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">文件字段名</label>
                <Input v-model="form.file_field" placeholder="file" class="h-9 text-xs font-mono" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">上限 (MB)</label>
                <Input v-model.number="form.max_size_mb" type="number" min="1" max="50" class="h-9 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">响应 JSON 链接路径</label>
                <Input v-model="form.response_url_path" placeholder="如 attachment.url / data.links.url" class="h-9 text-xs font-mono" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">固定拼接前缀（返回相对路径时填）</label>
                <Input v-model="form.url_prefix" placeholder="如 https://cdn.example.com/uploadfile" class="h-9 text-xs font-mono" />
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">自定义请求头 JSON（可选）</label>
                <Textarea v-model="form.headers_json" :rows="2" placeholder='{"Authorization": "Bearer xxx"}' class="text-xs font-mono resize-none" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">附加表单字段 JSON（可选）</label>
                <Textarea v-model="form.extra_fields_json" :rows="2" placeholder='{"strategy_id": "1"}' class="text-xs font-mono resize-none" />
              </div>
            </div>
          </template>

          <div class="flex items-center justify-between rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5">
            <div class="space-y-0.5 pr-3">
              <div class="text-xs font-medium text-foreground">启用该渠道</div>
              <div class="text-[0.6875rem] text-muted-foreground">开启后上传图片将自动同步到此渠道，并参与容灾加载</div>
            </div>
            <Switch :checked="form.enabled" @update:checked="form.enabled = $event" />
          </div>
        </div>

        <DialogFooter class="gap-2">
          <Button variant="outline" size="sm" class="cursor-pointer" @click="showDialog = false">取消</Button>
          <Button size="sm" class="cursor-pointer gap-1.5" :disabled="saving" @click="handleSave">
            <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
            <Check v-else class="h-3.5 w-3.5" />
            <span>保存渠道</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 新增 / 重命名图片分类弹窗 -->
    <Dialog v-model:open="showCatDialog">
      <DialogContent class="sm:max-w-[23.75rem]">
        <DialogHeader>
          <DialogTitle>{{ editingCat ? '重命名图片分类' : '新增图片分类' }}</DialogTitle>
          <DialogDescription class="sr-only">输入图片分类名称</DialogDescription>
        </DialogHeader>
        <div class="py-2">
          <Input
            v-model="catNameInput"
            placeholder="例如：壁纸 / 截图 / 博客配图"
            class="h-9 text-xs"
            @keyup.enter="handleSaveCat"
          />
        </div>
        <DialogFooter class="gap-2">
          <Button variant="outline" size="sm" class="cursor-pointer" @click="showCatDialog = false">取消</Button>
          <Button size="sm" class="cursor-pointer" :disabled="savingCat" @click="handleSaveCat">保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
