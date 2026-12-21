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

const STORAGE_KEY = 'zl_suite_tool_image-tools';

const STUDIOS: Array<{ id: StudioId; label: string; icon: any }> = [
  { id: 'image', label: '图片处理', icon: ImageDown },
  { id: 'style', label: '配色与样式', icon: Palette },
  { id: 'vector', label: '图标与矢量', icon: Shapes },
  { id: 'screen', label: '屏幕检测', icon: Monitor },
];

const activeStudio = ref<StudioId>('image');
const activeStyleTool = ref<StyleToolId>('palette');
const activeVectorTool = ref<VectorToolId>('icon');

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
    case 'aspect-calc':
    case 'screen':
      activeStudio.value = 'screen';
      break;
    default:
      activeStudio.value = 'image';
      break;
  }
}

try {
  applyIncomingToolId(localStorage.getItem(STORAGE_KEY));
} catch {}

watch([activeStudio, activeStyleTool, activeVectorTool], ([studio, st, vt]) => {
  try {
    const token = studio === 'style' ? st : studio === 'vector' ? vt : studio;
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
  <div
    class="relative flex-1 min-h-0 h-full flex flex-col overflow-hidden text-white select-none"
    style="background: radial-gradient(ellipse 65% 42% at 12% 0%, rgba(56, 189, 248, 0.11) 0%, transparent 70%), linear-gradient(180deg, #13161e 0%, #0b0d12 100%)"
  >
    <!-- Distinct Editorial Creative Studio Top Header (Zero Left Sidebar, Zero Stacked Bars) -->
    <header class="relative z-10 h-14 pl-4 pr-14 sm:pl-6 sm:pr-24 border-b border-white/[0.06] flex items-stretch shrink-0">
      <nav
        class="flex items-stretch gap-3.5 sm:gap-7 min-w-0 flex-1 overflow-x-auto scrollbar-none"
        role="tablist"
        aria-label="设计与图片工坊导航"
      >
        <button
          v-for="tab in STUDIOS"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="activeStudio === tab.id"
          class="relative h-full text-[13px] sm:text-[13.5px] font-semibold tracking-tight inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          :class="activeStudio === tab.id ? 'text-white' : 'text-white/45 hover:text-white/80'"
          @click="activeStudio = tab.id"
        >
          <component
            :is="tab.icon"
            class="hidden sm:block size-3.5 shrink-0"
            :class="activeStudio === tab.id ? 'text-sky-400' : 'opacity-70'"
          />
          <span>{{ tab.label }}</span>
          <span
            v-if="activeStudio === tab.id"
            class="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.75)]"
          />
        </button>
      </nav>
    </header>

    <!-- Pure Full-Bleed Creative Studio Stage -->
    <section class="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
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
        <ScreenStudio v-else :active="props.active" />
      </KeepAlive>
    </section>
  </div>
</template>
