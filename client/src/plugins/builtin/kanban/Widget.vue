<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { Check, Columns3, LayoutGrid, ClipboardList } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';
import type { WidgetSize } from '../../types';

defineProps<{
  size: WidgetSize;
  config?: Record<string, any>;
}>();

const emit = defineEmits<{
  openApp: [viewId: string];
}>();

interface KanbanCard {
  id: string;
  title: string;
  col: 'todo' | 'doing' | 'done';
  priority: 'high' | 'mid' | 'low';
}

const authStore = useAuthStore();
const cards = ref<KanbanCard[]>([]);

function getKey() {
  return authStore.isLoggedIn ? 'zl_kanban_v1' : 'zl_kanban_guest_v1';
}

function load() {
  try {
    const raw = localStorage.getItem(getKey());
    if (!raw) {
      cards.value = [
        { id: 'k-1', title: '梳理本周核心工作目标', col: 'doing', priority: 'high' },
        { id: 'k-2', title: '整理桌面书签与常用插件', col: 'todo', priority: 'mid' },
      ];
      return;
    }
    const parsed = JSON.parse(raw);
    cards.value = Array.isArray(parsed) ? parsed : [];
  } catch {
    cards.value = [];
  }
}

function markDone(id: string) {
  const c = cards.value.find((item) => item.id === id);
  if (!c) return;
  c.col = 'done';
  try {
    localStorage.setItem(getKey(), JSON.stringify(cards.value));
    window.dispatchEvent(new CustomEvent('zenlink:kanban-updated'));
  } catch {}
  toast.success(`已完成「${c.title}」`);
}

let openToolTimer: ReturnType<typeof setTimeout> | null = null;

function openSubTool(toolId: string) {
  try {
    localStorage.setItem('zl_suite_tool_kanban', toolId);
  } catch {}
  emit('openApp', 'kanban');
  if (openToolTimer) clearTimeout(openToolTimer);
  openToolTimer = setTimeout(() => {
    openToolTimer = null;
    window.dispatchEvent(new CustomEvent('zenlink:suite-select', { detail: { suiteKey: 'kanban', toolId } }));
  }, 50);
}

watch(() => authStore.isLoggedIn, load);

onMounted(() => {
  load();
  window.addEventListener('zenlink:kanban-updated', load);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:kanban-updated', load);
  if (openToolTimer) {
    clearTimeout(openToolTimer);
    openToolTimer = null;
  }
});

const counts = computed(() => ({
  todo: cards.value.filter((c) => c.col === 'todo').length,
  doing: cards.value.filter((c) => c.col === 'doing').length,
  done: cards.value.filter((c) => c.col === 'done').length,
}));

const activeCards = computed(() => {
  const doing = cards.value.filter((c) => c.col === 'doing');
  const todo = cards.value.filter((c) => c.col === 'todo');
  return [...doing, ...todo].slice(0, 3);
});
</script>

<template>
  <!-- 2x1 精简状态横条 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2.5 select-none cursor-pointer"
    @click="emit('openApp', 'kanban')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold text-foreground truncate">{{ config?.title || '效率工作台' }}</div>
      <div class="flex items-center gap-2 text-[10.5px] text-muted-foreground tabular-nums mt-0.5">
        <span>待办 {{ counts.todo }}</span>
        <span class="font-semibold text-foreground">进行 {{ counts.doing }}</span>
        <span>完成 {{ counts.done }}</span>
      </div>
    </div>
    <span class="size-8 rounded-xl bg-foreground/[0.06] text-foreground/80 flex items-center justify-center shrink-0">
      <Columns3 class="size-4" />
    </span>
  </div>

  <!-- 2x2 统一原生磨砂顶栏（告别突兀大色块彩顶） -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'kanban')"
  >
    <div class="zen-widget-header h-9 px-3 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-1.5 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
          <Columns3 class="size-3" />
        </span>
        <span class="text-xs font-semibold whitespace-nowrap truncate">{{ config?.title || '效率工作台' }}</span>
      </div>
      <span class="text-[10px] font-mono tabular-nums text-muted-foreground shrink-0 whitespace-nowrap">
        {{ counts.doing }} 进行
      </span>
    </div>

    <div class="flex-1 min-h-0 p-2.5 flex flex-col gap-2 overflow-hidden">
      <!-- 简洁三状态数字概览 -->
      <div class="grid grid-cols-3 gap-1.5 text-center shrink-0">
        <div class="rounded-xl bg-foreground/[0.04] py-1 px-1">
          <div class="text-xs font-bold tabular-nums text-foreground leading-tight">{{ counts.todo }}</div>
          <div class="text-[9.5px] text-muted-foreground leading-tight mt-0.5">待办</div>
        </div>
        <div class="rounded-xl bg-foreground/[0.04] py-1 px-1">
          <div class="text-xs font-bold tabular-nums text-blue-600 dark:text-blue-400 leading-tight">{{ counts.doing }}</div>
          <div class="text-[9.5px] text-muted-foreground leading-tight mt-0.5">进行</div>
        </div>
        <div class="rounded-xl bg-foreground/[0.04] py-1 px-1">
          <div class="text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight">{{ counts.done }}</div>
          <div class="text-[9.5px] text-muted-foreground leading-tight mt-0.5">完成</div>
        </div>
      </div>

      <!-- 活跃任务直接勾选完成 -->
      <div class="flex-1 min-h-0 flex flex-col justify-start gap-1 overflow-hidden">
        <div v-if="activeCards.length === 0" class="flex-1 flex items-center justify-center text-[11px] text-muted-foreground">
          全部任务已完成
        </div>
        <div
          v-for="c in activeCards.slice(0, 2)"
          :key="c.id"
          class="rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.08] px-2.5 py-1.5 flex items-center justify-between gap-2 transition-colors"
        >
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class="w-1 h-3 rounded-full shrink-0"
              :class="c.priority === 'high' ? 'bg-rose-500' : c.priority === 'mid' ? 'bg-amber-500' : 'bg-sky-500'"
            />
            <span class="text-[11px] font-medium text-foreground truncate">{{ c.title }}</span>
          </div>
          <button
            type="button"
            class="size-4.5 rounded-full bg-foreground/[0.08] hover:bg-emerald-500 text-muted-foreground hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            title="标记完成"
            aria-label="标记完成"
            @click.stop="markDone(c.id)"
          >
            <Check class="size-2.5 stroke-[2.6]" />
          </button>
        </div>
      </div>
    </div>
  </div>

  <!-- 4x2 统一原生顶栏双栏工作台 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'kanban')"
  >
    <div class="zen-widget-header h-9 px-3.5 border-b border-border/60 bg-foreground/[0.025] text-foreground flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="size-5 rounded-md bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
          <Columns3 class="size-3" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '效率工作台' }}</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          class="h-6 px-2 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[10px] font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
          @click.stop="openSubTool('eisenhower')"
        >
          <LayoutGrid class="size-2.5 text-muted-foreground" />
          <span>四象限</span>
        </button>
        <button
          type="button"
          class="h-6 px-2 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[10px] font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
          @click.stop="openSubTool('worklog')"
        >
          <ClipboardList class="size-2.5 text-muted-foreground" />
          <span>日报</span>
        </button>
      </div>
    </div>

    <div class="flex-1 min-h-0 p-3 flex items-stretch gap-3 overflow-hidden">
      <!-- 左侧：三状态概览 -->
      <div class="w-36 shrink-0 flex flex-col justify-center gap-1.5 border-r pr-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="grid grid-cols-3 gap-1.5 text-center">
          <div class="rounded-xl bg-foreground/[0.045] py-2">
            <div class="text-sm font-bold tabular-nums text-foreground">{{ counts.todo }}</div>
            <div class="text-[9.5px] text-muted-foreground">待办</div>
          </div>
          <div class="rounded-xl bg-foreground/[0.045] py-2">
            <div class="text-sm font-bold tabular-nums text-blue-600 dark:text-blue-400">{{ counts.doing }}</div>
            <div class="text-[9.5px] text-muted-foreground">进行</div>
          </div>
          <div class="rounded-xl bg-foreground/[0.045] py-2">
            <div class="text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{{ counts.done }}</div>
            <div class="text-[9.5px] text-muted-foreground">完成</div>
          </div>
        </div>
      </div>

      <!-- 右侧：当前任务 -->
      <div class="flex-1 min-w-0 flex flex-col justify-center gap-1.5 overflow-hidden">
        <div v-if="activeCards.length === 0" class="text-center text-xs text-muted-foreground">
          所有任务已完成，点击新建任务
        </div>
        <div
          v-for="c in activeCards"
          :key="c.id"
          class="rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.08] px-2.5 py-1.5 flex items-center justify-between gap-2 transition-colors"
        >
          <div class="flex items-center gap-2 min-w-0">
            <span
              class="w-1 h-3.5 rounded-full shrink-0"
              :class="c.priority === 'high' ? 'bg-rose-500' : c.priority === 'mid' ? 'bg-amber-500' : 'bg-sky-500'"
            />
            <span class="text-xs font-medium text-foreground truncate">{{ c.title }}</span>
          </div>
          <button
            type="button"
            class="size-5 rounded-full bg-foreground/[0.08] hover:bg-emerald-500 text-muted-foreground hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            title="标记完成"
            aria-label="标记完成"
            @click.stop="markDone(c.id)"
          >
            <Check class="size-3" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
