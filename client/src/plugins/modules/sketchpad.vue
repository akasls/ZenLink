<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { Pen, Highlighter, Eraser, Undo2, Trash2, Download, Grid, Check, X } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean; embedMode?: boolean }>();
const emit = defineEmits<{
  insert: [dataUrl: string];
  close: [];
}>();

type ToolType = 'pen' | 'highlighter' | 'eraser';
type PaperType = 'dots' | 'white' | 'dark';

const COLORS = ['#18181b', '#007aff', '#10b981', '#f97316', '#ef4444', '#8b5cf6', '#ffffff'];
const SIZES = [2, 4, 8, 14];

const authStore = useAuthStore();
const canvasRef = ref<HTMLCanvasElement | null>(null);
const wrapRef = ref<HTMLDivElement | null>(null);

const tool = ref<ToolType>('pen');
const color = ref('#007aff');
const strokeSize = ref(4);
const paper = ref<PaperType>('dots');

const undoStack: string[] = [];
const canUndo = ref(false);

let drawing = false;
let lastX = 0;
let lastY = 0;

function getStorageKey() {
  return authStore.isLoggedIn ? 'zl_sketchpad_v1' : 'zl_sketchpad_guest_v1';
}

function getCtx(): CanvasRenderingContext2D | null {
  return canvasRef.value?.getContext('2d') || null;
}

function saveSnapshot() {
  const canvas = canvasRef.value;
  if (!canvas) return;
  try {
    const dataUrl = canvas.toDataURL('image/png');
    undoStack.push(dataUrl);
    if (undoStack.length > 25) undoStack.shift();
    canUndo.value = undoStack.length > 1;
    try {
      localStorage.setItem(getStorageKey(), dataUrl);
      window.dispatchEvent(new CustomEvent('zenlink:sketchpad-saved'));
    } catch {
      // QuotaExceededError on large PNG snapshots: keep in-memory undoStack functional
    }
  } catch {}
}

let restoreSeq = 0;

function restoreImage(dataUrl: string) {
  const canvas = canvasRef.value;
  const ctx = getCtx();
  if (!canvas || !ctx || !dataUrl) return;
  const seq = ++restoreSeq;
  const img = new Image();
  img.onload = () => {
    if (seq !== restoreSeq || !canvasRef.value) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    ctx.restore();
  };
  img.onerror = () => {
    // Corrupted saved canvas snapshot: ignore and keep clean canvas
  };
  img.src = dataUrl;
}

function initCanvas() {
  const canvas = canvasRef.value;
  const wrap = wrapRef.value;
  if (!canvas || !wrap) return;
  const rect = wrap.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const existing = canvas.width > 0 && canvas.height > 0 ? canvas.toDataURL('image/png') : '';
  canvas.width = Math.floor(rect.width * dpr);
  canvas.height = Math.floor(rect.height * dpr);
  canvas.style.width = `${rect.width}px`;
  canvas.style.height = `${rect.height}px`;

  const ctx = getCtx();
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (existing && undoStack.length > 0) {
    restoreImage(existing);
  } else {
    try {
      const saved = localStorage.getItem(getStorageKey());
      if (saved && saved.startsWith('data:image/png;base64,')) {
        undoStack.length = 0;
        undoStack.push(saved);
        canUndo.value = false;
        restoreImage(saved);
        return;
      }
    } catch {}
    undoStack.length = 0;
    undoStack.push(canvas.toDataURL('image/png'));
    canUndo.value = false;
  }
}

function getPos(e: PointerEvent) {
  const canvas = canvasRef.value!;
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function onPointerDown(e: PointerEvent) {
  const canvas = canvasRef.value;
  const ctx = getCtx();
  if (!canvas || !ctx) return;
  canvas.setPointerCapture(e.pointerId);
  drawing = true;
  const pos = getPos(e);
  lastX = pos.x;
  lastY = pos.y;
  // 单击落点即可绘制圆点，避免轻点无痕
  ctx.save();
  if (tool.value === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, strokeSize.value * 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = tool.value === 'highlighter' ? 0.28 : 1;
    ctx.fillStyle = color.value;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, (tool.value === 'highlighter' ? strokeSize.value * 1.6 : strokeSize.value / 2), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function onPointerMove(e: PointerEvent) {
  if (!drawing) return;
  const ctx = getCtx();
  if (!ctx) return;
  const pos = getPos(e);

  ctx.save();
  if (tool.value === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = strokeSize.value * 4;
    ctx.strokeStyle = 'rgba(0,0,0,1)';
  } else if (tool.value === 'highlighter') {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = strokeSize.value * 3.2;
    ctx.strokeStyle = color.value;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.lineWidth = strokeSize.value;
    ctx.strokeStyle = color.value;
  }
  ctx.beginPath();
  ctx.moveTo(lastX, lastY);
  ctx.lineTo(pos.x, pos.y);
  ctx.stroke();
  ctx.restore();

  lastX = pos.x;
  lastY = pos.y;
}

function onPointerUp(e: PointerEvent) {
  if (!drawing) return;
  drawing = false;
  try {
    canvasRef.value?.releasePointerCapture(e.pointerId);
  } catch {}
  saveSnapshot();
}

function handleUndo() {
  if (undoStack.length <= 1) return;
  undoStack.pop();
  const prev = undoStack[undoStack.length - 1];
  canUndo.value = undoStack.length > 1;
  restoreImage(prev);
  try {
    localStorage.setItem(getStorageKey(), prev);
    window.dispatchEvent(new CustomEvent('zenlink:sketchpad-saved'));
  } catch {}
}

function handleClear() {
  const canvas = canvasRef.value;
  const ctx = getCtx();
  if (!canvas || !ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  saveSnapshot();
  toast.success('画布已清空');
}

function buildExportDataUrl(): string | null {
  const canvas = canvasRef.value;
  if (!canvas) return null;
  const tmp = document.createElement('canvas');
  tmp.width = canvas.width;
  tmp.height = canvas.height;
  const tctx = tmp.getContext('2d');
  if (!tctx) return null;
  tctx.fillStyle = paper.value === 'dark' ? '#111827' : '#ffffff';
  tctx.fillRect(0, 0, tmp.width, tmp.height);
  tctx.drawImage(canvas, 0, 0);
  return tmp.toDataURL('image/png');
}

function handleExport() {
  const url = buildExportDataUrl();
  if (!url) return;
  const link = document.createElement('a');
  link.download = `zenlink-sketch-${Date.now()}.png`;
  link.href = url;
  link.click();
  toast.success('已导出 PNG 图片');
}

function handleInsertToNote() {
  const url = buildExportDataUrl();
  if (!url) return;
  emit('insert', url);
}

function cyclePaper() {
  const order: PaperType[] = ['dots', 'white', 'dark'];
  paper.value = order[(order.indexOf(paper.value) + 1) % order.length];
}

let resizeObs: ResizeObserver | null = null;

onMounted(() => {
  nextTick(initCanvas);
  if (wrapRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObs = new ResizeObserver(() => initCanvas());
    resizeObs.observe(wrapRef.value);
  }
});

watch(
  () => props.active,
  (isActive) => {
    if (isActive) nextTick(initCanvas);
  }
);

watch(
  () => authStore.isLoggedIn,
  () => {
    undoStack.length = 0;
    canUndo.value = false;
    const canvas = canvasRef.value;
    const ctx = getCtx();
    if (canvas && ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    nextTick(initCanvas);
  }
);

onUnmounted(() => {
  restoreSeq += 1;
  resizeObs?.disconnect();
  resizeObs = null;
});
</script>

<template>
  <div class="h-full w-full flex flex-col overflow-hidden select-none">
    <!-- Floating iOS Sketch Toolbar -->
    <div class="px-4 py-2.5 border-b border-border/60 bg-muted/25 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
      <!-- Tools -->
      <div class="flex items-center gap-1 bg-muted/60 p-1 rounded-full">
        <button
          type="button"
          class="h-7 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
          :class="tool === 'pen' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
          @click="tool = 'pen'"
        >
          <Pen class="size-3.5" />钢笔
        </button>
        <button
          type="button"
          class="h-7 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
          :class="tool === 'highlighter' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
          @click="tool = 'highlighter'"
        >
          <Highlighter class="size-3.5" />荧光
        </button>
        <button
          type="button"
          class="h-7 px-2.5 rounded-full text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
          :class="tool === 'eraser' ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
          @click="tool = 'eraser'"
        >
          <Eraser class="size-3.5" />橡皮
        </button>
      </div>

      <!-- Colors & Sizes -->
      <div class="flex items-center gap-3">
        <div class="flex items-center gap-1.5">
          <button
            v-for="c in COLORS"
            :key="c"
            type="button"
            class="size-5 rounded-full border border-black/20 dark:border-white/30 transition-transform hover:scale-110 cursor-pointer"
            :style="{ backgroundColor: c }"
            :class="color === c && tool !== 'eraser' ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : ''"
            @click="color = c; if (tool === 'eraser') tool = 'pen'"
          />
        </div>

        <div class="flex items-center gap-1 border-l border-border/60 pl-2.5">
          <button
            v-for="s in SIZES"
            :key="s"
            type="button"
            class="size-6 rounded-full flex items-center justify-center transition-colors cursor-pointer"
            :class="strokeSize === s ? 'bg-primary/15 text-primary' : 'hover:bg-muted text-muted-foreground'"
            :title="`粗细 ${s}px`"
            @click="strokeSize = s"
          >
            <span class="rounded-full bg-current" :style="{ width: `${Math.min(12, s + 2)}px`, height: `${Math.min(12, s + 2)}px` }" />
          </button>
        </div>
      </div>

      <!-- Actions -->
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="size-8 rounded-full bg-muted/60 hover:bg-muted flex items-center justify-center transition-colors cursor-pointer"
          title="切换纸张背景（点阵/纯白/深黑）"
          @click="cyclePaper"
        >
          <Grid class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-8 rounded-full bg-muted/60 hover:bg-muted flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
          :disabled="!canUndo"
          title="撤销"
          @click="handleUndo"
        >
          <Undo2 class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-8 rounded-full bg-muted/60 hover:bg-rose-500/15 hover:text-rose-500 flex items-center justify-center transition-colors cursor-pointer"
          title="清空画布"
          @click="handleClear"
        >
          <Trash2 class="size-3.5" />
        </button>
        <button
          v-if="embedMode"
          type="button"
          class="h-8 px-3 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          @click="handleInsertToNote"
        >
          <Check class="size-3.5" />插入笔记
        </button>
        <button
          v-else
          type="button"
          class="h-8 px-3 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
          @click="handleExport"
        >
          <Download class="size-3.5" />导出
        </button>
        <button
          v-if="embedMode"
          type="button"
          class="size-8 rounded-full bg-muted/60 hover:bg-muted flex items-center justify-center transition-colors cursor-pointer"
          title="收起画板"
          @click="emit('close')"
        >
          <X class="size-3.5" />
        </button>
      </div>
    </div>

    <!-- Canvas Surface -->
    <div
      ref="wrapRef"
      class="flex-1 min-h-0 relative touch-none cursor-crosshair transition-colors"
      :class="paper === 'dark' ? 'bg-[#111827]' : 'bg-white'"
      :style="
        paper === 'dots'
          ? {
              backgroundImage: 'radial-gradient(rgba(100,116,139,0.28) 1.2px, transparent 1.2px)',
              backgroundSize: '20px 20px',
            }
          : undefined
      "
    >
      <canvas
        ref="canvasRef"
        class="block w-full h-full"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
      />
    </div>
  </div>
</template>
