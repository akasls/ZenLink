<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { Check, Columns3 } from 'lucide-vue-next';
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
    <span class="size-8 rounded-full bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
      <Columns3 class="size-4" />
    </span>
  </div>

  <!-- 2x2 / 4x2 -->
  <div
    v-else
    class="h-full bg-card text-foreground flex flex-col select-none cursor-pointer overflow-hidden"
    @click="emit('openApp', 'kanban')"
  >
    <div class="zen-widget-header h-9 px-3.5 bg-gradient-to-r from-blue-500 to-indigo-600 text-white flex items-center justify-between shrink-0">
      <span class="text-xs font-semibold truncate">{{ config?.title || '效率工作台' }}</span>
      <span class="text-[10px] text-white/85 tabular-nums">进行 {{ counts.doing }} · 待办 {{ counts.todo }}</span>
    </div>

    <div class="flex-1 min-h-0 p-2.5 flex flex-col justify-around gap-1.5 overflow-hidden">
      <div v-if="activeCards.length === 0" class="h-full flex items-center justify-center text-xs text-muted-foreground">
        所有任务已完成 🎉
      </div>
      <div
        v-for="c in activeCards"
        :key="c.id"
        class="rounded-xl bg-muted/45 px-2.5 py-1.5 flex items-center justify-between gap-2"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="size-2 rounded-full shrink-0"
            :class="c.priority === 'high' ? 'bg-rose-500' : c.priority === 'mid' ? 'bg-amber-500' : 'bg-sky-500'"
          />
          <span class="text-xs font-medium truncate">{{ c.title }}</span>
        </div>
        <button
          type="button"
          class="size-5 rounded-full bg-emerald-500/15 hover:bg-emerald-500 text-emerald-600 hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          title="移至已完成"
          @click.stop="markDone(c.id)"
        >
          <Check class="size-3" />
        </button>
      </div>
    </div>
  </div>
</template>
