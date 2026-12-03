<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue';
import { clipboardApi, type ClipboardItem } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Clipboard,
  Copy,
  Check,
  Pin,
  PinOff,
  Trash2,
  Upload,
  Download,
  RefreshCw,
  FileText,
  Image as ImageIcon,
  File as FileIcon,
  Clock,
  Loader2,
  Send,
} from 'lucide-vue-next';

const props = withDefaults(
  defineProps<{
    active?: boolean;
  }>(),
  { active: false }
);

const emit = defineEmits<{
  stateChange: [state: {
    total: number;
    textCount: number;
    imageCount: number;
    fileCount: number;
    activeType: 'all' | 'text' | 'image' | 'file';
  }];
}>();

const items = ref<ClipboardItem[]>([]);
const activeType = ref<'all' | 'text' | 'image' | 'file'>('all');
const searchQuery = ref('');
const loading = ref(false);
const submitting = ref(false);
const uploading = ref(false);
const isDragging = ref(false);
const copiedId = ref<string | null>(null);

const draftTitle = ref('');
const draftContent = ref('');
const draftTtlMinutes = ref<number>(1440); // 默认 24 小时
const fileInputRef = ref<HTMLInputElement | null>(null);

const TTL_OPTIONS = [
  { label: '1 小时', minutes: 60 },
  { label: '6 小时', minutes: 360 },
  { label: '24 小时', minutes: 1440 },
  { label: '7 天', minutes: 10080 },
  { label: '永不过期', minutes: 0 },
];

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return items.value.filter((it) => {
    if (activeType.value !== 'all' && it.type !== activeType.value) return false;
    if (!q) return true;
    return (
      it.title.toLowerCase().includes(q) ||
      it.content.toLowerCase().includes(q) ||
      it.filename.toLowerCase().includes(q)
    );
  });
});

function emitState() {
  emit('stateChange', {
    total: items.value.length,
    textCount: items.value.filter((i) => i.type === 'text').length,
    imageCount: items.value.filter((i) => i.type === 'image').length,
    fileCount: items.value.filter((i) => i.type === 'file').length,
    activeType: activeType.value,
  });
}

async function loadItems() {
  loading.value = true;
  try {
    const { data } = await clipboardApi.getAll();
    items.value = data?.items || [];
    emitState();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载云剪贴板失败');
  } finally {
    loading.value = false;
  }
}

async function handleCreateText() {
  const content = draftContent.value.trim();
  if (!content || submitting.value) return;
  submitting.value = true;
  try {
    const { data } = await clipboardApi.createText({
      content,
      title: draftTitle.value.trim(),
      ttlMinutes: draftTtlMinutes.value,
    });
    if (data?.item) {
      items.value.unshift(data.item);
      draftTitle.value = '';
      draftContent.value = '';
      emitState();
      toast.success('已同步到云剪贴板');
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '发送失败');
  } finally {
    submitting.value = false;
  }
}

async function uploadSingleFile(file: File) {
  if (uploading.value) return;
  if (file.size > 20 * 1024 * 1024) {
    toast.error('单个闪传文件不能超过 20MB');
    return;
  }
  uploading.value = true;
  try {
    const { data } = await clipboardApi.uploadFile(file, draftTtlMinutes.value, draftTitle.value.trim());
    if (data?.item) {
      items.value.unshift(data.item);
      draftTitle.value = '';
      emitState();
      toast.success(`已上传：${data.item.filename}`);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '上传失败');
  } finally {
    uploading.value = false;
  }
}

function handleFileSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    uploadSingleFile(file);
  }
  input.value = '';
}

function handleDrop(e: DragEvent) {
  isDragging.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    uploadSingleFile(file);
  }
}

function handleGlobalPaste(e: ClipboardEvent) {
  if (!props.active) return;
  const target = e.target as HTMLElement | null;
  const isTyping = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

  const cd = e.clipboardData;
  if (!cd) return;
  for (const item of Array.from(cd.items)) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) {
        e.preventDefault();
        uploadSingleFile(f);
        return;
      }
    }
  }

  if (!isTyping) {
    const txt = cd.getData('text/plain')?.trim();
    if (txt) {
      draftContent.value = txt;
      handleCreateText();
    }
  }
}

async function handleCopy(item: ClipboardItem) {
  try {
    if (item.type === 'text') {
      await navigator.clipboard.writeText(item.content);
    } else if (item.fileUrl) {
      const fullUrl = `${window.location.origin}${item.fileUrl}`;
      await navigator.clipboard.writeText(fullUrl);
    }
    copiedId.value = item.id;
    toast.success(item.type === 'text' ? '已复制文本内容' : '已复制文件访问链接');
    setTimeout(() => {
      if (copiedId.value === item.id) copiedId.value = null;
    }, 1500);
  } catch {
    toast.error('复制失败，请检查剪贴板权限');
  }
}

async function handleTogglePin(item: ClipboardItem) {
  try {
    const { data } = await clipboardApi.update(item.id, { isPinned: !item.isPinned });
    if (data?.item) {
      const idx = items.value.findIndex((i) => i.id === item.id);
      if (idx !== -1) items.value[idx] = data.item;
      items.value.sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || b.createdAt.localeCompare(a.createdAt));
    }
  } catch {
    toast.error('更新置顶状态失败');
  }
}

async function handleDelete(item: ClipboardItem) {
  try {
    await clipboardApi.remove(item.id);
    items.value = items.value.filter((i) => i.id !== item.id);
    emitState();
    toast.success('已删除');
  } catch {
    toast.error('删除失败');
  }
}

async function handleClearUnpinned() {
  const unpinnedCount = items.value.filter((i) => !i.isPinned).length;
  if (unpinnedCount === 0) {
    toast.info('当前没有可清理的非置顶条目');
    return;
  }
  try {
    await confirmBox(`确定清空全部 ${unpinnedCount} 条非置顶临时内容吗？置顶项将保留。`, '清空云剪贴板', {
      confirmText: '确认清空',
      danger: true,
    });
  } catch {
    return;
  }
  try {
    await clipboardApi.clearUnpinned();
    items.value = items.value.filter((i) => i.isPinned);
    emitState();
    toast.success('已清空非置顶临时内容');
  } catch {
    toast.error('清空失败');
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatExpiry(expiresAt: string | null): string {
  if (!expiresAt) return '永不过期';
  const diffMin = Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 60000);
  if (diffMin <= 0) return '即将过期';
  if (diffMin < 60) return `${diffMin} 分钟后销毁`;
  if (diffMin < 1440) return `${Math.ceil(diffMin / 60)} 小时后销毁`;
  return `${Math.ceil(diffMin / 1440)} 天后销毁`;
}

function selectType(t: 'all' | 'text' | 'image' | 'file') {
  activeType.value = t;
  emitState();
}

function setSearchQuery(q: string) {
  searchQuery.value = q;
}

watch(
  () => props.active,
  (val) => {
    if (val) loadItems();
  }
);

onMounted(() => {
  loadItems();
  window.addEventListener('paste', handleGlobalPaste);
});

onUnmounted(() => {
  window.removeEventListener('paste', handleGlobalPaste);
});

defineExpose({ loadItems, selectType, setSearchQuery, triggerUpload: () => fileInputRef.value?.click() });
</script>

<template>
  <div
    class="flex-1 flex flex-col min-h-screen min-h-dvh w-full max-w-[1100px] mx-auto px-3 sm:px-6 pb-10 box-border"
    style="padding-top: max(1.5rem, calc(0.75rem + env(safe-area-inset-top, 0px)));"
    @dragover.prevent="isDragging = true"
    @dragleave.self="isDragging = false"
    @drop.prevent="handleDrop"
  >
    <!-- 顶部标题栏 -->
    <div class="flex items-center justify-between gap-3 mb-4 flex-wrap">
      <div class="flex items-center gap-2 min-w-0">
        <Clipboard class="h-5 w-5 text-primary shrink-0" />
        <h1 class="text-base sm:text-lg font-semibold tracking-tight text-foreground m-0">云剪贴板 / 临时闪传</h1>
        <Badge variant="secondary" class="text-[11px] font-mono">{{ filteredItems.length }}</Badge>
      </div>
      <div class="flex items-center gap-1.5">
        <Button size="sm" variant="outline" class="h-8 text-xs gap-1.5 cursor-pointer" @click="fileInputRef?.click()">
          <Loader2 v-if="uploading" class="h-3.5 w-3.5 animate-spin" />
          <Upload v-else class="h-3.5 w-3.5" />
          <span>传图片/文件</span>
        </Button>
        <input ref="fileInputRef" type="file" hidden @change="handleFileSelect" />
        <Button size="sm" variant="outline" class="h-8 text-xs gap-1 text-destructive hover:text-destructive cursor-pointer" @click="handleClearUnpinned">
          <Trash2 class="h-3.5 w-3.5" />
          <span class="hidden sm:inline">清空临时</span>
        </Button>
        <Button size="sm" variant="ghost" class="h-8 w-8 p-0 cursor-pointer" title="刷新" @click="loadItems">
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
        </Button>
      </div>
    </div>

    <!-- 快速录入区（支持粘贴文本/截图、拖拽文件） -->
    <div
      class="rounded-xl border bg-card p-3.5 mb-5 space-y-2.5 transition-colors"
      :class="isDragging ? 'border-primary ring-2 ring-primary/20 bg-primary/5' : 'border-border'"
    >
      <div class="flex items-center gap-2 flex-wrap">
        <Input
          v-model="draftTitle"
          placeholder="可选标题 / 备注（如：服务器命令、验证码）"
          class="h-8 text-xs flex-1 min-w-[180px]"
        />
        <div class="flex items-center gap-1 flex-wrap">
          <Button
            v-for="opt in TTL_OPTIONS"
            :key="opt.minutes"
            type="button"
            size="sm"
            :variant="draftTtlMinutes === opt.minutes ? 'default' : 'outline'"
            class="h-7 px-2 text-[11px] cursor-pointer"
            @click="draftTtlMinutes = opt.minutes"
          >
            {{ opt.label }}
          </Button>
        </div>
      </div>

      <Textarea
        v-model="draftContent"
        rows="3"
        placeholder="输入或粘贴文本、代码片段、链接，或直接 Ctrl+V 粘贴截图 / 拖入文件（最大 20MB）..."
        class="text-xs sm:text-sm font-mono resize-none"
        @keydown.ctrl.enter.prevent="handleCreateText"
        @keydown.meta.enter.prevent="handleCreateText"
      />

      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] text-muted-foreground">
          支持 Ctrl+Enter 快速发送 · 任意处 Ctrl+V 粘贴截图自动上传
        </span>
        <Button
          size="sm"
          class="h-8 px-3.5 text-xs gap-1.5 cursor-pointer"
          :disabled="submitting || !draftContent.trim()"
          @click="handleCreateText"
        >
          <Loader2 v-if="submitting" class="h-3.5 w-3.5 animate-spin" />
          <Send v-else class="h-3.5 w-3.5" />
          <span>发送到云端</span>
        </Button>
      </div>
    </div>

    <!-- 条目列表 -->
    <div v-if="loading && items.length === 0" class="py-16 flex flex-col items-center justify-center text-muted-foreground gap-2">
      <Loader2 class="h-6 w-6 animate-spin text-primary" />
      <span class="text-xs">正在加载云剪贴板...</span>
    </div>

    <div
      v-else-if="filteredItems.length === 0"
      class="py-16 rounded-xl border border-dashed border-border flex flex-col items-center justify-center text-center text-muted-foreground gap-2"
    >
      <Clipboard class="h-8 w-8 opacity-40" />
      <p class="text-xs m-0">暂无同步内容，在上方输入文字或直接 Ctrl+V 粘贴即可跨设备秒传</p>
    </div>

    <div v-else class="space-y-3">
      <div
        v-for="item in filteredItems"
        :key="item.id"
        class="rounded-xl border border-border bg-card p-3.5 space-y-2.5 transition-colors hover:border-foreground/20"
      >
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2 min-w-0">
            <FileText v-if="item.type === 'text'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <ImageIcon v-else-if="item.type === 'image'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <FileIcon v-else class="h-4 w-4 text-muted-foreground shrink-0" />
            <span class="text-xs font-semibold text-foreground truncate">
              {{ item.title || (item.type === 'text' ? '文本片段' : item.filename) }}
            </span>
            <Badge v-if="item.isPinned" variant="default" class="text-[10px] px-1.5 py-0">置顶</Badge>
            <span class="text-[11px] text-muted-foreground inline-flex items-center gap-1">
              <Clock class="h-3 w-3" />
              {{ formatExpiry(item.expiresAt) }}
            </span>
            <span class="text-[11px] text-muted-foreground font-mono">{{ formatBytes(item.size) }}</span>
          </div>

          <div class="flex items-center gap-1">
            <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs gap-1 cursor-pointer" @click="handleCopy(item)">
              <Check v-if="copiedId === item.id" class="h-3.5 w-3.5 text-emerald-500" />
              <Copy v-else class="h-3.5 w-3.5" />
              <span>{{ item.type === 'text' ? '复制' : '复制链接' }}</span>
            </Button>
            <a
              v-if="item.fileUrl"
              :href="`${item.fileUrl}?download=1`"
              class="inline-flex items-center justify-center h-7 px-2.5 rounded-md border border-input bg-background hover:bg-accent text-xs gap-1 text-foreground no-underline"
            >
              <Download class="h-3.5 w-3.5" />
              <span>下载</span>
            </a>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 w-7 p-0 cursor-pointer"
              :title="item.isPinned ? '取消置顶' : '置顶'"
              @click="handleTogglePin(item)"
            >
              <PinOff v-if="item.isPinned" class="h-3.5 w-3.5 text-primary" />
              <Pin v-else class="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 w-7 p-0 text-destructive hover:text-destructive cursor-pointer"
              title="删除"
              @click="handleDelete(item)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <!-- 文本内容 -->
        <pre
          v-if="item.type === 'text'"
          class="m-0 p-2.5 rounded-lg bg-muted/40 text-xs font-mono text-foreground whitespace-pre-wrap break-all max-h-60 overflow-y-auto scrollbar-none select-all"
        >{{ item.content }}</pre>

        <!-- 图片预览 -->
        <div v-else-if="item.type === 'image' && item.fileUrl" class="flex items-center gap-3">
          <img
            :src="item.fileUrl"
            :alt="item.filename"
            class="max-h-56 max-w-full rounded-lg border border-border object-contain bg-muted/20"
            loading="lazy"
          />
        </div>

        <!-- 附件卡片 -->
        <div v-else class="flex items-center gap-2 text-xs text-muted-foreground bg-muted/30 rounded-lg px-3 py-2">
          <FileIcon class="h-4 w-4 shrink-0" />
          <span class="truncate">{{ item.filename }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
