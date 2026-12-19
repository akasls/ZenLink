<script setup lang="ts">
import { ref, watch, provide, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { BookOpen, Layers } from 'lucide-vue-next';
import type { ReadSubMode } from '@/plugins/modules/reading-studio.vue';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const ReadingStudio = defineAsyncComponent(() => import('@/plugins/modules/reading-studio.vue'));
const Flashcards = defineAsyncComponent(() => import('@/plugins/modules/flashcards.vue'));

type MainTab = 'reading' | 'flashcards';
const STORAGE_KEY = 'zl_suite_tool_speed-reader';

function parseStoredSelection(raw: string | null): { tab: MainTab; subMode: ReadSubMode } {
  if (raw === 'flashcards') return { tab: 'flashcards', subMode: 'rsvp' };
  if (raw === 'text-speech' || raw === 'tts') return { tab: 'reading', subMode: 'tts' };
  if (raw === 'teleprompter') return { tab: 'reading', subMode: 'teleprompter' };
  return { tab: 'reading', subMode: 'rsvp' };
}

function loadInitial() {
  try {
    return parseStoredSelection(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { tab: 'reading' as MainTab, subMode: 'rsvp' as ReadSubMode };
  }
}

const initial = loadInitial();
const activeTab = ref<MainTab>(initial.tab);
const readSubMode = ref<ReadSubMode>(initial.subMode);
const headerActionsEl = ref<HTMLElement | null>(null);

provide('studyHeaderActions', headerActionsEl);

watch([activeTab, readSubMode], ([tab, sub]) => {
  try {
    const token =
      tab === 'flashcards'
        ? 'flashcards'
        : sub === 'tts'
          ? 'text-speech'
          : sub === 'teleprompter'
            ? 'teleprompter'
            : 'speed-reader';
    localStorage.setItem(STORAGE_KEY, token);
  } catch {}
});

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'speed-reader' || !detail.toolId) return;
  const parsed = parseStoredSelection(detail.toolId);
  activeTab.value = parsed.tab;
  if (parsed.tab === 'reading') {
    readSubMode.value = parsed.subMode;
  }
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Clean Flush Top Bar: Only 2 Primary Workspaces -->
    <header
      class="px-4 sm:px-5 py-2.5 border-b flex items-center justify-between gap-3 shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] shrink-0"
        role="tablist"
        aria-label="阅读与学习工作台"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'reading'"
          class="h-7 px-3.5 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeTab === 'reading'
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="activeTab = 'reading'"
        >
          <BookOpen class="size-3.5 shrink-0" />
          <span>专注阅读</span>
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="activeTab === 'flashcards'"
          class="h-7 px-3.5 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeTab === 'flashcards'
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="activeTab = 'flashcards'"
        >
          <Layers class="size-3.5 shrink-0" />
          <span>闪卡记忆</span>
        </button>
      </div>

      <div ref="headerActionsEl" class="flex items-center gap-1.5 shrink-0" />
    </header>

    <!-- Spacious 2-Column Workspace Content -->
    <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <ReadingStudio
          v-if="activeTab === 'reading'"
          v-model:sub-mode="readSubMode"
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
