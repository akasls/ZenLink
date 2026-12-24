<script setup lang="ts">
import { ref, watch } from 'vue';
import { noteApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { formatExpiryDate } from '@/utils/notes-helpers';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Loader2 } from 'lucide-vue-next';

export interface ShareableNoteTarget {
  id: number;
  title: string;
}

interface NoteShareItem {
  id: string;
  note_id: number;
  has_password?: boolean;
  password?: string | null;
  expires_at?: string | null;
  burn_after_reading: number;
  views_count: number;
  created_at: string;
}

const props = defineProps<{
  open: boolean;
  note: ShareableNoteTarget | null;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
}>();

const activeShareTab = ref<'create' | 'history'>('create');
const shareForm = ref({
  password: '',
  expire_hours: 24,
  burn_after_reading: false,
});
const createdShare = ref<{
  id: string;
  url: string;
  password?: string;
  expires_at?: string | null;
  burn_after_reading?: boolean;
} | null>(null);
const creatingShare = ref(false);
const noteShareHistory = ref<NoteShareItem[]>([]);
const loadingHistory = ref(false);

let historyReqSeq = 0;

async function loadNoteShareHistory(noteId: number) {
  const seq = ++historyReqSeq;
  loadingHistory.value = true;
  try {
    const { data } = await noteApi.getShares(noteId);
    if (seq !== historyReqSeq) return;
    noteShareHistory.value = data.shares || [];
  } catch {
    if (seq === historyReqSeq) noteShareHistory.value = [];
  } finally {
    if (seq === historyReqSeq) loadingHistory.value = false;
  }
}

watch(
  () => [props.open, props.note?.id] as const,
  ([isOpen, noteId]) => {
    if (!isOpen || !noteId) {
      historyReqSeq++;
      return;
    }
    shareForm.value = {
      password: '',
      expire_hours: 24,
      burn_after_reading: false,
    };
    createdShare.value = null;
    activeShareTab.value = 'create';
    void loadNoteShareHistory(noteId);
  },
  { immediate: true }
);

function generateRandomPassword() {
  const chars = '0123456789';
  let pwd = '';
  for (let i = 0; i < 4; i++) {
    pwd += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  shareForm.value.password = pwd;
}

async function submitCreateShare() {
  if (!props.note) return;
  const noteId = props.note.id;
  creatingShare.value = true;
  try {
    const { data } = await noteApi.createShare(noteId, {
      password: shareForm.value.password ? shareForm.value.password.trim() : undefined,
      expire_hours: Number(shareForm.value.expire_hours),
      burn_after_reading: shareForm.value.burn_after_reading,
    });
    if (props.note?.id !== noteId) return;
    const shareUrl = `${window.location.origin}/share/${data.share.id}`;
    createdShare.value = {
      id: data.share.id,
      url: shareUrl,
      password: data.share.password,
      expires_at: data.share.expires_at,
      burn_after_reading: data.share.burn_after_reading,
    };
    await loadNoteShareHistory(noteId);
    toast.success('笔记分享链接已生成');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '生成分享链接失败');
  } finally {
    creatingShare.value = false;
  }
}

function copyShareLink(withPassword = true) {
  if (!createdShare.value) return;
  let text = `【ZenLink 笔记分享】${props.note?.title || '未命名笔记'}\n链接：${createdShare.value.url}`;
  if (withPassword && createdShare.value.password) {
    text += `\n提取密码：${createdShare.value.password}`;
  }
  navigator.clipboard.writeText(text).then(
    () => toast.success('分享链接与密码已复制到剪贴板'),
    () => toast.error('复制失败，请检查剪贴板权限')
  );
}

function copyHistoryShare(item: NoteShareItem) {
  const url = `${window.location.origin}/share/${item.id}`;
  let text = `【ZenLink 笔记分享】${props.note?.title || '未命名笔记'}\n链接：${url}`;
  if (item.password) {
    text += `\n提取密码：${item.password}`;
  }
  navigator.clipboard.writeText(text).then(
    () => toast.success('历史分享链接已复制到剪贴板'),
    () => toast.error('复制失败，请检查剪贴板权限')
  );
}

async function revokeShare(item: NoteShareItem) {
  try {
    await noteApi.deleteShare(item.id);
    toast.success('已撤销该分享链接');
    if (props.note) {
      void loadNoteShareHistory(props.note.id);
    }
  } catch {
    toast.error('撤销失败');
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-[27.5rem]">
      <DialogHeader>
        <DialogTitle>分享笔记「{{ note?.title || '未命名' }}」</DialogTitle>
        <DialogDescription class="sr-only">创建或查看当前笔记的分享链接与访问凭证</DialogDescription>
      </DialogHeader>

      <Tabs :model-value="activeShareTab" @update:model-value="(val) => (activeShareTab = val as 'create' | 'history')" class="mb-3">
        <TabsList class="h-8">
          <TabsTrigger value="create" class="text-xs px-3">创建新分享</TabsTrigger>
          <TabsTrigger value="history" class="text-xs px-3">历史分享 ({{ noteShareHistory.length }})</TabsTrigger>
        </TabsList>
      </Tabs>

      <!-- 创建分享 -->
      <div v-if="activeShareTab === 'create'">
        <div v-if="!createdShare" class="space-y-3 py-1">
          <div class="space-y-1.5">
            <label class="block text-xs font-medium text-foreground/80">提取密码 (可选，留空为公开)</label>
            <div class="flex gap-2">
              <Input
                v-model="shareForm.password"
                placeholder="自定义密码或点击随机"
                maxlength="16"
                class="flex-1"
              />
              <Button variant="outline" size="sm" @click="generateRandomPassword">随机生成</Button>
            </div>
          </div>

          <div class="space-y-1.5">
            <label class="block text-xs font-medium text-foreground/80">有效时长</label>
            <Select :model-value="String(shareForm.expire_hours)" @update:model-value="shareForm.expire_hours = Number($event)">
              <SelectTrigger class="w-full h-9 text-xs">
                <SelectValue placeholder="请选择有效时长" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">1 小时内有效</SelectItem>
                <SelectItem value="24">24 小时 (1天) 内有效</SelectItem>
                <SelectItem value="168">7 天内有效</SelectItem>
                <SelectItem value="0">永久有效</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div class="flex items-center justify-between p-3 rounded-lg border border-border bg-muted/30">
            <div>
              <div class="text-xs font-semibold text-foreground">阅后即焚</div>
              <div class="text-[0.6875rem] text-muted-foreground">访问一次后立即自动销毁链接</div>
            </div>
            <Switch :checked="shareForm.burn_after_reading" @update:checked="shareForm.burn_after_reading = $event" />
          </div>
        </div>

        <div v-else class="space-y-3 py-1">
          <div class="p-3 bg-muted/40 border border-border rounded-lg space-y-2">
            <div class="text-xs text-muted-foreground">分享链接：</div>
            <div class="text-xs font-mono break-all p-2 bg-card rounded border border-border select-all">
              {{ createdShare.url }}
            </div>

            <div v-if="createdShare.password" class="text-xs flex items-center justify-between pt-1">
              <span class="text-muted-foreground">提取密码：</span>
              <span class="font-mono font-bold text-primary">{{ createdShare.password }}</span>
            </div>

            <div class="text-[0.6875rem] text-muted-foreground flex items-center justify-between pt-1 border-t border-border">
              <span>有效期：{{ formatExpiryDate(createdShare.expires_at) }}</span>
              <span v-if="createdShare.burn_after_reading" class="text-amber-500 font-medium">阅后即焚</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 历史记录 -->
      <div v-else class="py-1">
        <div v-if="loadingHistory" class="text-center py-6 text-xs text-muted-foreground">
          <Loader2 class="h-4 w-4 animate-spin mx-auto mb-1 text-primary" /> 加载分享历史...
        </div>
        <div v-else-if="!noteShareHistory.length" class="text-center py-6 text-xs text-muted-foreground">
          此笔记暂无历史分享记录
        </div>
        <ScrollArea v-else class="h-64">
          <div class="space-y-2 pr-2">
            <div
              v-for="item in noteShareHistory"
              :key="item.id"
              class="p-2.5 bg-muted/30 border border-border rounded-lg flex items-center justify-between gap-3 text-xs"
            >
              <div class="min-w-0 flex-1 space-y-0.5">
                <div class="font-mono font-semibold text-foreground truncate">
                  /share/{{ item.id }}
                </div>
                <div class="flex items-center gap-2 text-[0.6875rem] text-muted-foreground flex-wrap">
                  <span>密码: <strong class="text-foreground font-semibold">{{ (item.has_password || item.password) ? '已加密' : '免密' }}</strong></span>
                  <span>访问: {{ item.views_count }} 次</span>
                  <span v-if="item.burn_after_reading" class="text-amber-500 font-medium">阅后即焚</span>
                </div>
              </div>

              <div class="flex items-center gap-1.5 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  class="h-6 px-2 text-[0.6875rem]"
                  title="复制分享链接"
                  @click="copyHistoryShare(item)"
                >
                  复制
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  class="h-6 px-2 text-[0.6875rem]"
                  title="撤销此分享"
                  @click="revokeShare(item)"
                >
                  撤销
                </Button>
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>

      <DialogFooter class="gap-2">
        <template v-if="activeShareTab === 'create'">
          <template v-if="!createdShare">
            <Button variant="outline" @click="emit('update:open', false)">关闭</Button>
            <Button :disabled="creatingShare" @click="submitCreateShare">
              <Loader2 v-if="creatingShare" class="h-3.5 w-3.5 animate-spin mr-1" />
              <span>生成分享链接</span>
            </Button>
          </template>
          <template v-else>
            <Button variant="outline" @click="createdShare = null">重新创建</Button>
            <Button @click="copyShareLink(true)">复制链接与密码</Button>
          </template>
        </template>
        <template v-else>
          <Button variant="outline" @click="emit('update:open', false)">关闭</Button>
        </template>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
