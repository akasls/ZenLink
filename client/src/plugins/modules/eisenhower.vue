<script setup lang="ts">
import { ref, watch } from 'vue';
import { Plus, Trash2, Check, Flame, Target, Clock, Coffee } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';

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
  badge: string;
  icon: any;
  accent: string;
  pillBg: string;
}> = [
  { id: 'q1', title: '重要且紧急', subtitle: '立即优先处理', badge: 'Do First', icon: Flame, accent: 'text-rose-500', pillBg: 'bg-rose-500/12 border-rose-500/25' },
  { id: 'q2', title: '重要但不紧急', subtitle: '排期深度投入', badge: 'Schedule', icon: Target, accent: 'text-sky-500', pillBg: 'bg-sky-500/12 border-sky-500/25' },
  { id: 'q3', title: '紧急但不重要', subtitle: '委派或快速批处理', badge: 'Delegate', icon: Clock, accent: 'text-amber-500', pillBg: 'bg-amber-500/12 border-amber-500/25' },
  { id: 'q4', title: '不重要不紧急', subtitle: '精简或延后处理', badge: 'Eliminate', icon: Coffee, accent: 'text-muted-foreground', pillBg: 'bg-foreground/[0.05] border-border/60' },
];

function storageKey(): string {
  return authStore.isLoggedIn ? 'zl_eisenhower_v1' : 'zl_eisenhower_guest_v1';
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

let hydratingAuth = false;
watch(() => authStore.isLoggedIn, () => {
  hydratingAuth = true;
  tasks.value = loadTasks();
  hydratingAuth = false;
});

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

function clearCompleted() {
  tasks.value = tasks.value.filter((t) => !t.done);
}
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col p-4 sm:p-5 gap-3.5 overflow-y-auto">
    <div class="flex items-center justify-between gap-2 shrink-0">
      <div class="text-xs text-muted-foreground">
        待处理 <strong class="text-foreground font-mono">{{ tasks.filter((t) => !t.done).length }}</strong> 项 · 已完成 <strong class="text-foreground font-mono">{{ tasks.filter((t) => t.done).length }}</strong> 项
      </div>
      <button
        v-if="tasks.some((t) => t.done)"
        type="button"
        class="h-7 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-[11px] font-medium text-foreground cursor-pointer transition-colors"
        @click="clearCompleted"
      >
        清理已完成
      </button>
    </div>

    <div class="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 gap-3.5">
      <div
        v-for="q in QUADRANTS"
        :key="q.id"
        class="rounded-2xl border bg-card/85 p-4 flex flex-col gap-3 min-h-[220px]"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <component :is="q.icon" class="size-4 shrink-0" :class="q.accent" />
            <div class="min-w-0">
              <div class="text-sm font-semibold text-foreground leading-tight">{{ q.title }}</div>
              <div class="text-[10.5px] text-muted-foreground">{{ q.subtitle }}</div>
            </div>
          </div>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0" :class="[q.pillBg, q.accent]">
            {{ quadTasks(q.id).filter((t) => !t.done).length }}
          </span>
        </div>

        <form class="flex items-center gap-1.5" @submit.prevent="addTask(q.id)">
          <input
            v-model="drafts[q.id]"
            type="text"
            placeholder="添加任务回车确认..."
            class="flex-1 min-w-0 h-8 px-3 rounded-xl bg-foreground/[0.05] text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:bg-foreground/[0.09]"
          />
          <button
            type="submit"
            class="size-8 rounded-xl bg-primary hover:opacity-90 text-primary-foreground flex items-center justify-center shrink-0 cursor-pointer transition-all shadow-xs"
            title="添加"
          >
            <Plus class="size-3.5" />
          </button>
        </form>

        <div class="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
          <div
            v-for="task in quadTasks(q.id)"
            :key="task.id"
            class="group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-foreground/[0.035] hover:bg-foreground/[0.07] transition-colors"
          >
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
            <button
              type="button"
              class="opacity-75 md:opacity-0 md:group-hover:opacity-100 size-5 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center shrink-0 cursor-pointer transition-all"
              @click="removeTask(task.id)"
            >
              <Trash2 class="size-3" />
            </button>
          </div>
          <div v-if="quadTasks(q.id).length === 0" class="py-6 text-center text-[11px] text-muted-foreground/70">
            该象限暂无任务
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
