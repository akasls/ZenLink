<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import {
  Upload,
  Download,
  Copy,
  Trash2,
  Check,
  RotateCw,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  SplitSquareHorizontal,
  Sparkles,
  SlidersHorizontal,
  FileOutput,
} from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

type OutputMime = 'image/webp' | 'image/jpeg' | 'image/png';
type CropRatio = 'free' | '1:1' | '16:9' | '4:3';
type PanelTab = 'export' | 'edit';

const FILTER_PRESETS = [
  { id: 'none', label: '原片', b: 100, c: 100, s: 100, sepia: 0 },
  { id: 'vivid', label: '通透', b: 104, c: 112, s: 122, sepia: 0 },
  { id: 'film', label: '胶片', b: 102, c: 108, s: 88, sepia: 18 },
  { id: 'warm', label: '暖阳', b: 105, c: 104, s: 114, sepia: 24 },
  { id: 'mono', label: '黑白', b: 102, c: 118, s: 0, sepia: 0 },
];

const fileInputRef = ref<HTMLInputElement | null>(null);
const dragging = ref(false);
const panelTab = ref<PanelTab>('export');

const sourceName = ref('');
const sourceSize = ref(0);
const sourceWidth = ref(0);
const sourceHeight = ref(0);
const sourceDataUrl = ref('');

const outputMime = ref<OutputMime>('image/webp');
const quality = ref([82]);
const maxWidth = ref(0);
const cropRatio = ref<CropRatio>('free');
const rotation = ref(0);
const flipH = ref(false);
const flipV = ref(false);
const activeFilterId = ref('none');
const brightness = ref([100]);
const contrast = ref([100]);
const saturate = ref([100]);
const sepia = ref(0);

const compareMode = ref(false);
const splitPos = ref(50);
const copiedKey = ref('');

const outputDataUrl = ref('');
const outputSize = ref(0);
const outputWidth = ref(0);
const outputHeight = ref(0);

let loadedImg: HTMLImageElement | null = null;
let lastCanvasBlob: Blob | null = null;
let imgLoadSeq = 0;
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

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

const canSplitCompare = computed(
  () => Boolean(outputDataUrl.value) && rotation.value === 0 && !flipH.value && !flipV.value && cropRatio.value === 'free'
);

const hasAdjustments = computed(
  () =>
    cropRatio.value !== 'free' ||
    rotation.value !== 0 ||
    flipH.value ||
    flipV.value ||
    brightness.value[0] !== 100 ||
    contrast.value[0] !== 100 ||
    saturate.value[0] !== 100 ||
    sepia.value !== 0
);

function applyFilterPreset(preset: (typeof FILTER_PRESETS)[number]) {
  activeFilterId.value = preset.id;
  brightness.value = [preset.b];
  contrast.value = [preset.c];
  saturate.value = [preset.s];
  sepia.value = preset.sepia;
}

function resetAdjustments() {
  cropRatio.value = 'free';
  rotation.value = 0;
  flipH.value = false;
  flipV.value = false;
  activeFilterId.value = 'none';
  brightness.value = [100];
  contrast.value = [100];
  saturate.value = [100];
  sepia.value = 0;
}

function reprocess() {
  if (!loadedImg) return;
  const swapAxes = rotation.value % 180 !== 0;
  const fullW = swapAxes ? loadedImg.naturalHeight : loadedImg.naturalWidth;
  const fullH = swapAxes ? loadedImg.naturalWidth : loadedImg.naturalHeight;

  // Step 1: Render rotated/flipped image onto intermediate canvas
  const temp = document.createElement('canvas');
  temp.width = fullW;
  temp.height = fullH;
  const tctx = temp.getContext('2d');
  if (!tctx) return;

  tctx.save();
  tctx.filter = `brightness(${brightness.value[0]}%) contrast(${contrast.value[0]}%) saturate(${saturate.value[0]}%) sepia(${sepia.value}%)`;
  tctx.translate(fullW / 2, fullH / 2);
  if (rotation.value !== 0) tctx.rotate((rotation.value * Math.PI) / 180);
  tctx.scale(flipH.value ? -1 : 1, flipV.value ? -1 : 1);
  const drawW = swapAxes ? fullH : fullW;
  const drawH = swapAxes ? fullW : fullH;
  tctx.drawImage(loadedImg, -drawW / 2, -drawH / 2, drawW, drawH);
  tctx.restore();

  // Step 2: Optional centered aspect crop
  let sx = 0, sy = 0, sw = fullW, sh = fullH;
  if (cropRatio.value !== 'free') {
    const targetAspect = cropRatio.value === '1:1' ? 1 : cropRatio.value === '16:9' ? 16 / 9 : 4 / 3;
    const currentAspect = fullW / fullH;
    if (currentAspect > targetAspect) {
      sw = Math.round(fullH * targetAspect);
      sx = Math.round((fullW - sw) / 2);
    } else {
      sh = Math.round(fullW / targetAspect);
      sy = Math.round((fullH - sh) / 2);
    }
  }

  let outW = sw;
  let outH = sh;
  if (maxWidth.value > 0 && outW > maxWidth.value) {
    const ratio = maxWidth.value / outW;
    outW = maxWidth.value;
    outH = Math.max(1, Math.round(outH * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (outputMime.value === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outW, outH);
  }
  ctx.drawImage(temp, sx, sy, sw, sh, 0, 0, outW, outH);

  const q = outputMime.value === 'image/png' ? undefined : (quality.value[0] ?? 82) / 100;
  const dataUrl = canvas.toDataURL(outputMime.value, q);
  outputDataUrl.value = dataUrl;
  outputWidth.value = outW;
  outputHeight.value = outH;
  const commaIdx = dataUrl.indexOf(',');
  const b64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  outputSize.value = Math.round((b64Len * 3) / 4);
  canvas.toBlob((blob) => {
    lastCanvasBlob = blob;
  }, 'image/png');
}

watch(
  [outputMime, quality, maxWidth, cropRatio, rotation, flipH, flipV, brightness, contrast, saturate, sepia],
  () => {
    if (!canSplitCompare.value) compareMode.value = false;
    reprocess();
  },
  { deep: true }
);

function loadFromDataUrl(url: string, name: string, sizeBytes: number) {
  const seq = ++imgLoadSeq;
  sourceName.value = name;
  sourceSize.value = sizeBytes;
  sourceDataUrl.value = url;
  resetAdjustments();
  compareMode.value = false;
  splitPos.value = 50;

  const img = new Image();
  img.onload = () => {
    if (seq !== imgLoadSeq) return;
    loadedImg = img;
    sourceWidth.value = img.naturalWidth;
    sourceHeight.value = img.naturalHeight;
    reprocess();
  };
  img.onerror = () => {
    if (seq !== imgLoadSeq) return;
    clearImage();
    toast.error('图片解码失败，文件可能已损坏或格式不受支持');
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
  reader.onerror = () => {
    toast.error('读取图片文件失败，请重试');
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
  toast.success('已载入示例图片');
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
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedTimer = null;
      if (copiedKey.value === 'img') copiedKey.value = '';
    }, 1400);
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
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedTimer = null;
      if (copiedKey.value === 'b64') copiedKey.value = '';
    }, 1400);
    toast.success('已复制 Base64 Data URL');
  } catch {
    toast.error('复制失败');
  }
}

onActivated(() => { isKeptActive.value = true; });
onDeactivated(() => { isKeptActive.value = false; });
onMounted(() => window.addEventListener('paste', onPaste));
onUnmounted(() => {
  imgLoadSeq += 1;
  window.removeEventListener('paste', onPaste);
  if (copiedTimer) {
    clearTimeout(copiedTimer);
    copiedTimer = null;
  }
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden flex flex-col select-none">
    <input ref="fileInputRef" type="file" accept="image/*" class="hidden" @change="onFileChange" />

    <!-- Full-Canvas Empty Stage (Fills Large Screens Cleanly Without Empty Void) -->
    <div
      v-if="!outputDataUrl"
      class="flex-1 min-h-0 p-5 sm:p-6 flex flex-col transition-colors"
      :class="dragging ? 'bg-primary/10' : ''"
      @dragover.prevent="dragging = true"
      @dragleave="dragging = false"
      @drop.prevent="onDrop"
    >
      <div
        class="flex-1 w-full rounded-3xl border border-dashed p-8 sm:p-12 flex flex-col items-center justify-center text-center gap-6 cursor-pointer transition-all hover:bg-foreground/[0.025]"
        :style="{
          backgroundColor: 'var(--zen-window-card)',
          borderColor: dragging ? 'hsl(var(--primary))' : 'var(--zen-glass-border)',
        }"
        @click="fileInputRef?.click()"
      >
        <span class="size-16 rounded-2xl bg-primary/12 text-primary flex items-center justify-center">
          <Upload class="size-7" />
        </span>
        <div class="space-y-2 max-w-md">
          <div class="text-lg font-bold text-foreground tracking-tight">选择、拖拽或 Ctrl+V 粘贴图片</div>
          <div class="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            支持 PNG / JPEG / WebP / GIF · 纯本地 Canvas 离线处理 · 自动去除 EXIF 隐私信息
          </div>
        </div>
        <div class="flex items-center justify-center gap-3 flex-wrap pt-1">
          <span class="h-9 px-5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm">
            <Upload class="size-3.5" />
            <span>选择本地图片</span>
          </span>
          <button
            type="button"
            class="h-9 px-5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-xs font-medium text-foreground inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            @click.stop="loadSampleArtwork"
          >
            <Sparkles class="size-3.5 text-primary" />
            <span>载入示例体验</span>
          </button>
        </div>

        <div class="pt-4 flex items-center justify-center gap-2 sm:gap-3 flex-wrap text-[11px] text-muted-foreground">
          <span class="px-3 py-1 rounded-full bg-foreground/[0.045]">WebP / JPEG / PNG 互转</span>
          <span class="px-3 py-1 rounded-full bg-foreground/[0.045]">原图分屏拖动对比</span>
          <span class="px-3 py-1 rounded-full bg-foreground/[0.045]">1:1 / 16:9 / 4:3 画幅裁剪</span>
          <span class="px-3 py-1 rounded-full bg-foreground/[0.045]">5 款实拍风格滤镜</span>
        </div>
      </div>
    </div>

    <!-- Active Editing Stage (Spacious Preview + Breathable 2-Tab Inspector) -->
    <div
      v-else
      class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden flex flex-col lg:grid lg:grid-cols-[1fr_320px] xl:grid-cols-[1fr_360px]"
    >
      <!-- Left: Pure Preview Stage -->
      <section
        class="relative shrink-0 lg:shrink min-h-[340px] lg:min-h-0 flex flex-col items-center justify-center overflow-hidden"
        @dragover.prevent="dragging = true"
        @dragleave="dragging = false"
        @drop.prevent="onDrop"
      >
        <!-- Top Canvas Info & Actions -->
        <div class="absolute top-3.5 inset-x-4 z-10 flex items-center justify-between gap-2 pointer-events-none">
          <div
            class="px-3 py-1 rounded-full border text-[11px] text-foreground/80 font-mono tabular-nums truncate max-w-[58%] pointer-events-auto"
            :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
          >
            {{ sourceName }} · {{ outputWidth }}×{{ outputHeight }}
          </div>
          <div class="flex items-center gap-1.5 pointer-events-auto shrink-0">
            <button
              v-if="canSplitCompare"
              type="button"
              class="h-7 px-3 rounded-full text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-all"
              :class="compareMode ? 'bg-primary text-primary-foreground font-semibold shadow-xs' : 'bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground'"
              @click="compareMode = !compareMode"
            >
              <SplitSquareHorizontal class="size-3" />
              <span>{{ compareMode ? '对比中' : '原图对比' }}</span>
            </button>
            <button
              type="button"
              class="h-7 px-3 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-[11px] font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="fileInputRef?.click()"
            >
              <Upload class="size-3" />
              <span>换图</span>
            </button>
            <button
              type="button"
              class="size-7 rounded-full bg-foreground/[0.07] hover:bg-destructive/15 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer transition-colors"
              title="清除图片"
              aria-label="清除图片"
              @click="clearImage"
            >
              <Trash2 class="size-3.5" />
            </button>
          </div>
        </div>

        <div class="w-full h-full px-5 pb-5 pt-14 sm:px-7 sm:pb-6 sm:pt-14 flex items-center justify-center overflow-hidden">
          <div
            v-if="compareMode && canSplitCompare"
            class="relative inline-grid max-h-full max-w-full select-none overflow-hidden rounded-2xl shadow-xl ring-1 ring-black/[0.08] dark:ring-white/10"
          >
            <img
              :src="outputDataUrl"
              alt="处理后预览"
              class="col-start-1 row-start-1 max-h-[68vh] max-w-full w-auto h-auto object-contain block pointer-events-none"
            />
            <img
              :src="sourceDataUrl"
              alt="原图预览"
              class="col-start-1 row-start-1 max-h-[68vh] max-w-full w-auto h-auto object-contain block pointer-events-none"
              :style="{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }"
            />
            <div
              class="absolute inset-y-0 w-0.5 bg-primary shadow-md pointer-events-none"
              :style="{ left: `${splitPos}%` }"
            >
              <span class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 size-7 rounded-full bg-primary text-primary-foreground font-bold text-[10px] flex items-center justify-center shadow-md">
                ⇄
              </span>
            </div>
            <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-[10.5px] font-medium text-white pointer-events-none">
              原图 · {{ formatBytes(sourceSize) }}
            </span>
            <span class="absolute top-2.5 right-2.5 px-2.5 py-0.5 rounded-full bg-primary text-[10.5px] font-semibold text-primary-foreground pointer-events-none">
              {{ extLabel }} · {{ formatBytes(outputSize) }}
            </span>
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
            class="max-h-full max-w-full rounded-2xl object-contain shadow-xl ring-1 ring-black/[0.08] dark:ring-white/10"
          />
        </div>
      </section>

      <!-- Right: Breathable 2-Tab Controls (导出 | 裁剪与调色) -->
      <aside
        class="shrink-0 lg:shrink border-t lg:border-t-0 lg:border-l p-5 flex flex-col justify-between gap-5 lg:overflow-y-auto scrollbar-none"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-5">
          <!-- Clean 2-Tab Switch -->
          <div class="grid grid-cols-2 gap-1 p-0.5 rounded-full bg-foreground/[0.06]">
            <button
              type="button"
              class="h-7 rounded-full text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              :class="panelTab === 'export' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="panelTab = 'export'"
            >
              <FileOutput class="size-3.5" />
              <span>压缩导出</span>
            </button>
            <button
              type="button"
              class="h-7 rounded-full text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              :class="panelTab === 'edit' ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
              @click="panelTab = 'edit'"
            >
              <SlidersHorizontal class="size-3.5" />
              <span>裁剪与滤镜</span>
            </button>
          </div>

          <!-- Tab 1: Export & Compression -->
          <template v-if="panelTab === 'export'">
            <div class="space-y-2">
              <span class="text-xs font-medium text-muted-foreground block">输出格式</span>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="fmt in [
                    { mime: 'image/webp', label: 'WebP' },
                    { mime: 'image/jpeg', label: 'JPEG' },
                    { mime: 'image/png', label: 'PNG' },
                  ]"
                  :key="fmt.mime"
                  type="button"
                  class="h-8 rounded-full text-xs font-medium cursor-pointer transition-all"
                  :class="outputMime === fmt.mime ? 'bg-primary text-primary-foreground font-semibold shadow-xs' : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.11]'"
                  @click="outputMime = fmt.mime as OutputMime"
                >
                  {{ fmt.label }}
                </button>
              </div>
            </div>

            <div v-if="outputMime !== 'image/png'" class="space-y-2.5">
              <div class="flex items-center justify-between text-xs">
                <span class="text-muted-foreground font-medium">压缩质量</span>
                <span class="font-mono font-semibold text-foreground tabular-nums">{{ quality[0] }}%</span>
              </div>
              <Slider v-model="quality" :min="30" :max="100" :step="1" />
              <div class="grid grid-cols-3 gap-1.5 pt-0.5">
                <button
                  v-for="qPreset in [
                    { label: '轻量 65%', val: 65 },
                    { label: '均衡 82%', val: 82 },
                    { label: '高清 92%', val: 92 },
                  ]"
                  :key="qPreset.val"
                  type="button"
                  class="h-7 rounded-full text-[11px] cursor-pointer transition-colors"
                  :class="quality[0] === qPreset.val ? 'bg-foreground text-background font-semibold' : 'bg-foreground/[0.05] text-muted-foreground hover:bg-foreground/[0.1] hover:text-foreground'"
                  @click="quality = [qPreset.val]"
                >
                  {{ qPreset.label }}
                </button>
              </div>
            </div>

            <div class="space-y-2">
              <span class="text-xs font-medium text-muted-foreground block">限制最大宽度</span>
              <div class="grid grid-cols-4 gap-1.5">
                <button
                  v-for="w in [0, 1920, 1280, 800]"
                  :key="w"
                  type="button"
                  class="h-7 rounded-full text-[11px] font-medium cursor-pointer transition-colors"
                  :class="maxWidth === w ? 'bg-primary text-primary-foreground font-semibold shadow-xs' : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.11]'"
                  @click="maxWidth = w"
                >
                  {{ w === 0 ? '原图' : `${w}` }}
                </button>
              </div>
            </div>
          </template>

          <!-- Tab 2: Crop, Transform & Curated Photo Filters -->
          <template v-else>
            <div class="space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-xs font-medium text-muted-foreground">居中画幅裁剪</span>
                <button
                  v-if="hasAdjustments"
                  type="button"
                  class="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                  @click="resetAdjustments"
                >
                  <RotateCcw class="size-3" />
                  <span>重置全部</span>
                </button>
              </div>
              <div class="grid grid-cols-4 gap-1.5">
                <button
                  v-for="r in [
                    { id: 'free', label: '原比例' },
                    { id: '1:1', label: '1:1' },
                    { id: '16:9', label: '16:9' },
                    { id: '4:3', label: '4:3' },
                  ]"
                  :key="r.id"
                  type="button"
                  class="h-7 rounded-full text-[11px] font-medium cursor-pointer transition-colors"
                  :class="cropRatio === r.id ? 'bg-primary text-primary-foreground font-semibold shadow-xs' : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.11]'"
                  @click="cropRatio = r.id as CropRatio"
                >
                  {{ r.label }}
                </button>
              </div>
            </div>

            <div class="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                class="h-8 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-[11px] font-medium text-foreground inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                @click="rotation = (rotation + 90) % 360"
              >
                <RotateCw class="size-3" />
                <span>旋转</span>
              </button>
              <button
                type="button"
                class="h-8 rounded-full text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                :class="flipH ? 'bg-foreground text-background' : 'bg-foreground/[0.06] hover:bg-foreground/[0.11] text-foreground'"
                @click="flipH = !flipH"
              >
                <FlipHorizontal2 class="size-3" />
                <span>左右翻</span>
              </button>
              <button
                type="button"
                class="h-8 rounded-full text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
                :class="flipV ? 'bg-foreground text-background' : 'bg-foreground/[0.06] hover:bg-foreground/[0.11] text-foreground'"
                @click="flipV = !flipV"
              >
                <FlipVertical2 class="size-3" />
                <span>上下翻</span>
              </button>
            </div>

            <div class="space-y-2">
              <span class="text-xs font-medium text-muted-foreground block">风格滤镜</span>
              <div class="grid grid-cols-5 gap-1.5">
                <button
                  v-for="fp in FILTER_PRESETS"
                  :key="fp.id"
                  type="button"
                  class="h-7 rounded-full text-[11px] font-medium cursor-pointer transition-colors"
                  :class="activeFilterId === fp.id ? 'bg-primary text-primary-foreground font-semibold shadow-xs' : 'bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/[0.11]'"
                  @click="applyFilterPreset(fp)"
                >
                  {{ fp.label }}
                </button>
              </div>
            </div>

            <div class="space-y-3 pt-1">
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">亮度</span><span class="font-mono text-foreground/80 tabular-nums">{{ brightness[0] }}%</span></div>
                <Slider v-model="brightness" :min="50" :max="150" :step="1" @update:model-value="activeFilterId = 'custom'" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">对比度</span><span class="font-mono text-foreground/80 tabular-nums">{{ contrast[0] }}%</span></div>
                <Slider v-model="contrast" :min="50" :max="150" :step="1" @update:model-value="activeFilterId = 'custom'" />
              </div>
              <div class="space-y-1.5">
                <div class="flex justify-between text-xs"><span class="text-muted-foreground">饱和度</span><span class="font-mono text-foreground/80 tabular-nums">{{ saturate[0] }}%</span></div>
                <Slider v-model="saturate" :min="0" :max="200" :step="1" @update:model-value="activeFilterId = 'custom'" />
              </div>
            </div>
          </template>
        </div>

        <!-- Clean Sticky Export Footer -->
        <div class="space-y-2.5 pt-4 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center justify-between gap-2 text-xs tabular-nums">
            <div class="min-w-0">
              <div class="text-[10.5px] text-muted-foreground">体积变化 ({{ extLabel }})</div>
              <div class="font-mono font-semibold text-foreground mt-0.5 truncate">
                {{ formatBytes(sourceSize) }} → {{ formatBytes(outputSize) }}
              </div>
            </div>
            <span
              class="px-2.5 py-0.5 rounded-full font-semibold text-[11px] shrink-0"
              :class="savingPercent > 0 ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-foreground/[0.07] text-muted-foreground'"
            >
              {{ savingPercent > 0 ? `省 ${savingPercent}%` : '原体积' }}
            </span>
          </div>

          <button
            type="button"
            class="w-full h-9 rounded-full bg-primary text-primary-foreground hover:opacity-92 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.99] transition-all shadow-sm"
            @click="downloadOutput"
          >
            <Download class="size-3.5" />
            <span>下载 {{ extLabel }} 图片</span>
          </button>

          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              class="h-8 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-[11.5px] font-medium text-foreground inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              @click="copyImageToClipboard"
            >
              <Check v-if="copiedKey === 'img'" class="size-3 text-emerald-500" />
              <Copy v-else class="size-3" />
              <span>{{ copiedKey === 'img' ? '已复制图' : '复制图片' }}</span>
            </button>
            <button
              type="button"
              class="h-8 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.11] text-[11.5px] font-medium text-foreground inline-flex items-center justify-center gap-1 cursor-pointer transition-colors"
              @click="copyBase64"
            >
              <Check v-if="copiedKey === 'b64'" class="size-3 text-emerald-500" />
              <Copy v-else class="size-3" />
              <span>{{ copiedKey === 'b64' ? '已复制' : 'Base64' }}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>
