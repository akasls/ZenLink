<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { Plus, ChevronLeft, ChevronRight, Trash2, Pencil, Check, GripVertical } from 'lucide-vue-next';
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

const PRIORITIES: Array<{ id: Priority; label: string; dot: string; activeCls: string }> = [
  { id: 'high', label: '高优', dot: 'bg-rose-500', activeCls: 'text-rose-600 dark:text-rose-400' },
  { id: 'mid', label: '常规', dot: 'bg-amber-500', activeCls: 'text-amber-600 dark:text-amber-400' },
  { id: 'low', label: '低优', dot: 'bg-sky-500', activeCls: 'text-sky-600 dark:text-sky-400' },
];

const authStore = useAuthStore();
const draftTitle = ref('');
const draftCol = ref<ColId>('todo');
const draftPriority = ref<Priority>('mid');
const filterPriority = ref<'all' | Priority>('all');
const editingCardId = ref<string | null>(null);
const editingCardTitle = ref('');
const draggingId = ref<string | null>(null);
const dragOverCol = ref<ColId | null>(null);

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
        { id: 'k-3', title: '体验 ZenLink 控制中心与灵动岛', col: 'done', priority: 'low', createdAt: Date.now() },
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

function onKanbanExternalUpdate() {
  cards.value = loadCards();
}

onMounted(() => {
  window.addEventListener('zenlink:kanban-updated', onKanbanExternalUpdate);
});
onUnmounted(() => {
  window.removeEventListener('zenlink:kanban-updated', onKanbanExternalUpdate);
});

function startEditCard(card: KanbanCard) {
  editingCardId.value = card.id;
  editingCardTitle.value = card.title;
  nextTick(() => {
    const el = document.querySelector<HTMLInputElement>('[data-kanban-edit-input="true"]');
    el?.focus();
    el?.select();
  });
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

function cyclePriority(card: KanbanCard) {
  const seq: Priority[] = ['high', 'mid', 'low'];
  card.priority = seq[(seq.indexOf(card.priority) + 1) % seq.length];
  persist();
}

function onDragStart(e: DragEvent, id: string) {
  draggingId.value = id;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  }
}

function onDropCol(col: ColId) {
  const id = draggingId.value;
  draggingId.value = null;
  dragOverCol.value = null;
  if (!id) return;
  const c = cards.value.find((item) => item.id === id);
  if (!c || c.col === col) return;
  c.col = col;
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

const filteredCards = computed(() =>
  filterPriority.value === 'all'
    ? cards.value
    : cards.value.filter((c) => c.priority === filterPriority.value)
);

const grouped = computed(() => ({
  todo: filteredCards.value.filter((c) => c.col === 'todo'),
  doing: filteredCards.value.filter((c) => c.col === 'doing'),
  done: filteredCards.value.filter((c) => c.col === 'done'),
}));
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col gap-5 select-none">
    <!-- Unified Quick Add & Priority Filter Bar (No Ugly Native Select) -->
    <div
      class="rounded-2xl border p-3 flex flex-wrap items-center gap-2.5 shrink-0"
      :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
    >
      <input
        v-model="draftTitle"
        type="text"
        placeholder="输入任务内容，回车快速添加到看板..."
        class="flex-1 min-w-[200px] h-9 px-3.5 rounded-full bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:ring-2 focus:ring-primary/35 select-text"
        @keydown.enter="addCard"
      />

      <!-- Column Pill Selector -->
      <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] text-[11px] shrink-0">
        <button
          v-for="col in COLUMNS"
          :key="col.id"
          type="button"
          class="h-7 px-2.5 rounded-full font-medium cursor-pointer transition-all"
          :class="draftCol === col.id ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
          @click="draftCol = col.id"
        >
          {{ col.label }}
        </button>
      </div>

      <!-- Priority Pill Selector -->
      <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] text-[11px] shrink-0">
        <button
          v-for="p in PRIORITIES"
          :key="p.id"
          type="button"
          class="h-7 px-2.5 rounded-full font-medium cursor-pointer transition-all inline-flex items-center gap-1"
          :class="draftPriority === p.id ? 'bg-background shadow-xs font-semibold ' + p.activeCls : 'text-muted-foreground hover:text-foreground'"
          @click="draftPriority = p.id"
        >
          <span class="size-1.5 rounded-full" :class="p.dot" />
          <span>{{ p.label }}</span>
        </button>
      </div>

      <button
        type="button"
        class="h-9 px-4 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer active:scale-95 transition-all shadow-xs shrink-0"
        @click="addCard"
      >
        <Plus class="size-3.5" />
        <span>添加任务</span>
      </button>
    </div>

    <!-- Subtle Priority Filter Strip -->
    <div class="flex items-center justify-between gap-2 text-xs shrink-0 px-0.5">
      <div class="flex items-center gap-1.5 flex-wrap">
        <span class="text-[11px] text-muted-foreground mr-1">筛选：</span>
        <button
          type="button"
          class="h-6 px-2.5 rounded-full text-[11px] cursor-pointer transition-colors"
          :class="filterPriority === 'all' ? 'bg-foreground text-background font-semibold' : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'"
          @click="filterPriority = 'all'"
        >
          全部 ({{ cards.length }})
        </button>
        <button
          v-for="p in PRIORITIES"
          :key="p.id"
          type="button"
          class="h-6 px-2.5 rounded-full text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
          :class="filterPriority === p.id ? 'bg-foreground text-background font-semibold' : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'"
          @click="filterPriority = p.id"
        >
          <span class="size-1.5 rounded-full" :class="p.dot" />
          <span>{{ p.label }}</span>
        </button>
      </div>
      <span class="hidden sm:inline text-[11px] text-muted-foreground">支持拖拽卡片跨列流转 · 双击修改内容</span>
    </div>

    <!-- Full-Viewport 3-Column Kanban Board -->
    <div class="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-3 gap-4">
      <section
        v-for="col in COLUMNS"
        :key="col.id"
        class="rounded-3xl p-4 border flex flex-col gap-3 min-h-[280px] transition-all"
        :class="dragOverCol === col.id ? 'ring-2 ring-primary/50 bg-primary/[0.04]' : ''"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        @dragover.prevent="dragOverCol = col.id"
        @dragleave="dragOverCol === col.id && (dragOverCol = null)"
        @drop.prevent="onDropCol(col.id)"
      >
        <div class="flex items-center justify-between px-1 shrink-0">
          <div class="flex items-center gap-2">
            <span class="size-2.5 rounded-full" :class="col.dot" />
            <span class="text-xs font-semibold text-foreground">{{ col.label }}</span>
            <span class="text-[11px] px-2 py-0.5 rounded-full bg-foreground/[0.06] font-mono tabular-nums text-muted-foreground">
              {{ grouped[col.id].length }}
            </span>
          </div>
          <button
            v-if="col.id === 'done' && grouped.done.length > 0"
            type="button"
            class="text-[11px] text-muted-foreground hover:text-destructive cursor-pointer transition-colors"
            @click="clearDone"
          >
            清空已完成
          </button>
        </div>

        <div class="flex-1 space-y-2.5 overflow-y-auto scrollbar-none pr-0.5">
          <div
            v-for="card in grouped[col.id]"
            :key="card.id"
            draggable="true"
            class="rounded-2xl p-3.5 bg-background/80 dark:bg-foreground/[0.04] border shadow-xs space-y-2.5 group transition-all hover:shadow-sm"
            :class="draggingId === card.id ? 'opacity-45 scale-[0.98]' : ''"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
            @dragstart="onDragStart($event, card.id)"
            @dragend="draggingId = null; dragOverCol = null"
          >
            <div class="flex items-start justify-between gap-2">
              <GripVertical class="size-3.5 text-muted-foreground/40 mt-0.5 shrink-0 cursor-grab active:cursor-grabbing hidden sm:block" />
              <form
                v-if="editingCardId === card.id"
                class="flex-1 flex items-center gap-1"
                @submit.prevent="saveEditCard"
              >
                <input
                  v-model="editingCardTitle"
                  data-kanban-edit-input="true"
                  type="text"
                  class="flex-1 min-w-0 h-7 px-2.5 rounded-lg bg-foreground/[0.07] text-xs text-foreground outline-none select-text"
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
                class="text-xs font-medium leading-relaxed cursor-text flex-1 min-w-0 break-words text-foreground"
                :class="col.id === 'done' ? 'line-through opacity-55' : ''"
                title="双击编辑"
                @dblclick="startEditCard(card)"
              >
                {{ card.title }}
              </span>
              <button
                type="button"
                class="size-5 rounded-full hover:bg-foreground/[0.08] flex items-center justify-center shrink-0 cursor-pointer"
                title="点击切换优先级"
                @click="cyclePriority(card)"
              >
                <span
                  class="size-2 rounded-full"
                  :class="card.priority === 'high' ? 'bg-rose-500' : card.priority === 'mid' ? 'bg-amber-500' : 'bg-sky-500'"
                />
              </button>
            </div>

            <div class="flex items-center justify-between gap-1 pt-2 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
              <div class="flex items-center gap-1">
                <button
                  v-if="col.id !== 'todo'"
                  type="button"
                  class="size-6 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground flex items-center justify-center cursor-pointer transition-colors"
                  title="左移一列"
                  @click="moveCard(card.id, -1)"
                >
                  <ChevronLeft class="size-3.5" />
                </button>
                <button
                  v-if="col.id !== 'done'"
                  type="button"
                  class="size-6 rounded-full bg-foreground/[0.06] hover:bg-primary hover:text-primary-foreground text-foreground flex items-center justify-center transition-colors cursor-pointer"
                  title="推进到下一列"
                  @click="moveCard(card.id, 1)"
                >
                  <ChevronRight class="size-3.5" />
                </button>
              </div>

              <div class="flex items-center gap-1">
                <button
                  type="button"
                  class="size-6 rounded-full text-muted-foreground hover:text-foreground hover:bg-foreground/[0.08] flex items-center justify-center cursor-pointer transition-colors"
                  title="编辑"
                  @click="startEditCard(card)"
                >
                  <Pencil class="size-3" />
                </button>
                <button
                  type="button"
                  class="size-6 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10 flex items-center justify-center cursor-pointer transition-colors"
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
            class="h-32 rounded-2xl border border-dashed flex items-center justify-center text-[11px] text-muted-foreground/70"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            拖拽任务到此处或从上方添加
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
