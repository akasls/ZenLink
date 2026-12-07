<script setup lang="ts">
import { ref, watch } from 'vue';
import { noteApi } from '@/api';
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
import { Loader2, RotateCcw } from 'lucide-vue-next';

interface NoteRevisionItem {
  id: number;
  note_id: number;
  title: string;
  content: string;
  created_at: string;
}

const props = defineProps<{
  open: boolean;
  noteId: number | null;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  restored: [updatedNote: any];
}>();

const revisions = ref<NoteRevisionItem[]>([]);
const loading = ref(false);
const selectedRevision = ref<NoteRevisionItem | null>(null);
const restoring = ref(false);

function formatDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function loadRevisions() {
  if (!props.noteId) return;
  loading.value = true;
  selectedRevision.value = null;
  try {
    const res = await noteApi.getRevisions(props.noteId);
    revisions.value = res.data.revisions || [];
    if (revisions.value.length > 0) {
      selectedRevision.value = revisions.value[0];
    }
  } catch (err: any) {
    toast.error(err.response?.data?.error || '获取历史版本失败');
  } finally {
    loading.value = false;
  }
}

watch(
  () => [props.open, props.noteId] as const,
  ([isOpen, id]) => {
    if (isOpen && id) loadRevisions();
  },
  { immediate: true }
);

async function restoreSelectedRevision() {
  if (!props.noteId || !selectedRevision.value) return;
  try {
    await confirmBox(
      '恢复此历史版本前，系统会自动将当前内容保存为一条新快照。确定恢复吗？',
      '恢复历史版本'
    );
  } catch {
    return;
  }
  restoring.value = true;
  try {
    const res = await noteApi.restoreRevision(props.noteId, selectedRevision.value.id);
    const updated = res.data?.note;
    emit('update:open', false);
    toast.success('已恢复到所选历史版本');
    emit('restored', updated);
  } catch (err: any) {
    toast.error(err.response?.data?.error || '恢复历史版本失败');
  } finally {
    restoring.value = false;
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-[48.75rem]">
      <DialogHeader>
        <DialogTitle>历史版本快照（最近 10 版）</DialogTitle>
        <DialogDescription class="sr-only">查看笔记历史版本快照并支持一键回滚</DialogDescription>
      </DialogHeader>
      <div v-if="loading" class="py-12 text-center text-xs text-muted-foreground">
        <Loader2 class="size-5 animate-spin mx-auto mb-2" />
        加载历史版本中...
      </div>
      <div v-else-if="revisions.length === 0" class="py-12 text-center text-xs text-muted-foreground">
        该笔记暂无历史版本记录（修改保存后将自动生成快照）
      </div>
      <div v-else class="grid grid-cols-1 sm:grid-cols-12 gap-3 h-[380px]">
        <ScrollArea class="sm:col-span-4 border border-border rounded-md p-1.5 h-full">
          <div class="space-y-1">
            <button
              v-for="(rev, idx) in revisions"
              :key="rev.id"
              type="button"
              class="w-full text-left px-2.5 py-2 rounded-md text-xs transition-colors cursor-pointer"
              :class="
                selectedRevision?.id === rev.id
                  ? 'bg-primary text-primary-foreground font-medium'
                  : 'hover:bg-muted text-foreground'
              "
              @click="selectedRevision = rev"
            >
              <div class="truncate font-medium">{{ rev.title || '未命名笔记' }}</div>
              <div class="text-[0.625rem] opacity-75 mt-0.5 font-mono">
                #{{ revisions.length - idx }} · {{ formatDate(rev.created_at) }}
              </div>
            </button>
          </div>
        </ScrollArea>
        <ScrollArea class="sm:col-span-8 border border-border rounded-md p-3 h-full bg-muted/15">
          <div v-if="selectedRevision" class="space-y-2">
            <div class="text-sm font-semibold border-b border-border pb-1.5">
              {{ selectedRevision.title || '未命名笔记' }}
            </div>
            <pre class="text-xs font-mono whitespace-pre-wrap break-words text-foreground/90 leading-relaxed m-0">{{ selectedRevision.content || '（空内容）' }}</pre>
          </div>
        </ScrollArea>
      </div>
      <DialogFooter>
        <Button variant="outline" size="sm" @click="emit('update:open', false)">关闭</Button>
        <Button
          v-if="selectedRevision"
          size="sm"
          :disabled="restoring"
          class="cursor-pointer gap-1.5"
          @click="restoreSelectedRevision"
        >
          <Loader2 v-if="restoring" class="size-3.5 animate-spin" />
          <RotateCcw v-else class="size-3.5" />
          恢复此版本
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
