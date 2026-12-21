<script setup lang="ts">
import { ref, computed, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { Columns3, LayoutGrid, ClipboardList } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const KanbanCore = defineAsyncComponent(() => import('@/plugins/modules/kanban-core.vue'));
const EisenhowerMatrix = defineAsyncComponent(() => import('@/plugins/modules/eisenhower.vue'));
const WorklogStudio = defineAsyncComponent(() => import('@/plugins/modules/worklog.vue'));

type ToolId = 'kanban' | 'eisenhower' | 'worklog';

const STORAGE_KEY = 'zl_suite_tool_kanban';

const TOOLS: Array<{ id: ToolId; label: string; icon: any }> = [
  { id: 'kanban', label: '极简看板', icon: Columns3 },
  { id: 'eisenhower', label: '四象限矩阵', icon: LayoutGrid },
  { id: 'worklog', label: '日报助手', icon: ClipboardList },
];

const authStore = useAuthStore();
const activeTool = ref<ToolId>('kanban');
const summaryCounts = ref({ todo: 0, doing: 0, done: 0 });

function loadSummary() {
  try {
    const key = authStore.isLoggedIn ? 'zl_kanban_v1' : 'zl_kanban_guest_v1';
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    summaryCounts.value = {
      todo: list.filter((c: any) => c?.col === 'todo').length,
      doing: list.filter((c: any) => c?.col === 'doing').length,
      done: list.filter((c: any) => c?.col === 'done').length,
    };
  } catch {
    summaryCounts.value = { todo: 0, doing: 0, done: 0 };
  }
}

function applyIncomingToolId(raw: string | null) {
  if (raw === 'eisenhower' || raw === 'worklog' || raw === 'kanban') {
    activeTool.value = raw;
  } else {
    activeTool.value = 'kanban';
  }
}

try {
  applyIncomingToolId(localStorage.getItem(STORAGE_KEY));
} catch {}

watch(activeTool, (id) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
});

watch(() => authStore.isLoggedIn, loadSummary);

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'kanban' || !detail.toolId) return;
  applyIncomingToolId(detail.toolId);
}

const totalTasks = computed(
  () => summaryCounts.value.todo + summaryCounts.value.doing + summaryCounts.value.done
);

onMounted(() => {
  loadSummary();
  window.addEventListener('zenlink:suite-select', handleSuiteSelect);
  window.addEventListener('zenlink:kanban-updated', loadSummary);
});

onUnmounted(() => {
  window.removeEventListener('zenlink:suite-select', handleSuiteSelect);
  window.removeEventListener('zenlink:kanban-updated', loadSummary);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Clean Native Frosted-Glass Single Top Bar -->
    <header
      class="px-4 sm:px-6 py-2.5 border-b flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] overflow-x-auto scrollbar-none max-w-full shrink-0"
        role="tablist"
        aria-label="效率工作台导航"
      >
        <button
          v-for="tab in TOOLS"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTool === tab.id"
          class="h-7 px-3.5 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
          :class="
            activeTool === tab.id
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="activeTool = tab.id"
        >
          <component :is="tab.icon" class="size-3.5 shrink-0" />
          <span>{{ tab.label }}</span>
        </button>
      </div>

      <!-- Live Interconnected Status Summary -->
      <div
        v-if="totalTasks > 0"
        class="hidden md:flex items-center gap-3 text-[11px] text-muted-foreground tabular-nums shrink-0"
      >
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-slate-400" />
          待处理 <strong class="font-mono text-foreground">{{ summaryCounts.todo }}</strong>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-blue-500" />
          进行中 <strong class="font-mono text-foreground">{{ summaryCounts.doing }}</strong>
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="size-1.5 rounded-full bg-emerald-500" />
          已完成 <strong class="font-mono text-foreground">{{ summaryCounts.done }}</strong>
        </span>
      </div>
    </header>

    <main class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <KanbanCore v-if="activeTool === 'kanban'" :active="props.active" />
        <EisenhowerMatrix v-else-if="activeTool === 'eisenhower'" :active="props.active" />
        <WorklogStudio v-else :active="props.active" />
      </KeepAlive>
    </main>
  </div>
</template>
