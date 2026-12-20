<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Plus, ChevronLeft, ChevronRight, Trash2, Pencil, Check } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

type ColId = 'todo' | 'doing' | 'done';
type Priority = 'high' | 'mid' | 'low';

interface KanbanCard {
  id: string;
  title: string;
  col: ColId;
  priority: Priority;
  createdAt: number;
}

const COLUMNS: Array<{ id: ColId; label: string; dot: string }> = [
  { id: 'todo', label: '待处理', dot: 'bg-slate-400' },
  { id: 'doing', label: '进行中', dot: 'bg-blue-500' },
  { id: 'done', label: '已完成', dot: 'bg-emerald-500' },
];

const authStore = useAuthStore();
const draftTitle = ref('');
const draftCol = ref<ColId>('todo');
const draftPriority = ref<Priority>('mid');
const editingCardId = ref<string | null>(null);
const editingCardTitle = ref('');

function startEditCard(card: KanbanCard) {
  editingCardId.value = card.id;
  editingCardTitle.value = card.title;
}

function saveEditCard() {
  if (!editingCardId.value) return;
  const next = editingCardTitle.value.trim();
  if (next) {
    const c = cards.value.find((item) => item.id === editingCardId.value);
    if (c) {
      c.title = next;
      persist();
    }
  }
  editingCardId.value = null;
  editingCardTitle.value = '';
}

function getKey() {
  return authStore.isLoggedIn ? 'zl_kanban_v1' : 'zl_kanban_guest_v1';
}

function loadCards(): KanbanCard[] {
  try {
    const raw = localStorage.getItem(getKey());
    if (!raw) {
      return [
        { id: 'k-1', title: '梳理本周核心工作目标', col: 'doing', priority: 'high', createdAt: Date.now() - 2000 },
        { id: 'k-2', title: '整理桌面书签与常用插件', col: 'todo', priority: 'mid', createdAt: Date.now() - 1000 },
        { id: 'k-3', title: '体验 ZenLink iOS 控制中心', col: 'done', priority: 'low', createdAt: Date.now() },
      ];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const cards = ref<KanbanCard[]>(loadCards());

function persist() {
  try {
    localStorage.setItem(getKey(), JSON.stringify(cards.value));
    window.dispatchEvent(new CustomEvent('zenlink:kanban-updated'));
  } catch {}
}

watch(
  () => authStore.isLoggedIn,
  () => {
    cards.value = loadCards();
  }
);

function addCard() {
  const title = draftTitle.value.trim();
  if (!title) return;
  cards.value.unshift({
    id: `k-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    title,
    col: draftCol.value,
    priority: draftPriority.value,
    createdAt: Date.now(),
  });
  draftTitle.value = '';
  persist();
}

function moveCard(id: string, dir: -1 | 1) {
  const order: ColId[] = ['todo', 'doing', 'done'];
  const c = cards.value.find((item) => item.id === id);
  if (!c) return;
  const nextIdx = order.indexOf(c.col) + dir;
  if (nextIdx < 0 || nextIdx >= order.length) return;
  c.col = order[nextIdx];
  persist();
}

function deleteCard(id: string) {
  cards.value = cards.value.filter((item) => item.id !== id);
  persist();
}

function clearDone() {
  cards.value = cards.value.filter((item) => item.col !== 'done');
  persist();
  toast.success('已清空已完成列');
}

const grouped = computed(() => ({
  todo: cards.value.filter((c) => c.col === 'todo'),
  doing: cards.value.filter((c) => c.col === 'doing'),
  done: cards.value.filter((c) => c.col === 'done'),
}));
</script>

<template>
  <div class="h-full w-full flex flex-col overflow-hidden">
    <!-- Top Quick Add Bar -->
    <div class="px-5 py-3.5 border-b border-border/60 bg-muted/20 flex flex-wrap items-center gap-2 shrink-0">
      <input
        v-model="draftTitle"
        type="text"
        placeholder="输入任务内容，回车快速添加到看板..."
        class="flex-1 min-w-[200px] h-9 px-3.5 rounded-full bg-background/80 border border-border/60 text-xs outline-none"
        @keydown.enter="addCard"
      />
      <select
        v-model="draftCol"
        aria-label="选择目标看板列"
        class="h-9 px-3 rounded-full bg-background/80 border border-border/60 text-xs font-medium text-foreground outline-none cursor-pointer"
      >
        <option v-for="col in COLUMNS" :key="col.id" :value="col.id">{{ col.label }}</option>
      </select>
      <div class="flex items-center gap-1 bg-muted/60 p-0.5 rounded-full text-[11px]">
        <button
          v-for="p in [
            { id: 'high', label: '高优', cls: 'text-rose-500' },
            { id: 'mid', label: '常规', cls: 'text-amber-500' },
            { id: 'low', label: '低优', cls: 'text-sky-500' },
          ]"
          :key="p.id"
          type="button"
          class="h-7 px-2.5 rounded-full font-medium cursor-pointer transition-colors"
          :class="draftPriority === p.id ? 'bg-background shadow-xs ' + p.cls : 'text-muted-foreground'"
          @click="draftPriority = p.id as Priority"
        >
          {{ p.label }}
        </button>
      </div>
      <button
        type="button"
        class="h-9 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
        @click="addCard"
      >
        <Plus class="size-3.5" />添加任务
      </button>
    </div>

    <!-- 3-Column Kanban Board -->
    <div class="flex-1 min-h-0 overflow-x-auto overflow-y-auto p-5">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4 min-h-full">
        <section
          v-for="col in COLUMNS"
          :key="col.id"
          class="rounded-3xl p-3.5 bg-muted/30 border border-border/50 flex flex-col gap-2.5 min-h-[260px]"
        >
          <div class="flex items-center justify-between px-1">
            <div class="flex items-center gap-2">
              <span class="size-2.5 rounded-full" :class="col.dot" />
              <span class="text-xs font-semibold">{{ col.label }}</span>
              <span class="text-[11px] px-1.5 py-0.5 rounded-full bg-muted tabular-nums text-muted-foreground">
                {{ grouped[col.id].length }}
              </span>
            </div>
            <button
              v-if="col.id === 'done' && grouped.done.length > 0"
              type="button"
              class="text-[11px] text-muted-foreground hover:text-rose-500 cursor-pointer"
              @click="clearDone"
            >
              清空
            </button>
          </div>

          <div class="flex-1 space-y-2">
            <div
              v-for="card in grouped[col.id]"
              :key="card.id"
              class="rounded-2xl p-3 bg-background/85 border border-border/50 shadow-xs space-y-2.5 group"
            >
              <div class="flex items-start justify-between gap-2">
                <form
                  v-if="editingCardId === card.id"
                  class="flex-1 flex items-center gap-1"
                  @submit.prevent="saveEditCard"
                >
                  <input
                    v-model="editingCardTitle"
                    type="text"
                    class="flex-1 min-w-0 h-7 px-2 rounded-lg bg-muted/60 text-xs text-foreground outline-none"
                    @blur="saveEditCard"
                    @keydown.escape.stop="editingCardId = null"
                  />
                  <button
                    type="submit"
                    class="size-6 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shrink-0 cursor-pointer"
                    title="保存"
                  >
                    <Check class="size-3" />
                  </button>
                </form>
                <span
                  v-else
                  class="text-xs font-medium leading-relaxed cursor-text flex-1 min-w-0 break-words"
                  :class="col.id === 'done' ? 'line-through opacity-55' : ''"
                  title="双击编辑"
                  @dblclick="startEditCard(card)"
                >
                  {{ card.title }}
                </span>
                <span
                  class="size-2 rounded-full shrink-0 mt-1.5"
                  :class="card.priority === 'high' ? 'bg-rose-500' : card.priority === 'mid' ? 'bg-amber-500' : 'bg-sky-500'"
                />
              </div>

              <div class="flex items-center justify-between gap-1 pt-1 border-t border-border/30">
                <div class="flex items-center gap-1">
                  <button
                    v-if="col.id !== 'todo'"
                    type="button"
                    class="size-6 rounded-lg bg-muted/60 hover:bg-muted flex items-center justify-center cursor-pointer"
                    title="左移一列"
                    @click="moveCard(card.id, -1)"
                  >
                    <ChevronLeft class="size-3.5" />
                  </button>
                  <button
                    v-if="col.id !== 'done'"
                    type="button"
                    class="size-6 rounded-lg bg-muted/60 hover:bg-primary hover:text-primary-foreground flex items-center justify-center transition-colors cursor-pointer"
                    title="推进到下一列"
                    @click="moveCard(card.id, 1)"
                  >
                    <ChevronRight class="size-3.5" />
                  </button>
                </div>

                <div class="flex items-center gap-1">
                  <button
                    type="button"
                    class="size-6 rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 flex items-center justify-center cursor-pointer"
                    title="编辑"
                    @click="startEditCard(card)"
                  >
                    <Pencil class="size-3" />
                  </button>
                  <button
                    type="button"
                    class="size-6 rounded-lg text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                    title="删除"
                    @click="deleteCard(card.id)"
                  >
                    <Trash2 class="size-3" />
                  </button>
                </div>
              </div>
            </div>

            <div
              v-if="grouped[col.id].length === 0"
              class="py-10 text-center text-[11px] text-muted-foreground/70"
            >
              暂无卡片
            </div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
