<script setup lang="ts">
import { ref } from 'vue';
import { noteCategoryApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Folder, Plus, Trash2 } from 'lucide-vue-next';

export interface NoteCategoryRow {
  id: number;
  name: string;
  icon?: string;
}

defineProps<{
  open: boolean;
  categories: NoteCategoryRow[];
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  changed: [deletedId?: number];
}>();

const newCategoryName = ref('');

async function handleCreateCategory() {
  const name = newCategoryName.value.trim();
  if (!name) return;
  try {
    await noteCategoryApi.create({ name });
    newCategoryName.value = '';
    toast.success('分类已添加');
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '创建分类失败');
  }
}

async function handleDeleteCategory(id: number) {
  try {
    await confirmBox('确定删除该分类吗？分类下的笔记不会被删除，将转为未分类。', '删除分类');
  } catch {
    return;
  }
  try {
    await noteCategoryApi.delete(id);
    toast.success('分类已删除');
    emit('changed', id);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除分类失败');
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-[28.75rem]">
      <TooltipProvider :delay-duration="200">
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2">
          <Folder class="h-5 w-5 text-primary" />
          笔记分类管理
        </DialogTitle>
        <DialogDescription class="sr-only">管理与新建笔记分类</DialogDescription>
      </DialogHeader>

      <div class="space-y-4 py-2">
        <div class="flex items-center gap-2">
          <Input
            v-model="newCategoryName"
            placeholder="输入新分类名称..."
            class="flex-1"
            @keydown.enter.prevent="handleCreateCategory"
          />
          <Button size="sm" class="gap-1 cursor-pointer" @click="handleCreateCategory">
            <Plus class="h-4 w-4" />
            添加
          </Button>
        </div>

        <div class="border rounded-md overflow-hidden">
          <div
            v-if="categories.length === 0"
            class="text-xs text-muted-foreground text-center py-6"
          >
            暂无分类，输入上方名称后点击添加
          </div>
          <ScrollArea v-else class="h-60">
            <div class="divide-y pr-2">
              <div
                v-for="cat in categories"
                :key="cat.id"
                class="flex items-center justify-between px-3 py-2.5 hover:bg-accent/50 transition-colors"
              >
                <div class="flex items-center gap-2 text-sm font-medium">
                  <Folder class="h-4 w-4 text-muted-foreground" />
                  <span>{{ cat.name }}</span>
                </div>
                <Tooltip>
                  <TooltipTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="h-8 w-8 text-muted-foreground hover:text-destructive cursor-pointer"
                      @click="handleDeleteCategory(cat.id)"
                    >
                      <Trash2 class="h-4 w-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="left">删除分类</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </ScrollArea>
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" class="cursor-pointer" @click="emit('update:open', false)">完成</Button>
      </DialogFooter>
      </TooltipProvider>
    </DialogContent>
  </Dialog>
</template>
