<script setup lang="ts">
import { ref, defineAsyncComponent, onMounted, onUnmounted, nextTick } from 'vue';
import type Sortable from 'sortablejs';
import { noteApi, noteCategoryApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { mapIcon } from '@/utils/icon-map';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Plus, GripVertical, Pencil, Trash2, Upload, Loader2, X, Check } from 'lucide-vue-next';

const IconPicker = defineAsyncComponent(() => import('@/components/IconPicker.vue'));

const emit = defineEmits<{
  refresh: [];
}>();

const noteCategories = ref<any[]>([]);
const loadingNoteCategories = ref(false);
const editingFormOpen = ref(false);
const editingNoteCategory = ref<{ id?: number; name: string; icon: string }>({ name: '', icon: 'Folder' });
const noteCategoryListRef = ref<HTMLElement | null>(null);
let noteCategorySortable: Sortable | null = null;
const mdImportInputRef = ref<HTMLInputElement | null>(null);
const mdImportCategoryId = ref<string>('none');
const importingMarkdown = ref(false);

let sortableLibPromise: Promise<typeof Sortable> | null = null;
function loadSortable(): Promise<typeof Sortable> {
  if (!sortableLibPromise) {
    sortableLibPromise = import('sortablejs').then((m) => m.default);
  }
  return sortableLibPromise;
}

async function loadNoteCategories() {
  loadingNoteCategories.value = true;
  try {
    const { data } = await noteCategoryApi.getAll();
    noteCategories.value = (data.categories || []).sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0));
    nextTick(initNoteCategorySortable);
  } catch {
    toast.error('加载笔记分类失败');
  } finally {
    loadingNoteCategories.value = false;
  }
}

function openCategoryEditor(cat?: any) {
  editingNoteCategory.value = cat
    ? { id: cat.id, name: cat.name || '', icon: cat.icon || 'Folder' }
    : { name: '', icon: 'Folder' };
  editingFormOpen.value = true;
}

async function saveNoteCategory() {
  const cat = editingNoteCategory.value;
  const name = cat.name?.trim();
  if (!name) {
    toast.warning('请填写分类名称');
    return;
  }
  try {
    if (cat.id) {
      await noteCategoryApi.update(cat.id, { name, icon: cat.icon || 'Folder' });
      toast.success('笔记分类已修改');
    } else {
      await noteCategoryApi.create({ name, icon: cat.icon || 'Folder' });
      toast.success('笔记分类已创建');
    }
    editingFormOpen.value = false;
    await loadNoteCategories();
    emit('refresh');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存分类失败');
  }
}

async function confirmDeleteNoteCategory(cat: any) {
  try {
    await confirmBox(`确定删除笔记分类「${cat.name}」？该分类下的笔记将变为未分类。`, '确认删除');
    await noteCategoryApi.delete(cat.id);
    toast.success('已删除笔记分类');
    await loadNoteCategories();
    emit('refresh');
  } catch {}
}

function initNoteCategorySortable() {
  nextTick(async () => {
    if (!noteCategoryListRef.value) return;
    const SortableLib = await loadSortable();
    if (noteCategorySortable) noteCategorySortable.destroy();
    noteCategorySortable = SortableLib.create(noteCategoryListRef.value, {
      animation: 150,
      handle: '.note-cat-drag',
      onEnd: async (evt) => {
        if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
        const list = [...noteCategories.value];
        const [moved] = list.splice(evt.oldIndex, 1);
        list.splice(evt.newIndex, 0, moved);
        noteCategories.value = list;
        try {
          await noteCategoryApi.reorder(list.map((c) => c.id));
          toast.success('笔记分类排序已保存');
          emit('refresh');
        } catch {
          toast.error('排序保存失败');
          loadNoteCategories();
        }
      },
    });
  });
}

async function handleBatchMarkdownImport(e: Event) {
  const input = e.target as HTMLInputElement;
  const fileList = Array.from(input.files || []);
  input.value = '';
  if (fileList.length === 0 || importingMarkdown.value) return;

  const validFiles = fileList.filter((f) => /\.(md|markdown|txt)$/i.test(f.name)).slice(0, 100);
  if (validFiles.length === 0) {
    toast.warning('请选择 .md / .markdown / .txt 格式文件');
    return;
  }

  importingMarkdown.value = true;
  try {
    const entries: Array<{ filename: string; content: string }> = [];
    for (const file of validFiles) {
      if (file.size > 500 * 1024) {
        toast.warning(`已跳过超大文件：${file.name}（上限 500KB）`);
        continue;
      }
      const text = await file.text();
      entries.push({ filename: file.name, content: text });
    }
    if (entries.length === 0) return;

    const targetCatId = mdImportCategoryId.value !== 'none' ? Number(mdImportCategoryId.value) : null;
    const { data } = await noteApi.importMarkdown({
      categoryId: targetCatId && Number.isInteger(targetCatId) ? targetCatId : null,
      files: entries,
    });
    toast.success(`已成功批量导入 ${data.imported} 篇 Markdown 笔记`);
    await loadNoteCategories();
    emit('refresh');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '批量导入 Markdown 失败');
  } finally {
    importingMarkdown.value = false;
  }
}

onMounted(loadNoteCategories);
onUnmounted(() => {
  noteCategorySortable?.destroy();
  noteCategorySortable = null;
});
</script>

<template>
  <div class="space-y-6">
    <!-- 1. 笔记分类管理 -->
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="flex items-center gap-2">
          <h3 class="text-xs font-semibold text-foreground m-0">笔记分类</h3>
          <Badge variant="secondary" class="text-[0.625rem] px-1.5 py-0">{{ noteCategories.length }}</Badge>
        </div>
        <Button size="sm" class="h-8 gap-1.5 text-xs font-medium cursor-pointer" @click="openCategoryEditor()">
          <Plus class="h-3.5 w-3.5" />
          <span>新建分类</span>
        </Button>
      </div>

      <!-- Inline Category Create/Edit Card (No nested modal) -->
      <div
        v-if="editingFormOpen"
        class="rounded-xl border border-primary/30 bg-card/90 p-3.5 space-y-3"
      >
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold text-foreground">{{ editingNoteCategory.id ? '编辑笔记分类' : '新建笔记分类' }}</span>
          <Button variant="ghost" size="icon-xs" class="cursor-pointer" @click="editingFormOpen = false">
            <X class="size-3.5" />
          </Button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <IconPicker v-model="editingNoteCategory.icon" />
          <Input
            v-model="editingNoteCategory.name"
            placeholder="输入分类名称..."
            class="flex-1 min-w-[140px] h-8 text-xs bg-background"
            @keydown.enter.prevent="saveNoteCategory"
          />
          <Button size="sm" class="h-8 text-xs gap-1 cursor-pointer" :disabled="!editingNoteCategory.name.trim()" @click="saveNoteCategory">
            <Check class="size-3.5" />
            <span>保存</span>
          </Button>
        </div>
      </div>

      <!-- 分类列表 (支持拖拽排序) -->
      <div ref="noteCategoryListRef" class="space-y-1.5">
        <div
          v-for="cat in noteCategories"
          :key="cat.id"
          class="group flex items-center justify-between px-3 py-2 rounded-lg border border-border/70 bg-background hover:bg-muted/30 transition-colors"
        >
          <div class="flex items-center gap-2.5 flex-1 min-w-0 pr-2">
            <span class="note-cat-drag text-muted-foreground/60 hover:text-foreground cursor-grab inline-flex items-center p-0.5 rounded hover:bg-muted transition-colors" title="按住拖拽排序">
              <GripVertical class="h-3.5 w-3.5" />
            </span>
            <div class="size-6 rounded-md bg-muted flex items-center justify-center text-foreground/80 shrink-0">
              <component :is="mapIcon(cat.icon || 'Folder')" class="size-3.5" />
            </div>
            <span class="text-xs font-medium text-foreground truncate">{{ cat.name }}</span>
            <span v-if="cat.count !== undefined" class="text-[0.6875rem] font-mono text-muted-foreground bg-muted/80 px-1.5 py-0.5 rounded-full">
              {{ cat.count }}
            </span>
          </div>

          <div class="flex items-center gap-1 opacity-70 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
            <Button
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground hover:text-foreground cursor-pointer"
              title="编辑分类"
              @click.stop="openCategoryEditor(cat)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
              title="删除分类"
              @click.stop="confirmDeleteNoteCategory(cat)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      <div v-if="noteCategories.length === 0 && !loadingNoteCategories" class="text-center py-8 text-xs text-muted-foreground">
        暂无笔记分类
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 2. 批量导入 Markdown 笔记 -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div class="space-y-0.5 min-w-0">
        <div class="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          <Upload class="size-3.5 text-primary shrink-0" />
          <span>批量导入 Markdown</span>
        </div>
        <p class="text-[0.6875rem] text-muted-foreground m-0">
          支持 .md / .markdown / .txt（单次最多 100 个，单文件 ≤ 500KB）
        </p>
      </div>
      <div class="flex items-center gap-2 shrink-0 flex-wrap sm:flex-nowrap">
        <Select :model-value="mdImportCategoryId" @update:model-value="mdImportCategoryId = String($event)">
          <SelectTrigger class="h-8 w-36 text-xs bg-background">
            <SelectValue placeholder="导入至分类" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">未分类</SelectItem>
            <SelectItem v-for="cat in noteCategories" :key="cat.id" :value="String(cat.id)">
              {{ cat.name }}
            </SelectItem>
          </SelectContent>
        </Select>
        <input
          ref="mdImportInputRef"
          type="file"
          accept=".md,.markdown,.txt"
          multiple
          class="hidden"
          @change="handleBatchMarkdownImport"
        />
        <Button
          size="sm"
          variant="outline"
          class="h-8 text-xs gap-1.5 cursor-pointer"
          :disabled="importingMarkdown"
          @click="mdImportInputRef?.click()"
        >
          <Loader2 v-if="importingMarkdown" class="size-3.5 animate-spin" />
          <Upload v-else class="size-3.5" />
          <span>{{ importingMarkdown ? '导入中...' : '选择文件导入' }}</span>
        </Button>
      </div>
    </div>
  </div>
</template>
