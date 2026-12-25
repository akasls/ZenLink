<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import {
  imgbedApi,
  type PublicImgbedChannel,
  type PublicImgbedUploadItem,
  type ImgbedProvider,
} from '@/api';
import { compressImageToWebp, type ImageCompressOptions } from '@/utils/image-compress';
import { toSafeExternalUrl } from '@/utils/safe-url';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Upload,
  Cloud,
  Webhook,
  Copy,
  ExternalLink,
  Trash2,
  Loader2,
  Image as ImageIcon,
  Check,
  Sparkles,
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

const HISTORY_STORAGE_KEY = 'zenlink_public_imgbed_history_v1';

interface LocalPublicRecord extends PublicImgbedUploadItem {
  markdown: string;
  html: string;
  bbcode: string;
}

const providerLabels: Record<ImgbedProvider, string> = {
  local: '本机存储',
  r2: 'Cloudflare R2',
  telegram: 'Telegram',
  custom: '自定义图床',
};

const loading = ref(false);
const enabled = ref(false);
const maxSizeMb = ref(5);
const channels = ref<PublicImgbedChannel[]>([]);
const selectedChannelId = ref('');

const uploading = ref(false);
const uploadProgress = ref('');
const isDragging = ref(false);
let dragCounter = 0;
const fileInputRef = ref<HTMLInputElement | null>(null);
const copiedKey = ref('');

const compressCfg = computed<ImageCompressOptions>(() => ({
  enabled: siteStore.imgbedWebpEnabled,
  quality: siteStore.imgbedWebpQuality,
  maxDimension: siteStore.imgbedWebpMaxDimension,
}));

function loadLocalHistory(): LocalPublicRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x.url === 'string' && /^https?:\/\//i.test(x.url)).slice(0, 50);
  } catch {
    return [];
  }
}

const history = ref<LocalPublicRecord[]>(loadLocalHistory());
function persistHistory() {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.value.slice(0, 50)));
  } catch {}
}

const activeChannel = computed(() => channels.value.find((c) => c.id === selectedChannelId.value) || channels.value[0] || null);

async function loadChannels() {
  if (loading.value) return;
  loading.value = true;
  try {
    const { data } = await imgbedApi.getPublicChannels();
    enabled.value = Boolean(data.enabled);
    maxSizeMb.value = Number(data.maxSizeMb) || 5;
    channels.value = data.channels || [];
    if (channels.value.length > 0) {
      if (!channels.value.some((c) => c.id === selectedChannelId.value)) {
        selectedChannelId.value = channels.value[0].id;
      }
    } else {
      selectedChannelId.value = '';
    }
  } catch {
    enabled.value = false;
    channels.value = [];
  } finally {
    loading.value = false;
  }
}

function formatSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function copySnippet(text: string, label: string, key: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = key;
    toast.success(`已复制 ${label}`);
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = '';
    }, 1500);
  } catch {
    toast.error('复制失败，请检查剪贴板权限');
  }
}

async function uploadFiles(fileList: FileList | File[]) {
  const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
  if (!files.length) return;
  if (!enabled.value || !activeChannel.value) {
    toast.error('当前没有可用的公共上传渠道');
    return;
  }

  uploading.value = true;
  let successCount = 0;
  let lastError = '';

  try {
    for (let i = 0; i < files.length; i++) {
      let file = files[i];
      uploadProgress.value = `正在上传 (${i + 1}/${files.length}) ${file.name}`;
      if (compressCfg.value.enabled && file.type.startsWith('image/')) {
        try {
          const compressed = await compressImageToWebp(file, compressCfg.value);
          file = compressed.file;
        } catch {}
      }

      if (file.size > maxSizeMb.value * 1024 * 1024) {
        lastError = `${file.name} 超过单图上限 (${maxSizeMb.value}MB)`;
        continue;
      }

      try {
        const { data } = await imgbedApi.publicUpload(file, activeChannel.value.id);
        const rec: LocalPublicRecord = {
          ...data.item,
          markdown: data.markdown,
          html: data.html,
          bbcode: data.bbcode,
        };
        history.value = [rec, ...history.value.filter((x) => x.id !== rec.id)].slice(0, 50);
        persistHistory();
        successCount++;
      } catch (err: any) {
        lastError = err?.response?.data?.error || err?.message || '上传失败';
      }
    }

    if (successCount > 0) {
      toast.success(
        successCount === 1
          ? '上传成功，已获取渠道直链'
          : `已成功上传 ${successCount} 张图片`
      );
    }
    if (lastError) {
      toast.error(lastError);
    }
  } finally {
    uploading.value = false;
    uploadProgress.value = '';
  }
}

function triggerFilePick() {
  fileInputRef.value?.click();
}

function onFileInputChange(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files && input.files.length > 0) {
    uploadFiles(input.files);
    input.value = '';
  }
}

function onDragEnter(e: DragEvent) {
  e.preventDefault();
  dragCounter++;
  isDragging.value = true;
}

function onDragOver(e: DragEvent) {
  e.preventDefault();
}

function onDragLeave(e: DragEvent) {
  e.preventDefault();
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) isDragging.value = false;
}

function onDrop(e: DragEvent) {
  e.preventDefault();
  dragCounter = 0;
  isDragging.value = false;
  if (e.dataTransfer?.files?.length) {
    uploadFiles(e.dataTransfer.files);
  }
}

function onPaste(e: ClipboardEvent) {
  if (!props.active || uploading.value) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  const files: File[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === 'file' && it.type.startsWith('image/')) {
      const f = it.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length > 0) {
    e.preventDefault();
    uploadFiles(files);
  }
}

function removeLocalRecord(id: string) {
  history.value = history.value.filter((x) => x.id !== id);
  persistHistory();
}

async function clearLocalHistory() {
  if (history.value.length === 0) return;
  try {
    await confirmBox(`确定清空本地保存的 ${history.value.length} 条上传记录吗？`, '清空上传记录', {
      confirmText: '清空',
      destructive: true,
    });
  } catch {
    return;
  }
  history.value = [];
  persistHistory();
  toast.success('已清空本地上传记录');
}

function copyAllHistoryUrls() {
  if (history.value.length === 0) return;
  const joined = history.value.map((x) => x.url).join('\n');
  copySnippet(joined, `全部 ${history.value.length} 条链接`, 'all-urls');
}

defineExpose({
  triggerUpload: triggerFilePick,
  reload: loadChannels,
});

onMounted(() => {
  loadChannels();
  window.addEventListener('paste', onPaste);
});

onUnmounted(() => {
  window.removeEventListener('paste', onPaste);
});
</script>

<template>
  <div
    class="flex-1 flex flex-col min-h-full w-full min-w-0 bg-transparent text-foreground"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <!-- 紧凑透明工具条（融入窗口玻璃体系） -->
    <header
      class="sticky top-0 z-10 h-10 bg-transparent border-b border-[var(--zen-glass-border)] px-4 sm:px-6 flex items-center justify-between gap-3"
    >
      <div class="flex items-center gap-2 min-w-0">
        <Badge variant="secondary" class="text-[0.6875rem] h-5 px-2 inline-flex">渠道直链 · 无需登录</Badge>
        <span v-if="channels.length > 0" class="text-[0.6875rem] text-muted-foreground tabular-nums hidden sm:inline">
          {{ channels.length }} 个可用渠道 · 单张 ≤ {{ maxSizeMb }}MB
        </span>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <Button
          size="sm"
          aria-label="选择图片上传"
          class="h-8 text-xs gap-1.5 active:scale-95 transition-all cursor-pointer"
          :disabled="uploading || !enabled || channels.length === 0"
          @click="triggerFilePick"
        >
          <Loader2 v-if="uploading" class="size-3.5 animate-spin" />
          <Upload v-else class="size-3.5" />
          <span>选择图片</span>
        </Button>
      </div>
    </header>

    <input
      ref="fileInputRef"
      type="file"
      accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/x-icon"
      multiple
      hidden
      @change="onFileInputChange"
    />

    <main
      class="flex-1 w-full max-w-5xl 2xl:max-w-6xl mx-auto px-3.5 sm:px-6 pt-2 space-y-6"
      style="padding-bottom: max(2.5rem, calc(1.5rem + env(safe-area-inset-bottom, 0px)));"
    >
      <div v-if="loading" class="py-20 flex flex-col items-center justify-center text-muted-foreground gap-2 text-xs">
        <Loader2 class="size-6 animate-spin text-primary" />
        <span>正在加载开放上传渠道...</span>
      </div>

      <div
        v-else-if="!enabled || channels.length === 0"
        class="rounded-xl border border-dashed border-border bg-card/50 py-16 px-6 text-center space-y-2"
      >
        <ImageIcon class="size-10 mx-auto text-muted-foreground/40" />
        <p class="text-sm font-medium text-foreground m-0">公共图床服务暂未开放或无可用直链渠道</p>
        <p class="text-xs text-muted-foreground m-0">请联系站点管理员在「图床渠道 → 公共图床服务」中启用并勾选支持直链的上传渠道。</p>
      </div>

      <template v-else>
        <!-- 渠道选择区 -->
        <section class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-foreground">选择上传渠道</span>
            <span class="text-[0.6875rem] text-muted-foreground">上传后直接返回所选渠道的原始直链 URL</span>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="ch in channels"
              :key="ch.id"
              type="button"
              class="px-3 py-2 rounded-lg border text-xs flex items-center gap-2 transition-all active:scale-95 cursor-pointer"
              :class="
                activeChannel?.id === ch.id
                  ? 'border-primary bg-primary/10 text-foreground font-medium shadow-sm'
                  : 'border-border/80 bg-card text-muted-foreground hover:text-foreground hover:border-border'
              "
              @click="selectedChannelId = ch.id"
            >
              <Cloud v-if="ch.provider === 'r2'" class="size-3.5 text-primary shrink-0" />
              <Webhook v-else class="size-3.5 text-primary shrink-0" />
              <span>{{ ch.name }}</span>
              <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 font-normal">{{ providerLabels[ch.provider] }}</Badge>
            </button>
          </div>
        </section>

        <!-- 拖拽/粘贴上传区域 -->
        <section
          class="rounded-xl border-2 border-dashed transition-colors p-8 sm:p-10 text-center cursor-pointer select-none"
          :class="
            isDragging
              ? 'border-primary bg-primary/5'
              : 'border-border/80 bg-card/50 hover:border-primary/50 hover:bg-muted/20'
          "
          @click="triggerFilePick"
        >
          <div class="flex flex-col items-center gap-2.5">
            <div class="size-11 rounded-xl bg-muted flex items-center justify-center text-foreground">
              <Loader2 v-if="uploading" class="size-5 animate-spin text-primary" />
              <Upload v-else class="size-5" />
            </div>
            <div class="space-y-1">
              <p class="text-sm font-medium text-foreground m-0">
                {{ uploading ? uploadProgress : '点击选择、拖拽图片至此，或直接 Ctrl+V / ⌘V 粘贴上传' }}
              </p>
              <p class="text-xs text-muted-foreground m-0">
                支持 PNG / JPG / GIF / WebP / AVIF / BMP · 单图上限 {{ maxSizeMb }} MB · 当前渠道：{{ activeChannel?.name }}
              </p>
            </div>
          </div>
        </section>

        <!-- 本机浏览器上传结果与历史记录 -->
        <section v-if="history.length > 0" class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <Sparkles class="size-3.5 text-primary" />
              <h2 class="text-xs font-semibold text-foreground m-0">上传结果（仅保存在当前浏览器）</h2>
              <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5 font-mono tabular-nums">{{ history.length }}</Badge>
            </div>
            <div class="flex items-center gap-1">
              <Button
                v-if="history.length > 1"
                size="sm"
                variant="ghost"
                class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer gap-1"
                @click="copyAllHistoryUrls"
              >
                <Check v-if="copiedKey === 'all-urls'" class="size-3 text-emerald-500" />
                <Copy v-else class="size-3" />
                <span>复制全部</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                class="h-7 px-2 text-xs text-muted-foreground hover:text-destructive active:scale-95 transition-all cursor-pointer"
                @click="clearLocalHistory"
              >
                清空记录
              </Button>
            </div>
          </div>

          <ScrollArea class="max-h-[540px] pr-1">
            <div class="space-y-2.5">
              <div
                v-for="item in history"
                :key="item.id"
                class="rounded-xl border border-border/80 hover:border-primary/40 transition-colors bg-card p-3 flex flex-col sm:flex-row gap-3 items-start sm:items-center"
              >
                <a
                  :href="toSafeExternalUrl(item.url, true)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="size-16 rounded-lg overflow-hidden border border-border/60 bg-muted/40 shrink-0 block"
                >
                  <img
                    :src="item.url"
                    :alt="item.filename"
                    class="w-full h-full object-cover"
                    loading="lazy"
                  />
                </a>

                <div class="min-w-0 flex-1 space-y-1.5 w-full">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="text-xs font-medium text-foreground truncate max-w-[15rem]">{{ item.filename }}</span>
                    <Badge variant="secondary" class="text-[0.625rem] h-4 px-1.5">{{ item.profile_name }}</Badge>
                    <span class="text-[0.6875rem] text-muted-foreground font-mono">{{ formatSize(item.size) }}</span>
                  </div>

                  <div class="flex items-center gap-1.5">
                    <input
                      :value="item.url"
                      readonly
                      class="flex-1 min-w-0 h-7 px-2 rounded-md border border-border/70 bg-muted/40 text-[0.6875rem] font-mono text-foreground outline-none"
                      @focus="($event.target as HTMLInputElement).select()"
                    />
                    <a
                      :href="toSafeExternalUrl(item.url, true)"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="h-7 w-7 rounded-md border border-border/70 bg-background hover:bg-accent flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0"
                      title="新窗口打开渠道直链"
                    >
                      <ExternalLink class="size-3.5" />
                    </a>
                    <button
                      type="button"
                      class="h-7 w-7 rounded-md border border-border/70 bg-background hover:bg-destructive/10 flex items-center justify-center text-muted-foreground hover:text-destructive shrink-0 cursor-pointer"
                      title="移除此条本地记录"
                      @click="removeLocalRecord(item.id)"
                    >
                      <Trash2 class="size-3.5" />
                    </button>
                  </div>

                  <div class="flex items-center gap-1.5 flex-wrap">
                    <Button
                      size="sm"
                      variant="secondary"
                      class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
                      @click="copySnippet(item.url, '渠道直链', `${item.id}:url`)"
                    >
                      <Check v-if="copiedKey === `${item.id}:url`" class="size-3 text-emerald-500" />
                      <Copy v-else class="size-3" />
                      <span>直链 URL</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
                      @click="copySnippet(item.markdown, 'Markdown', `${item.id}:md`)"
                    >
                      <Check v-if="copiedKey === `${item.id}:md`" class="size-3 text-emerald-500" />
                      <span>Markdown</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
                      @click="copySnippet(item.html, 'HTML', `${item.id}:html`)"
                    >
                      <Check v-if="copiedKey === `${item.id}:html`" class="size-3 text-emerald-500" />
                      <span>HTML</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
                      @click="copySnippet(item.bbcode, 'BBCode', `${item.id}:bb`)"
                    >
                      <Check v-if="copiedKey === `${item.id}:bb`" class="size-3 text-emerald-500" />
                      <span>BBCode</span>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </ScrollArea>
        </section>
      </template>
    </main>
  </div>
</template>
