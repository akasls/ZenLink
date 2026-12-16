<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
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

watch(() => authStore.isLoggedIn, load);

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

  <!-- 2x2 统一 iOS 彩顶效率工作台卡片 -->
  <div
    v-else-if="size === '2x2'"
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'kanban')"
  >
    <div class="zen-widget-header h-9 px-3 bg-gradient-to-r from-blue-500 to-indigo-500 text-white flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <Columns3 class="size-3.5 shrink-0 opacity-95" />
        <span class="text-xs font-semibold truncate">{{ config?.title || '效率工作台' }}</span>
      </div>
      <span class="px-1.5 py-0.5 rounded-full bg-white/20 text-[10px] font-semibold tabular-nums leading-none shrink-0">
        {{ counts.doing }} 进行中
      </span>
    </div>

    <div class="flex-1 min-h-0 p-2.5 flex flex-col gap-2 overflow-hidden">
      <!-- 紧凑状态概览条 -->
      <div class="grid grid-cols-3 gap-1.5 text-center shrink-0">
        <div class="rounded-lg bg-foreground/[0.045] py-1 px-1">
          <div class="text-xs font-bold tabular-nums leading-tight">{{ counts.todo }}</div>
          <div class="text-[9.5px] text-muted-foreground leading-tight">待办</div>
        </div>
        <div class="rounded-lg bg-blue-500/12 py-1 px-1">
          <div class="text-xs font-bold tabular-nums text-blue-600 dark:text-blue-400 leading-tight">{{ counts.doing }}</div>
          <div class="text-[9.5px] text-blue-600/80 dark:text-blue-400/80 leading-tight">进行</div>
        </div>
        <div class="rounded-lg bg-emerald-500/12 py-1 px-1">
          <div class="text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight">{{ counts.done }}</div>
          <div class="text-[9.5px] text-emerald-600/80 dark:text-emerald-400/80 leading-tight">完成</div>
        </div>
      </div>

      <!-- 活跃任务列表 -->
      <div class="flex-1 min-h-0 flex flex-col justify-start gap-1 overflow-hidden">
        <div v-if="activeCards.length === 0" class="flex-1 flex items-center justify-center text-[11px] text-muted-foreground">
          所有任务已完成
        </div>
        <div
          v-for="c in activeCards.slice(0, 2)"
          :key="c.id"
          class="rounded-lg bg-foreground/[0.04] hover:bg-foreground/[0.08] px-2 py-1.5 flex items-center justify-between gap-1.5 transition-colors"
        >
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class="w-1 h-3 rounded-full shrink-0"
              :class="c.priority === 'high' ? 'bg-rose-500' : c.priority === 'mid' ? 'bg-amber-500' : 'bg-sky-500'"
            />
            <span class="text-[11.5px] font-medium truncate">{{ c.title }}</span>
          </div>
          <button
            type="button"
            class="size-4 rounded-full bg-emerald-500/15 hover:bg-emerald-500 text-emerald-600 dark:text-emerald-400 hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            title="标记完成"
            @click.stop="markDone(c.id)"
          >
            <Check class="size-2.5 stroke-[2.6]" />
          </button>
        </div>
      </div>
    </div>
  </div>

  <!-- 4x2 统一 iOS 彩顶双栏工作台 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'kanban')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-blue-500 to-indigo-500 text-white flex items-center justify-between gap-2 shrink-0">
      <div class="flex items-center gap-1.5 min-w-0">
        <Columns3 class="size-3.5 shrink-0 opacity-95" />
        <span class="text-xs font-semibold truncate">{{ config?.title || '效率工作台' }}</span>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          class="px-2 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
          @click.stop="openSubTool('eisenhower')"
        >
          <LayoutGrid class="size-2.5" />
          <span>四象限</span>
        </button>
        <button
          type="button"
          class="px-2 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
          @click.stop="openSubTool('worklog')"
        >
          <ClipboardCheck class="size-2.5" />
          <span>日报</span>
        </button>
      </div>
    </div>

    <div class="flex-1 min-h-0 p-3 flex items-stretch gap-3 overflow-hidden">
      <!-- 左侧：三状态概览 -->
      <div class="w-36 shrink-0 flex flex-col justify-center gap-1.5 border-r pr-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="grid grid-cols-3 gap-1.5 text-center">
          <div class="rounded-xl bg-foreground/[0.045] py-2">
            <div class="text-sm font-bold tabular-nums">{{ counts.todo }}</div>
            <div class="text-[9.5px] text-muted-foreground">待办</div>
          </div>
          <div class="rounded-xl bg-blue-500/12 py-2">
            <div class="text-sm font-bold tabular-nums text-blue-500">{{ counts.doing }}</div>
            <div class="text-[9.5px] text-blue-500/80">进行</div>
          </div>
          <div class="rounded-xl bg-emerald-500/12 py-2">
            <div class="text-sm font-bold tabular-nums text-emerald-500">{{ counts.done }}</div>
            <div class="text-[9.5px] text-emerald-500/80">完成</div>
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
  </div>
</template>
