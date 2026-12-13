<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Sparkles, Box, Copy } from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'glass' | 'shadow'>('glass');
const mobileSidebarOpen = ref(false);

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

async function copyCss(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    toast.success('已复制 CSS 代码');
  } catch {
    toast.error('复制失败');
  }
}

// 1. Glassmorphism
const gBlur = ref([20]);
const gAlpha = ref([22]);
const gRadius = ref([24]);
const gBorder = ref([28]);

const glassCss = computed(
  () =>
    `background: rgba(255, 255, 255, ${(gAlpha.value[0] / 100).toFixed(2)});\nbackdrop-filter: blur(${gBlur.value[0]}px) saturate(180%);\n-webkit-backdrop-filter: blur(${gBlur.value[0]}px) saturate(180%);\nborder-radius: ${gRadius.value[0]}px;\nborder: 1px solid rgba(255, 255, 255, ${(gBorder.value[0] / 100).toFixed(2)});`
);

// 2. Soft Shadow
const sX = ref([0]);
const sY = ref([18]);
const sBlur = ref([42]);
const sSpread = ref([-8]);
const sAlpha = ref([24]);

const shadowCss = computed(
  () => `box-shadow: ${sX.value[0]}px ${sY.value[0]}px ${sBlur.value[0]}px ${sSpread.value[0]}px rgba(15, 23, 42, ${(sAlpha.value[0] / 100).toFixed(2)});`
);
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'glass' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'glass'; mobileSidebarOpen = false"
        >
          <Sparkles class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">iOS 毛玻璃</div>
            <div class="text-[10.5px] opacity-70 truncate">Glassmorphism 生成器</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'shadow' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'shadow'; mobileSidebarOpen = false"
        >
          <Box class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">柔和阴影</div>
            <div class="text-[10.5px] opacity-70 truncate">box-shadow 可视化调试</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- Glassmorphism -->
      <div v-if="activeTab === 'glass'" class="max-w-3xl mx-auto space-y-5">
        <div class="flex items-center justify-between">
          <h2 class="text-lg font-semibold">iOS 毛玻璃 (Glassmorphism) 实验室</h2>
          <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="copyCss(glassCss)">
            <Copy class="size-3.5" />复制 CSS
          </button>
        </div>

        <div
          class="h-56 rounded-3xl p-6 flex items-center justify-center relative overflow-hidden"
          style="background: linear-gradient(135deg, #3b82f6 0%, #8b5cf6 48%, #ec4899 100%)"
        >
          <div class="size-24 rounded-full bg-amber-300/80 absolute -top-4 left-12 blur-sm" />
          <div class="size-28 rounded-full bg-cyan-300/80 absolute -bottom-6 right-16 blur-sm" />
          <div
            class="relative z-10 w-72 px-6 py-5 text-white shadow-xl"
            :style="{
              backgroundColor: `rgba(255, 255, 255, ${gAlpha[0] / 100})`,
              backdropFilter: `blur(${gBlur[0]}px) saturate(180%)`,
              borderRadius: `${gRadius[0]}px`,
              border: `1px solid rgba(255, 255, 255, ${gBorder[0] / 100})`,
            }"
          >
            <div class="text-sm font-bold">ZenLink Glass Card</div>
            <div class="text-xs text-white/85 mt-1">实时调节模糊、通透度与高光描边</div>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl p-4 bg-muted/35 border border-border/50">
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span>模糊半径</span><span class="font-mono">{{ gBlur[0] }}px</span></div>
            <Slider v-model="gBlur" :min="0" :max="40" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span>玻璃不透明度</span><span class="font-mono">{{ gAlpha[0] }}%</span></div>
            <Slider v-model="gAlpha" :min="5" :max="65" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span>圆角大小</span><span class="font-mono">{{ gRadius[0] }}px</span></div>
            <Slider v-model="gRadius" :min="4" :max="40" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span>边框高光</span><span class="font-mono">{{ gBorder[0] }}%</span></div>
            <Slider v-model="gBorder" :min="0" :max="70" :step="1" />
          </div>
        </div>

        <pre class="p-4 rounded-2xl bg-muted/30 border border-border/50 font-mono text-xs overflow-x-auto select-all">{{ glassCss }}</pre>
      </div>

      <!-- Soft Shadow -->
      <div v-else class="max-w-3xl mx-auto space-y-5">
        <div class="flex items-center justify-between">
          <h2 class="text-lg font-semibold">柔和阴影 (box-shadow) 调试器</h2>
          <button type="button" class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer" @click="copyCss(shadowCss)">
            <Copy class="size-3.5" />复制 CSS
          </button>
        </div>

        <div class="h-56 rounded-3xl bg-slate-100 dark:bg-zinc-900 flex items-center justify-center">
          <div
            class="w-56 h-28 rounded-3xl bg-white dark:bg-zinc-800 flex items-center justify-center text-xs font-semibold text-foreground"
            :style="{ boxShadow: `${sX[0]}px ${sY[0]}px ${sBlur[0]}px ${sSpread[0]}px rgba(15, 23, 42, ${sAlpha[0] / 100})` }"
          >
            Shadow Preview
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl p-4 bg-muted/35 border border-border/50">
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span>X 偏移</span><span class="font-mono">{{ sX[0] }}px</span></div>
            <Slider v-model="sX" :min="-40" :max="40" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span>Y 偏移</span><span class="font-mono">{{ sY[0] }}px</span></div>
            <Slider v-model="sY" :min="-40" :max="60" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span>模糊半径</span><span class="font-mono">{{ sBlur[0] }}px</span></div>
            <Slider v-model="sBlur" :min="0" :max="100" :step="1" />
          </div>
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs"><span>阴影不透明度</span><span class="font-mono">{{ sAlpha[0] }}%</span></div>
            <Slider v-model="sAlpha" :min="2" :max="60" :step="1" />
          </div>
        </div>

        <pre class="p-4 rounded-2xl bg-muted/30 border border-border/50 font-mono text-xs overflow-x-auto select-all">{{ shadowCss }}</pre>
      </div>
    </main>
  </div>
</template>
