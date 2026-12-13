<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { Upload, Download, Copy, Trash2 } from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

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
const maxWidth = ref(0); // 0 = original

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
  // Estimate binary byte size from base64 length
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
  sourceName.value = file.name;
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

function clearImage() {
  loadedImg = null;
  sourceName.value = '';
  sourceSize.value = 0;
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
    toast.success('已复制 Base64 Data URL');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="h-full w-full overflow-y-auto p-5 sm:p-7">
    <div class="max-w-3xl mx-auto space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-lg font-semibold">本地离线图片压缩与格式转换</h2>
          <p class="text-xs text-muted-foreground mt-0.5">
            纯浏览器 Canvas 本地重绘，零服务器上传，自动清除全部 EXIF 定位与相机隐私信息
          </p>
        </div>
        <button
          v-if="outputDataUrl"
          type="button"
          class="h-8 px-3 rounded-full bg-muted text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          @click="clearImage"
        >
          <Trash2 class="size-3.5" />重新选择
        </button>
      </div>

      <input ref="fileInputRef" type="file" accept="image/*" class="hidden" @change="onFileChange" />

      <!-- Drop Zone -->
      <div
        v-if="!outputDataUrl"
        class="rounded-3xl border-2 border-dashed p-12 text-center space-y-3 transition-colors cursor-pointer"
        :class="dragging ? 'border-primary bg-primary/10' : 'border-border/70 bg-muted/25 hover:bg-muted/40'"
        @click="fileInputRef?.click()"
        @dragover.prevent="dragging = true"
        @dragleave="dragging = false"
        @drop.prevent="onDrop"
      >
        <span class="size-12 rounded-2xl bg-sky-500/15 text-sky-500 inline-flex items-center justify-center">
          <Upload class="size-6" />
        </span>
        <div class="text-sm font-semibold">点击或拖拽本地图片到此处</div>
        <div class="text-xs text-muted-foreground">支持 PNG、JPEG、WebP、BMP、GIF 等浏览器原生格式</div>
      </div>

      <!-- Processing Stage -->
      <template v-else>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <!-- Preview -->
          <div class="rounded-3xl p-4 bg-muted/30 border border-border/50 flex flex-col items-center justify-center gap-3">
            <img :src="outputDataUrl" alt="处理后预览" class="max-h-60 rounded-2xl object-contain shadow-sm" />
            <div class="text-[11px] text-muted-foreground tabular-nums">
              {{ sourceWidth }}×{{ sourceHeight }} → {{ outputWidth }}×{{ outputHeight }}
            </div>
          </div>

          <!-- Controls -->
          <div class="rounded-3xl p-4 sm:p-5 bg-muted/30 border border-border/50 flex flex-col justify-between gap-4">
            <div class="space-y-4">
              <div class="space-y-1.5">
                <div class="text-xs font-medium text-muted-foreground">目标格式</div>
                <div class="grid grid-cols-3 gap-1.5">
                  <button
                    v-for="fmt in [
                      { mime: 'image/webp', label: 'WebP' },
                      { mime: 'image/jpeg', label: 'JPEG' },
                      { mime: 'image/png', label: 'PNG' },
                    ]"
                    :key="fmt.mime"
                    type="button"
                    class="h-8 rounded-xl text-xs font-semibold cursor-pointer transition-colors"
                    :class="outputMime === fmt.mime ? 'bg-primary text-primary-foreground' : 'bg-muted/70'"
                    @click="outputMime = fmt.mime as OutputMime"
                  >
                    {{ fmt.label }}
                  </button>
                </div>
              </div>

              <div v-if="outputMime !== 'image/png'" class="space-y-1.5">
                <div class="flex justify-between text-xs">
                  <span class="text-muted-foreground">压缩质量</span>
                  <span class="font-mono font-semibold">{{ quality[0] }}%</span>
                </div>
                <Slider v-model="quality" :min="30" :max="100" :step="1" />
              </div>

              <div class="space-y-1.5">
                <div class="text-xs font-medium text-muted-foreground">最大宽度限制</div>
                <div class="grid grid-cols-4 gap-1.5">
                  <button
                    v-for="w in [0, 1920, 1280, 800]"
                    :key="w"
                    type="button"
                    class="h-8 rounded-xl text-[11px] font-medium cursor-pointer"
                    :class="maxWidth === w ? 'bg-primary text-primary-foreground' : 'bg-muted/70'"
                    @click="maxWidth = w"
                  >
                    {{ w === 0 ? '原图' : `${w}px` }}
                  </button>
                </div>
              </div>
            </div>

            <!-- Size Delta & Actions -->
            <div class="space-y-3 pt-2 border-t border-border/50">
              <div class="flex items-center justify-between text-xs tabular-nums">
                <span class="text-muted-foreground">
                  {{ formatBytes(sourceSize) }} → <strong class="text-foreground">{{ formatBytes(outputSize) }}</strong>
                </span>
                <span
                  class="px-2 py-0.5 rounded-full font-semibold text-[11px]"
                  :class="savingPercent > 0 ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'bg-muted text-muted-foreground'"
                >
                  {{ savingPercent > 0 ? `减少 ${savingPercent}%` : '保持原体积' }}
                </span>
              </div>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="flex-1 h-9 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  @click="downloadOutput"
                >
                  <Download class="size-3.5" />下载图片
                </button>
                <button
                  type="button"
                  class="h-9 px-3.5 rounded-full bg-muted text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  @click="copyBase64"
                >
                  <Copy class="size-3.5" />Base64
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
