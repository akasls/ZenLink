<script setup lang="ts">
import { ref, computed, defineAsyncComponent, onMounted, onUnmounted, nextTick } from 'vue';
import type Sortable from 'sortablejs';
import { softwareApi, type SoftwareCategory } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { mapIcon } from '@/utils/icon-map';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Plus,
  GripVertical,
  Pencil,
  Trash2,
  ChevronsUpDown,
  ChevronDown,
  ChevronRight,
  Loader2,
} from 'lucide-vue-next';

const IconPicker = defineAsyncComponent(() => import('@/components/IconPicker.vue'));

const emit = defineEmits<{
  changed: [];
}>();

const categories = ref<SoftwareCategory[]>([]);
const loading = ref(false);
const expandedCategories = ref<number[]>([]);
const categoryListRef = ref<HTMLElement | null>(null);
let catSortable: Sortable | null = null;
const subSortables: Sortable[] = [];

const showCatDialog = ref(false);
const savingCat = ref(false);
const editingCat = ref<{
  id: number | null;
  name: string;
  icon: string;
  parentId: string;
  isPrivate: boolean;
}>({
  id: null,
  name: '',
  icon: 'AppWindow',
  parentId: 'none',
  isPrivate: false,
});

const categoryTree = computed(() => {
  const tops = categories.value
    .filter((c) => !c.parent_id)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  return tops.map((top) => ({
    ...top,
    children: categories.value
      .filter((c) => c.parent_id === top.id)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)),
  }));
});

const topCategoriesForSelect = computed(() => {
  return categories.value.filter((c) => !c.parent_id && c.id !== editingCat.value.id);
});

const isAllExpanded = computed(() => {
  return categoryTree.value.length > 0 && expandedCategories.value.length >= categoryTree.value.length;
});

function toggleExpandAll() {
  if (isAllExpanded.value) {
    expandedCategories.value = [];
  } else {
    expandedCategories.value = categoryTree.value.map((c) => c.id);
  }
  nextTick(initSubSortables);
}

function toggleExpand(id: number) {
  const idx = expandedCategories.value.indexOf(id);
  if (idx >= 0) {
    expandedCategories.value.splice(idx, 1);
  } else {
    expandedCategories.value.push(id);
  }
  nextTick(initSubSortables);
}

let sortablePromise: Promise<typeof Sortable> | null = null;
function getSortable() {
  if (!sortablePromise) {
    sortablePromise = import('sortablejs').then((m) => m.default);
  }
  return sortablePromise;
}

async function loadCategories() {
  loading.value = true;
  try {
    const { data } = await softwareApi.getCategories();
    categories.value = data.categories || [];
    nextTick(initCategorySortable);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载推荐分类失败');
  } finally {
    loading.value = false;
  }
}

async function initCategorySortable() {
  if (!categoryListRef.value) return;
  const SortableLib = await getSortable();
  if (catSortable) catSortable.destroy();
  catSortable = SortableLib.create(categoryListRef.value, {
    animation: 150,
    handle: '.sw-cat-drag',
    onEnd: async (evt) => {
      if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
      const tops = [...categoryTree.value];
      const [moved] = tops.splice(evt.oldIndex, 1);
      tops.splice(evt.newIndex, 0, moved);
      try {
        await softwareApi.reorderCategories(tops.map((t) => t.id));
        toast.success('推荐分类排序已更新');
        await loadCategories();
        emit('changed');
      } catch {
        toast.error('排序更新失败');
        loadCategories();
      }
    },
  });
  initSubSortables();
}

async function initSubSortables() {
  while (subSortables.length > 0) {
    subSortables.pop()?.destroy();
  }
  const containers = document.querySelectorAll('.sw-sub-sortable-container');
  if (!containers.length) return;
  const SortableLib = await getSortable();
  containers.forEach((containerEl) => {
    const parentId = Number(containerEl.getAttribute('data-parent-id'));
    const sort = SortableLib.create(containerEl as HTMLElement, {
      animation: 150,
      handle: '.sw-sub-drag',
      onEnd: async (evt) => {
        if (evt.oldIndex === undefined || evt.newIndex === undefined || evt.oldIndex === evt.newIndex) return;
        const parent = categoryTree.value.find((c) => c.id === parentId);
        if (!parent) return;
        const subs = [...parent.children];
        const [moved] = subs.splice(evt.oldIndex, 1);
        subs.splice(evt.newIndex, 0, moved);
        try {
          await softwareApi.reorderCategories(subs.map((s) => s.id));
          toast.success('子分类排序已更新');
          await loadCategories();
          emit('changed');
        } catch {
          toast.error('子分类排序更新失败');
          loadCategories();
        }
      },
    });
    subSortables.push(sort);
  });
}

function openCatDialog(cat?: SoftwareCategory, defaultParentId?: number) {
  if (cat) {
    editingCat.value = {
      id: cat.id,
      name: cat.name,
      icon: cat.icon || 'AppWindow',
      parentId: cat.parent_id ? String(cat.parent_id) : 'none',
      isPrivate: cat.is_private === 1,
    };
  } else {
    editingCat.value = {
      id: null,
      name: '',
      icon: 'AppWindow',
      parentId: defaultParentId ? String(defaultParentId) : 'none',
      isPrivate: false,
    };
  }
  showCatDialog.value = true;
}

async function saveCategory() {
  const name = editingCat.value.name.trim();
  if (!name) {
    toast.error('请输入分类名称');
    return;
  }
  savingCat.value = true;
  try {
    const payload = {
      name,
      icon: editingCat.value.icon || 'AppWindow',
      parentId: editingCat.value.parentId === 'none' ? null : Number(editingCat.value.parentId),
      isPrivate: editingCat.value.isPrivate,
    };
    if (editingCat.value.id) {
      await softwareApi.updateCategory(editingCat.value.id, payload);
      toast.success('推荐分类已更新');
    } else {
      await softwareApi.createCategory(payload);
      toast.success('推荐分类已添加');
      if (payload.parentId && !expandedCategories.value.includes(payload.parentId)) {
        expandedCategories.value.push(payload.parentId);
      }
    }
    showCatDialog.value = false;
    await loadCategories();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存分类失败');
  } finally {
    savingCat.value = false;
  }
}

async function confirmDeleteCategory(cat: SoftwareCategory) {
  try {
    await confirmBox(`确定删除分类「${cat.name}」？其下软件将变为未分类。`, '确认删除');
  } catch {
    return;
  }
  try {
    await softwareApi.deleteCategory(cat.id);
    toast.success('已删除');
    await loadCategories();
    emit('changed');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

onMounted(() => {
  loadCategories();
});

onUnmounted(() => {
  catSortable?.destroy();
  catSortable = null;
  while (subSortables.length > 0) {
    subSortables.pop()?.destroy();
  }
});
</script>

<template>
  <!-- 样式与交互完全对齐「书签分类」一二级分类树 -->
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap">
      <Button
        size="sm"
        class="h-8 px-3 text-xs gap-1 font-medium cursor-pointer"
        @click="openCatDialog()"
      >
        <Plus class="h-3.5 w-3.5" />
        <span>新建一级分类</span>
      </Button>

      <Button
        variant="outline"
        size="sm"
        class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
        @click="toggleExpandAll"
      >
        <ChevronsUpDown class="h-3.5 w-3.5" />
        <span>{{ isAllExpanded ? '收起所有分类' : '展开所有分类' }}</span>
      </Button>
    </div>

    <div v-if="loading && categories.length === 0" class="py-12 text-center text-xs text-muted-foreground">
      <Loader2 class="size-5 animate-spin mx-auto mb-2" />
      加载中...
    </div>

    <div v-else ref="categoryListRef" class="space-y-2">
      <div v-for="cat in categoryTree" :key="cat.id" class="rounded-lg border border-border/70 overflow-hidden">
        <!-- 一级分类行 -->
        <div class="group flex items-center justify-between px-3 py-2.5 hover:bg-muted/40 transition-colors">
          <div class="flex items-center gap-2 flex-1 min-w-0 pr-2">
            <span class="sw-cat-drag text-muted-foreground/60 hover:text-foreground cursor-grab inline-flex items-center" title="拖拽排序">
              <GripVertical class="h-3.5 w-3.5" />
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              class="h-5 w-5 text-muted-foreground hover:text-foreground cursor-pointer"
              @click.stop="toggleExpand(cat.id)"
            >
              <ChevronDown v-if="expandedCategories.includes(cat.id)" class="h-3.5 w-3.5" />
              <ChevronRight v-else class="h-3.5 w-3.5" />
            </Button>
            <component :is="mapIcon(cat.icon || 'AppWindow')" class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <span class="text-xs font-semibold text-foreground truncate whitespace-nowrap">{{ cat.name }}</span>
            <Badge
              v-if="cat.is_private"
              variant="outline"
              class="text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10 text-[10px] px-1 py-0 shrink-0"
            >
              私有
            </Badge>
            <span class="text-[11px] text-muted-foreground font-normal shrink-0 whitespace-nowrap">
              ({{ cat.children.length }} 个子分类)
            </span>
          </div>

          <div class="flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
            <Button
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground hover:text-foreground cursor-pointer"
              title="添加子分类"
              @click.stop="openCatDialog(undefined, cat.id)"
            >
              <Plus class="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground hover:text-foreground cursor-pointer"
              title="编辑分类"
              @click.stop="openCatDialog(cat)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
              title="删除分类"
              @click.stop="confirmDeleteCategory(cat)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <!-- 二级子分类列表 -->
        <div v-show="expandedCategories.includes(cat.id)" class="border-t border-border/50 bg-muted/15 p-2 space-y-1">
          <div class="sw-sub-sortable-container space-y-1" :data-parent-id="cat.id">
            <div
              v-for="sub in cat.children"
              :key="sub.id"
              class="group flex items-center justify-between px-3 py-1.5 rounded-md border border-border/50 bg-background hover:bg-muted/40 transition-colors"
            >
              <div class="flex items-center gap-2 flex-1 min-w-0 pr-2">
                <span class="sw-sub-drag text-muted-foreground/60 hover:text-foreground cursor-grab inline-flex items-center" title="拖拽排序">
                  <GripVertical class="h-3.5 w-3.5" />
                </span>
                <span class="text-muted-foreground text-xs font-mono">└</span>
                <component :is="mapIcon(sub.icon || 'AppWindow')" class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <span class="text-xs text-foreground/90 truncate whitespace-nowrap">{{ sub.name }}</span>
                <Badge
                  v-if="sub.is_private"
                  variant="outline"
                  class="text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10 text-[10px] px-1 py-0 shrink-0"
                >
                  私有
                </Badge>
              </div>

              <div class="flex items-center gap-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  class="text-muted-foreground hover:text-foreground cursor-pointer"
                  title="编辑子分类"
                  @click.stop="openCatDialog(sub)"
                >
                  <Pencil class="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                  title="删除子分类"
                  @click.stop="confirmDeleteCategory(sub)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </div>

          <div v-if="!cat.children.length" class="text-center py-2 text-[11px] text-muted-foreground">
            暂无二级子分类
          </div>
        </div>
      </div>
    </div>

    <div
      v-if="!loading && categoryTree.length === 0"
      class="text-center py-12 text-xs text-muted-foreground border border-dashed rounded-lg"
    >
      暂无推荐分类，点击上方「新建一级分类」开始添加
    </div>

    <!-- 新建 / 编辑推荐分类弹窗（支持一二级层级选择） -->
    <Dialog :open="showCatDialog" @update:open="showCatDialog = $event">
      <DialogContent class="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{{ editingCat.id ? '编辑推荐分类' : '新建推荐分类' }}</DialogTitle>
          <DialogDescription>支持一二级分类层级、自定义图标与公开/私有可见范围设置</DialogDescription>
        </DialogHeader>
        <div class="space-y-3.5 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium text-foreground">分类名称 *</label>
            <Input v-model="editingCat.name" placeholder="例如：效率办公 / 笔记软件" class="h-8 text-xs" />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium text-foreground">上级分类（不选则为一级分类）</label>
            <Select v-model="editingCat.parentId">
              <SelectTrigger class="h-8 text-xs">
                <SelectValue placeholder="作为一级分类" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">无（作为一级分类）</SelectItem>
                <SelectItem v-for="top in topCategoriesForSelect" :key="top.id" :value="String(top.id)">
                  {{ top.name }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div class="space-y-1.5">
            <label class="font-medium text-foreground">分类图标</label>
            <IconPicker v-model="editingCat.icon" />
          </div>
          <div class="flex items-center justify-between rounded-lg border border-border bg-muted/20 px-3 py-2">
            <div>
              <div class="font-medium text-foreground">设为私有分类</div>
              <div class="text-[11px] text-muted-foreground">开启后该分类及其子分类下软件仅管理员登录可见</div>
            </div>
            <Switch :checked="editingCat.isPrivate" @update:checked="(v: boolean) => editingCat.isPrivate = Boolean(v)" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showCatDialog = false">取消</Button>
          <Button size="sm" class="h-8 text-xs cursor-pointer gap-1.5" :disabled="savingCat" @click="saveCategory">
            <Loader2 v-if="savingCat" class="size-3.5 animate-spin" />
            <span>保存</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
