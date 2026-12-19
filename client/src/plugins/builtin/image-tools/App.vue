<script setup lang="ts">
import { ref, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { ImageDown, Palette, Shapes, Monitor } from 'lucide-vue-next';
import type { StyleSubMode } from '@/plugins/modules/design-style-studio.vue';
import type { VectorSubMode } from '@/plugins/modules/vector-studio.vue';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const ImageToolsCore = defineAsyncComponent(() => import('@/plugins/modules/image-tools-core.vue'));
const DesignStyleStudio = defineAsyncComponent(() => import('@/plugins/modules/design-style-studio.vue'));
const VectorStudio = defineAsyncComponent(() => import('@/plugins/modules/vector-studio.vue'));
const ScreenStudio = defineAsyncComponent(() => import('@/plugins/modules/screen-studio.vue'));

type StudioTab = 'image' | 'style' | 'vector' | 'screen';
const STORAGE_KEY = 'zl_suite_tool_image-tools';

function parseStoredTool(raw: string | null): {
  tab: StudioTab;
  styleSub?: StyleSubMode;
  vectorSub?: VectorSubMode;
} {
  switch (raw) {
    case 'color-studio':
    case 'style':
      return { tab: 'style', styleSub: 'palette' };
    case 'css-lab':
      return { tab: 'style', styleSub: 'glass' };
    case 'icon-maker':
    case 'vector':
      return { tab: 'vector', vectorSub: 'icon' };
    case 'wave-studio':
      return { tab: 'vector', vectorSub: 'wave' };
    case 'display-test':
    case 'aspect-calc':
    case 'screen':
      return { tab: 'screen' };
    default:
      return { tab: 'image' };
  }
}

function loadInitial() {
  try {
    return parseStoredTool(localStorage.getItem(STORAGE_KEY));
  } catch {
    return { tab: 'image' as StudioTab };
  }
}

const initial = loadInitial();
const activeTab = ref<StudioTab>(initial.tab);
const styleSubMode = ref<StyleSubMode>(initial.styleSub || 'palette');
const vectorSubMode = ref<VectorSubMode>(initial.vectorSub || 'icon');

const TABS: Array<{ id: StudioTab; label: string; icon: any }> = [
  { id: 'image', label: '图片压缩', icon: ImageDown },
  { id: 'style', label: '配色与样式', icon: Palette },
  { id: 'vector', label: '图标与图形', icon: Shapes },
  { id: 'screen', label: '屏幕工具', icon: Monitor },
];

watch([activeTab, styleSubMode, vectorSubMode], ([tab, styleSub, vectorSub]) => {
  try {
    const token =
      tab === 'image'
        ? 'image-tools'
        : tab === 'style'
          ? styleSub === 'glass' || styleSub === 'shadow'
            ? 'css-lab'
            : 'color-studio'
          : tab === 'vector'
            ? vectorSub === 'wave'
              ? 'wave-studio'
              : 'icon-maker'
            : 'display-test';
    localStorage.setItem(STORAGE_KEY, token);
  } catch {}
});

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'image-tools' || !detail.toolId) return;
  const parsed = parseStoredTool(detail.toolId);
  activeTab.value = parsed.tab;
  if (parsed.styleSub) styleSubMode.value = parsed.styleSub;
  if (parsed.vectorSub) vectorSubMode.value = parsed.vectorSub;
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Clean Flush Single Top Bar (4 Cohesive Workspaces) -->
    <header
      class="px-4 sm:px-5 py-2.5 border-b flex items-center justify-between gap-2 overflow-x-auto scrollbar-none shrink-0"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div
        class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] shrink-0"
        role="tablist"
        aria-label="设计与图片工坊工作台"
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
    </header>

    <!-- Full-Window 2-Column Studio Stage -->
    <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <ImageToolsCore v-if="activeTab === 'image'" :active="props.active" />
        <DesignStyleStudio
          v-else-if="activeTab === 'style'"
          v-model:sub-mode="styleSubMode"
          :active="props.active"
        />
        <VectorStudio
          v-else-if="activeTab === 'vector'"
          v-model:sub-mode="vectorSubMode"
          :active="props.active"
        />
        <ScreenStudio v-else :active="props.active" />
      </KeepAlive>
    </div>
  </div>
</template>
