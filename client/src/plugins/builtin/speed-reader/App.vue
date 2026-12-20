<script setup lang="ts">
import { ref, watch, provide, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { BookOpen, Volume2, MonitorPlay, Layers } from 'lucide-vue-next';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const ReadingStudio = defineAsyncComponent(() => import('@/plugins/modules/reading-studio.vue'));
const Flashcards = defineAsyncComponent(() => import('@/plugins/modules/flashcards.vue'));

type StudyTab = 'rsvp' | 'tts' | 'teleprompter' | 'flashcards';
const STORAGE_KEY = 'zl_suite_tool_speed-reader';

const TABS: Array<{ id: StudyTab; label: string; icon: any }> = [
  { id: 'rsvp', label: '速读', icon: BookOpen },
  { id: 'tts', label: '朗读', icon: Volume2 },
  { id: 'teleprompter', label: '提词', icon: MonitorPlay },
  { id: 'flashcards', label: '闪卡', icon: Layers },
];

function parseStoredTab(raw: string | null): StudyTab {
  if (raw === 'flashcards') return 'flashcards';
  if (raw === 'text-speech' || raw === 'tts') return 'tts';
  if (raw === 'teleprompter') return 'teleprompter';
  return 'rsvp';
}

function loadInitial(): StudyTab {
  try {
    return parseStoredTab(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'rsvp';
  }
}

const activeTab = ref<StudyTab>(loadInitial());
const headerActionsEl = ref<HTMLElement | null>(null);

provide('studyHeaderActions', headerActionsEl);

watch(activeTab, (tab) => {
  try {
    const token = tab === 'rsvp' ? 'speed-reader' : tab === 'tts' ? 'text-speech' : tab;
    localStorage.setItem(STORAGE_KEY, token);
  } catch {}
});

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'speed-reader' || !detail.toolId) return;
  activeTab.value = parseStoredTab(detail.toolId);
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Single Flat Top Bar (Zero Nested Sub-Tabs Inside!) -->
    <header
      class="px-4 sm:px-5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] shrink-0"
        role="tablist"
        aria-label="阅读与学习工具"
      >
        <button
          v-for="tab in TABS"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeTab === tab.id"
          class="h-7 px-3 sm:px-3.5 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeTab === tab.id
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="activeTab = tab.id"
        >
          <component :is="tab.icon" class="size-3.5 shrink-0" />
          <span>{{ tab.label }}</span>
        </button>
      </div>

      <div ref="headerActionsEl" class="flex items-center gap-1.5 shrink-0" />
    </header>

    <!-- 2-Column Workspace Content (Shared Article Editor across rsvp/tts/teleprompter) -->
    <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <ReadingStudio
          v-if="activeTab !== 'flashcards'"
          :sub-mode="activeTab"
          :active="props.active"
        />
        <Flashcards
          v-else
          :active="props.active"
        />
      </KeepAlive>
    </div>
  </div>
</template>
