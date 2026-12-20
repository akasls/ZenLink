<script setup lang="ts">
import { ref, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import {
  ImageDown,
  AppWindow,
  Waves,
  Palette,
  Blend,
  Sparkles,
  Box,
  Monitor,
} from 'lucide-vue-next';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const ImageToolsCore = defineAsyncComponent(() => import('@/plugins/modules/image-tools-core.vue'));
const DesignStyleStudio = defineAsyncComponent(() => import('@/plugins/modules/design-style-studio.vue'));
const VectorStudio = defineAsyncComponent(() => import('@/plugins/modules/vector-studio.vue'));
const ScreenStudio = defineAsyncComponent(() => import('@/plugins/modules/screen-studio.vue'));

type StudioToolId = 'image' | 'icon' | 'wave' | 'palette' | 'gradient' | 'glass' | 'shadow' | 'screen';
const STORAGE_KEY = 'zl_suite_tool_image-tools';

const TOOL_GROUPS: Array<{
  label: string;
  items: Array<{ id: StudioToolId; label: string; icon: any }>;
}> = [
  {
    label: '图像与矢量',
    items: [
      { id: 'image', label: '图片压缩', icon: ImageDown },
      { id: 'icon', label: '应用图标', icon: AppWindow },
      { id: 'wave', label: 'SVG 波浪', icon: Waves },
    ],
  },
  {
    label: '配色与 CSS',
    items: [
      { id: 'palette', label: '配色与对比', icon: Palette },
      { id: 'gradient', label: 'CSS 渐变', icon: Blend },
      { id: 'glass', label: '毛玻璃', icon: Sparkles },
      { id: 'shadow', label: '柔和阴影', icon: Box },
    ],
  },
  {
    label: '屏幕工具',
    items: [
      { id: 'screen', label: '检测与计算', icon: Monitor },
    ],
  },
];

const FLAT_TOOLS = TOOL_GROUPS.flatMap((g) => g.items);

function parseToolId(raw: string | null): StudioToolId {
  switch (raw) {
    case 'icon-maker':
    case 'icon':
      return 'icon';
    case 'wave-studio':
    case 'wave':
      return 'wave';
    case 'color-studio':
    case 'palette':
      return 'palette';
    case 'gradient':
      return 'gradient';
    case 'css-lab':
    case 'glass':
      return 'glass';
    case 'shadow':
      return 'shadow';
    case 'display-test':
    case 'aspect-calc':
    case 'screen':
      return 'screen';
    default:
      return 'image';
  }
}

function loadInitialTool(): StudioToolId {
  try {
    return parseToolId(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'image';
  }
}

const activeTool = ref<StudioToolId>(loadInitialTool());

watch(activeTool, (id) => {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {}
});

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'image-tools' || !detail.toolId) return;
  activeTool.value = parseToolId(detail.toolId);
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col md:flex-row overflow-hidden select-none">
    <!-- Mobile Only: Single 1-Row Scrollable Chip Bar (Never 2 Rows!) -->
    <nav
      class="md:hidden px-3 py-2 border-b flex items-center gap-1.5 overflow-x-auto scrollbar-none shrink-0"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
      aria-label="设计工具导航"
    >
      <button
        v-for="item in FLAT_TOOLS"
        :key="item.id"
        type="button"
        class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all cursor-pointer"
        :class="
          activeTool === item.id
            ? 'bg-primary text-primary-foreground font-medium shadow-xs'
            : 'bg-foreground/[0.06] text-foreground/80'
        "
        @click="activeTool = item.id"
      >
        <component :is="item.icon" class="size-3.5 shrink-0" />
        <span>{{ item.label }}</span>
      </button>
    </nav>

    <!-- Desktop Left Grouped Studio Rail (Zero Top Horizontal Tabs!) -->
    <aside
      class="hidden md:flex w-[184px] shrink-0 border-r flex-col p-3 gap-4 overflow-y-auto scrollbar-none"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
      aria-label="设计工具侧栏"
    >
      <div v-for="group in TOOL_GROUPS" :key="group.label" class="space-y-1">
        <div class="px-2.5 pb-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground/75">
          {{ group.label }}
        </div>
        <button
          v-for="item in group.items"
          :key="item.id"
          type="button"
          class="w-full h-9 px-2.5 rounded-xl text-xs flex items-center gap-2.5 transition-all cursor-pointer text-left"
          :class="
            activeTool === item.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
              : 'text-foreground/80 hover:bg-foreground/[0.06] hover:text-foreground'
          "
          @click="activeTool = item.id"
        >
          <component :is="item.icon" class="size-4 shrink-0" :class="activeTool === item.id ? '' : 'opacity-70'" />
          <span class="truncate">{{ item.label }}</span>
        </button>
      </div>
    </aside>

    <!-- Full-Height Pure 2-Column Content Stage (Zero Nested Tabs Anywhere) -->
    <div class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <ImageToolsCore v-if="activeTool === 'image'" :active="props.active" />
        <VectorStudio
          v-else-if="activeTool === 'icon' || activeTool === 'wave'"
          :tool="activeTool"
          :active="props.active"
        />
        <DesignStyleStudio
          v-else-if="activeTool === 'palette' || activeTool === 'gradient' || activeTool === 'glass' || activeTool === 'shadow'"
          :tool="activeTool"
          :active="props.active"
        />
        <ScreenStudio v-else :active="props.active" />
      </KeepAlive>
    </div>
  </div>
</template>
