<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Palette, Blend, Contrast, Copy, Shuffle } from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'palette' | 'gradient' | 'contrast'>('palette');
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

async function copyText(val: string) {
  try {
    await navigator.clipboard.writeText(val);
    toast.success(`已复制 ${val}`);
  } catch {
    toast.error('复制失败');
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [0, 122, 255];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = s / 100, ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0, g = 0, b = 0;
  const hh = ((h % 360) + 360) % 360;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

// 1. Harmonious Palette Generator
const baseHex = ref('#007AFF');
const baseHsl = computed(() => rgbToHsl(...hexToRgb(baseHex.value)));

const harmonyGroups = computed(() => {
  const [h, s, l] = baseHsl.value;
  return [
    {
      name: '单色明暗阶梯',
      colors: [
        hslToHex(h, Math.max(20, s - 10), Math.min(92, l + 32)),
        hslToHex(h, s, Math.min(82, l + 16)),
        hslToHex(h, s, l),
        hslToHex(h, Math.min(100, s + 5), Math.max(18, l - 16)),
        hslToHex(h, Math.min(100, s + 8), Math.max(10, l - 30)),
      ],
    },
    {
      name: '邻近和谐色',
      colors: [
        hslToHex(h - 35, s, l),
        hslToHex(h - 18, s, l),
        hslToHex(h, s, l),
        hslToHex(h + 18, s, l),
        hslToHex(h + 35, s, l),
      ],
    },
    {
      name: '互补与三色组',
      colors: [
        hslToHex(h, s, l),
        hslToHex(h + 120, s, l),
        hslToHex(h + 240, s, l),
        hslToHex(h + 180, s, l),
        hslToHex(h + 180, Math.max(25, s - 15), Math.min(88, l + 22)),
      ],
    },
  ];
});

function randomizeBase() {
  const h = Math.floor(Math.random() * 360);
  const s = 62 + Math.floor(Math.random() * 30);
  const l = 42 + Math.floor(Math.random() * 20);
  baseHex.value = hslToHex(h, s, l);
}

// 2. Gradient Builder
const gradColor1 = ref('#6366F1');
const gradColor2 = ref('#EC4899');
const gradColor3 = ref('#F59E0B');
const useThirdStop = ref(true);
const gradAngle = ref([135]);

const gradientCss = computed(() => {
  const stops = useThirdStop.value
    ? `${gradColor1.value} 0%, ${gradColor2.value} 52%, ${gradColor3.value} 100%`
    : `${gradColor1.value} 0%, ${gradColor2.value} 100%`;
  return `linear-gradient(${gradAngle.value[0]}deg, ${stops})`;
});

// 3. WCAG Contrast Checker
const fgHex = ref('#FFFFFF');
const bgHex = ref('#007AFF');

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const norm = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * norm[0] + 0.7152 * norm[1] + 0.0722 * norm[2];
}

const contrastRatio = computed(() => {
  const l1 = relativeLuminance(hexToRgb(fgHex.value));
  const l2 = relativeLuminance(hexToRgb(bgHex.value));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
});

const TABS = [
  { id: 'palette', name: '和谐色板生成', desc: '单色阶梯与邻近互补色', icon: Palette },
  { id: 'gradient', name: 'CSS 渐变工坊', desc: '可视化调节角度与色标', icon: Blend },
  { id: 'contrast', name: 'WCAG 对比度', desc: '无障碍可读性 AA/AAA 检测', icon: Contrast },
] as const;
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[232px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="
            activeTab === t.id
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-muted/60 text-foreground'
          "
          @click="activeTab = t.id; mobileSidebarOpen = false"
        >
          <component :is="t.icon" class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold truncate">{{ t.name }}</div>
            <div class="text-[10.5px] opacity-70 truncate">{{ t.desc }}</div>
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
      <!-- 1. Palette -->
      <div v-if="activeTab === 'palette'" class="max-w-3xl mx-auto space-y-6">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-lg font-semibold">和谐色板生成器</h2>
            <p class="text-xs text-muted-foreground mt-0.5">选择主色，自动推导单色阶梯、邻近色与互补色方案</p>
          </div>
          <div class="flex items-center gap-2">
            <input v-model="baseHex" type="color" class="size-9 rounded-xl border-0 bg-transparent cursor-pointer" />
            <input v-model="baseHex" type="text" class="w-28 h-9 px-3 rounded-xl bg-muted/45 border border-border/60 font-mono text-xs uppercase outline-none" />
            <button
              type="button"
              class="h-9 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              @click="randomizeBase"
            >
              <Shuffle class="size-3.5" />随机灵感
            </button>
          </div>
        </div>

        <div class="space-y-4">
          <div
            v-for="group in harmonyGroups"
            :key="group.name"
            class="rounded-2xl p-4 bg-muted/30 border border-border/50 space-y-3"
          >
            <div class="text-xs font-semibold">{{ group.name }}</div>
            <div class="grid grid-cols-5 gap-2.5">
              <button
                v-for="hex in group.colors"
                :key="hex"
                type="button"
                class="group rounded-2xl overflow-hidden border border-border/40 bg-background/80 transition-transform hover:-translate-y-0.5 active:scale-95 cursor-pointer text-left"
                @click="copyText(hex)"
              >
                <div class="h-16 w-full" :style="{ backgroundColor: hex }" />
                <div class="px-2 py-1.5 flex items-center justify-between gap-1">
                  <span class="font-mono text-[10.5px] font-semibold truncate">{{ hex }}</span>
                  <Copy class="size-3 text-muted-foreground opacity-0 group-hover:opacity-100 shrink-0" />
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 2. Gradient -->
      <div v-else-if="activeTab === 'gradient'" class="max-w-3xl mx-auto space-y-5">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-lg font-semibold">CSS 渐变工坊</h2>
          <button
            type="button"
            class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            @click="copyText(`background: ${gradientCss};`)"
          >
            <Copy class="size-3.5" />复制 CSS
          </button>
        </div>

        <div
          class="h-48 sm:h-56 rounded-3xl shadow-lg border border-border/40 transition-all"
          :style="{ background: gradientCss }"
        />

        <div class="rounded-2xl p-4 bg-muted/35 border border-border/50 space-y-4">
          <div class="flex flex-wrap items-center gap-4">
            <label class="inline-flex items-center gap-2 text-xs">
              <span>色标 1</span>
              <input v-model="gradColor1" type="color" class="size-8 rounded-lg cursor-pointer bg-transparent" />
            </label>
            <label class="inline-flex items-center gap-2 text-xs">
              <span>色标 2</span>
              <input v-model="gradColor2" type="color" class="size-8 rounded-lg cursor-pointer bg-transparent" />
            </label>
            <label class="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input v-model="useThirdStop" type="checkbox" />
              <span>第三色标</span>
            </label>
            <input v-if="useThirdStop" v-model="gradColor3" type="color" class="size-8 rounded-lg cursor-pointer bg-transparent" />
          </div>

          <div class="space-y-1.5">
            <div class="flex justify-between text-xs">
              <span class="text-muted-foreground">渐变角度</span>
              <span class="font-mono font-semibold">{{ gradAngle[0] }}°</span>
            </div>
            <Slider v-model="gradAngle" :min="0" :max="360" :step="1" />
          </div>

          <div class="p-3 rounded-xl bg-background/70 border border-border/50 font-mono text-xs break-all select-all">
            background: {{ gradientCss }};
          </div>
        </div>
      </div>

      <!-- 3. Contrast -->
      <div v-else class="max-w-2xl mx-auto space-y-5">
        <h2 class="text-lg font-semibold">WCAG 2.1 无障碍对比度检测</h2>

        <div
          class="rounded-3xl p-6 sm:p-8 border border-border/50 space-y-2 transition-colors"
          :style="{ backgroundColor: bgHex, color: fgHex }"
        >
          <div class="text-2xl font-bold">ZenLink OS 清晰易读排版预览</div>
          <p class="text-sm opacity-90">
            正文文字在当前背景色上的实际视觉清晰度示例。推荐正文对比度不低于 4.5:1（AA 级）。
          </p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="rounded-2xl p-3.5 bg-muted/35 border border-border/50 flex items-center justify-between gap-2">
            <span class="text-xs font-medium">文字前景色</span>
            <div class="flex items-center gap-2">
              <input v-model="fgHex" type="color" class="size-8 rounded-lg cursor-pointer bg-transparent" />
              <input v-model="fgHex" type="text" class="w-24 h-8 px-2.5 rounded-lg bg-background font-mono text-xs uppercase outline-none" />
            </div>
          </div>
          <div class="rounded-2xl p-3.5 bg-muted/35 border border-border/50 flex items-center justify-between gap-2">
            <span class="text-xs font-medium">卡片背景色</span>
            <div class="flex items-center gap-2">
              <input v-model="bgHex" type="color" class="size-8 rounded-lg cursor-pointer bg-transparent" />
              <input v-model="bgHex" type="text" class="w-24 h-8 px-2.5 rounded-lg bg-background font-mono text-xs uppercase outline-none" />
            </div>
          </div>
        </div>

        <div class="grid grid-cols-3 gap-3">
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50 text-center">
            <div class="text-[11px] text-muted-foreground">对比度</div>
            <div class="text-2xl font-bold tabular-nums mt-1">{{ contrastRatio.toFixed(2) }}:1</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50 text-center">
            <div class="text-[11px] text-muted-foreground">WCAG AA (≥4.5)</div>
            <div class="text-lg font-bold mt-1" :class="contrastRatio >= 4.5 ? 'text-emerald-500' : 'text-rose-500'">
              {{ contrastRatio >= 4.5 ? '通过' : '未达标' }}
            </div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50 text-center">
            <div class="text-[11px] text-muted-foreground">WCAG AAA (≥7.0)</div>
            <div class="text-lg font-bold mt-1" :class="contrastRatio >= 7 ? 'text-emerald-500' : 'text-amber-500'">
              {{ contrastRatio >= 7 ? '优秀' : '一般' }}
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
