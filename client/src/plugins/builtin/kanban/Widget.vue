<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Check, Columns3, LayoutGrid, ClipboardCheck } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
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
}

function openSubTool(toolId: string) {
  try {
    localStorage.setItem('zl_suite_tool_kanban', toolId);
  } catch {}
  emit('openApp', 'kanban');
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent('zenlink:suite-select', { detail: { suiteKey: 'kanban', toolId } }));
  }, 50);
}

onMounted(() => {
  load();
  window.addEventListener('zenlink:kanban-updated', load);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:kanban-updated', load);
});

const counts = computed(() => ({
  todo: cards.value.filter((c) => c.col === 'todo').length,
  doing: cards.value.filter((c) => c.col === 'doing').length,
  done: cards.value.filter((c) => c.col === 'done').length,
}));

const activeCards = computed(() =>
  cards.value.filter((c) => c.col === 'doing' || c.col === 'todo').slice(0, 3)
);
</script>

<template>
  <!-- 2x1 -->
  <div
    v-if="size === '2x1'"
    class="h-full px-3.5 py-2.5 bg-card text-foreground flex items-center justify-between gap-2 select-none cursor-pointer"
    @click="emit('openApp', 'kanban')"
  >
    <div class="min-w-0">
      <div class="text-xs font-semibold truncate">{{ config?.title || '效率工作台' }}</div>
      <div class="flex items-center gap-2 text-[10.5px] text-muted-foreground tabular-nums mt-0.5">
        <span>待办 {{ counts.todo }}</span>
        <span class="text-blue-500 font-semibold">进行 {{ counts.doing }}</span>
        <span class="text-emerald-500">完成 {{ counts.done }}</span>
      </div>
    </div>
    <span class="size-8 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
      <Columns3 class="size-4" />
    </span>
  </div>

  <!-- 2x2 iOS 工作台任务卡片 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground p-3.5 flex flex-col justify-between gap-2 select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'kanban')"
  >
    <div class="flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-2 min-w-0">
        <span class="size-6 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
          <Columns3 class="size-3.5" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '效率工作台' }}</span>
      </div>
      <span class="text-[10.5px] font-semibold tabular-nums text-blue-500 shrink-0">
        {{ counts.doing }} 进行中
      </span>
    </div>

    <div class="flex-1 min-h-0 flex flex-col justify-center gap-1.5 overflow-hidden">
      <div v-if="activeCards.length === 0" class="text-center text-xs text-muted-foreground">
        所有任务已完成
      </div>
      <div
        v-for="c in activeCards"
        :key="c.id"
        class="rounded-xl bg-foreground/[0.045] hover:bg-foreground/[0.08] px-2.5 py-1.5 flex items-center justify-between gap-2 transition-colors"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="w-1 h-3.5 rounded-full shrink-0"
            :class="c.priority === 'high' ? 'bg-rose-500' : c.priority === 'mid' ? 'bg-amber-500' : 'bg-sky-500'"
          />
          <span class="text-xs font-medium truncate">{{ c.title }}</span>
        </div>
        <button
          type="button"
          class="size-5 rounded-full bg-emerald-500/15 hover:bg-emerald-500 text-emerald-600 dark:text-emerald-400 hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          title="标记完成"
          @click.stop="markDone(c.id)"
        >
          <Check class="size-3" />
        </button>
      </div>
    </div>
  </div>

  <!-- 4x2 iOS 双栏工作台 -->
  <div
    v-else
    class="h-full bg-card text-foreground p-4 flex items-stretch gap-4 select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'kanban')"
  >
    <!-- 左侧：状态统计 + 快捷切换 -->
    <div class="w-40 shrink-0 flex flex-col justify-between border-r pr-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
      <div class="flex items-center gap-2">
        <span class="size-6 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
          <Columns3 class="size-3.5" />
        </span>
        <span class="text-xs font-semibold truncate">{{ config?.title || '效率工作台' }}</span>
      </div>

      <div class="grid grid-cols-3 gap-1.5 text-center my-1">
        <div class="rounded-xl bg-foreground/[0.045] py-2">
          <div class="text-sm font-bold tabular-nums">{{ counts.todo }}</div>
          <div class="text-[10px] text-muted-foreground">待办</div>
        </div>
        <div class="rounded-xl bg-blue-500/12 py-2">
          <div class="text-sm font-bold tabular-nums text-blue-500">{{ counts.doing }}</div>
          <div class="text-[10px] text-blue-500/80">进行</div>
        </div>
        <div class="rounded-xl bg-emerald-500/12 py-2">
          <div class="text-sm font-bold tabular-nums text-emerald-500">{{ counts.done }}</div>
          <div class="text-[10px] text-emerald-500/80">完成</div>
        </div>
      </div>

      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="flex-1 h-7 rounded-lg bg-foreground/[0.06] hover:bg-foreground/[0.11] text-[10.5px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
          @click.stop="openSubTool('eisenhower')"
        >
          <LayoutGrid class="size-3 text-indigo-500" />
          <span>四象限</span>
        </button>
        <button
          type="button"
          class="flex-1 h-7 rounded-lg bg-foreground/[0.06] hover:bg-foreground/[0.11] text-[10.5px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
          @click.stop="openSubTool('worklog')"
        >
          <ClipboardCheck class="size-3 text-emerald-500" />
          <span>日报</span>
        </button>
      </div>
    </div>

    <!-- 右侧：当前任务 -->
    <div class="flex-1 min-w-0 flex flex-col justify-center gap-2 overflow-hidden">
      <div v-if="activeCards.length === 0" class="text-center text-xs text-muted-foreground">
        所有任务已完成，点击新建任务
      </div>
      <div
        v-for="c in activeCards"
        :key="c.id"
        class="rounded-xl bg-foreground/[0.045] hover:bg-foreground/[0.085] px-3 py-2 flex items-center justify-between gap-2 transition-colors"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="w-1 h-4 rounded-full shrink-0"
            :class="c.priority === 'high' ? 'bg-rose-500' : c.priority === 'mid' ? 'bg-amber-500' : 'bg-sky-500'"
          />
          <span class="text-xs font-medium truncate">{{ c.title }}</span>
        </div>
        <button
          type="button"
          class="size-6 rounded-full bg-emerald-500/15 hover:bg-emerald-500 text-emerald-600 dark:text-emerald-400 hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          title="标记完成"
          @click.stop="markDone(c.id)"
        >
          <Check class="size-3.5" />
        </button>
      </div>
    </div>
  </div>
</template>
