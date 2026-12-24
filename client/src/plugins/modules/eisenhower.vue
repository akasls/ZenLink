<script setup lang="ts">
import { ref, watch } from 'vue';
import { Plus, Trash2, Check, Flame, Target, Clock, Coffee, ArrowUpRight, GripVertical } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();
const authStore = useAuthStore();

type QuadId = 'q1' | 'q2' | 'q3' | 'q4';

interface MatrixTask {
  id: string;
  quad: QuadId;
  text: string;
  done: boolean;
}

const QUADRANTS: Array<{
  id: QuadId;
  title: string;
  subtitle: string;
  icon: any;
  accent: string;
  dot: string;
}> = [
  { id: 'q1', title: '重要且紧急', subtitle: '立即优先处理', icon: Flame, accent: 'text-rose-500', dot: 'bg-rose-500' },
  { id: 'q2', title: '重要但不紧急', subtitle: '排期深度投入', icon: Target, accent: 'text-blue-500', dot: 'bg-blue-500' },
  { id: 'q3', title: '紧急但不重要', subtitle: '委派或快速批处理', icon: Clock, accent: 'text-amber-500', dot: 'bg-amber-500' },
  { id: 'q4', title: '不重要不紧急', subtitle: '精简或延后处理', icon: Coffee, accent: 'text-muted-foreground', dot: 'bg-slate-400' },
];

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_eisenhower_v1' : 'zl_eisenhower_guest_v1';
}

function kanbanKey(): string {
  return authStore.isLoggedIn ? 'zl_kanban_v1' : 'zl_kanban_guest_v1';
}

function defaultTasks(): MatrixTask[] {
  return [
    { id: 'm1', quad: 'q1', text: '处理今日截止的核心交付项', done: false },
    { id: 'm2', quad: 'q2', text: '制定下周深度工作与学习计划', done: false },
    { id: 'm3', quad: 'q3', text: '回复常规消息与零碎沟通', done: false },
    { id: 'm4', quad: 'q4', text: '清理浏览器多余标签页', done: false },
  ];
}

function loadTasks(): MatrixTask[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return defaultTasks();
}

const tasks = ref<MatrixTask[]>(loadTasks());
const drafts = ref<Record<QuadId, string>>({ q1: '', q2: '', q3: '', q4: '' });
const draggingId = ref<string | null>(null);
const dragOverQuad = ref<QuadId | null>(null);

let hydratingAuth = false;
watch(
  () => authStore.isLoggedIn,
  () => {
    hydratingAuth = true;
    tasks.value = loadTasks();
    queueMicrotask(() => {
      hydratingAuth = false;
    });
  },
  { flush: 'sync' }
);

watch(tasks, (list) => {
  if (hydratingAuth) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list));
  } catch {}
}, { deep: true });

function quadTasks(q: QuadId): MatrixTask[] {
  return tasks.value.filter((t) => t.quad === q);
}

function addTask(q: QuadId) {
  const text = drafts.value[q].trim();
  if (!text) return;
  tasks.value.unshift({
    id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    quad: q,
    text,
    done: false,
  });
  drafts.value[q] = '';
}

function toggleTask(task: MatrixTask) {
  task.done = !task.done;
}

function removeTask(id: string) {
  tasks.value = tasks.value.filter((t) => t.id !== id);
}

function sendToKanban(task: MatrixTask) {
  try {
    const raw = localStorage.getItem(kanbanKey());
    let arr: any[] = [];
    if (raw) {
      try {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) arr = list;
      } catch {}
    }
    const priority = task.quad === 'q1' ? 'high' : task.quad === 'q2' || task.quad === 'q3' ? 'mid' : 'low';
    const col = task.done ? 'done' : task.quad === 'q1' ? 'doing' : 'todo';
    arr.unshift({
      id: `k-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: task.text,
      col,
      priority,
      createdAt: Date.now(),
    });
    localStorage.setItem(kanbanKey(), JSON.stringify(arr));
    window.dispatchEvent(new CustomEvent('zenlink:kanban-updated'));
    toast.success(`已同步「${task.text}」至看板`);
  } catch {
    toast.error('同步失败');
  }
}

function onDragStart(e: DragEvent, id: string) {
  draggingId.value = id;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  }
}

function onDropQuad(quad: QuadId) {
  const id = draggingId.value;
  draggingId.value = null;
  dragOverQuad.value = null;
  if (!id) return;
  const t = tasks.value.find((item) => item.id === id);
  if (!t || t.quad === quad) return;
  t.quad = quad;
}

function clearCompleted() {
  tasks.value = tasks.value.filter((t) => !t.done);
  toast.success('已清理已完成任务');
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto p-5 sm:p-6 flex flex-col gap-4 select-none">
    <div class="flex items-center justify-between gap-2 shrink-0 px-0.5">
      <div class="text-xs text-muted-foreground">
        待处理 <strong class="text-foreground font-mono">{{ tasks.filter((t) => !t.done).length }}</strong> 项 · 已完成 <strong class="text-foreground font-mono">{{ tasks.filter((t) => t.done).length }}</strong> 项
        <span class="hidden sm:inline ml-2 opacity-75">· 支持跨象限拖拽重排与一键推入看板</span>
      </div>
      <button
        v-if="tasks.some((t) => t.done)"
        type="button"
        class="h-7 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[11px] font-medium text-foreground cursor-pointer transition-colors"
        @click="clearCompleted"
      >
        清理已完成
      </button>
    </div>

    <div class="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 md:grid-rows-2 gap-4">
      <section
        v-for="q in QUADRANTS"
        :key="q.id"
        class="rounded-3xl border p-4 sm:p-5 flex flex-col gap-3 min-h-[240px] transition-all"
        :class="dragOverQuad === q.id ? 'ring-2 ring-primary/50 bg-primary/[0.04]' : ''"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        @dragover.prevent="dragOverQuad = q.id"
        @dragleave="dragOverQuad === q.id && (dragOverQuad = null)"
        @drop.prevent="onDropQuad(q.id)"
      >
        <div class="flex items-center justify-between gap-2 shrink-0">
          <div class="flex items-center gap-2.5 min-w-0">
            <component :is="q.icon" class="size-4 shrink-0" :class="q.accent" />
            <div class="min-w-0 flex items-baseline gap-2">
              <span class="text-sm font-semibold text-foreground leading-tight">{{ q.title }}</span>
              <span class="text-[11px] text-muted-foreground truncate">{{ q.subtitle }}</span>
            </div>
          </div>
          <span class="px-2 py-0.5 rounded-full bg-foreground/[0.06] text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
            {{ quadTasks(q.id).filter((t) => !t.done).length }}
          </span>
        </div>

        <form class="flex items-center gap-1.5 shrink-0" @submit.prevent="addTask(q.id)">
          <input
            v-model="drafts[q.id]"
            type="text"
            placeholder="添加任务回车确认..."
            class="flex-1 min-w-0 h-8 px-3.5 rounded-full bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/65 outline-none focus:ring-2 focus:ring-primary/35 select-text"
          />
          <button
            type="submit"
            class="size-8 rounded-full bg-foreground/[0.08] hover:bg-primary hover:text-primary-foreground text-foreground flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            title="添加"
          >
            <Plus class="size-3.5" />
          </button>
        </form>

        <div class="flex-1 overflow-y-auto scrollbar-none space-y-1.5 pr-0.5">
          <div
            v-for="task in quadTasks(q.id)"
            :key="task.id"
            draggable="true"
            class="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-foreground/[0.035] hover:bg-foreground/[0.07] transition-colors"
            :class="draggingId === task.id ? 'opacity-45' : ''"
            @dragstart="onDragStart($event, task.id)"
            @dragend="draggingId = null; dragOverQuad = null"
          >
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <GripVertical class="size-3 text-muted-foreground/40 shrink-0 cursor-grab hidden sm:block" />
              <button
                type="button"
                class="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                @click="toggleTask(task)"
              >
                <span
                  class="size-4 rounded-full border flex items-center justify-center shrink-0 transition-colors"
                  :class="task.done ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-muted-foreground/45'"
                >
                  <Check v-if="task.done" class="size-2.5 stroke-[3]" />
                </span>
                <span
                  class="text-xs truncate"
                  :class="task.done ? 'line-through text-muted-foreground' : 'text-foreground'"
                >
                  {{ task.text }}
                </span>
              </button>
            </div>
            <div class="flex items-center gap-0.5 shrink-0 opacity-80 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
              <button
                type="button"
                class="size-6 rounded-full hover:bg-foreground/[0.1] text-muted-foreground hover:text-foreground flex items-center justify-center cursor-pointer transition-colors"
                title="同步到极简看板"
                aria-label="同步到极简看板"
                @click="sendToKanban(task)"
              >
                <ArrowUpRight class="size-3" />
              </button>
              <button
                type="button"
                class="size-6 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer transition-colors"
                title="删除"
                aria-label="删除"
                @click="removeTask(task.id)"
              >
                <Trash2 class="size-3" />
              </button>
            </div>
          </div>
          <div v-if="quadTasks(q.id).length === 0" class="py-8 text-center text-[11px] text-muted-foreground/65">
            拖拽任务至此或上方新建
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
