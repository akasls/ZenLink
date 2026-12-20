<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import { Upload, Download, Copy, Trash2, Image as ImageIcon, ShieldCheck, Check } from 'lucide-vue-next';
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
const copiedBase64 = ref(false);

const outputDataUrl = ref('');
const outputSize = ref(0);
const outputWidth = ref(0);
const outputHeight = ref(0);

let loadedImg: HTMLImageElement | null = null;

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

function reprocess() {
  if (!loadedImg) return;
  let w = loadedImg.naturalWidth;
  let h = loadedImg.naturalHeight;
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
  ctx.drawImage(loadedImg, 0, 0, w, h);

  const q = outputMime.value === 'image/png' ? undefined : (quality.value[0] ?? 82) / 100;
  const dataUrl = canvas.toDataURL(outputMime.value, q);
  outputDataUrl.value = dataUrl;
  outputWidth.value = w;
  outputHeight.value = h;
  const commaIdx = dataUrl.indexOf(',');
  const b64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  outputSize.value = Math.round((b64Len * 3) / 4);
}

watch([outputMime, quality, maxWidth], reprocess, { deep: true });

function loadFile(file: File) {
  if (!file.type.startsWith('image/')) {
    toast.error('请选择图片文件');
    return;
  }
  sourceName.value = file.name || 'pasted-image.png';
  sourceSize.value = file.size;

  const reader = new FileReader();
  reader.onload = () => {
    const url = String(reader.result || '');
    sourceDataUrl.value = url;
    const img = new Image();
    img.onload = () => {
      loadedImg = img;
      sourceWidth.value = img.naturalWidth;
      sourceHeight.value = img.naturalHeight;
      reprocess();
    };
    img.src = url;
  };
  reader.readAsDataURL(file);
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
  sourceName.value = '';
  sourceSize.value = 0;
  sourceWidth.value = 0;
  sourceHeight.value = 0;
  sourceDataUrl.value = '';
  outputDataUrl.value = '';
  outputSize.value = 0;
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

async function copyBase64() {
  if (!outputDataUrl.value) return;
  try {
    await navigator.clipboard.writeText(outputDataUrl.value);
    copiedBase64.value = true;
    setTimeout(() => { copiedBase64.value = false; }, 1400);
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
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden p-4 sm:p-5 select-none">
    <input ref="fileInputRef" type="file" accept="image/*" class="hidden" @change="onFileChange" />

    <!-- Full-Window 2-Column Image Studio (Left Canvas + Right Inspector) -->
    <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_340px] xl:grid-cols-[1fr_360px] gap-4 sm:gap-5">
      <!-- Left: Canvas / Drop Zone -->
      <section
        class="min-h-[300px] lg:min-h-0 flex flex-col rounded-2xl border overflow-hidden"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div
          class="px-4 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center gap-2 min-w-0">
            <ImageIcon class="size-3.5 text-primary shrink-0" />
            <span class="text-xs font-semibold text-foreground truncate">
              {{ sourceName || '本地画布预览' }}
            </span>
            <span v-if="outputDataUrl" class="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
              {{ sourceWidth }}×{{ sourceHeight }} → {{ outputWidth }}×{{ outputHeight }}
            </span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button
              v-if="outputDataUrl"
              type="button"
              class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-[11px] font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="fileInputRef?.click()"
            >
              <Upload class="size-3" />
              <span>换图</span>
            </button>
            <button
              v-if="outputDataUrl"
              type="button"
              class="size-7 rounded-full bg-foreground/[0.05] hover:bg-destructive/12 text-muted-foreground hover:text-destructive flex items-center justify-center cursor-pointer transition-colors"
              title="清除图片"
              aria-label="清除图片"
              @click="clearImage"
            >
              <Trash2 class="size-3.5" />
            </button>
          </div>
        </div>

        <!-- Empty Drop Zone -->
        <div
          v-if="!outputDataUrl"
          class="flex-1 p-6 flex flex-col items-center justify-center text-center gap-3 cursor-pointer transition-colors"
          :class="dragging ? 'bg-primary/10' : 'hover:bg-foreground/[0.02]'"
          @click="fileInputRef?.click()"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <div
            class="w-full max-w-md rounded-3xl border-2 border-dashed p-10 space-y-3 transition-colors"
            :class="dragging ? 'border-primary bg-primary/5' : 'border-border/70'"
          >
            <span class="size-12 rounded-2xl bg-primary/12 text-primary inline-flex items-center justify-center">
              <Upload class="size-6" />
            </span>
            <div class="text-sm font-semibold text-foreground">点击选择、拖拽或 Ctrl+V 粘贴图片</div>
            <div class="text-xs text-muted-foreground leading-relaxed">
              支持 PNG / JPEG / WebP / BMP / GIF，纯本地 Canvas 处理，自动剥离 EXIF 隐私信息
            </div>
          </div>
        </div>

        <!-- Live Compressed Preview over Subtle Transparency Grid -->
        <div
          v-else
          class="flex-1 min-h-0 p-5 flex items-center justify-center overflow-hidden"
          style="background-image: radial-gradient(rgba(128,128,128,0.16) 1px, transparent 1px); background-size: 16px 16px;"
          @dragover.prevent="dragging = true"
          @dragleave="dragging = false"
          @drop.prevent="onDrop"
        >
          <img
            :src="outputDataUrl"
            alt="处理后预览"
            class="max-h-full max-w-full rounded-xl object-contain shadow-lg ring-1 ring-black/10 dark:ring-white/10"
          />
        </div>
      </section>

      <!-- Right: Export & Compression Inspector -->
      <aside
        class="rounded-2xl border p-4 sm:p-5 flex flex-col justify-between gap-5 lg:overflow-y-auto"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="space-y-5">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-foreground">导出参数</span>
            <span class="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
              <ShieldCheck class="size-3.5" />
              <span>离线去 EXIF</span>
            </span>
          </div>

          <!-- Format -->
          <div class="space-y-2">
            <span class="text-xs text-muted-foreground block">目标格式</span>
            <div class="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-foreground/[0.05]">
              <button
                v-for="fmt in [
                  { mime: 'image/webp', label: 'WebP' },
                  { mime: 'image/jpeg', label: 'JPEG' },
                  { mime: 'image/png', label: 'PNG' },
                ]"
                :key="fmt.mime"
                type="button"
                class="h-8 rounded-lg text-xs font-medium cursor-pointer transition-all"
                :class="outputMime === fmt.mime ? 'bg-background text-foreground font-semibold shadow-xs' : 'text-muted-foreground hover:text-foreground'"
                @click="outputMime = fmt.mime as OutputMime"
              >
                {{ fmt.label }}
              </button>
            </div>
          </div>

          <!-- Quality -->
          <div v-if="outputMime !== 'image/png'" class="space-y-2.5">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">压缩质量</span>
              <span class="font-mono font-semibold text-primary tabular-nums">{{ quality[0] }}%</span>
            </div>
            <Slider v-model="quality" :min="30" :max="100" :step="1" />
            <div class="grid grid-cols-3 gap-1.5 pt-0.5">
              <button
                v-for="qPreset in [
                  { label: '极限 65%', val: 65 },
                  { label: '均衡 82%', val: 82 },
                  { label: '高画质 92%', val: 92 },
                ]"
                :key="qPreset.val"
                type="button"
                class="h-7 rounded-lg text-[11px] cursor-pointer transition-colors"
                :class="quality[0] === qPreset.val ? 'bg-primary/14 text-primary font-medium' : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground'"
                @click="quality = [qPreset.val]"
              >
                {{ qPreset.label }}
              </button>
            </div>
          </div>

          <!-- Max Width -->
          <div class="space-y-2">
            <span class="text-xs text-muted-foreground block">最大宽度限制</span>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="w in [0, 1920, 1280, 800]"
                :key="w"
                type="button"
                class="h-8 rounded-xl text-[11px] font-medium cursor-pointer transition-colors"
                :class="maxWidth === w ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-foreground/[0.05] text-foreground/80 hover:bg-foreground/[0.1]'"
                @click="maxWidth = w"
              >
                {{ w === 0 ? '原图' : `${w}px` }}
              </button>
            </div>
          </div>
        </div>

        <!-- Output Stats & Actions -->
        <div class="space-y-3 pt-4 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="rounded-xl bg-foreground/[0.04] p-3 flex items-center justify-between gap-2 text-xs tabular-nums">
            <div class="min-w-0">
              <div class="text-[10.5px] text-muted-foreground">输出预估 ({{ extLabel }})</div>
              <div class="font-mono font-semibold text-foreground mt-0.5 truncate">
                <template v-if="outputDataUrl">
                  {{ formatBytes(sourceSize) }} → {{ formatBytes(outputSize) }}
                </template>
                <template v-else>等待载入图片</template>
              </div>
            </div>
            <span
              v-if="outputDataUrl"
              class="px-2 py-0.5 rounded-full font-semibold text-[11px] shrink-0"
              :class="savingPercent > 0 ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-foreground/[0.08] text-muted-foreground'"
            >
              {{ savingPercent > 0 ? `-${savingPercent}%` : '原体积' }}
            </span>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              :disabled="!outputDataUrl"
              class="flex-1 h-9 rounded-xl bg-primary hover:opacity-92 disabled:opacity-45 text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs active:scale-[0.99] transition-all"
              @click="downloadOutput"
            >
              <Download class="size-3.5" />
              <span>下载图片</span>
            </button>
            <button
              type="button"
              :disabled="!outputDataUrl"
              class="h-9 px-3.5 rounded-xl bg-foreground/[0.07] hover:bg-foreground/[0.13] disabled:opacity-45 text-xs font-medium text-foreground inline-flex items-center gap-1 cursor-pointer transition-colors"
              @click="copyBase64"
            >
              <Check v-if="copiedBase64" class="size-3.5 text-emerald-500" />
              <Copy v-else class="size-3.5" />
              <span>Base64</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>
