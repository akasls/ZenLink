<script setup lang="ts">
import { ref, watch, defineAsyncComponent, onMounted, onUnmounted } from 'vue';
import { ImageDown, Palette, Shapes, Monitor } from 'lucide-vue-next';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const ImageToolsCore = defineAsyncComponent(() => import('@/plugins/modules/image-tools-core.vue'));
const DesignStyleStudio = defineAsyncComponent(() => import('@/plugins/modules/design-style-studio.vue'));
const VectorStudio = defineAsyncComponent(() => import('@/plugins/modules/vector-studio.vue'));
const ScreenStudio = defineAsyncComponent(() => import('@/plugins/modules/screen-studio.vue'));

type StudioId = 'image' | 'style' | 'vector' | 'screen';
type StyleToolId = 'palette' | 'gradient' | 'glass' | 'shadow';
type VectorToolId = 'icon' | 'wave';
type ScreenToolId = 'deadpixel' | 'ppi' | 'clamp';

const STORAGE_KEY = 'zl_suite_tool_image-tools';

const STUDIOS: Array<{ id: StudioId; label: string; icon: any }> = [
  { id: 'image', label: '图片处理', icon: ImageDown },
  { id: 'style', label: '配色样式', icon: Palette },
  { id: 'vector', label: '图标矢量', icon: Shapes },
  { id: 'screen', label: '屏幕检测', icon: Monitor },
];

const STYLE_MODES: Array<{ id: StyleToolId; label: string }> = [
  { id: 'palette', label: '调色板' },
  { id: 'gradient', label: '渐变' },
  { id: 'glass', label: '毛玻璃' },
  { id: 'shadow', label: '阴影' },
];

const VECTOR_MODES: Array<{ id: VectorToolId; label: string }> = [
  { id: 'icon', label: '应用图标' },
  { id: 'wave', label: 'SVG 波浪' },
];

const SCREEN_MODES: Array<{ id: ScreenToolId; label: string }> = [
  { id: 'deadpixel', label: '坏点色域' },
  { id: 'ppi', label: '分辨率 PPI' },
  { id: 'clamp', label: '流体字号' },
];

const activeStudio = ref<StudioId>('image');
const activeStyleTool = ref<StyleToolId>('palette');
const activeVectorTool = ref<VectorToolId>('icon');
const activeScreenTool = ref<ScreenToolId>('deadpixel');

function applyIncomingToolId(raw: string | null) {
  switch (raw) {
    case 'color-studio':
    case 'palette':
    case 'style':
      activeStudio.value = 'style';
      activeStyleTool.value = 'palette';
      break;
    case 'gradient':
      activeStudio.value = 'style';
      activeStyleTool.value = 'gradient';
      break;
    case 'css-lab':
    case 'glass':
      activeStudio.value = 'style';
      activeStyleTool.value = 'glass';
      break;
    case 'shadow':
      activeStudio.value = 'style';
      activeStyleTool.value = 'shadow';
      break;
    case 'icon-maker':
    case 'icon':
    case 'vector':
      activeStudio.value = 'vector';
      activeVectorTool.value = 'icon';
      break;
    case 'wave-studio':
    case 'wave':
      activeStudio.value = 'vector';
      activeVectorTool.value = 'wave';
      break;
    case 'display-test':
    case 'deadpixel':
    case 'screen':
      activeStudio.value = 'screen';
      activeScreenTool.value = 'deadpixel';
      break;
    case 'aspect-calc':
    case 'ppi':
      activeStudio.value = 'screen';
      activeScreenTool.value = 'ppi';
      break;
    case 'clamp':
      activeStudio.value = 'screen';
      activeScreenTool.value = 'clamp';
      break;
    default:
      activeStudio.value = 'image';
      break;
  }
}

try {
  applyIncomingToolId(localStorage.getItem(STORAGE_KEY));
} catch {}

watch([activeStudio, activeStyleTool, activeVectorTool, activeScreenTool], ([studio, st, vt, sct]) => {
  try {
    const token =
      studio === 'style' ? st : studio === 'vector' ? vt : studio === 'screen' ? sct : studio;
    localStorage.setItem(STORAGE_KEY, token);
  } catch {}
});

function handleSuiteSelect(e: Event) {
  const detail = (e as CustomEvent<{ suiteKey?: string; toolId?: string }>).detail;
  if (!detail || detail.suiteKey !== 'image-tools' || !detail.toolId) return;
  applyIncomingToolId(detail.toolId);
}

onMounted(() => window.addEventListener('zenlink:suite-select', handleSuiteSelect));
onUnmounted(() => window.removeEventListener('zenlink:suite-select', handleSuiteSelect));
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col overflow-hidden select-none">
    <!-- Top Bar: Left Primary Switcher + Right Focused Sub-Mode Pills -->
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
        aria-label="设计与图片工坊导航"
      >
        <button
          v-for="tab in STUDIOS"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeStudio === tab.id"
          class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
          :class="
            activeStudio === tab.id
              ? 'bg-background text-foreground font-semibold shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          "
          @click="activeStudio = tab.id"
        >
          <component :is="tab.icon" class="size-3.5 hidden sm:block shrink-0" />
          <span>{{ tab.label }}</span>
        </button>
      </div>

      <!-- Contextual Sub-Mode Pills -->
      <div
        v-if="activeStudio === 'style'"
        class="flex items-center gap-1.5 overflow-x-auto scrollbar-none min-w-0 py-0.5"
        aria-label="样式工具"
      >
        <button
          v-for="m in STYLE_MODES"
          :key="m.id"
          type="button"
          class="shrink-0 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeStyleTool === m.id
              ? 'bg-primary text-primary-foreground font-medium shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/80 hover:bg-foreground/[0.1]'
          "
          @click="activeStyleTool = m.id"
        >
          {{ m.label }}
        </button>
      </div>

      <div
        v-else-if="activeStudio === 'vector'"
        class="flex items-center gap-1.5 overflow-x-auto scrollbar-none min-w-0 py-0.5"
        aria-label="矢量工具"
      >
        <button
          v-for="m in VECTOR_MODES"
          :key="m.id"
          type="button"
          class="shrink-0 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeVectorTool === m.id
              ? 'bg-primary text-primary-foreground font-medium shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/80 hover:bg-foreground/[0.1]'
          "
          @click="activeVectorTool = m.id"
        >
          {{ m.label }}
        </button>
      </div>

      <div
        v-else-if="activeStudio === 'screen'"
        class="flex items-center gap-1.5 overflow-x-auto scrollbar-none min-w-0 py-0.5"
        aria-label="屏幕工具"
      >
        <button
          v-for="m in SCREEN_MODES"
          :key="m.id"
          type="button"
          class="shrink-0 h-7 px-3 rounded-full text-xs whitespace-nowrap transition-all cursor-pointer"
          :class="
            activeScreenTool === m.id
              ? 'bg-primary text-primary-foreground font-medium shadow-xs'
              : 'bg-foreground/[0.05] text-foreground/80 hover:bg-foreground/[0.1]'
          "
          @click="activeScreenTool = m.id"
        >
          {{ m.label }}
        </button>
      </div>

      <div
        v-else
        class="hidden md:flex items-center text-[11px] text-muted-foreground shrink-0"
      >
        本地 Canvas 离线处理 · 自动去除 EXIF
      </div>
    </header>

    <!-- Main Focused Stage -->
    <main class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
      <KeepAlive>
        <ImageToolsCore v-if="activeStudio === 'image'" :active="props.active" />
        <DesignStyleStudio
          v-else-if="activeStudio === 'style'"
          v-model:tool="activeStyleTool"
          :active="props.active"
        />
        <VectorStudio
          v-else-if="activeStudio === 'vector'"
          v-model:tool="activeVectorTool"
          :active="props.active"
        />
        <ScreenStudio
          v-else
          v-model:tool="activeScreenTool"
          :active="props.active"
        />
      </KeepAlive>
    </main>
  </div>
</template>
