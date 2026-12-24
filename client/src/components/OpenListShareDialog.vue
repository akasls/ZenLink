<script setup lang="ts">
import { ref, watch } from 'vue';
import { openlistApi, type DriveShareItem } from '@/api';
import { toast } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Share2,
  Folder,
  File,
  Loader2,
  Link2,
  Copy,
  Lock,
  Trash2,
} from 'lucide-vue-next';

export interface DriveShareTarget {
  path: string;
  name: string;
  isDir: boolean;
}

const props = defineProps<{
  open: boolean;
  target: DriveShareTarget | null;
  shares: DriveShareItem[];
  loadingShares: boolean;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  created: [share: DriveShareItem];
  deleteShare: [share: DriveShareItem];
  copy: [val: string, label: string];
}>();

const sharePassword = ref('');
const shareExpiresHours = ref<number>(0);
const creatingShare = ref(false);
const createdShare = ref<DriveShareItem | null>(null);

watch(
  () => [props.open, props.target?.path] as const,
  ([isOpen]) => {
    if (isOpen) {
      sharePassword.value = '';
      shareExpiresHours.value = 0;
      createdShare.value = null;
    }
  },
  { immediate: true }
);

watch(
  () => props.shares,
  (list) => {
    if (createdShare.value && !list.some((s) => s.id === createdShare.value?.id)) {
      createdShare.value = null;
    }
  }
);

function toFullShareUrl(path: string): string {
  if (typeof window === 'undefined') return path;
  return `${window.location.origin}${path}`;
}

async function handleCreateShare() {
  if (!props.target) return;
  const targetPath = props.target.path;
  creatingShare.value = true;
  try {
    const { data } = await openlistApi.createShare({
      path: targetPath,
      password: sharePassword.value.trim(),
      expires_in_hours: shareExpiresHours.value,
    });
    if (props.target?.path !== targetPath) return;
    createdShare.value = data.share;
    emit('created', data.share);
    toast.success('分享链接已创建');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '创建分享失败');
  } finally {
    creatingShare.value = false;
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="w-[calc(100%-1.5rem)] max-w-md max-h-[88dvh] flex flex-col">
      <DialogHeader class="shrink-0">
        <DialogTitle class="text-sm flex items-center gap-1.5">
          <Share2 class="size-4 text-primary shrink-0" />
          <span>{{ target ? `分享${target.isDir ? '文件夹' : '文件'}` : '分享管理' }}</span>
        </DialogTitle>
        <DialogDescription class="sr-only">创建或管理网盘文件与文件夹分享链接</DialogDescription>
      </DialogHeader>

      <div class="flex-1 min-h-0 overflow-y-auto space-y-4 py-1 text-xs">
        <!-- 创建分享表单 -->
        <div v-if="target" class="space-y-3">
          <div class="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-muted/50 border border-border/60 min-w-0">
            <Folder v-if="target.isDir" class="size-4 text-amber-500 shrink-0" />
            <File v-else class="size-4 text-primary shrink-0" />
            <span class="font-medium text-foreground truncate">{{ target.name }}</span>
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
                @click="emit('copy', toFullShareUrl(createdShare.share_path), '分享链接')"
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
                @click="emit('copy', toFullShareUrl(createdShare.direct_path), '文件直链')"
              >
                <Copy class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <!-- 已有分享列表 -->
        <div class="space-y-2" :class="target ? 'pt-3 border-t border-border/60' : ''">
          <div class="flex items-center justify-between">
            <span class="text-[0.6875rem] font-medium text-muted-foreground">已创建分享 ({{ shares.length }})</span>
            <Loader2 v-if="loadingShares" class="size-3 animate-spin text-muted-foreground" />
          </div>

          <div v-if="!loadingShares && shares.length === 0" class="py-6 text-center text-[0.6875rem] text-muted-foreground">
            暂无分享记录
          </div>

          <div v-else class="space-y-1.5 max-h-56 overflow-y-auto">
            <div
              v-for="s in shares"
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
                  @click="emit('copy', toFullShareUrl(s.share_path), '分享链接')"
                >
                  <Share2 class="size-3.5" />
                </Button>
                <Button
                  v-if="s.direct_path"
                  size="icon-xs"
                  variant="ghost"
                  class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
                  title="复制文件直链"
                  @click="emit('copy', toFullShareUrl(s.direct_path), '文件直链')"
                >
                  <Link2 class="size-3.5" />
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
                  title="取消分享"
                  @click="emit('deleteShare', s)"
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
</template>
