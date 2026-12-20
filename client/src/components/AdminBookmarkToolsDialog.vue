<script setup lang="ts">
import { ref } from 'vue';
import { bookmarkApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { toSafeExternalUrl } from '@/utils/safe-url';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { CopyCheck, FileUp, Trash2, Loader2, ExternalLink } from 'lucide-vue-next';

const emit = defineEmits<{ changed: [] }>();

const showDupDialog = ref(false);
const loadingDups = ref(false);
const cleaningDups = ref(false);
const dupGroups = ref<
  Array<{
    normalizedUrl: string;
    count: number;
    items: Array<{
      id: number;
      title: string;
      url: string;
      category_name: string | null;
      is_private: number;
      created_at: string;
    }>;
  }>
>([]);
const totalDuplicateItems = ref(0);

const htmlFileInputRef = ref<HTMLInputElement | null>(null);
const importingHtml = ref(false);

async function openDuplicateScanner() {
  showDupDialog.value = true;
  loadingDups.value = true;
  try {
    const { data } = await bookmarkApi.getDuplicates();
    dupGroups.value = data?.groups || [];
    totalDuplicateItems.value = Number(data?.totalDuplicateItems || 0);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '扫描重复书签失败');
  } finally {
    loadingDups.value = false;
  }
}

async function handleDeleteOne(id: number, title: string) {
  try {
    await bookmarkApi.delete(id);
    toast.success(`已移入回收站：${title}`);
    await openDuplicateScanner();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '移入回收站失败');
  }
}

async function handleCleanAllDuplicates() {
  if (totalDuplicateItems.value <= 0) return;
  try {
    await confirmBox(
      `每组重复书签将保留最早创建的一条，其余 ${totalDuplicateItems.value} 条重复项将安全移入回收站（可随时恢复），确定执行吗？`,
      '一键清理重复书签',
      { confirmText: '确认清理', danger: true }
    );
  } catch {
    return;
  }

  const idsToDelete: number[] = [];
  for (const g of dupGroups.value) {
    for (const item of g.items.slice(1)) {
      idsToDelete.push(item.id);
    }
  }
  if (idsToDelete.length === 0) return;

  cleaningDups.value = true;
  try {
    await bookmarkApi.batch({ action: 'delete', ids: idsToDelete });
    toast.success(`已将 ${idsToDelete.length} 条重复书签移入回收站`);
    await openDuplicateScanner();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '批量清理失败');
  } finally {
    cleaningDups.value = false;
  }
}

async function handleHtmlFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    toast.error('HTML 书签文件大小不能超过 5MB');
    return;
  }
  importingHtml.value = true;
  try {
    const html = await file.text();
    const { data } = await bookmarkApi.importHtml({ html, dedupe: true });
    const s = data?.summary;
    toast.success(
      `导入完成：新增 ${s?.bookmarksImported ?? 0} 条书签、${s?.categoriesCreated ?? 0} 个分类${
        s?.bookmarksDeduplicated ? `（自动跳过 ${s.bookmarksDeduplicated} 条重复）` : ''
      }`
    );
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || 'HTML 书签导入失败');
  } finally {
    importingHtml.value = false;
  }
}
</script>

<template>
  <div class="inline-flex items-center gap-1.5">
    <Button
      size="sm"
      variant="outline"
      class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
      @click="openDuplicateScanner"
    >
      <CopyCheck class="size-3" />
      <span>查重</span>
    </Button>

    <Button
      size="sm"
      variant="outline"
      class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
      :disabled="importingHtml"
      @click="htmlFileInputRef?.click()"
    >
      <Loader2 v-if="importingHtml" class="size-3 animate-spin" />
      <FileUp v-else class="size-3" />
      <span>{{ importingHtml ? '导入中...' : 'HTML 导入' }}</span>
    </Button>
    <input ref="htmlFileInputRef" type="file" accept=".html,.htm" hidden @change="handleHtmlFileChange" />

    <!-- 重复书签扫描结果弹窗 -->
    <Dialog :open="showDupDialog" @update:open="showDupDialog = $event">
      <DialogContent class="sm:max-w-[37.5rem] max-h-[84vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader class="px-5 pt-5 pb-3 border-b border-border shrink-0">
          <DialogTitle class="flex items-center gap-2">
            <CopyCheck class="size-4" />
            <span>重复书签扫描与清理</span>
          </DialogTitle>
          <DialogDescription class="sr-only">
            扫描并清理指向同一页面的重复书签
          </DialogDescription>
        </DialogHeader>

        <div class="flex-1 overflow-y-auto px-5 py-4 space-y-3 text-xs">
          <div v-if="loadingDups" class="py-12 flex flex-col items-center justify-center text-muted-foreground">
            <Loader2 class="size-5 animate-spin mb-2" />
            <span>正在扫描重复书签...</span>
          </div>

          <div v-else-if="dupGroups.length === 0" class="py-12 text-center text-muted-foreground">
            <CopyCheck class="size-8 mx-auto mb-2 text-emerald-500/70" />
            <p class="font-medium text-foreground m-0">未发现重复书签</p>
            <p class="text-[0.6875rem] m-0 mt-1">你的书签库非常整洁</p>
          </div>

          <div
            v-for="group in dupGroups"
            :key="group.normalizedUrl"
            class="rounded-lg border border-border bg-card overflow-hidden"
          >
            <div class="px-3 py-2 bg-muted/40 border-b border-border/60 flex items-center justify-between gap-2">
              <span class="font-mono text-[0.6875rem] text-foreground truncate">{{ group.normalizedUrl }}</span>
              <Badge variant="secondary" class="text-[0.625rem] shrink-0">{{ group.count }} 条重复</Badge>
            </div>
            <div class="divide-y divide-border/60">
              <div
                v-for="(item, idx) in group.items"
                :key="item.id"
                class="px-3 py-2 flex items-center justify-between gap-2"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="font-medium text-foreground truncate">{{ item.title }}</span>
                    <Badge v-if="idx === 0" variant="outline" class="text-[0.625rem] px-1 py-0 text-emerald-600 dark:text-emerald-400 border-emerald-500/40 shrink-0">建议保留</Badge>
                    <span v-if="item.category_name" class="text-[0.65625rem] text-muted-foreground shrink-0">· {{ item.category_name }}</span>
                  </div>
                  <a
                    :href="toSafeExternalUrl(item.url)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-[0.65625rem] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 truncate max-w-full"
                  >
                    <span class="truncate">{{ item.url }}</span>
                    <ExternalLink class="size-2.5 shrink-0" />
                  </a>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-7 text-muted-foreground hover:text-destructive shrink-0 cursor-pointer"
                  title="移入回收站"
                  @click="handleDeleteOne(item.id, item.title)"
                >
                  <Trash2 class="size-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter class="px-5 py-3 border-t border-border shrink-0 flex items-center justify-between sm:justify-between">
          <span class="text-[0.6875rem] text-muted-foreground">
            共 {{ dupGroups.length }} 组，可清理 {{ totalDuplicateItems }} 条冗余
          </span>
          <div class="flex items-center gap-2">
            <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showDupDialog = false">关闭</Button>
            <Button
              v-if="totalDuplicateItems > 0"
              variant="destructive"
              size="sm"
              class="h-8 text-xs gap-1.5 cursor-pointer"
              :disabled="cleaningDups"
              @click="handleCleanAllDuplicates"
            >
              <Loader2 v-if="cleaningDups" class="size-3.5 animate-spin" />
              <span>一键保留首条并清理 ({{ totalDuplicateItems }})</span>
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
