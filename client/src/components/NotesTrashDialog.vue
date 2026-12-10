<script setup lang="ts">
import { ref, watch } from 'vue';
import { noteApi } from '@/api';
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
  restored: [];
}>();

const siteStore = useSiteStore();
const trashedNotes = ref<any[]>([]);
const loading = ref(false);

function formatDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function loadTrash() {
  loading.value = true;
  try {
    const res = await noteApi.getTrash();
    trashedNotes.value = res.data.notes || [];
  } catch (err: any) {
    toast.error(err.response?.data?.error || '获取回收站失败');
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.open,
  (val) => {
    if (val) loadTrash();
  },
  { immediate: true }
);

async function restoreNote(id: number) {
  try {
    await noteApi.restore(id);
    trashedNotes.value = trashedNotes.value.filter((n) => n.id !== id);
    toast.success('笔记已恢复');
    emit('restored');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '恢复失败');
  }
}

async function permanentDelete(id: number) {
  try {
    await confirmBox('彻底删除后无法恢复（包含其历史版本），确定继续？', '彻底删除笔记');
  } catch {
    return;
  }
  try {
    await noteApi.permanentDelete(id);
    trashedNotes.value = trashedNotes.value.filter((n) => n.id !== id);
    toast.success('已彻底删除');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '彻底删除失败');
  }
}

async function emptyTrash() {
  try {
    await confirmBox('确定清空笔记回收站？所有已删笔记将永久丢失。', '清空回收站');
  } catch {
    return;
  }
  try {
    await noteApi.emptyTrash();
    trashedNotes.value = [];
    toast.success('笔记回收站已清空');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '清空失败');
  }
}
</script>

<template>
  <!-- 内嵌页面模式（直接在笔记窗口内容区展示，不套娃弹窗） -->
  <div v-if="inline" class="absolute inset-0 z-20 bg-background overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
    <div class="flex items-center justify-between gap-2 pb-3 border-b" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="flex items-center gap-2 min-w-0">
        <Button variant="ghost" size="sm" aria-label="返回笔记" class="h-7 px-2 text-xs gap-1 active:scale-95 transition-all cursor-pointer" @click="emit('update:open', false)">
          <ArrowLeft class="size-3.5" />
          <span>返回笔记</span>
        </Button>
        <span class="text-sm font-semibold text-foreground truncate">
          笔记回收站（保留 {{ siteStore.trashRetentionDays }} 天）
        </span>
        <span class="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground shrink-0">
          {{ trashedNotes.length }}
        </span>
      </div>
      <Button
        v-if="trashedNotes.length > 0"
        variant="ghost"
        size="sm"
        class="h-7 px-2.5 text-xs text-destructive hover:text-destructive active:scale-95 transition-all cursor-pointer shrink-0"
        @click="emptyTrash"
      >
        清空回收站
      </Button>
    </div>

    <div v-if="loading" class="py-16 text-center text-xs text-muted-foreground">
      <Loader2 class="size-5 animate-spin mx-auto mb-2" />
      加载中...
    </div>
    <div v-else-if="trashedNotes.length === 0" class="py-16 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
      <Trash2 class="size-8 opacity-30" />
      <span>回收站为空</span>
    </div>
    <div v-else class="divide-y divide-border border border-border rounded-xl bg-card overflow-hidden">
      <div
        v-for="item in trashedNotes"
        :key="item.id"
        class="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-muted/35 transition-colors"
      >
        <div class="min-w-0 flex-1">
          <div class="text-sm font-medium truncate">{{ item.title || '未命名笔记' }}</div>
          <div class="text-[0.6875rem] text-muted-foreground tabular-nums mt-0.5 truncate">
            删除于 {{ formatDate(item.deleted_at) }}
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <Button size="sm" variant="outline" aria-label="恢复笔记" class="h-7 px-2.5 text-xs active:scale-95 transition-all cursor-pointer gap-1" @click="restoreNote(item.id)">
            <RotateCcw class="size-3" />
            恢复
          </Button>
          <Button size="sm" variant="ghost" aria-label="彻底删除笔记" class="h-7 px-2 text-xs text-destructive hover:text-destructive active:scale-95 transition-all cursor-pointer" @click="permanentDelete(item.id)">
            彻底删除
          </Button>
        </div>
      </div>
    </div>
  </div>

  <Dialog v-else :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="zen-os-surface sm:max-w-[35rem] rounded-2xl border shadow-2xl">
      <DialogHeader>
        <DialogTitle>笔记回收站（保留 {{ siteStore.trashRetentionDays }} 天）</DialogTitle>
        <DialogDescription class="sr-only">
          已删除的笔记保留 {{ siteStore.trashRetentionDays }} 天，可随时恢复或彻底删除
        </DialogDescription>
      </DialogHeader>
      <div v-if="loading" class="py-10 text-center text-xs text-muted-foreground">
        <Loader2 class="size-5 animate-spin mx-auto mb-2" />
        加载中...
      </div>
      <div v-else-if="trashedNotes.length === 0" class="py-10 text-center text-xs text-muted-foreground">
        回收站为空
      </div>
      <ScrollArea v-else class="max-h-[380px] pr-2">
        <div class="divide-y divide-border border border-border rounded-md">
          <div
            v-for="item in trashedNotes"
            :key="item.id"
            class="flex items-center justify-between gap-3 px-3 py-2.5"
          >
            <div class="min-w-0 flex-1">
              <div class="text-sm font-medium truncate">{{ item.title || '未命名笔记' }}</div>
              <div class="text-[0.6875rem] text-muted-foreground mt-0.5 truncate">
                删除于 {{ formatDate(item.deleted_at) }}
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs cursor-pointer gap-1" @click="restoreNote(item.id)">
                <RotateCcw class="size-3" />
                恢复
              </Button>
              <Button size="sm" variant="ghost" class="h-7 px-2 text-xs text-destructive hover:text-destructive cursor-pointer" @click="permanentDelete(item.id)">
                彻底删除
              </Button>
            </div>
          </div>
        </div>
      </ScrollArea>
      <DialogFooter class="flex items-center justify-between sm:justify-between">
        <Button
          v-if="trashedNotes.length > 0"
          variant="destructive"
          size="sm"
          class="cursor-pointer"
          @click="emptyTrash"
        >
          清空回收站
        </Button>
        <div v-else />
        <Button variant="outline" size="sm" @click="emit('update:open', false)">关闭</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
