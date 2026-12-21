<script setup lang="ts">
import { ref, computed } from 'vue';
import { Copy, Shuffle, Check, ArrowLeftRight, Sun, Moon, Palette, Blend, Sparkles, Box } from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

export type StyleToolId = 'palette' | 'gradient' | 'glass' | 'shadow';

const props = withDefaults(
  defineProps<{
    active?: boolean;
    tool?: StyleToolId;
  }>(),
  {
    active: true,
    tool: 'palette',
  }
);

const emit = defineEmits<{
  'update:tool': [val: StyleToolId];
}>();

const STYLE_MODES: Array<{ id: StyleToolId; label: string; icon: any }> = [
  { id: 'palette', label: '调色', icon: Palette },
  { id: 'gradient', label: '渐变', icon: Blend },
  { id: 'glass', label: '玻璃', icon: Sparkles },
  { id: 'shadow', label: '阴影', icon: Box },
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
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return [56, 189, 248];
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

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const norm = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * norm[0] + 0.7152 * norm[1] + 0.0722 * norm[2];
}

// ==================== 1. Palette + Live WCAG Contrast ====================
const baseHex = ref('#007AFF');
const fgHex = ref('#FFFFFF');
const baseRgb = computed(() => hexToRgb(baseHex.value));
const baseHsl = computed(() => rgbToHsl(...baseRgb.value));

const contrastRatio = computed(() => {
  const l1 = relativeLuminance(hexToRgb(fgHex.value));
  const l2 = relativeLuminance(baseRgb.value);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
});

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
  return `:root {\n  --brand-base: ${baseHex.value.toUpperCase()};\n  --brand-on: ${fgHex.value.toUpperCase()};\n  --brand-rgb: ${baseRgb.value.join(', ')};\n${tones}\n}`;
});

function randomizeBase() {
  const h = Math.floor(Math.random() * 360);
  const s = 62 + Math.floor(Math.random() * 30);
  const l = 42 + Math.floor(Math.random() * 20);
  baseHex.value = hslToHex(h, s, l);
}

function swapPaletteColors() {
  const prev = baseHex.value;
  baseHex.value = fgHex.value;
  fgHex.value = prev;
}

// ==================== 2. Gradient ====================
const GRAD_PRESETS = [
  { name: '极光', c1: '#6366F1', c2: '#EC4899', c3: '#F59E0B', third: true, angle: 135 },
  { name: '深海', c1: '#0EA5E9', c2: '#2563EB', c3: '#1E1B4B', third: true, angle: 135 },
  { name: '翡翠', c1: '#10B981', c2: '#06B6D4', c3: '#3B82F6', third: false, angle: 120 },
  { name: '晚霞', c1: '#FB7185', c2: '#F97316', c3: '#FACC15', third: true, angle: 145 },
  { name: '赛博', c1: '#22D3EE', c2: '#A855F7', c3: '#EC4899', third: true, angle: 125 },
  { name: '曜石', c1: '#334155', c2: '#0F172A', c3: '#020617', third: true, angle: 160 },
];
const gradColor1 = ref('#6366F1');
const gradColor2 = ref('#EC4899');
const gradColor3 = ref('#F59E0B');
const useThirdStop = ref(true);
const gradAngle = ref([135]);

function randomizeGradient() {
  const h = Math.floor(Math.random() * 360);
  gradColor1.value = hslToHex(h, 78, 56);
  gradColor2.value = hslToHex(h + 45, 82, 54);
  gradColor3.value = hslToHex(h + 95, 76, 52);
  gradAngle.value = [Math.floor(Math.random() * 12) * 30];
}

const gradientBgValue = computed(() => {
  const stops = useThirdStop.value
    ? `${gradColor1.value} 0%, ${gradColor2.value} 52%, ${gradColor3.value} 100%`
    : `${gradColor1.value} 0%, ${gradColor2.value} 100%`;
  return `linear-gradient(${gradAngle.value[0]}deg, ${stops})`;
});
const gradientCss = computed(() => `background: ${gradientBgValue.value};`);

// ==================== 3. Glassmorphism ====================
const gBlur = ref([20]);
const gAlpha = ref([18]);
const gRadius = ref([24]);
const gBorder = ref([24]);

const glassCss = computed(
  () =>
    `background: rgba(255, 255, 255, ${(gAlpha.value[0] / 100).toFixed(2)});\nbackdrop-filter: blur(${gBlur.value[0]}px) saturate(180%);\n-webkit-backdrop-filter: blur(${gBlur.value[0]}px) saturate(180%);\nborder-radius: ${gRadius.value[0]}px;\nborder: 1px solid rgba(255, 255, 255, ${(gBorder.value[0] / 100).toFixed(2)});`
);

// ==================== 4. Soft Shadow ====================
const shadowLightStage = ref(true);
const sX = ref([0]);
const sY = ref([20]);
const sBlur = ref([44]);
const sSpread = ref([-8]);
const sAlpha = ref([24]);

const shadowValue = computed(
  () => `${sX.value[0]}px ${sY.value[0]}px ${sBlur.value[0]}px ${sSpread.value[0]}px rgba(15, 23, 42, ${(sAlpha.value[0] / 100).toFixed(2)})`
);
const shadowCss = computed(() => `box-shadow: ${shadowValue.value};`);

const stageTitle = computed(() => {
  if (props.tool === 'palette') return '和谐色板 & WCAG 对比度';
  if (props.tool === 'gradient') return 'CSS 渐变画布';
  if (props.tool === 'glass') return '毛玻璃实时预览';
  return '柔和阴影实时预览';
});

const activeCssOutput = computed(() => {
  if (props.tool === 'palette') return paletteCss.value;
  if (props.tool === 'gradient') return gradientCss.value;
  if (props.tool === 'glass') return glassCss.value;
  return shadowCss.value;
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden p-3.5 sm:p-5 select-none">
    <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_320px] xl:grid-cols-[1fr_344px] gap-4">
      <!-- Left: Dark Studio Live Artboard -->
      <section class="min-h-[320px] lg:min-h-0 flex flex-col rounded-2xl bg-[#0a0c11]/85 ring-1 ring-white/[0.07] overflow-hidden">
        <div class="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0 bg-white/[0.02]">
          <span class="text-xs font-medium text-white/90">{{ stageTitle }}</span>
          <button
            v-if="props.tool === 'palette'"
            type="button"
            class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-white/90 inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="randomizeBase"
          >
            <Shuffle class="size-3 text-sky-400" />
            <span>随机主色</span>
          </button>
          <button
            v-else-if="props.tool === 'gradient'"
            type="button"
            class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-white/90 inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="randomizeGradient"
          >
            <Shuffle class="size-3 text-sky-400" />
            <span>随机渐变</span>
          </button>
          <button
            v-else-if="props.tool === 'shadow'"
            type="button"
            class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs font-medium text-white/90 inline-flex items-center gap-1 cursor-pointer transition-colors"
            @click="shadowLightStage = !shadowLightStage"
          >
            <Sun v-if="!shadowLightStage" class="size-3 text-amber-300" />
            <Moon v-else class="size-3 text-sky-300" />
            <span>{{ shadowLightStage ? '切暗色画布' : '切浅色画布' }}</span>
          </button>
        </div>

        <div class="flex-1 min-h-[280px] p-5 overflow-y-auto flex flex-col justify-center">
          <!-- 1. Palette + Live WCAG Contrast -->
          <div v-if="props.tool === 'palette'" class="space-y-4 my-auto">
            <div
              class="rounded-2xl p-5 ring-1 ring-white/15 flex flex-wrap items-center justify-between gap-3 transition-colors shadow-xl"
              :style="{ backgroundColor: baseHex, color: fgHex }"
            >
              <div class="min-w-0 space-y-0.5">
                <div class="text-base sm:text-lg font-bold tracking-tight">主色文字可读性预览</div>
                <div class="text-xs opacity-90">点下方任意色块一键复制 HEX 色值</div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
                <span class="px-2.5 py-1 rounded-full bg-black/30 text-white font-semibold tabular-nums backdrop-blur-sm">
                  {{ contrastRatio.toFixed(2) }}:1
                </span>
                <span
                  class="px-2.5 py-1 rounded-full font-semibold"
                  :class="contrastRatio >= 4.5 ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'"
                >
                  {{ contrastRatio >= 7 ? 'AAA' : contrastRatio >= 4.5 ? 'AA' : '低对比' }}
                </span>
              </div>
            </div>

            <div v-for="group in harmonyGroups" :key="group.name" class="space-y-1.5">
              <div class="text-[11px] font-medium text-white/45">{{ group.name }}</div>
              <div class="grid grid-cols-5 gap-2">
                <button
                  v-for="hex in group.colors"
                  :key="hex"
                  type="button"
                  class="group rounded-xl overflow-hidden ring-1 ring-white/10 bg-white/[0.04] transition-transform hover:-translate-y-0.5 active:scale-95 cursor-pointer text-left"
                  @click="copyText(hex, hex)"
                >
                  <div class="h-14 sm:h-16 w-full" :style="{ backgroundColor: hex }" />
                  <div class="px-2 py-1.5 flex items-center justify-between gap-1">
                    <span class="font-mono text-[10px] font-semibold text-white/85 truncate">{{ hex }}</span>
                    <Check v-if="copiedKey === hex" class="size-3 text-emerald-400 shrink-0" />
                    <Copy v-else class="size-3 text-white/40 opacity-0 group-hover:opacity-100 shrink-0" />
                  </div>
                </button>
              </div>
            </div>
          </div>

          <!-- 2. Gradient Full-Bleed Canvas -->
          <div
            v-else-if="props.tool === 'gradient'"
            class="w-full flex-1 min-h-[280px] rounded-2xl shadow-2xl ring-1 ring-white/15 relative overflow-hidden transition-all"
            :style="{ background: gradientBgValue }"
          >
            <div class="absolute bottom-3 left-3 px-3 py-1 rounded-full bg-black/45 backdrop-blur-md text-[11px] font-mono text-white/90">
              {{ gradAngle[0] }}° · {{ gradColor1.toUpperCase() }} → {{ gradColor2.toUpperCase() }}<template v-if="useThirdStop"> → {{ gradColor3.toUpperCase() }}</template>
            </div>
          </div>

          <!-- 3. Glassmorphism Live Canvas -->
          <div
            v-else-if="props.tool === 'glass'"
            class="w-full flex-1 min-h-[280px] rounded-2xl p-6 flex items-center justify-center relative overflow-hidden ring-1 ring-white/10"
            style="background: radial-gradient(circle at 20% 20%, #38bdf8 0%, transparent 48%), radial-gradient(circle at 80% 80%, #ec4899 0%, transparent 50%), linear-gradient(135deg, #0f172a 0%, #312e81 55%, #581c87 100%)"
          >
            <div class="size-32 rounded-full bg-amber-300/75 absolute top-6 left-14 blur-xl" />
            <div class="size-36 rounded-full bg-cyan-400/70 absolute bottom-4 right-14 blur-xl" />
            <div
              class="relative z-10 w-80 max-w-full px-6 py-6 text-white shadow-2xl transition-all"
              :style="{
                backgroundColor: `rgba(255, 255, 255, ${gAlpha[0] / 100})`,
                backdropFilter: `blur(${gBlur[0]}px) saturate(180%)`,
                borderRadius: `${gRadius[0]}px`,
                border: `1px solid rgba(255, 255, 255, ${gBorder[0] / 100})`,
              }"
            >
              <div class="text-base font-bold tracking-tight">ZenLink Glass Card</div>
              <div class="text-xs text-white/85 mt-1.5 leading-relaxed">
                实时调节模糊半径、通透度、圆角与高光描边
              </div>
              <div class="mt-4 flex items-center gap-2 font-mono text-[10.5px] text-white/75">
                <span class="px-2 py-0.5 rounded-full bg-black/25">blur {{ gBlur[0] }}px</span>
                <span class="px-2 py-0.5 rounded-full bg-black/25">alpha {{ gAlpha[0] }}%</span>
              </div>
            </div>
          </div>

          <!-- 4. Soft Shadow Live Canvas -->
          <div
            v-else
            class="w-full flex-1 min-h-[280px] rounded-2xl flex items-center justify-center p-6 transition-colors"
            :class="shadowLightStage ? 'bg-[#eef2f7]' : 'bg-[#141720] ring-1 ring-white/[0.06]'"
          >
            <div
              class="w-64 h-36 rounded-3xl flex flex-col items-center justify-center gap-1 transition-all"
              :class="shadowLightStage ? 'bg-white text-zinc-900' : 'bg-[#1e2330] text-white ring-1 ring-white/10'"
              :style="{ boxShadow: shadowValue }"
            >
              <span class="text-sm font-semibold">Soft Elevation</span>
              <span class="text-[11px] font-mono opacity-60">{{ sX[0] }} / {{ sY[0] }} / {{ sBlur[0] }}px</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Right: Sleek Dark Glass Inspector (Compact Mode Switcher Inside Inspector — Zero Stacked Top Bar) -->
      <aside class="rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.07] p-4 flex flex-col justify-between gap-4 lg:overflow-y-auto scrollbar-none">
        <div class="space-y-4">
          <!-- Compact 4-Way Inspector Mode Selector -->
          <div class="grid grid-cols-4 gap-1 p-1 rounded-xl bg-white/[0.05]">
            <button
              v-for="m in STYLE_MODES"
              :key="m.id"
              type="button"
              class="h-7 rounded-lg text-[11.5px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-all"
              :class="props.tool === m.id ? 'bg-white text-zinc-950 font-semibold shadow-xs' : 'text-white/55 hover:text-white'"
              @click="emit('update:tool', m.id)"
            >
              <component :is="m.icon" class="size-3 shrink-0" />
              <span>{{ m.label }}</span>
            </button>
          </div>

          <!-- Palette & Contrast Controls -->
          <template v-if="props.tool === 'palette'">
            <div class="space-y-1.5">
              <span class="block text-[11px] text-white/45">主色 / 背景色</span>
              <div class="flex items-center gap-2">
                <input v-model="baseHex" type="color" aria-label="选择主色" class="size-9 rounded-xl border-0 bg-transparent cursor-pointer shrink-0" />
                <input
                  v-model="baseHex"
                  type="text"
                  aria-label="主色 HEX"
                  class="flex-1 min-w-0 h-9 px-3 rounded-xl !bg-white/[0.06] ring-1 ring-white/[0.08] font-mono text-xs uppercase !text-white outline-none focus:ring-sky-400/60 select-text"
                />
              </div>
            </div>

            <div class="space-y-1.5">
              <span class="block text-[11px] text-white/45">前景文字色（WCAG 对比度）</span>
              <div class="flex items-center gap-2">
                <input v-model="fgHex" type="color" aria-label="选择文字色" class="size-9 rounded-xl border-0 bg-transparent cursor-pointer shrink-0" />
                <input
                  v-model="fgHex"
                  type="text"
                  aria-label="文字色 HEX"
                  class="flex-1 min-w-0 h-9 px-3 rounded-xl !bg-white/[0.06] ring-1 ring-white/[0.08] font-mono text-xs uppercase !text-white outline-none focus:ring-sky-400/60 select-text"
                />
                <button
                  type="button"
                  class="size-9 rounded-xl bg-white/[0.07] hover:bg-white/[0.15] text-white/85 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                  title="互换主色与文字色"
                  aria-label="互换主色与文字色"
                  @click="swapPaletteColors"
                >
                  <ArrowLeftRight class="size-3.5" />
                </button>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2 text-xs">
              <div class="rounded-xl bg-white/[0.04] p-2.5">
                <div class="text-[10px] text-white/40">RGB</div>
                <div class="font-mono font-medium text-white/90 mt-0.5">{{ baseRgb.join(', ') }}</div>
              </div>
              <div class="rounded-xl bg-white/[0.04] p-2.5">
                <div class="text-[10px] text-white/40">HSL</div>
                <div class="font-mono font-medium text-white/90 mt-0.5">{{ baseHsl[0] }}°, {{ baseHsl[1] }}%, {{ baseHsl[2] }}%</div>
              </div>
            </div>
          </template>

          <!-- Gradient Controls -->
          <template v-else-if="props.tool === 'gradient'">
            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="p in GRAD_PRESETS"
                :key="p.name"
                type="button"
                class="h-8 rounded-xl ring-1 ring-white/15 text-[11px] font-semibold text-white shadow-xs cursor-pointer hover:scale-[1.03] active:scale-95 transition-transform"
                :style="{ background: `linear-gradient(${p.angle}deg, ${p.c1}, ${p.c2})` }"
                @click="gradColor1 = p.c1; gradColor2 = p.c2; gradColor3 = p.c3; useThirdStop = p.third; gradAngle = [p.angle]"
              >
                {{ p.name }}
              </button>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <label class="space-y-1">
                <span class="text-[11px] text-white/45 block">色标 1</span>
                <input v-model="gradColor1" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
              <label class="space-y-1">
                <span class="text-[11px] text-white/45 block">色标 2</span>
                <input v-model="gradColor2" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0" />
              </label>
              <label class="space-y-1">
                <span class="text-[11px] text-white/45 flex items-center justify-between">
                  <span>色标 3</span>
                  <input v-model="useThirdStop" type="checkbox" class="accent-sky-400 cursor-pointer" />
                </span>
                <input v-model="gradColor3" :disabled="!useThirdStop" type="color" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border-0 disabled:opacity-30" />
              </label>
            </div>
            <div class="space-y-1.5">
              <div class="flex justify-between text-xs"><span class="text-white/55">渐变角度</span><span class="font-mono font-semibold text-sky-400">{{ gradAngle[0] }}°</span></div>
              <Slider v-model="gradAngle" :min="0" :max="360" :step="1" />
            </div>
          </template>

          <!-- Glass Controls -->
          <template v-else-if="props.tool === 'glass'">
            <div class="space-y-3.5">
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">模糊半径</span><span class="font-mono text-sky-400">{{ gBlur[0] }}px</span></div>
                <Slider v-model="gBlur" :min="0" :max="40" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">不透明度</span><span class="font-mono text-sky-400">{{ gAlpha[0] }}%</span></div>
                <Slider v-model="gAlpha" :min="5" :max="65" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">圆角大小</span><span class="font-mono text-sky-400">{{ gRadius[0] }}px</span></div>
                <Slider v-model="gRadius" :min="4" :max="40" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">边框高光</span><span class="font-mono text-sky-400">{{ gBorder[0] }}%</span></div>
                <Slider v-model="gBorder" :min="0" :max="70" :step="1" />
              </div>
            </div>
          </template>

          <!-- Shadow Controls -->
          <template v-else>
            <div class="space-y-3.5">
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">X 偏移</span><span class="font-mono text-sky-400">{{ sX[0] }}px</span></div>
                <Slider v-model="sX" :min="-40" :max="40" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">Y 偏移</span><span class="font-mono text-sky-400">{{ sY[0] }}px</span></div>
                <Slider v-model="sY" :min="-40" :max="60" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">模糊半径</span><span class="font-mono text-sky-400">{{ sBlur[0] }}px</span></div>
                <Slider v-model="sBlur" :min="0" :max="100" :step="1" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-white/55">不透明度</span><span class="font-mono text-sky-400">{{ sAlpha[0] }}%</span></div>
                <Slider v-model="sAlpha" :min="2" :max="60" :step="1" />
              </div>
            </div>
          </template>
        </div>

        <!-- Live CSS Output -->
        <div class="space-y-2.5 pt-3 border-t border-white/[0.06]">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-medium text-white/45">CSS 输出</span>
            <button
              type="button"
              class="h-7 px-3 rounded-full bg-sky-400 hover:bg-sky-300 text-zinc-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-all"
              @click="copyText(activeCssOutput, 'css')"
            >
              <Check v-if="copiedKey === 'css'" class="size-3" />
              <Copy v-else class="size-3" />
              <span>{{ copiedKey === 'css' ? '已复制' : '复制 CSS' }}</span>
            </button>
          </div>
          <pre class="p-3 rounded-xl bg-black/40 ring-1 ring-white/[0.06] font-mono text-[11px] leading-relaxed text-sky-200/90 overflow-x-auto m-0 select-all whitespace-pre-wrap break-all">{{ activeCssOutput }}</pre>
        </div>
      </aside>
    </div>
  </div>
</template>
