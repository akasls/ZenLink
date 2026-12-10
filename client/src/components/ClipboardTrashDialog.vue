<script setup lang="ts">
import { ref, watch } from 'vue';
import { clipboardApi, type ClipboardItem } from '@/api';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { ArrowLeft, Loader2, RotateCcw, Trash2 } from 'lucide-vue-next';

const props = defineProps<{
  open: boolean;
  inline?: boolean;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  restored: [item?: ClipboardItem];
}>();

const siteStore = useSiteStore();
const trashItems = ref<ClipboardItem[]>([]);
const trashLoading = ref(false);
const trashRetentionDays = ref(siteStore.trashRetentionDays);

function formatTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getPreviewSnippet(item: ClipboardItem): string {
  if (item.title && item.title.trim()) return item.title.trim();
  if (item.type === 'text' && item.content) {
    return item.content.replace(/[#*`>\r\n]+/g, ' ').trim() || '空白文本';
  }
  return item.filename || '附件文件';
}

async function loadTrash() {
  trashLoading.value = true;
  try {
    const { data } = await clipboardApi.getTrash();
    trashItems.value = data.items || [];
    trashRetentionDays.value = data.retentionDays || siteStore.trashRetentionDays;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载回收站失败');
  } finally {
    trashLoading.value = false;
  }
}

watch(
  () => props.open,
  (val) => {
    if (val) loadTrash();
  },
  { immediate: true }
);

async function restoreTrashItem(id: string) {
  try {
    const { data } = await clipboardApi.restore(id);
    trashItems.value = trashItems.value.filter((x) => x.id !== id);
    toast.success('已恢复到闪传');
    emit('restored', data?.item);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '恢复失败');
  }
}

async function permanentDeleteTrashItem(id: string) {
  try {
    await confirmBox('确定彻底删除这条闪传记录吗？删除后将无法恢复。', '彻底删除', {
      confirmText: '彻底删除',
      destructive: true,
    });
  } catch {
    return;
  }
  try {
    await clipboardApi.permanentDelete(id);
    trashItems.value = trashItems.value.filter((x) => x.id !== id);
    toast.success('已彻底删除');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '彻底删除失败');
  }
}

async function emptyTrash() {
  try {
    await confirmBox('确定清空闪传回收站？所有已删记录与附件将被彻底销毁。', '清空回收站');
  } catch {
    return;
  }
  try {
    await clipboardApi.emptyTrash();
    trashItems.value = [];
    toast.success('闪传回收站已清空');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '清空失败');
  }
}
</script>

<template>
  <!-- 内嵌页面模式（避免在插件弹窗内套娃弹窗） -->
  <div v-if="inline" class="space-y-3">
    <div class="flex items-center justify-between gap-2 pb-3 border-b" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="flex items-center gap-2 min-w-0">
        <Button variant="ghost" size="sm" class="h-7 px-2 text-xs gap-1 cursor-pointer" @click="emit('update:open', false)">
          <ArrowLeft class="size-3.5" />
          <span>返回剪贴板</span>
        </Button>
        <span class="text-sm font-semibold text-foreground truncate">
          闪传回收站（保留 {{ trashRetentionDays }} 天）
        </span>
        <span class="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground shrink-0">
          {{ trashItems.length }}
        </span>
      </div>
      <Button
        v-if="trashItems.length > 0"
        variant="ghost"
        size="sm"
        class="h-7 px-2.5 text-xs text-destructive hover:text-destructive active:scale-95 transition-all cursor-pointer shrink-0"
        @click="emptyTrash"
      >
        清空回收站
      </Button>
    </div>

    <div v-if="trashLoading" class="py-16 text-center text-xs text-muted-foreground">
      <Loader2 class="size-5 animate-spin mx-auto mb-2" />
      加载中...
    </div>
    <div v-else-if="trashItems.length === 0" class="py-16 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
      <Trash2 class="size-8 opacity-30" />
      <span>回收站为空</span>
    </div>
    <div v-else class="divide-y divide-border border border-border rounded-xl bg-card overflow-hidden">
      <div
        v-for="item in trashItems"
        :key="item.id"
        class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-muted/35 transition-colors"
      >
        <div class="min-w-0 flex-1">
          <div class="font-medium text-foreground truncate">
            {{ getPreviewSnippet(item).slice(0, 80) }}
          </div>
          <div class="text-[0.6875rem] text-muted-foreground tabular-nums mt-0.5 flex items-center gap-2">
            <span>删除于 {{ formatTime(item.deletedAt || item.createdAt) }}</span>
            <span v-if="item.attachments?.length">· {{ item.attachments.length }} 个附件</span>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="icon"
            aria-label="恢复闪传"
            class="size-7 text-muted-foreground hover:text-primary active:scale-95 transition-all cursor-pointer"
            title="恢复"
            @click="restoreTrashItem(item.id)"
          >
            <RotateCcw class="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="彻底删除闪传"
            class="size-7 text-muted-foreground hover:text-destructive active:scale-95 transition-all cursor-pointer"
            title="彻底删除"
            @click="permanentDeleteTrashItem(item.id)"
          >
            <Trash2 class="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  </div>

  <Dialog v-else :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-[35rem]">
      <DialogHeader>
        <DialogTitle>闪传回收站（保留 {{ trashRetentionDays }} 天）</DialogTitle>
        <DialogDescription class="sr-only">
          已删除的闪传保留 {{ trashRetentionDays }} 天，可随时恢复或彻底删除
        </DialogDescription>
      </DialogHeader>

      <div v-if="trashLoading" class="py-10 text-center text-xs text-muted-foreground">
        <Loader2 class="size-5 animate-spin mx-auto mb-2" />
        加载中...
      </div>
      <div v-else-if="trashItems.length === 0" class="py-10 text-center text-xs text-muted-foreground">
        回收站为空
      </div>
      <ScrollArea v-else class="max-h-[380px] pr-2">
        <div class="divide-y divide-border border border-border rounded-md">
          <div
            v-for="item in trashItems"
            :key="item.id"
            class="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
          >
            <div class="min-w-0 flex-1">
              <div class="font-medium text-foreground truncate">
                {{ getPreviewSnippet(item).slice(0, 80) }}
              </div>
              <div class="text-[0.6875rem] text-muted-foreground mt-0.5 flex items-center gap-2">
                <span>删除于 {{ formatTime(item.deletedAt || item.createdAt) }}</span>
                <span v-if="item.attachments?.length">· {{ item.attachments.length }} 个附件</span>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <Button
                variant="ghost"
                size="icon"
                class="size-7 text-muted-foreground hover:text-primary cursor-pointer"
                title="恢复"
                @click="restoreTrashItem(item.id)"
              >
                <RotateCcw class="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
                title="彻底删除"
                @click="permanentDeleteTrashItem(item.id)"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </ScrollArea>

      <DialogFooter class="sm:justify-between">
        <Button
          v-if="trashItems.length > 0"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive cursor-pointer"
          @click="emptyTrash"
        >
          清空回收站
        </Button>
        <div v-else />
        <Button variant="outline" size="sm" class="cursor-pointer" @click="emit('update:open', false)">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
