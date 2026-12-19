<script setup lang="ts">
import { ref, computed } from 'vue';
import { Palette, Blend, Sparkles, Box, Contrast, Copy, Shuffle, Check } from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

export type StyleSubMode = 'palette' | 'gradient' | 'glass' | 'shadow' | 'contrast';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    subMode?: StyleSubMode;
  }>(),
  {
    active: true,
    subMode: 'palette',
  }
);

const emit = defineEmits<{
  'update:subMode': [mode: StyleSubMode];
}>();

const activeMode = computed<StyleSubMode>({
  get: () => props.subMode,
  set: (v) => emit('update:subMode', v),
});

const MODES: Array<{ id: StyleSubMode; label: string; icon: any }> = [
  { id: 'palette', label: '色板', icon: Palette },
  { id: 'gradient', label: '渐变', icon: Blend },
  { id: 'glass', label: '毛玻璃', icon: Sparkles },
  { id: 'shadow', label: '阴影', icon: Box },
  { id: 'contrast', label: '对比度', icon: Contrast },
];

const copiedKey = ref('');
async function copyText(val: string, key = 'css') {
  try {
    await navigator.clipboard.writeText(val);
    copiedKey.value = key;
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = '';
    }, 1400);
    toast.success(key === 'css' ? '已复制 CSS 代码' : `已复制 ${val}`);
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

// 1. Palette
const baseHex = ref('#007AFF');
const baseRgb = computed(() => hexToRgb(baseHex.value));
const baseHsl = computed(() => rgbToHsl(...baseRgb.value));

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

const paletteCss = computed(() => {
  const [h, s] = baseHsl.value;
  const tones = [90, 75, 55, 40, 25].map((lv, i) => `  --brand-${(i + 1) * 200}: ${hslToHex(h, s, lv)};`).join('\n');
  return `:root {\n  --brand-base: ${baseHex.value.toUpperCase()};\n  --brand-rgb: ${baseRgb.value.join(', ')};\n${tones}\n}`;
});

function randomizeBase() {
  const h = Math.floor(Math.random() * 360);
  const s = 62 + Math.floor(Math.random() * 30);
  const l = 42 + Math.floor(Math.random() * 20);
  baseHex.value = hslToHex(h, s, l);
}

// 2. Gradient
const GRAD_PRESETS = [
  { name: '极光', c1: '#6366F1', c2: '#EC4899', c3: '#F59E0B', third: true, angle: 135 },
  { name: '深海', c1: '#0EA5E9', c2: '#2563EB', c3: '#1E1B4B', third: true, angle: 135 },
  { name: '翡翠', c1: '#10B981', c2: '#06B6D4', c3: '#3B82F6', third: false, angle: 120 },
  { name: '晚霞', c1: '#FB7185', c2: '#F97316', c3: '#FACC15', third: true, angle: 145 },
];
const gradColor1 = ref('#6366F1');
const gradColor2 = ref('#EC4899');
const gradColor3 = ref('#F59E0B');
const useThirdStop = ref(true);
const gradAngle = ref([135]);

const gradientCss = computed(() => {
  const stops = useThirdStop.value
    ? `${gradColor1.value} 0%, ${gradColor2.value} 52%, ${gradColor3.value} 100%`
    : `${gradColor1.value} 0%, ${gradColor2.value} 100%`;
  return `background: linear-gradient(${gradAngle.value[0]}deg, ${stops});`;
});

const gradientBgValue = computed(() => {
  const stops = useThirdStop.value
    ? `${gradColor1.value} 0%, ${gradColor2.value} 52%, ${gradColor3.value} 100%`
    : `${gradColor1.value} 0%, ${gradColor2.value} 100%`;
  return `linear-gradient(${gradAngle.value[0]}deg, ${stops})`;
});

// 3. Glassmorphism
const gBlur = ref([20]);
const gAlpha = ref([22]);
const gRadius = ref([24]);
const gBorder = ref([28]);

const glassCss = computed(
  () =>
    `background: rgba(255, 255, 255, ${(gAlpha.value[0] / 100).toFixed(2)});\nbackdrop-filter: blur(${gBlur.value[0]}px) saturate(180%);\n-webkit-backdrop-filter: blur(${gBlur.value[0]}px) saturate(180%);\nborder-radius: ${gRadius.value[0]}px;\nborder: 1px solid rgba(255, 255, 255, ${(gBorder.value[0] / 100).toFixed(2)});`
);

// 4. Soft Shadow
const sX = ref([0]);
const sY = ref([18]);
const sBlur = ref([42]);
const sSpread = ref([-8]);
const sAlpha = ref([24]);

const shadowValue = computed(
  () => `${sX.value[0]}px ${sY.value[0]}px ${sBlur.value[0]}px ${sSpread.value[0]}px rgba(15, 23, 42, ${(sAlpha.value[0] / 100).toFixed(2)})`
);
const shadowCss = computed(() => `box-shadow: ${shadowValue.value};`);

// 5. WCAG Contrast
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
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
});

const activeCssOutput = computed(() => {
  if (activeMode.value === 'palette') return paletteCss.value;
  if (activeMode.value === 'gradient') return gradientCss.value;
  if (activeMode.value === 'glass') return glassCss.value;
  if (activeMode.value === 'shadow') return shadowCss.value;
  return `color: ${fgHex.value.toUpperCase()};\nbackground-color: ${bgHex.value.toUpperCase()};\n/* WCAG Contrast: ${contrastRatio.value.toFixed(2)}:1 */`;
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden p-4 sm:p-5 select-none">
    <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_340px] xl:grid-cols-[1fr_370px] gap-4 sm:gap-5">
      <!-- Left: Interactive Visual Preview Canvas -->
      <section
        class="min-h-0 flex flex-col rounded-2xl border overflow-hidden"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <!-- Compact Mode Bar inside Canvas -->
        <div
          class="px-4 py-2.5 border-b flex items-center justify-between gap-2 flex-wrap shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06] overflow-x-auto scrollbar-none" role="tablist" aria-label="样式工具">
            <button
              v-for="m in MODES"
              :key="m.id"
              type="button"
              role="tab"
              :aria-selected="activeMode === m.id"
              class="h-7 px-3 rounded-full text-xs inline-flex items-center gap-1.5 whitespace-nowrap transition-all cursor-pointer"
              :class="activeMode === m.id ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="activeMode = m.id"
            >
              <component :is="m.icon" class="size-3.5 shrink-0" />
              <span>{{ m.label }}</span>
            </button>
          </div>

          <button
            v-if="activeMode === 'palette'"
            type="button"
            class="h-7 px-3 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="randomizeBase"
          >
            <Shuffle class="size-3 text-primary" />
            <span>随机主色</span>
          </button>
        </div>

        <!-- Stage Area -->
        <div class="flex-1 min-h-[280px] p-5 sm:p-6 overflow-y-auto flex flex-col justify-center">
          <!-- 1. Palette Swatches -->
          <div v-if="activeMode === 'palette'" class="space-y-4 my-auto">
            <div v-for="group in harmonyGroups" :key="group.name" class="space-y-2">
              <div class="text-xs font-semibold text-foreground/85">{{ group.name }}</div>
              <div class="grid grid-cols-5 gap-2 sm:gap-2.5">
                <button
                  v-for="hex in group.colors"
                  :key="hex"
                  type="button"
                  class="group rounded-xl overflow-hidden border bg-background/80 transition-transform hover:-translate-y-0.5 active:scale-95 cursor-pointer text-left"
                  :style="{ borderColor: 'var(--zen-glass-border)' }"
                  @click="copyText(hex, hex)"
                >
                  <div class="h-16 sm:h-20 w-full" :style="{ backgroundColor: hex }" />
                  <div class="px-2 py-1.5 flex items-center justify-between gap-1">
                    <span class="font-mono text-[10.5px] font-semibold truncate">{{ hex }}</span>
                    <Check v-if="copiedKey === hex" class="size-3 text-emerald-500 shrink-0" />
                    <Copy v-else class="size-3 text-muted-foreground opacity-0 group-hover:opacity-100 shrink-0" />
                  </div>
                </button>
              </div>
            </div>
          </div>

          <!-- 2. Gradient Live Canvas -->
          <div
            v-else-if="activeMode === 'gradient'"
            class="w-full flex-1 min-h-[260px] rounded-2xl shadow-lg border transition-all"
            :style="{ background: gradientBgValue, borderColor: 'var(--zen-glass-border)' }"
          />

          <!-- 3. Glassmorphism Live Canvas -->
          <div
            v-else-if="activeMode === 'glass'"
            class="w-full flex-1 min-h-[260px] rounded-2xl p-6 flex items-center justify-center relative overflow-hidden"
            style="background: linear-gradient(135deg, #3b82f6 0%, #8b5cf6 48%, #ec4899 100%)"
          >
            <div class="size-28 rounded-full bg-amber-300/80 absolute -top-4 left-12 blur-sm" />
            <div class="size-32 rounded-full bg-cyan-300/80 absolute -bottom-6 right-16 blur-sm" />
            <div
              class="relative z-10 w-80 max-w-full px-6 py-6 text-white shadow-xl"
              :style="{
                backgroundColor: `rgba(255, 255, 255, ${gAlpha[0] / 100})`,
                backdropFilter: `blur(${gBlur[0]}px) saturate(180%)`,
                borderRadius: `${gRadius[0]}px`,
                border: `1px solid rgba(255, 255, 255, ${gBorder[0] / 100})`,
              }"
            >
              <div class="text-base font-bold">ZenLink Glass Card</div>
              <div class="text-xs text-white/85 mt-1.5 leading-relaxed">
                实时调节模糊半径、通透度、圆角与边缘高光描边
              </div>
            </div>
          </div>

          <!-- 4. Soft Shadow Live Canvas -->
          <div
            v-else-if="activeMode === 'shadow'"
            class="w-full flex-1 min-h-[260px] rounded-2xl bg-slate-100 dark:bg-zinc-900 flex items-center justify-center p-6"
          >
            <div
              class="w-64 h-36 rounded-3xl bg-white dark:bg-zinc-800 flex flex-col items-center justify-center gap-1 text-foreground transition-shadow"
              :style="{ boxShadow: shadowValue }"
            >
              <span class="text-sm font-semibold">Soft Elevation</span>
              <span class="text-[11px] font-mono text-muted-foreground">{{ sX[0] }} / {{ sY[0] }} / {{ sBlur[0] }}px</span>
            </div>
          </div>

          <!-- 5. WCAG Contrast Live Canvas -->
          <div v-else class="space-y-4 my-auto">
            <div
              class="rounded-2xl p-7 sm:p-9 border space-y-2.5 transition-colors"
              :style="{ backgroundColor: bgHex, color: fgHex, borderColor: 'var(--zen-glass-border)' }"
            >
              <div class="text-2xl sm:text-3xl font-bold tracking-tight">清晰易读排版示例</div>
              <p class="text-sm opacity-90 leading-relaxed m-0">
                正文文字在当前背景色上的实际对比度表现。无障碍标准推荐常规正文不低于 4.5:1（AA），大字号或高可读性场景达到 7.0:1（AAA）。
              </p>
            </div>

            <div class="grid grid-cols-3 gap-3">
              <div class="rounded-xl bg-foreground/[0.04] p-3.5 text-center">
                <div class="text-[11px] text-muted-foreground">对比度</div>
                <div class="text-xl font-bold font-mono tabular-nums mt-1">{{ contrastRatio.toFixed(2) }}:1</div>
              </div>
              <div class="rounded-xl bg-foreground/[0.04] p-3.5 text-center">
                <div class="text-[11px] text-muted-foreground">WCAG AA (≥4.5)</div>
                <div class="text-base font-bold mt-1" :class="contrastRatio >= 4.5 ? 'text-emerald-500' : 'text-rose-500'">
                  {{ contrastRatio >= 4.5 ? '通过' : '未达标' }}
                </div>
              </div>
              <div class="rounded-xl bg-foreground/[0.04] p-3.5 text-center">
                <div class="text-[11px] text-muted-foreground">WCAG AAA (≥7.0)</div>
                <div class="text-base font-bold mt-1" :class="contrastRatio >= 7 ? 'text-emerald-500' : 'text-amber-500'">
                  {{ contrastRatio >= 7 ? '优秀' : '一般' }}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Right: Parameters Inspector + Live CSS Output -->
      <aside
        class="rounded-2xl border p-4 sm:p-5 flex flex-col justify-between gap-4 lg:overflow-y-auto"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-4">
          <div class="text-xs font-semibold text-foreground">参数调节</div>

          <!-- Palette Controls -->
          <template v-if="activeMode === 'palette'">
            <div class="flex items-center gap-2">
              <input v-model="baseHex" type="color" aria-label="选择主色" class="size-9 rounded-xl border-0 bg-transparent cursor-pointer shrink-0" />
              <input
                v-model="baseHex"
                type="text"
                aria-label="主色 HEX"
                class="flex-1 min-w-0 h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs uppercase text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
              />
            </div>
            <div class="grid grid-cols-2 gap-2 text-xs">
              <div class="rounded-xl bg-foreground/[0.04] p-2.5">
                <div class="text-[10px] text-muted-foreground">RGB</div>
                <div class="font-mono font-medium mt-0.5">{{ baseRgb.join(', ') }}</div>
              </div>
              <div class="rounded-xl bg-foreground/[0.04] p-2.5">
                <div class="text-[10px] text-muted-foreground">HSL</div>
                <div class="font-mono font-medium mt-0.5">{{ baseHsl[0] }}°, {{ baseHsl[1] }}%, {{ baseHsl[2] }}%</div>
              </div>
            </div>
          </template>

          <!-- Gradient Controls -->
          <template v-else-if="activeMode === 'gradient'">
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="p in GRAD_PRESETS"
                :key="p.name"
                type="button"
                class="h-8 rounded-xl border border-white/15 text-[11px] font-medium text-white shadow-xs cursor-pointer hover:scale-[1.03] active:scale-95 transition-transform"
                :style="{ background: `linear-gradient(${p.angle}deg, ${p.c1}, ${p.c2})` }"
                @click="gradColor1 = p.c1; gradColor2 = p.c2; gradColor3 = p.c3; useThirdStop = p.third; gradAngle = [p.angle]"
              >
                {{ p.name }}
              </button>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <label class="space-y-1">
                <span class="text-[11px] text-muted-foreground block">色标 1</span>
                <input v-model="gradColor1" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
              <label class="space-y-1">
                <span class="text-[11px] text-muted-foreground block">色标 2</span>
                <input v-model="gradColor2" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
              <label class="space-y-1">
                <span class="text-[11px] text-muted-foreground flex items-center justify-between">
                  <span>色标 3</span>
                  <input v-model="useThirdStop" type="checkbox" class="accent-primary cursor-pointer" />
                </span>
                <input v-model="gradColor3" :disabled="!useThirdStop" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0 disabled:opacity-35" />
              </label>
            </div>
            <div class="space-y-1.5">
              <div class="flex justify-between text-xs"><span class="text-muted-foreground">渐变角度</span><span class="font-mono font-semibold">{{ gradAngle[0] }}°</span></div>
              <Slider v-model="gradAngle" :min="0" :max="360" :step="1" />
            </div>
          </template>

          <!-- Glass Controls -->
          <template v-else-if="activeMode === 'glass'">
            <div class="space-y-3.5">
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">模糊半径</span><span class="font-mono">{{ gBlur[0] }}px</span></div>
                <Slider v-model="gBlur" :min="0" :max="40" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">不透明度</span><span class="font-mono">{{ gAlpha[0] }}%</span></div>
                <Slider v-model="gAlpha" :min="5" :max="65" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">圆角大小</span><span class="font-mono">{{ gRadius[0] }}px</span></div>
                <Slider v-model="gRadius" :min="4" :max="40" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">边框高光</span><span class="font-mono">{{ gBorder[0] }}%</span></div>
                <Slider v-model="gBorder" :min="0" :max="70" :step="1" />
              </div>
            </div>
          </template>

          <!-- Shadow Controls -->
          <template v-else-if="activeMode === 'shadow'">
            <div class="space-y-3.5">
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">X 偏移</span><span class="font-mono">{{ sX[0] }}px</span></div>
                <Slider v-model="sX" :min="-40" :max="40" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">Y 偏移</span><span class="font-mono">{{ sY[0] }}px</span></div>
                <Slider v-model="sY" :min="-40" :max="60" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">模糊半径</span><span class="font-mono">{{ sBlur[0] }}px</span></div>
                <Slider v-model="sBlur" :min="0" :max="100" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">扩散 / 透明度</span><span class="font-mono">{{ sSpread[0] }}px · {{ sAlpha[0] }}%</span></div>
                <Slider v-model="sAlpha" :min="2" :max="60" :step="1" />
              </div>
            </div>
          </template>

          <!-- Contrast Controls -->
          <template v-else>
            <div class="space-y-3">
              <label class="block space-y-1.5">
                <span class="text-xs text-muted-foreground">文字前景色</span>
                <div class="flex items-center gap-2">
                  <input v-model="fgHex" type="color" class="size-9 rounded-xl cursor-pointer bg-transparent border-0 shrink-0" />
                  <input v-model="fgHex" type="text" class="flex-1 min-w-0 h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs uppercase outline-none select-text" />
                </div>
              </label>
              <label class="block space-y-1.5">
                <span class="text-xs text-muted-foreground">卡片背景色</span>
                <div class="flex items-center gap-2">
                  <input v-model="bgHex" type="color" class="size-9 rounded-xl cursor-pointer bg-transparent border-0 shrink-0" />
                  <input v-model="bgHex" type="text" class="flex-1 min-w-0 h-9 px-3 rounded-xl bg-foreground/[0.06] font-mono text-xs uppercase outline-none select-text" />
                </div>
              </label>
              <button
                type="button"
                class="w-full h-8 rounded-xl bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs font-medium text-foreground cursor-pointer transition-colors"
                @click="[fgHex, bgHex] = [bgHex, fgHex]"
              >
                互换前景与背景色
              </button>
            </div>
          </template>
        </div>

        <!-- Ready-to-copy CSS Snippet -->
        <div class="space-y-2.5 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-medium text-muted-foreground">CSS 输出</span>
            <button
              type="button"
              class="h-7 px-3 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-all"
              @click="copyText(activeCssOutput, 'css')"
            >
              <Check v-if="copiedKey === 'css'" class="size-3" />
              <Copy v-else class="size-3" />
              <span>{{ copiedKey === 'css' ? '已复制' : '复制 CSS' }}</span>
            </button>
          </div>
          <pre class="p-3 rounded-xl bg-foreground/[0.045] font-mono text-[11px] leading-relaxed text-foreground/90 overflow-x-auto m-0 select-all whitespace-pre-wrap break-all">{{ activeCssOutput }}</pre>
        </div>
      </aside>
    </div>
  </div>
</template>
