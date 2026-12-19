<script setup lang="ts">
import { ref, computed, watch, provide, defineAsyncComponent, onMounted, onUnmounted, type Component } from 'vue';
import { BookOpen, MonitorPlay, Volume2, Layers } from 'lucide-vue-next';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

interface StudyTool {
  id: string;
  label: string;
  icon: Component;
  component: Component;
}

const STORAGE_KEY = 'zl_suite_tool_speed-reader';

const TOOLS: StudyTool[] = [
  { id: 'speed-reader', label: '速读', icon: BookOpen, component: defineAsyncComponent(() => import('@/plugins/modules/speed-reader-core.vue')) },
  { id: 'teleprompter', label: '提词', icon: MonitorPlay, component: defineAsyncComponent(() => import('@/plugins/modules/teleprompter.vue')) },
  { id: 'text-speech', label: '朗读', icon: Volume2, component: defineAsyncComponent(() => import('@/plugins/modules/text-speech.vue')) },
  { id: 'flashcards', label: '闪卡', icon: Layers, component: defineAsyncComponent(() => import('@/plugins/modules/flashcards.vue')) },
];

function loadInitialToolId(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && TOOLS.some((t) => t.id === saved)) return saved;
  } catch {}
  return TOOLS[0].id;
}

const activeToolId = ref<string>(loadInitialToolId());
const headerActionsEl = ref<HTMLElement | null>(null);

provide('studyHeaderActions', headerActionsEl);

watch(activeToolId, (id) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
});

const currentTool = computed(() => TOOLS.find((t) => t.id === activeToolId.value) || TOOLS[0]);

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'speed-reader' || !detail.toolId) return;
  if (TOOLS.some((t) => t.id === detail.toolId)) {
    activeToolId.value = detail.toolId;
  }
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Single Unified Top Bar (Mode Switcher Left + Active Tool Actions Right) -->
    <header
      class="px-4 sm:px-6 py-2.5 border-b shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div class="w-full max-w-4xl mx-auto flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
        <div
          class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] shrink-0"
          role="tablist"
          aria-label="学习工具"
        >
          <button
            v-for="tool in TOOLS"
            :key="tool.id"
            type="button"
            role="tab"
            :aria-selected="activeToolId === tool.id"
            class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap transition-all cursor-pointer"
            :class="
              activeToolId === tool.id
                ? 'bg-background text-foreground font-semibold shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            "
            @click="activeToolId = tool.id"
          >
            <component :is="tool.icon" class="size-3.5 shrink-0" />
            <span>{{ tool.label }}</span>
          </button>
        </div>

        <!-- Active module teleports its 1-2 essential actions directly here -->
        <div ref="headerActionsEl" class="flex items-center gap-1.5 shrink-0 ml-auto" />
      </div>
    </header>

    <!-- Pure Content Stage (Zero Extra Stacked Toolbars) -->
    <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <component
          :is="currentTool.component"
          :key="currentTool.id"
          :active="props.active"
        />
      </KeepAlive>
    </div>
  </div>
</template>
