<script setup lang="ts">
import { ref, watch } from 'vue';
import { bookmarkApi } from '@/api';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  restored: [];
}>();

const siteStore = useSiteStore();
const items = ref<any[]>([]);
const loading = ref(false);

async function loadTrash() {
  loading.value = true;
  try {
    const { data } = await bookmarkApi.getTrash();
    items.value = data?.bookmarks || [];
  } catch {
    toast.error('加载书签回收站失败');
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

async function handleRestore(id: number) {
  try {
    await bookmarkApi.restore(id);
    items.value = items.value.filter((b) => b.id !== id);
    emit('restored');
    toast.success('已从回收站恢复书签');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '恢复失败');
  }
}

async function handlePermanentDelete(id: number) {
  try {
    await bookmarkApi.permanentDelete(id);
    items.value = items.value.filter((b) => b.id !== id);
    toast.success('已彻底删除该书签');
  } catch {
    toast.error('彻底删除失败');
  }
}

async function handleEmpty() {
  if (!items.value.length) return;
  try {
    await confirmBox(`确定彻底清空回收站中的 ${items.value.length} 个书签吗？此操作不可恢复。`, '清空书签回收站', {
      confirmText: '彻底清空',
      danger: true,
    });
  } catch {
    return;
  }
  try {
    await bookmarkApi.emptyTrash();
    items.value = [];
    toast.success('已清空书签回收站');
  } catch {
    toast.error('清空回收站失败');
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="w-[calc(100%-2rem)] max-w-[33.75rem]">
      <DialogHeader>
        <DialogTitle>书签回收站（保留 {{ siteStore.trashRetentionDays }} 天）</DialogTitle>
        <DialogDescription class="sr-only">
          已删除书签在回收站暂存 {{ siteStore.trashRetentionDays }} 天
        </DialogDescription>
      </DialogHeader>

      <div class="max-h-[55vh] overflow-y-auto space-y-2 py-1 px-0.5 scrollbar-none">
        <div v-if="loading" class="py-10 text-center text-xs text-muted-foreground">
          正在加载回收站...
        </div>
        <div v-else-if="items.length === 0" class="py-10 text-center text-xs text-muted-foreground">
          回收站为空
        </div>
        <div
          v-else
          v-for="item in items"
          :key="item.id"
          class="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-border/70 bg-card"
        >
          <div class="min-w-0 flex-1">
            <div class="text-xs font-medium text-foreground truncate">{{ item.title }}</div>
            <div class="text-[0.6875rem] text-muted-foreground truncate">{{ item.url }}</div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <Button size="sm" variant="outline" class="h-7 px-2 text-xs cursor-pointer" @click="handleRestore(item.id)">
              恢复
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 px-2 text-xs text-destructive hover:text-destructive cursor-pointer"
              @click="handlePermanentDelete(item.id)"
            >
              彻底删除
            </Button>
          </div>
        </div>
      </div>

      <DialogFooter class="flex items-center justify-between sm:justify-between gap-2">
        <Button
          v-if="items.length > 0"
          size="sm"
          variant="outline"
          class="h-8 text-xs text-destructive hover:text-destructive cursor-pointer"
          @click="handleEmpty"
        >
          清空回收站
        </Button>
        <div v-else />
        <Button size="sm" variant="secondary" class="h-8 text-xs cursor-pointer" @click="emit('update:open', false)">
          关闭
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
