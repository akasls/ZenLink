<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import {
  Upload,
  Download,
  Copy,
  Trash2,
  Image as ImageIcon,
  ShieldCheck,
  Check,
  RotateCw,
  FlipHorizontal2,
  RotateCcw,
  SplitSquareHorizontal,
  Sparkles,
} from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

type OutputMime = 'image/webp' | 'image/jpeg' | 'image/png';

const fileInputRef = ref<HTMLInputElement | null>(null);
const dragging = ref(false);

const sourceName = ref('');
const sourceSize = ref(0);
const sourceWidth = ref(0);
const sourceHeight = ref(0);
const sourceDataUrl = ref('');

const outputMime = ref<OutputMime>('image/webp');
const quality = ref([82]);
const maxWidth = ref(0);
const rotation = ref(0);
const flipH = ref(false);
const brightness = ref([100]);
const contrast = ref([100]);
const saturate = ref([100]);

const compareMode = ref(false);
const splitPos = ref(50);
const copiedKey = ref('');

const outputDataUrl = ref('');
const outputSize = ref(0);
const outputWidth = ref(0);
const outputHeight = ref(0);

let loadedImg: HTMLImageElement | null = null;
let lastCanvasBlob: Blob | null = null;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const savingPercent = computed(() => {
  if (!sourceSize.value || !outputSize.value) return 0;
  return Math.round(((sourceSize.value - outputSize.value) / sourceSize.value) * 100);
});

const extLabel = computed(() =>
  outputMime.value === 'image/webp' ? 'WEBP' : outputMime.value === 'image/jpeg' ? 'JPG' : 'PNG'
);

const hasAdjustments = computed(
  () =>
    rotation.value !== 0 ||
    flipH.value ||
    brightness.value[0] !== 100 ||
    contrast.value[0] !== 100 ||
    saturate.value[0] !== 100
);

function resetAdjustments() {
  rotation.value = 0;
  flipH.value = false;
  brightness.value = [100];
  contrast.value = [100];
  saturate.value = [100];
}

function reprocess() {
  if (!loadedImg) return;
  const swapAxes = rotation.value % 180 !== 0;
  let w = swapAxes ? loadedImg.naturalHeight : loadedImg.naturalWidth;
  let h = swapAxes ? loadedImg.naturalWidth : loadedImg.naturalHeight;

  if (maxWidth.value > 0 && w > maxWidth.value) {
    const ratio = maxWidth.value / w;
    w = maxWidth.value;
    h = Math.max(1, Math.round(h * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (outputMime.value === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }

  ctx.save();
  ctx.filter = `brightness(${brightness.value[0]}%) contrast(${contrast.value[0]}%) saturate(${saturate.value[0]}%)`;
  ctx.translate(w / 2, h / 2);
  if (rotation.value !== 0) ctx.rotate((rotation.value * Math.PI) / 180);
  if (flipH.value) ctx.scale(-1, 1);
  const drawW = swapAxes ? h : w;
  const drawH = swapAxes ? w : h;
  ctx.drawImage(loadedImg, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const q = outputMime.value === 'image/png' ? undefined : (quality.value[0] ?? 82) / 100;
  const dataUrl = canvas.toDataURL(outputMime.value, q);
  outputDataUrl.value = dataUrl;
  outputWidth.value = w;
  outputHeight.value = h;
  const commaIdx = dataUrl.indexOf(',');
  const b64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  outputSize.value = Math.round((b64Len * 3) / 4);
  canvas.toBlob((blob) => {
    lastCanvasBlob = blob;
  }, 'image/png');
}

watch(
  [outputMime, quality, maxWidth, rotation, flipH, brightness, contrast, saturate],
  reprocess,
  { deep: true }
);

function loadFromDataUrl(url: string, name: string, sizeBytes: number) {
  sourceName.value = name;
  sourceSize.value = sizeBytes;
  sourceDataUrl.value = url;
  resetAdjustments();
  compareMode.value = false;
  splitPos.value = 50;

  const img = new Image();
  img.onload = () => {
    loadedImg = img;
    sourceWidth.value = img.naturalWidth;
    sourceHeight.value = img.naturalHeight;
    reprocess();
  };
  img.src = url;
}

function loadFile(file: File) {
  if (!file.type.startsWith('image/')) {
    toast.error('请选择图片文件');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    loadFromDataUrl(String(reader.result || ''), file.name || 'pasted-image.png', file.size);
  };
  reader.readAsDataURL(file);
}

function loadSampleArtwork() {
  const c = document.createElement('canvas');
  c.width = 1600;
  c.height = 1000;
  const ctx = c.getContext('2d');
  if (!ctx) return;

  const bg = ctx.createLinearGradient(0, 0, 1600, 1000);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(0.45, '#1e3a8a');
  bg.addColorStop(0.8, '#0284c7');
  bg.addColorStop(1, '#38bdf8');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1600, 1000);

  const glow1 = ctx.createRadialGradient(420, 320, 40, 420, 320, 440);
  glow1.addColorStop(0, 'rgba(244, 114, 182, 0.72)');
  glow1.addColorStop(1, 'rgba(244, 114, 182, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, 1600, 1000);

  const glow2 = ctx.createRadialGradient(1180, 680, 30, 1180, 680, 520);
  glow2.addColorStop(0, 'rgba(56, 189, 248, 0.75)');
  glow2.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, 1600, 1000);

  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.roundRect(430, 290, 740, 420, 44);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 72px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ZenLink Studio', 800, 495);
  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.font = '500 30px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('1600 × 1000 · Local Canvas Sample', 800, 560);

  const pngUrl = c.toDataURL('image/png');
  const approxBytes = Math.round(((pngUrl.length - pngUrl.indexOf(',') - 1) * 3) / 4);
  loadFromDataUrl(pngUrl, 'zenlink-studio-sample.png', approxBytes);
  toast.success('已载入示例画布');
}

function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (f) loadFile(f);
}

function onDrop(e: DragEvent) {
  dragging.value = false;
  const f = e.dataTransfer?.files?.[0];
  if (f) loadFile(f);
}

const isKeptActive = ref(true);

function onPaste(e: ClipboardEvent) {
  if (props.active === false || !isKeptActive.value) return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of Array.from(items)) {
    if (item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) {
        e.preventDefault();
        loadFile(f);
        toast.success('已从剪贴板载入图片');
        return;
      }
    }
  }
}

function clearImage() {
  loadedImg = null;
  lastCanvasBlob = null;
  sourceName.value = '';
  sourceSize.value = 0;
  sourceWidth.value = 0;
  sourceHeight.value = 0;
  sourceDataUrl.value = '';
  outputDataUrl.value = '';
  outputSize.value = 0;
  compareMode.value = false;
}

function downloadOutput() {
  if (!outputDataUrl.value) return;
  const ext = outputMime.value === 'image/webp' ? 'webp' : outputMime.value === 'image/jpeg' ? 'jpg' : 'png';
  const baseName = sourceName.value.replace(/\.[^.]+$/, '') || 'image';
  const a = document.createElement('a');
  a.href = outputDataUrl.value;
  a.download = `${baseName}-optimized.${ext}`;
  a.click();
  toast.success(`已导出 ${baseName}-optimized.${ext}`);
}

async function copyImageToClipboard() {
  if (!lastCanvasBlob) return;
  try {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      throw new Error('unsupported');
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': lastCanvasBlob })]);
    copiedKey.value = 'img';
    setTimeout(() => { if (copiedKey.value === 'img') copiedKey.value = ''; }, 1400);
    toast.success('已复制图片到剪贴板');
  } catch {
    toast.error('当前浏览器不支持直接复制图片，请点击下载');
  }
}

async function copyBase64() {
  if (!outputDataUrl.value) return;
  try {
    await navigator.clipboard.writeText(outputDataUrl.value);
    copiedKey.value = 'b64';
    setTimeout(() => { if (copiedKey.value === 'b64') copiedKey.value = ''; }, 1400);
    toast.success('已复制 Base64 Data URL');
  } catch {
    toast.error('复制失败');
  }
}

onActivated(() => { isKeptActive.value = true; });
onDeactivated(() => { isKeptActive.value = false; });
onMounted(() => window.addEventListener('paste', onPaste));
onUnmounted(() => window.removeEventListener('paste', onPaste));
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden p-3.5 sm:p-5 select-none">
    <input ref="fileInputRef" type="file" accept="image/*" class="hidden" @change="onFileChange" />

    <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_320px] xl:grid-cols-[1fr_344px] gap-4">
      <!-- Left: Dark Studio Artboard -->
      <section class="min-h-[340px] lg:min-h-0 flex flex-col rounded-2xl bg-[#0a0c11]/85 ring-1 ring-white/[0.07] overflow-hidden relative">
        <!-- Minimal Floating Artboard Top Strip -->
        <div class="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0 bg-white/[0.02]">
          <div class="flex items-center gap-2 min-w-0">
            <ImageIcon class="size-3.5 text-sky-400 shrink-0" />
            <span class="text-xs font-medium text-white/90 truncate">
              {{ sourceName || '本地画布' }}
            </span>
            <span v-if="outputDataUrl" class="text-[11px] font-mono tabular-nums text-white/45 shrink-0 hidden sm:inline">
              {{ sourceWidth }}×{{ sourceHeight }} → {{ outputWidth }}×{{ outputHeight }}
            </span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button
              v-if="outputDataUrl && rotation === 0 && !flipH"
              type="button"
              class="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
              :class="compareMode ? 'bg-sky-400 text-zinc-950 font-semibold' : 'bg-white/[0.07] hover:bg-white/[0.13] text-white/80'"
              @click="compareMode = !compareMode"
            >
              <SplitSquareHorizontal class="size-3" />
              <span>{{ compareMode ? '对比中' : '原图对比' }}</span>
            </button>
            <button
              v-if="outputDataUrl"
              type="button"
              class="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] text-[11px] font-medium text-white/85 inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="fileInputRef?.click()"
            >
              <Upload class="size-3" />
              <span>换图</span>
            </button>
            <button
              v-if="outputDataUrl"
              type="button"
              class="size-7 rounded-full bg-white/[0.06] hover:bg-rose-500/20 text-white/55 hover:text-rose-400 flex items-center justify-center cursor-pointer transition-colors"
              title="清除图片"
              aria-label="清除图片"
              @click="clearImage"
            >
              <Trash2 class="size-3.5" />
            </button>
          </div>
        </div>

        <!-- Empty Artboard -->
        <div
          v-if="!outputDataUrl"
          class="flex-1 p-6 flex flex-col items-center justify-center text-center gap-4 transition-colors"
          :class="dragging ? 'bg-sky-400/10' : ''"
          style="background-image: radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px); background-size: 20px 20px;"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <div
            class="w-full max-w-md rounded-3xl border border-dashed p-9 space-y-4 cursor-pointer transition-all"
            :class="dragging ? 'border-sky-400 bg-sky-400/10' : 'border-white/15 bg-white/[0.025] hover:bg-white/[0.045] hover:border-white/25'"
            @click="fileInputRef?.click()"
          >
            <span class="size-13 rounded-2xl bg-sky-400/15 text-sky-400 ring-1 ring-sky-400/25 inline-flex items-center justify-center">
              <Upload class="size-6" />
            </span>
            <div class="space-y-1">
              <div class="text-sm font-semibold text-white">点击选择、拖拽或 Ctrl+V 粘贴图片</div>
              <div class="text-xs text-white/50 leading-relaxed">
                支持 PNG / JPEG / WebP / GIF · 纯本地 Canvas 离线处理 · 自动剥离 EXIF 隐私
              </div>
            </div>
          </div>

          <button
            type="button"
            class="h-8 px-4 rounded-full bg-white/[0.07] hover:bg-white/[0.13] ring-1 ring-white/[0.08] text-xs font-medium text-white/80 hover:text-white inline-flex items-center gap-1.5 cursor-pointer transition-all"
            @click="loadSampleArtwork"
          >
            <Sparkles class="size-3.5 text-sky-400" />
            <span>载入示例画布体验</span>
          </button>
        </div>

        <!-- Live Artboard Preview (Standard or Interactive Split Comparison) -->
        <div
          v-else
          class="flex-1 min-h-0 p-5 flex flex-col items-center justify-center overflow-hidden relative"
          style="background-image: radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px); background-size: 18px 18px;"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <div v-if="compareMode && rotation === 0 && !flipH" class="relative max-h-full max-w-full flex items-center justify-center select-none overflow-hidden rounded-xl shadow-2xl ring-1 ring-white/15">
            <!-- Base: Processed Output -->
            <img
              :src="outputDataUrl"
              alt="处理后预览"
              class="max-h-[56vh] max-w-full object-contain block pointer-events-none"
            />
            <!-- Overlay: Original clipped by splitPos -->
            <img
              :src="sourceDataUrl"
              alt="原图预览"
              class="absolute inset-0 w-full h-full object-contain pointer-events-none"
              :style="{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }"
            />
            <!-- Divider Line -->
            <div
              class="absolute inset-y-0 w-0.5 bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.9)] pointer-events-none"
              :style="{ left: `${splitPos}%` }"
            >
              <span class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-7 rounded-full bg-sky-400 text-zinc-950 font-bold text-[10px] flex items-center justify-center shadow-lg">
                ⇄
              </span>
            </div>
            <!-- Corner Labels -->
            <span class="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-[10.5px] font-medium text-white/90 pointer-events-none">
              原图 · {{ formatBytes(sourceSize) }}
            </span>
            <span class="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full bg-sky-400/90 text-[10.5px] font-semibold text-zinc-950 pointer-events-none">
              {{ extLabel }} · {{ formatBytes(outputSize) }}
            </span>
            <!-- Invisible Full-Coverage Range Input for Butter-Smooth Mouse & Touch Drag -->
            <input
              v-model.number="splitPos"
              type="range"
              min="0"
              max="100"
              aria-label="原图与压缩对比滑块"
              class="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize m-0"
            />
          </div>

          <img
            v-else
            :src="outputDataUrl"
            alt="处理后预览"
            class="max-h-full max-w-full rounded-xl object-contain shadow-2xl ring-1 ring-white/15"
          />
        </div>
      </section>

      <!-- Right: Dark Glass Studio Inspector -->
      <aside class="rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.07] p-4 flex flex-col justify-between gap-4 lg:overflow-y-auto scrollbar-none">
        <div class="space-y-4">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-white/90">导出与调色</span>
            <span class="inline-flex items-center gap-1 text-[11px] text-emerald-400/90">
              <ShieldCheck class="size-3.5" />
              <span>离线去 EXIF</span>
            </span>
          </div>

          <!-- Format -->
          <div class="space-y-1.5">
            <span class="text-[11px] text-white/45 block">目标格式</span>
            <div class="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white/[0.05]">
              <button
                v-for="fmt in [
                  { mime: 'image/webp', label: 'WebP' },
                  { mime: 'image/jpeg', label: 'JPEG' },
                  { mime: 'image/png', label: 'PNG' },
                ]"
                :key="fmt.mime"
                type="button"
                class="h-7 rounded-lg text-xs font-medium cursor-pointer transition-all"
                :class="outputMime === fmt.mime ? 'bg-white text-zinc-950 font-semibold shadow-xs' : 'text-white/60 hover:text-white'"
                @click="outputMime = fmt.mime as OutputMime"
              >
                {{ fmt.label }}
              </button>
            </div>
          </div>

          <!-- Quality -->
          <div v-if="outputMime !== 'image/png'" class="space-y-2">
            <div class="flex items-center justify-between text-xs">
              <span class="text-white/55">压缩质量</span>
              <span class="font-mono font-semibold text-sky-400 tabular-nums">{{ quality[0] }}%</span>
            </div>
            <Slider v-model="quality" :min="30" :max="100" :step="1" />
            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="qPreset in [
                  { label: '轻量 65%', val: 65 },
                  { label: '均衡 82%', val: 82 },
                  { label: '高清 92%', val: 92 },
                ]"
                :key="qPreset.val"
                type="button"
                class="h-6 rounded-lg text-[10.5px] cursor-pointer transition-colors"
                :class="quality[0] === qPreset.val ? 'bg-sky-400/20 text-sky-300 font-medium ring-1 ring-sky-400/35' : 'bg-white/[0.05] text-white/55 hover:text-white'"
                @click="quality = [qPreset.val]"
              >
                {{ qPreset.label }}
              </button>
            </div>
          </div>

          <!-- Max Width -->
          <div class="space-y-1.5">
            <span class="text-[11px] text-white/45 block">最大宽度</span>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="w in [0, 1920, 1280, 800]"
                :key="w"
                type="button"
                class="h-7 rounded-lg text-[11px] font-medium cursor-pointer transition-colors"
                :class="maxWidth === w ? 'bg-sky-400 text-zinc-950 font-semibold' : 'bg-white/[0.05] text-white/65 hover:bg-white/[0.1] hover:text-white'"
                @click="maxWidth = w"
              >
                {{ w === 0 ? '原图' : `${w}` }}
              </button>
            </div>
          </div>

          <!-- Transform & Quick Color Grading -->
          <div class="space-y-3 pt-3 border-t border-white/[0.06]">
            <div class="flex items-center justify-between">
              <span class="text-[11px] text-white/45">画布变换与调色</span>
              <button
                v-if="hasAdjustments"
                type="button"
                class="text-[11px] text-sky-400 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                @click="resetAdjustments"
              >
                <RotateCcw class="size-2.5" />
                <span>还原</span>
              </button>
            </div>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                :disabled="!outputDataUrl"
                class="h-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-[11px] text-white/85 inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                @click="rotation = (rotation + 90) % 360"
              >
                <RotateCw class="size-3" />
                <span>旋转 90°</span>
              </button>
              <button
                type="button"
                :disabled="!outputDataUrl"
                class="h-7 rounded-lg text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer transition-colors disabled:opacity-35"
                :class="flipH ? 'bg-sky-400/20 text-sky-300 ring-1 ring-sky-400/35' : 'bg-white/[0.06] hover:bg-white/[0.12] text-white/85'"
                @click="flipH = !flipH"
              >
                <FlipHorizontal2 class="size-3" />
                <span>水平翻转</span>
              </button>
            </div>
            <div class="space-y-2.5">
              <div class="space-y-1">
                <div class="flex justify-between text-[11px]"><span class="text-white/50">亮度</span><span class="font-mono text-white/75 tabular-nums">{{ brightness[0] }}%</span></div>
                <Slider v-model="brightness" :min="50" :max="150" :step="1" />
              </div>
              <div class="space-y-1">
                <div class="flex justify-between text-[11px]"><span class="text-white/50">对比度</span><span class="font-mono text-white/75 tabular-nums">{{ contrast[0] }}%</span></div>
                <Slider v-model="contrast" :min="50" :max="150" :step="1" />
              </div>
              <div class="space-y-1">
                <div class="flex justify-between text-[11px]"><span class="text-white/50">饱和度</span><span class="font-mono text-white/75 tabular-nums">{{ saturate[0] }}%</span></div>
                <Slider v-model="saturate" :min="0" :max="200" :step="1" />
              </div>
            </div>
          </div>
        </div>

        <!-- Output Stats & Actions -->
        <div class="space-y-2.5 pt-3 border-t border-white/[0.06]">
          <div class="rounded-xl bg-white/[0.04] px-3 py-2.5 flex items-center justify-between gap-2 text-xs tabular-nums">
            <div class="min-w-0">
              <div class="text-[10.5px] text-white/45">输出预估 ({{ extLabel }})</div>
              <div class="font-mono font-semibold text-white/95 mt-0.5 truncate">
                <template v-if="outputDataUrl">
                  {{ formatBytes(sourceSize) }} → {{ formatBytes(outputSize) }}
                </template>
                <template v-else>等待载入图片</template>
              </div>
            </div>
            <span
              v-if="outputDataUrl"
              class="px-2 py-0.5 rounded-full font-semibold text-[11px] shrink-0"
              :class="savingPercent > 0 ? 'bg-emerald-500/20 text-emerald-400' : 'bg-white/[0.08] text-white/60'"
            >
              {{ savingPercent > 0 ? `-${savingPercent}%` : '原体积' }}
            </span>
          </div>

          <button
            type="button"
            :disabled="!outputDataUrl"
            class="w-full h-9 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-35 text-zinc-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.99] transition-all"
            @click="downloadOutput"
          >
            <Download class="size-3.5" />
            <span>下载 {{ extLabel }} 图片</span>
          </button>

          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              :disabled="!outputDataUrl"
              class="h-8 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] disabled:opacity-35 text-[11.5px] font-medium text-white/85 inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              @click="copyImageToClipboard"
            >
              <Check v-if="copiedKey === 'img'" class="size-3 text-emerald-400" />
              <Copy v-else class="size-3" />
              <span>{{ copiedKey === 'img' ? '已复制图' : '复制图片' }}</span>
            </button>
            <button
              type="button"
              :disabled="!outputDataUrl"
              class="h-8 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] disabled:opacity-35 text-[11.5px] font-medium text-white/85 inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              @click="copyBase64"
            >
              <Check v-if="copiedKey === 'b64'" class="size-3 text-emerald-400" />
              <Copy v-else class="size-3" />
              <span>{{ copiedKey === 'b64' ? '已复制' : 'Base64' }}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>
